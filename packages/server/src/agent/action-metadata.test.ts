import type { WidgetEventSchema } from '@shared/widgets/contracts'
import { describe, expect, it } from 'vitest'

import { productionModuleServerRegistry } from '../modules/production-registry'
import { productionWidgetServerRegistry } from '../widgets/production-registry'
import { serverWidgetCatalog } from '../widgets/widget-catalog.generated'
import { buildAgentManifest } from './manifest'

const moduleActions: [string, string, WidgetEventSchema][] = [
  ...productionModuleServerRegistry.values(),
].flatMap((definition) =>
  Object.entries(definition.actions).map(([name, schema]): [string, string, WidgetEventSchema] => [
    definition.moduleId,
    name,
    schema,
  ]),
)

const widgetEvents: [string, string, WidgetEventSchema][] = [
  ...productionWidgetServerRegistry.values(),
].flatMap((definition) =>
  Object.entries(definition.schemas).map(([name, schema]): [string, string, WidgetEventSchema] => [
    definition.typeId,
    name,
    schema,
  ]),
)

function expectAgentMetadata(schema: WidgetEventSchema) {
  expect(schema.description?.trim().length ?? 0).toBeGreaterThanOrEqual(20)
  expect(['query', 'command']).toContain(schema.kind)
}

describe('agent action metadata', () => {
  it('finds the registered actions', () => {
    expect(moduleActions.length).toBeGreaterThan(0)
    expect(widgetEvents.length).toBeGreaterThan(0)
  })

  it.each(moduleActions)('module %s.%s has an agent description and kind', (_id, _name, schema) => {
    expectAgentMetadata(schema)
  })

  it.each(widgetEvents)('widget %s.%s has an agent description and kind', (_id, _name, schema) => {
    expectAgentMetadata(schema)
  })

  it('marks the health reads as queries', () => {
    const health = productionModuleServerRegistry.get('health')
    expect(health).toBeDefined()
    for (const name of [
      'getProfile',
      'listMeasurements',
      'latestMeasurement',
      'getNutrition',
      'nutritionSummary',
    ]) {
      expect(health?.actions[name]?.kind).toBe('query')
    }
  })

  it('marks the passport-checker card read as a query', () => {
    const passport = productionWidgetServerRegistry.get('passport-checker')
    expect(passport).toBeDefined()
    expect(passport?.schemas.lastResults?.kind).toBe('query')
    expect(passport?.schemas.checkV2?.kind).toBe('command')
  })

  it('marks the health and cats writes as commands', () => {
    const health = productionModuleServerRegistry.get('health')
    expect(health?.actions.setProfile?.kind).toBe('command')
    expect(health?.actions.importNutrition?.kind).toBe('command')
    const cats = productionModuleServerRegistry.get('cats')
    expect(cats).toBeDefined()
    const catsQueries = new Set([
      'listCats',
      'listLitters',
      'catDetails',
      'litterStatus',
      'weekComments',
    ])
    for (const [name, schema] of Object.entries(cats?.actions ?? {})) {
      expect(schema.kind, name).toBe(catsQueries.has(name) ? 'query' : 'command')
    }
  })

  it('marks the medications reads as queries and everything else as commands', () => {
    const medications = productionModuleServerRegistry.get('medications')
    expect(medications).toBeDefined()
    const medicationsQueries = new Set([
      'listMeds',
      'daySchedule',
      'history',
      'stats',
      'stock',
      'getSettings',
    ])
    for (const name of medicationsQueries) {
      expect(medications?.actions[name], name).toBeDefined()
    }
    for (const [name, schema] of Object.entries(medications?.actions ?? {})) {
      expect(schema.kind, name).toBe(medicationsQueries.has(name) ? 'query' : 'command')
    }
  })

  it('only points at actions that exist', () => {
    const manifest = buildAgentManifest({
      moduleRegistry: productionModuleServerRegistry,
      widgetRegistry: productionWidgetServerRegistry,
      catalog: serverWidgetCatalog,
    })
    const owners = [
      ...manifest.modules.map((module) => ({ owner: module.id, actions: module.actions })),
      ...manifest.widgets.map((widget) => ({ owner: widget.typeId, actions: widget.events })),
    ]
    // A module and a widget can share an id (`cats`), so a name may be either one's action.
    const known = new Map<string, Set<string>>()
    for (const { owner, actions } of owners) {
      const names = known.get(owner) ?? new Set<string>()
      for (const action of actions) names.add(action.name)
      known.set(owner, names)
    }

    const references: string[] = []
    const dangling: string[] = []
    for (const { owner, actions } of owners) {
      for (const action of actions) {
        const texts = [
          action.description,
          ...descriptionsIn(action.payload),
          ...descriptionsIn(action.result),
        ]
        for (const text of texts) {
          // A backticked `<owner>.<action>`; other dotted names (`settings.timeZone`) are fields.
          for (const [, target, name] of text.matchAll(/`([a-z][\w-]*)\.(\w+)`/g)) {
            const actionsOfTarget = known.get(target)
            if (actionsOfTarget === undefined) continue
            references.push(`${target}.${name}`)
            if (!actionsOfTarget.has(name))
              dangling.push(`${owner}.${action.name} → ${target}.${name}`)
          }
        }
      }
    }
    expect(references.length).toBeGreaterThan(0)
    expect(dangling).toEqual([])
  })
})

/** Every `description` string anywhere in a JSON Schema. */
function descriptionsIn(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(descriptionsIn)
  if (schema === null || typeof schema !== 'object') return []
  return Object.entries(schema).flatMap(([key, value]) =>
    key === 'description' && typeof value === 'string' ? [value] : descriptionsIn(value),
  )
}

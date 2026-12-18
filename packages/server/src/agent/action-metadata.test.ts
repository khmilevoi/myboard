import type { WidgetEventSchema } from '@shared/widgets/contracts'
import { describe, expect, it } from 'vitest'

import { productionModuleServerRegistry } from '../modules/production-registry'
import { productionWidgetServerRegistry } from '../widgets/production-registry'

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
})

import { AgentManifestSchema, type AgentAction } from '@shared/agent/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { productionModuleServerRegistry } from '../modules/production-registry'
import { productionWidgetServerRegistry } from '../widgets/production-registry'
import { serverWidgetCatalog } from '../widgets/widget-catalog.generated'
import { buildAgentManifest, toAgentAction } from './manifest'

function buildProductionManifest() {
  return buildAgentManifest({
    moduleRegistry: productionModuleServerRegistry,
    widgetRegistry: productionWidgetServerRegistry,
    catalog: serverWidgetCatalog,
  })
}

function everyAction(manifest: ReturnType<typeof buildProductionManifest>): AgentAction[] {
  return [
    ...manifest.modules.flatMap((module) => module.actions),
    ...manifest.widgets.flatMap((widget) => widget.events),
  ]
}

describe('buildAgentManifest', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('describes every production action with a kind, a description and JSON schemas', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const manifest = buildProductionManifest()

    const actions = everyAction(manifest)
    expect(actions.length).toBeGreaterThan(0)
    for (const action of actions) {
      expect(['query', 'command'], action.name).toContain(action.kind)
      expect(action.description.trim().length, action.name).toBeGreaterThan(0)
      expect(typeof action.payload, action.name).toBe('object')
      expect(action.payload, action.name).not.toBeNull()
      expect(typeof action.result, action.name).toBe('object')
      expect(action.result, action.name).not.toBeNull()
    }
    expect(warn).not.toHaveBeenCalled()
  })

  it('sorts modules by id and actions by name', () => {
    const manifest = buildProductionManifest()
    const ids = manifest.modules.map((module) => module.id)
    expect(ids).toEqual([...ids].sort())
    for (const module of manifest.modules) {
      const names = module.actions.map((action) => action.name)
      expect(names).toEqual([...names].sort())
    }
  })

  it('marks cats.listCats as a query', () => {
    const manifest = buildProductionManifest()
    const cats = manifest.modules.find((module) => module.id === 'cats')
    expect(cats?.actions.find((action) => action.name === 'listCats')?.kind).toBe('query')
  })

  it('lists the widget events from the widget registry, and none for a client-only widget', () => {
    const manifest = buildProductionManifest()
    const passport = manifest.widgets.find((widget) => widget.typeId === 'passport-checker')
    expect(passport?.events.map((event) => event.name)).toEqual(
      expect.arrayContaining(['check', 'checkV2', 'lastResults']),
    )
    const clock = manifest.widgets.find((widget) => widget.typeId === 'clock')
    expect(clock).toBeDefined()
    expect(clock?.events).toEqual([])
  })

  it('lists the medications module and its widget', () => {
    const manifest = buildProductionManifest()
    const medications = manifest.modules.find((module) => module.id === 'medications')
    expect(medications?.actions.find((action) => action.name === 'daySchedule')?.kind).toBe('query')
    expect(medications?.actions.find((action) => action.name === 'markIntake')?.kind).toBe(
      'command',
    )
    const widget = manifest.widgets.find((entry) => entry.typeId === 'medications')
    expect(widget?.group).toBe('health')
    expect(widget?.modules).toEqual(['medications'])
  })

  it('lists every catalog widget', () => {
    const manifest = buildProductionManifest()
    expect(manifest.widgets.map((widget) => widget.typeId)).toEqual(
      serverWidgetCatalog.map((entry) => entry.typeId),
    )
  })

  it('round-trips through AgentManifestSchema', () => {
    const manifest = buildProductionManifest()
    const parsed = AgentManifestSchema.parse(JSON.parse(JSON.stringify(manifest)))
    expect(parsed).toEqual(manifest)
  })
})

describe('toAgentAction', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('defaults kind to command and description to empty', () => {
    const action = toAgentAction('ping', { payload: z.object({}), result: z.null() })
    expect(action.kind).toBe('command')
    expect(action.description).toBe('')
    expect(action.name).toBe('ping')
  })

  it('converts input and output shapes separately', () => {
    const action = toAgentAction('count', {
      payload: z.object({ n: z.string().transform(Number) }),
      result: z.object({ total: z.number().default(0) }),
      kind: 'query',
      description: 'Counts things for a test',
    })
    expect(action.payload).toMatchObject({
      type: 'object',
      properties: { n: { type: 'string' } },
    })
    expect(action.result).toMatchObject({ type: 'object', required: ['total'] })
  })

  it('yields {} and warns once when a schema cannot be converted', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = {} as z.ZodType
    const action = toAgentAction('broken', { payload: broken, result: z.null() })
    expect(action.payload).toEqual({})
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('broken')
  })
})

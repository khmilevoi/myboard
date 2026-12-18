import {
  AGENT_MANIFEST_VERSION,
  type AgentAction,
  type AgentManifest,
  type AgentModule,
  type AgentWidget,
} from '@shared/agent/contract'
import type { ServerWidgetCatalogEntry } from '@shared/widgets/catalog'
import type { WidgetEventSchema, WidgetEventSchemas } from '@shared/widgets/contracts'
import * as errore from 'errore'
import { z } from 'zod'

import type { ModuleServerRegistry } from '../modules/registry'
import type { WidgetServerRegistry } from '../widgets/registry'

class AgentSchemaConversionError extends errore.createTaggedError({
  name: 'AgentSchemaConversionError',
  message: 'Cannot convert the $side schema of $action to JSON Schema',
}) {}

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

// A schema the converter rejects still leaves the action callable; the agent just sees `{}`
// (any JSON) for that side, and the operator log names the action to fix.
function toJsonSchema(
  action: string,
  side: 'payload' | 'result',
  schema: z.ZodType,
): Record<string, unknown> {
  const converted = errore.try({
    try: (): Record<string, unknown> =>
      z.toJSONSchema(schema, {
        io: side === 'payload' ? 'input' : 'output',
        unrepresentable: 'any',
      }),
    catch: (cause) => new AgentSchemaConversionError({ action, side, cause }),
  })
  if (converted instanceof Error) {
    console.warn(converted.message, converted.cause)
    return {}
  }
  return converted
}

function convertAction(input: {
  name: string
  label: string
  schema: WidgetEventSchema
}): AgentAction {
  const { name, label, schema } = input
  return {
    name,
    kind: schema.kind ?? 'command',
    description: schema.description ?? '',
    payload: toJsonSchema(label, 'payload', schema.payload),
    result: toJsonSchema(label, 'result', schema.result),
  }
}

export function toAgentAction(name: string, schema: WidgetEventSchema): AgentAction {
  return convertAction({ name, label: name, schema })
}

// `owner` only labels a conversion warning (`cats.listCats`); the action keeps its bare name.
function toAgentActions(owner: string, schemas: WidgetEventSchemas): AgentAction[] {
  return Object.entries(schemas)
    .sort(([a], [b]) => byString(a, b))
    .map(([name, schema]) => convertAction({ name, label: `${owner}.${name}`, schema }))
}

export function buildAgentManifest(input: {
  moduleRegistry: ModuleServerRegistry
  widgetRegistry: WidgetServerRegistry
  catalog: readonly ServerWidgetCatalogEntry[]
}): AgentManifest {
  const modules: AgentModule[] = [...input.moduleRegistry.values()]
    .sort((a, b) => byString(a.moduleId, b.moduleId))
    .map((definition) => ({
      id: definition.moduleId,
      scopes: [...definition.scopes],
      actions: toAgentActions(definition.moduleId, definition.actions),
    }))

  const widgets: AgentWidget[] = input.catalog.map((entry) => {
    const server = input.widgetRegistry.get(entry.typeId)
    return {
      typeId: entry.typeId,
      title: entry.title,
      description: entry.description,
      group: entry.group,
      defaultSize: { ...entry.defaultSize },
      modules: [...entry.modules],
      events: server === undefined ? [] : toAgentActions(entry.typeId, server.schemas),
    }
  })

  return { version: AGENT_MANIFEST_VERSION, modules, widgets }
}

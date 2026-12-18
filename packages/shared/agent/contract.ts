import { z } from 'zod'

/**
 * The agent-facing HTTP contract under `/api/agent/*`. The server answers with these shapes and
 * the CLI parses responses with the same schemas, so the two cannot drift.
 */
export const AGENT_MANIFEST_VERSION = 1

const instancesPath = (boardId: string) =>
  `/api/agent/boards/${encodeURIComponent(boardId)}/instances`

export const AGENT_PATHS = {
  manifest: '/api/agent/manifest',
  boards: '/api/agent/boards',
  instances: instancesPath,
  instance: (boardId: string, instanceId: string) =>
    `${instancesPath(boardId)}/${encodeURIComponent(instanceId)}`,
}

export const AgentActionKindSchema = z.enum(['query', 'command'])

/** One module action or widget event. `payload` and `result` are JSON Schemas. */
export const AgentActionSchema = z.object({
  name: z.string(),
  kind: AgentActionKindSchema,
  description: z.string(),
  payload: z.unknown(),
  result: z.unknown(),
})
export type AgentAction = z.infer<typeof AgentActionSchema>

export const AgentModuleSchema = z.object({
  id: z.string(),
  scopes: z.array(z.enum(['shared', 'account'])),
  actions: z.array(AgentActionSchema),
})
export type AgentModule = z.infer<typeof AgentModuleSchema>

export const AgentWidgetSchema = z.object({
  typeId: z.string(),
  title: z.string(),
  description: z.string(),
  group: z.string(),
  defaultSize: z.object({
    w: z.number(),
    h: z.number(),
    minW: z.number().optional(),
    minH: z.number().optional(),
  }),
  modules: z.array(z.string()),
  events: z.array(AgentActionSchema),
})
export type AgentWidget = z.infer<typeof AgentWidgetSchema>

export const AgentManifestSchema = z.object({
  version: z.literal(AGENT_MANIFEST_VERSION),
  modules: z.array(AgentModuleSchema),
  widgets: z.array(AgentWidgetSchema),
})
export type AgentManifest = z.infer<typeof AgentManifestSchema>

export const AgentInstanceSchema = z.object({
  id: z.string(),
  typeId: z.string(),
  title: z.string().nullable(),
})
export type AgentInstance = z.infer<typeof AgentInstanceSchema>

export const AgentBoardSchema = z.object({
  id: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  instances: z.array(AgentInstanceSchema),
})
export type AgentBoard = z.infer<typeof AgentBoardSchema>

export const AgentBoardsSchema = z.object({ boards: z.array(AgentBoardSchema) })
export type AgentBoards = z.infer<typeof AgentBoardsSchema>

export const AgentPlaceBodySchema = z.object({ typeId: z.string().min(1) })
export type AgentPlaceBody = z.infer<typeof AgentPlaceBodySchema>

export const AgentPlacedSchema = z.object({ boardId: z.string(), instance: AgentInstanceSchema })
export type AgentPlaced = z.infer<typeof AgentPlacedSchema>

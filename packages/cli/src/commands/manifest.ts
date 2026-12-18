import {
  AGENT_PATHS,
  AgentBoardsSchema,
  AgentManifestSchema,
  type AgentAction,
  type AgentManifest,
  type AgentModule,
  type AgentWidget,
} from '@shared/agent/contract'

import type { ApiClient } from '../api/api-client'
import { ApiError } from '../errors'

/**
 * The board's manifest of every module action and widget event. The route is session-gated, so
 * fetching it is also the CLI's session check: a dead session answers 401 here and the
 * `ApiClient` signs in again before any command that writes is sent.
 */
export async function fetchManifest(api: ApiClient) {
  const res = await api.request('GET', AGENT_PATHS.manifest)
  if (res instanceof Error) return res

  const parsed = AgentManifestSchema.safeParse(res.body)
  if (!parsed.success) {
    return new ApiError({
      status: res.status,
      code: 'invalid_manifest',
      message: 'The board sent a manifest this CLI cannot read; update the CLI',
      cause: parsed.error,
    })
  }
  return parsed.data
}

/** Every board with its placed widget instances (`GET /api/agent/boards`). */
export async function fetchBoards(api: ApiClient) {
  const res = await api.request('GET', AGENT_PATHS.boards)
  if (res instanceof Error) return res

  const parsed = AgentBoardsSchema.safeParse(res.body)
  if (!parsed.success) {
    return new ApiError({
      status: res.status,
      code: 'invalid_boards',
      message: 'The board sent a board list this CLI cannot read; update the CLI',
      cause: parsed.error,
    })
  }
  return parsed.data
}

export function findModule(manifest: AgentManifest, id: string): AgentModule | null {
  return manifest.modules.find((module) => module.id === id) ?? null
}

export function findWidget(manifest: AgentManifest, typeId: string): AgentWidget | null {
  return manifest.widgets.find((widget) => widget.typeId === typeId) ?? null
}

export function findAction(actions: readonly AgentAction[], name: string): AgentAction | null {
  return actions.find((action) => action.name === name) ?? null
}

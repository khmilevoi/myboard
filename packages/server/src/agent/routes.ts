import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import {
  AGENT_PATHS,
  AgentPlaceBodySchema,
  type AgentManifest,
  type AgentPlaceBody,
} from '@shared/agent/contract'
import type { ServerWidgetCatalogEntry } from '@shared/widgets/catalog'
import * as errore from 'errore'
import type Router from 'find-my-way'

import type { AuthDeps } from '../auth/handlers'
import { isAuthResult, requireSession } from '../auth/session-guard'
import { readJsonBody } from '../http/body'
import type { ModuleServerRegistry } from '../modules/registry'
import type { ValkeyOps } from '../storage/valkey'
import type { WidgetServerRegistry } from '../widgets/registry'
import { placeWidget, readBoards, removeWidget, toAgentBoards } from './boards'
import type { AgentBoardError } from './errors'
import { buildAgentManifest } from './manifest'

export type AgentRouteDeps = {
  router: Router.Instance<Router.HTTPVersion.V1>
  ops: ValkeyOps
  authDeps: AuthDeps
  moduleRegistry: ModuleServerRegistry
  widgetRegistry: WidgetServerRegistry
  catalog: readonly ServerWidgetCatalogEntry[]
  now: () => number
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

// Route patterns for the paths `AGENT_PATHS.instances` / `AGENT_PATHS.instance` build; those encode
// their arguments, so they cannot spell a `:param` themselves. find-my-way decodes the params.
const INSTANCES_ROUTE = `${AGENT_PATHS.boards}/:boardId/instances`

function sendError(res: ServerResponse, error: AgentBoardError): void {
  sendJson(res, error.status, { error: { code: error.code, message: error.message } })
}

class AgentRequestBodyError extends errore.createTaggedError({
  name: 'AgentRequestBodyError',
  message: 'Agent request body could not be read',
}) {}

/** Reads and validates a place body; a failure has already been answered. */
async function readPlaceBody(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<AgentPlaceBody | null> {
  const raw = await readJsonBody(req).catch((cause) => new AgentRequestBodyError({ cause }))
  if (raw instanceof AgentRequestBodyError) {
    const tooLarge = raw.cause instanceof Error && raw.cause.message === 'request body too large'
    sendJson(res, tooLarge ? 413 : 400, {
      error: {
        code: tooLarge ? 'body_too_large' : 'invalid_json',
        message: tooLarge ? 'Request body is too large' : 'Request JSON is invalid',
      },
    })
    return null
  }

  const body = AgentPlaceBodySchema.safeParse(raw)
  if (!body.success) {
    sendJson(res, 422, {
      error: { code: 'request_invalid', message: 'Body must be { "typeId": "<widget type>" }' },
    })
    return null
  }
  return body.data
}

/** The session-gated `/api/agent/*` surface the `myboard` CLI drives. */
export function registerAgentRoutes(deps: AgentRouteDeps): void {
  // Registries and catalog are fixed for the process, so the manifest is built on first use and
  // reused; JSON Schema conversion of every action is not free.
  let manifest: AgentManifest | null = null
  const getManifest = (): AgentManifest => {
    manifest ??= buildAgentManifest({
      moduleRegistry: deps.moduleRegistry,
      widgetRegistry: deps.widgetRegistry,
      catalog: deps.catalog,
    })
    return manifest
  }

  deps.router.on('GET', AGENT_PATHS.manifest, async (req, res) => {
    const session = await requireSession(deps.authDeps, req)
    if (isAuthResult(session)) {
      sendJson(res, session.status, session.body)
      return
    }
    sendJson(res, 200, getManifest())
  })

  deps.router.on('GET', AGENT_PATHS.boards, async (req, res) => {
    const session = await requireSession(deps.authDeps, req)
    if (isAuthResult(session)) {
      sendJson(res, session.status, session.body)
      return
    }
    const boards = await readBoards(deps.ops)
    if (boards instanceof Error) return sendError(res, boards)
    sendJson(res, 200, toAgentBoards(boards, deps.catalog))
  })

  deps.router.on('POST', INSTANCES_ROUTE, async (req, res, params) => {
    const session = await requireSession(deps.authDeps, req)
    if (isAuthResult(session)) {
      sendJson(res, session.status, session.body)
      return
    }
    const body = await readPlaceBody(req, res)
    if (body === null) return

    const placed = await placeWidget({
      ops: deps.ops,
      catalog: deps.catalog,
      boardId: params.boardId as string,
      typeId: body.typeId,
      makeId: randomUUID,
    })
    if (placed instanceof Error) return sendError(res, placed)
    sendJson(res, 201, placed)
  })

  deps.router.on('DELETE', `${INSTANCES_ROUTE}/:instanceId`, async (req, res, params) => {
    const session = await requireSession(deps.authDeps, req)
    if (isAuthResult(session)) {
      sendJson(res, session.status, session.body)
      return
    }
    const removed = await removeWidget({
      ops: deps.ops,
      boardId: params.boardId as string,
      instanceId: params.instanceId as string,
    })
    if (removed instanceof Error) return sendError(res, removed)
    res.writeHead(204)
    res.end()
  })
}

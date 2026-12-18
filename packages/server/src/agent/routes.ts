import type { ServerResponse } from 'node:http'

import { AGENT_PATHS, type AgentManifest } from '@shared/agent/contract'
import type { ServerWidgetCatalogEntry } from '@shared/widgets/catalog'
import type Router from 'find-my-way'

import type { AuthDeps } from '../auth/handlers'
import { isAuthResult, requireSession } from '../auth/session-guard'
import type { ModuleServerRegistry } from '../modules/registry'
import type { ValkeyOps } from '../storage/valkey'
import type { WidgetServerRegistry } from '../widgets/registry'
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
}

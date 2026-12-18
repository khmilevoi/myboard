import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

import { MeasurementSchema } from '@modules/health/domain/measurement'
import { scopedEventKey, type ScopedStorageRef } from '@shared/storage/scoped'
import type { ServerWidgetCatalogEntry } from '@shared/widgets/catalog'
import { PublicWidgetError } from '@shared/widgets/public-error'
import Router from 'find-my-way'
import { z } from 'zod'

import { registerAgentRoutes } from './agent/routes'
import { registerAuthRoutes } from './auth'
import { addDeviceToAccount, createAccount } from './auth/accounts'
import { makeAuditLogger, type AuditLogger } from './auth/audit'
import type { AuthConfig } from './auth/config'
import { revokeDevice, storeDevice } from './auth/devices'
import { sessionCookieFor } from './auth/handlers'
import { createInvite } from './auth/invites'
import { authAccountKey } from './auth/records'
import { isAuthResult, requireSession } from './auth/session-guard'
import { issueSession } from './auth/sessions'
import type { BrowserAutomationClient } from './browser/client'
import type { BlobStore } from './files/blob-store'
import type { ImageDecoder } from './files/image-check'
import type { FilePolicies } from './files/policies'
import { registerFileRoutes } from './files/routes'
import { makeFileService } from './files/service'
import { ingestForAccount } from './hardware/health-access'
import { registerHardwareRoutes } from './hardware/routes'
import { readJsonBody } from './http/body'
import { clientIp } from './http/client-ip'
import { csrfBlocked } from './http/csrf'
import { dispatchModuleAction } from './modules/dispatch'
import type { ModuleServerRegistry } from './modules/registry'
import { registerPushRoutes } from './push/routes'
import { makePushService, pushApiOf, type PushSetup } from './push/service'
import type { RecordingPushTransport } from './push/testing/recording-transport'
import {
  makeWidgetManifest,
  resolveAppEnv,
  WidgetManifestParamsSchema,
  widgetTitle,
} from './pwa/widget-manifest'
import { SseRegistry, writeSseEvent, fanout } from './realtime/sse'
import { makeRecoveryCapabilityStore } from './recovery/capability'
import { recoveryCookieName } from './recovery/cookie'
import { handleRecoveryIssue } from './recovery/handlers'
import { makeRecoveryRevokingClient } from './recovery/revoking-client'
import { makeRecoveryTunnel } from './recovery/tunnel'
import { isAllowedStorageKey, isAllowedStoragePrefix } from './storage/access'
import {
  handleGet,
  handlePut,
  handleDelete,
  handleKeys,
  handleAppend,
  handleTime,
  publishChange,
  type HandlerResult,
} from './storage/handlers'
import { runExclusive } from './storage/key-lock'
import {
  PutPayloadSchema,
  PrefixQuerySchema,
  AppendPayloadSchema,
  EventsBodySchema,
  EventsParamsSchema,
  StorageEventSchema,
  TestTimeSchema,
  formatZodError,
} from './storage/schemas'
import {
  resolveScopedNamespace,
  validateScopedSubscriptionKey,
  type ScopedOwners,
  type ScopedStorageError,
} from './storage/scoped'
import { registerScopedStorageRoutes } from './storage/scoped-routes'
import type { ValkeyOps } from './storage/valkey'
import { makeCronScheduler } from './widgets/cron-scheduler'
import { dispatchWidgetEvent } from './widgets/dispatch'
import { WidgetRequestBodyError, type PublicWidgetDispatchError } from './widgets/errors'
import type { WidgetServerRegistry } from './widgets/registry'
import { resolveWidgetViewer } from './widgets/viewer'

const HEARTBEAT_MS = 25_000
const WidgetRequestSchema = z.object({
  instanceId: z.string().min(1),
  payload: z.unknown(),
})

const ModuleRequestSchema = z.object({ payload: z.unknown() })

const SeedInviteBodySchema = z.object({
  ttlMs: z.number().positive().optional(),
  maxUses: z.number().int().positive().optional(),
  label: z.string().optional(),
})

const RevokeDeviceBodySchema = z.object({ credentialId: z.string().min(1) })

export type TestControls = {
  setNow: (ms: number) => void
  reset: () => Promise<void> | void
  /** What the push transport was asked to send (`/api/test/push/sent`); test mode only. */
  pushOutbox?: RecordingPushTransport
}

export type AppDeps = {
  ops: ValkeyOps
  subscribe: (onMessage: (message: string) => void) => () => void
  now: () => number
  widgetRegistry: WidgetServerRegistry
  moduleRegistry: ModuleServerRegistry
  /** Every widget type, for the agent manifest. Absent means none (tests that never ask). */
  widgetCatalog?: readonly ServerWidgetCatalogEntry[]
  browserClient: BrowserAutomationClient
  authConfig: AuthConfig
  scopedOwners: ScopedOwners
  /**
   * File slots: where blob bytes live, which slots may hold which files, and the decoder that
   * enforces image rules. Production passes a deferred store that becomes ready once the Garage
   * bootstrap has credentials, and a deferred decoder that becomes ready once the codecs compile.
   */
  files: { blobs: BlobStore; policies: FilePolicies; images: ImageDecoder }
  recovery: {
    tokenTtlMs: number
    maxSessionMs: number
    upstreamUrl: string
  }
  /**
   * The VAPID public key and the transport that delivers Web Push. Absent or `null`: push is off,
   * `/api/push/config` answers `publicKey: null` and `notify` delivers to nobody.
   */
  push?: PushSetup
  testControls?: TestControls
  audit?: AuditLogger
  cron?: { intervalMs?: number }
}

export type App = {
  server: Server
  /** Starts the cron interval; the caller owns when (after migrations). No-op in test mode. */
  startCron: () => void
  close: () => Promise<void>
}

export function createApp(deps: AppDeps): App {
  const { ops, now } = deps
  const router = Router({ ignoreTrailingSlash: true, maxParamLength: 512 })
  const registry = new SseRegistry()
  const audit = deps.audit ?? makeAuditLogger()
  const authDeps = { ops, config: deps.authConfig, now, audit }
  const recoveryStore = makeRecoveryCapabilityStore({
    now,
    tokenTtlMs: deps.recovery.tokenTtlMs,
  })
  const browserClient = makeRecoveryRevokingClient({
    client: deps.browserClient,
    store: recoveryStore,
  })

  const pushService = makePushService({ ops, now, setup: deps.push ?? null })
  const push = pushApiOf(pushService)

  const cronScheduler = makeCronScheduler({
    registry: deps.widgetRegistry,
    moduleRegistry: deps.moduleRegistry,
    ops,
    browserClient,
    push,
    now,
    ...(deps.cron?.intervalMs !== undefined ? { intervalMs: deps.cron.intervalMs } : {}),
  })
  // In test mode the suite drives the scheduler explicitly through
  // /api/test/cron/tick; an interval racing a faked clock would only add
  // nondeterminism. Otherwise the caller starts it via startCron() once
  // migrations are done: a tick seeding cursors earlier would make a
  // migration's copyKey skip the old cursor and lose its catch-up run.
  const startCron = (): void => {
    if (!deps.testControls) cronScheduler.start()
  }

  const hardware = registerHardwareRoutes({ router, ops, now, authDeps, registry })

  const unsubscribe = deps.subscribe((message) => {
    let raw: unknown
    try {
      raw = JSON.parse(message) as unknown
    } catch (cause) {
      console.warn('invalid storage pub/sub JSON', cause)
      return
    }
    const parsed = StorageEventSchema.safeParse(raw)
    if (!parsed.success) {
      console.warn('invalid storage pub/sub event', parsed.error)
      return
    }
    fanout(registry, parsed.data)
    hardware.onStorageEvent(parsed.data)
  })

  function send(res: ServerResponse, result: HandlerResult): void {
    if (result.body === undefined) {
      res.writeHead(result.status)
      res.end()
      return
    }
    res.writeHead(result.status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(result.body))
  }

  function sendWidgetError(res: ServerResponse, error: PublicWidgetDispatchError): void {
    // 5xx is always an operator-facing failure; log it with its cause chain
    // so `rpi logs` shows what actually broke (browser automation timeouts,
    // protocol errors, etc). A PublicWidgetError that still carries a cause
    // at 4xx is worth a warning too — it's the same upstream failure, just
    // one a handler chose to present as a client error (e.g. passport-checker
    // mapping a rejected browser task to 409/502/503/504). Routine 4xx
    // rejections that aren't PublicWidgetError (unknown route, payload
    // validation) stay unlogged — every malformed client request would
    // otherwise spam the operator log.
    if (error.status >= 500) console.error(error, error.cause)
    else if (error instanceof PublicWidgetError && error.cause !== undefined) {
      console.warn(error, error.cause)
    }
    res.writeHead(error.status, { 'content-type': 'application/json' })
    const meta = error instanceof PublicWidgetError ? error.meta : undefined
    res.end(
      JSON.stringify({
        error:
          meta === undefined
            ? { code: error.code, message: error.publicMessage }
            : { code: error.code, message: error.publicMessage, meta },
      }),
    )
  }

  function sendStorageForbidden(res: ServerResponse): void {
    res.writeHead(403, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        error: { code: 'storage_forbidden', message: 'This key is not reachable here' },
      }),
    )
  }

  registerAuthRoutes({ router, ...authDeps })
  registerScopedStorageRoutes({ router, ops, authDeps, owners: deps.scopedOwners })
  registerPushRoutes({ router, authDeps, push: pushService })
  registerAgentRoutes({
    router,
    ops,
    authDeps,
    moduleRegistry: deps.moduleRegistry,
    widgetRegistry: deps.widgetRegistry,
    catalog: deps.widgetCatalog ?? [],
    now,
  })
  registerFileRoutes({
    router,
    ops,
    authDeps,
    owners: deps.scopedOwners,
    policies: deps.files.policies,
    files: makeFileService({ ops, blobs: deps.files.blobs, images: deps.files.images, now }),
  })

  router.on('GET', '/api/storage/events', (req, res) => {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    const connId = randomUUID()
    registry.add(connId, res)
    writeSseEvent(res, 'ready', { connId })
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS)
    req.on('close', () => {
      clearInterval(heartbeat)
      registry.remove(connId)
    })
  })

  // Resolves every ref before anything is subscribed. A session is read at most once,
  // and only after a ref needs it, so an undeclared scope still answers 403 before 401.
  async function resolveScopedSubscriptions(
    req: IncomingMessage,
    refs: ScopedStorageRef[],
  ): Promise<ScopedStorageError | { fullKey: string; frameKey: string }[]> {
    const needsSession = refs.some((ref) => ref.scope === 'account')
    const session = needsSession ? await requireSession(authDeps, req) : null
    const accountId = session !== null && !isAuthResult(session) ? session.accountId : null
    const entries: { fullKey: string; frameKey: string }[] = []
    for (const ref of refs) {
      // A file slot (`@files/<key>`) is subscribable like a value; its ref is published under
      // `<namespace>@files/<key>`.
      const key = validateScopedSubscriptionKey(ref.key)
      if (key instanceof Error) return key
      const namespace = resolveScopedNamespace({
        owners: deps.scopedOwners,
        branch: { owner: ref.owner, id: ref.id, scope: ref.scope },
        accountId,
      })
      if (namespace instanceof Error) return namespace
      entries.push({ fullKey: `${namespace}${key}`, frameKey: scopedEventKey(ref) })
    }
    return entries
  }

  router.on('POST', '/api/storage/events/:connId', async (req, res, params) => {
    const parsedParams = EventsParamsSchema.safeParse(params)
    if (!parsedParams.success) {
      res.writeHead(422, { 'content-type': 'application/json' })
      res.end(JSON.stringify(formatZodError(parsedParams.error)))
      return
    }
    const { connId } = parsedParams.data

    let raw: unknown
    try {
      raw = await readJsonBody(req)
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    const parsed = EventsBodySchema.safeParse(raw ?? {})
    if (!parsed.success) {
      res.writeHead(422, { 'content-type': 'application/json' })
      res.end(JSON.stringify(formatZodError(parsed.error)))
      return
    }
    const { subscribe, unsubscribe, scoped } = parsed.data
    if (subscribe && !subscribe.every(isAllowedStorageKey)) {
      sendStorageForbidden(res)
      return
    }

    const entries = await resolveScopedSubscriptions(req, scoped?.subscribe ?? [])
    if (entries instanceof Error) {
      res.writeHead(entries.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { code: entries.code, message: entries.publicMessage } }))
      return
    }

    // Unsubscribes first: on an account switch the client sends the same frame key in both lists
    // (old account out, new account in). unsubscribeFrames matches by frame key, so applying it
    // last would drop the subscription this request just resolved for the new account.
    if (unsubscribe) registry.unsubscribe(connId, unsubscribe)
    if (scoped?.unsubscribe) {
      registry.unsubscribeFrames(connId, scoped.unsubscribe.map(scopedEventKey))
    }
    if (subscribe) registry.subscribe(connId, subscribe)
    registry.subscribeScoped(connId, entries)
    res.writeHead(204)
    res.end()
  })

  router.on('GET', '/api/auth/devices/events', async (req, res) => {
    const session = await requireSession(authDeps, req)
    if (isAuthResult(session)) {
      res.writeHead(session.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(session.body))
      return
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    const connId = randomUUID()
    registry.add(connId, res)
    // Server-scoped: this account only ever sees its own device events.
    registry.subscribe(connId, [authAccountKey(session.accountId)])
    writeSseEvent(res, 'ready', { connId })
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS)
    req.on('close', () => {
      clearInterval(heartbeat)
      registry.remove(connId)
    })
  })

  // Prototype: the manifest of one widget installed as an app of its own (pwa/widget-manifest.ts).
  router.on('GET', '/w/:widgetId/:instanceId/manifest.webmanifest', (req, res, params) => {
    const parsed = WidgetManifestParamsSchema.safeParse(params)
    const name = parsed.success ? widgetTitle(parsed.data.widgetId) : null
    if (!parsed.success || name === null) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: 'unknown_widget_app' }))
      return
    }
    res.writeHead(200, {
      'content-type': 'application/manifest+json',
      'cache-control': 'no-store',
    })
    // req.url is the original request URI (nginx proxies $request_uri); the public origin is the
    // WebAuthn one, the only origin the board is served from.
    const manifestUrl = `${deps.authConfig.expectedOrigin}${req.url ?? ''}`
    const appEnv = resolveAppEnv(process.env.APP_ENV)
    res.end(JSON.stringify(makeWidgetManifest({ ...parsed.data, name, appEnv, manifestUrl })))
  })

  router.on('GET', '/api/time', (_req, res) => {
    send(res, handleTime(now))
  })

  router.on('GET', '/api/storage', async (_req, res, _params, _store, query) => {
    const parsed = PrefixQuerySchema.safeParse(query ?? {})
    if (!parsed.success) {
      res.writeHead(422, { 'content-type': 'application/json' })
      res.end(JSON.stringify(formatZodError(parsed.error)))
      return
    }
    const prefix = parsed.data.prefix ?? ''
    if (!isAllowedStoragePrefix(prefix)) {
      sendStorageForbidden(res)
      return
    }
    send(res, await handleKeys(ops, prefix))
  })

  router.on('GET', '/api/storage/:key', async (_req, res, params) => {
    const key = decodeURIComponent(params.key as string)
    if (!isAllowedStorageKey(key)) {
      sendStorageForbidden(res)
      return
    }
    send(res, await handleGet(ops, key))
  })

  router.on('PUT', '/api/storage/:key', async (req, res, params) => {
    const key = decodeURIComponent(params.key as string)
    if (!isAllowedStorageKey(key)) {
      sendStorageForbidden(res)
      return
    }
    let raw: unknown
    try {
      raw = await readJsonBody(req)
    } catch (e) {
      const status = e instanceof Error && e.message === 'request body too large' ? 413 : 400
      res.writeHead(status)
      res.end()
      return
    }
    const parsed = PutPayloadSchema.safeParse(raw)
    if (!parsed.success) {
      res.writeHead(422, { 'content-type': 'application/json' })
      res.end(JSON.stringify(formatZodError(parsed.error)))
      return
    }
    send(res, await handlePut(ops, key, parsed.data))
    await publishChange(ops, key, parsed.data.value)
  })

  router.on('POST', '/api/storage/:key/append', async (req, res, params) => {
    const key = decodeURIComponent(params.key as string)
    // Same allowlist as PUT/DELETE: append still writes the given key
    // verbatim, so it is just as capable of corrupting auth/cron records.
    if (!isAllowedStorageKey(key)) {
      sendStorageForbidden(res)
      return
    }
    let raw: unknown
    try {
      raw = await readJsonBody(req)
    } catch (e) {
      const status = e instanceof Error && e.message === 'request body too large' ? 413 : 400
      res.writeHead(status)
      res.end()
      return
    }

    const parsed = AppendPayloadSchema.safeParse(raw)
    if (!parsed.success) {
      res.writeHead(422, { 'content-type': 'application/json' })
      res.end(JSON.stringify(formatZodError(parsed.error)))
      return
    }

    const status = await runExclusive(key, async () => {
      const result = await handleAppend(ops, key, parsed.data)
      await publishChange(ops, key, result.value)
      return result.status
    })

    res.writeHead(status)
    res.end()
  })

  router.on('DELETE', '/api/storage/:key', async (_req, res, params) => {
    const key = decodeURIComponent(params.key as string)
    if (!isAllowedStorageKey(key)) {
      sendStorageForbidden(res)
      return
    }
    send(res, await handleDelete(ops, key))
    await publishChange(ops, key, null)
  })

  // Reads and validates a widget/module request body; a failure has already been answered.
  async function readWidgetRequestBody<S extends z.ZodType>(
    req: IncomingMessage,
    res: ServerResponse,
    schema: S,
    invalidMessage: string,
  ): Promise<z.output<S> | null> {
    const raw = await readJsonBody(req).catch((cause) => new WidgetRequestBodyError({ cause }))
    if (raw instanceof WidgetRequestBodyError) {
      const tooLarge = raw.cause instanceof Error && raw.cause.message === 'request body too large'
      res.writeHead(tooLarge ? 413 : 400, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            code: tooLarge ? 'body_too_large' : 'invalid_json',
            message: tooLarge ? 'Request body is too large' : 'Request JSON is invalid',
          },
        }),
      )
      return null
    }

    const body = schema.safeParse(raw)
    if (!body.success) {
      res.writeHead(422, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { code: 'request_invalid', message: invalidMessage } }))
      return null
    }
    return body.data
  }

  router.on('POST', '/api/widgets/:typeId/:event', async (req, res, params) => {
    const body = await readWidgetRequestBody(
      req,
      res,
      WidgetRequestSchema,
      'Widget request is invalid',
    )
    if (body === null) return

    const viewer = await resolveWidgetViewer(authDeps, req)
    if (viewer instanceof Error) {
      sendWidgetError(res, viewer)
      return
    }

    const result = await dispatchWidgetEvent({
      registry: deps.widgetRegistry,
      ops,
      browserClient,
      typeId: decodeURIComponent(params.typeId as string),
      event: decodeURIComponent(params.event as string),
      instanceId: body.instanceId,
      payload: body.payload,
      ip: clientIp(req),
      viewer,
      now,
      push,
    })
    if (result instanceof Error) {
      sendWidgetError(res, result)
      return
    }

    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(result))
  })

  router.on('POST', '/api/modules/:moduleId/actions/:action', async (req, res, params) => {
    const body = await readWidgetRequestBody(
      req,
      res,
      ModuleRequestSchema,
      'Module request is invalid',
    )
    if (body === null) return

    const viewer = await resolveWidgetViewer(authDeps, req)
    if (viewer instanceof Error) {
      sendWidgetError(res, viewer)
      return
    }

    const result = await dispatchModuleAction({
      registry: deps.moduleRegistry,
      ops,
      moduleId: decodeURIComponent(params.moduleId as string),
      action: decodeURIComponent(params.action as string),
      payload: body.payload,
      viewer,
      now,
      push,
    })
    if (result instanceof Error) {
      sendWidgetError(res, result)
      return
    }

    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(result))
  })

  router.on('POST', '/api/browser/recovery/:widgetId', async (req, res, params) => {
    const session = await requireSession(authDeps, req)
    if (isAuthResult(session)) {
      res.writeHead(session.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(session.body))
      return
    }

    const result = await handleRecoveryIssue(
      {
        store: recoveryStore,
        client: browserClient,
        secureCookies: deps.authConfig.secureCookies,
        tokenTtlMs: deps.recovery.tokenTtlMs,
      },
      {
        widgetId: decodeURIComponent(params.widgetId as string),
        sessionId: session.sessionId,
      },
    )

    const headers: Record<string, string | string[]> = { 'content-type': 'application/json' }
    if (result.cookie) headers['set-cookie'] = [result.cookie]
    res.writeHead(result.status, headers)
    res.end(JSON.stringify(result.body))
  })

  if (deps.testControls) {
    const controls = deps.testControls

    router.on('POST', '/api/test/time', async (req, res) => {
      let raw: unknown
      try {
        raw = await readJsonBody(req)
      } catch {
        res.writeHead(400)
        res.end()
        return
      }
      const parsed = TestTimeSchema.safeParse(raw ?? {})
      if (!parsed.success) {
        res.writeHead(422, { 'content-type': 'application/json' })
        res.end(JSON.stringify(formatZodError(parsed.error)))
        return
      }
      const ms =
        parsed.data.ms ?? (parsed.data.iso != null ? Date.parse(parsed.data.iso) : Number.NaN)
      if (Number.isNaN(ms)) {
        res.writeHead(422, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ errors: [{ path: [], message: 'iso or ms required' }] }))
        return
      }
      controls.setNow(ms)
      res.writeHead(204)
      res.end()
    })

    router.on('POST', '/api/test/cron/tick', async (_req, res) => {
      await cronScheduler.tick()
      res.writeHead(204)
      res.end()
    })

    router.on('POST', '/api/test/reset', async (_req, res) => {
      await controls.reset()
      controls.pushOutbox?.clear()
      res.writeHead(204)
      res.end()
    })

    router.on('GET', '/api/test/push/sent', (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ sent: controls.pushOutbox?.sent() ?? [] }))
    })

    router.on('DELETE', '/api/test/push/sent', (_req, res) => {
      controls.pushOutbox?.clear()
      res.writeHead(204)
      res.end()
    })

    router.on('POST', '/api/test/seed-invite', async (req, res) => {
      let raw: unknown
      try {
        raw = await readJsonBody(req)
      } catch {
        res.writeHead(400)
        res.end()
        return
      }
      const parsed = SeedInviteBodySchema.safeParse(raw ?? {})
      if (!parsed.success) {
        res.writeHead(422, { 'content-type': 'application/json' })
        res.end(JSON.stringify(formatZodError(parsed.error)))
        return
      }
      const { ttlMs = 3_600_000, maxUses, label } = parsed.data
      const { token } = await createInvite(ops, now, {
        ttlMs,
        ...(maxUses !== undefined ? { maxUses } : {}),
        ...(label !== undefined ? { label } : {}),
      })
      const appUrl = process.env.PUBLIC_APP_URL ?? 'http://localhost:5173'
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ token, activateUrl: `${appUrl}/activate?token=${token}` }))
    })

    // Plan 2's gateway ingest reuses ingestMeasurement; this seeds the same path for e2e. Never
    // log the measurement: health values stay out of logs.
    router.on('POST', '/api/test/health/measurements', async (req, res) => {
      const session = await requireSession(authDeps, req)
      if (isAuthResult(session)) {
        res.writeHead(session.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(session.body))
        return
      }
      let raw: unknown
      try {
        raw = await readJsonBody(req)
      } catch {
        res.writeHead(400)
        res.end()
        return
      }
      const parsed = z.object({ measurement: MeasurementSchema }).safeParse(raw ?? {})
      if (!parsed.success) {
        res.writeHead(422, { 'content-type': 'application/json' })
        res.end(JSON.stringify(formatZodError(parsed.error)))
        return
      }
      const result = await ingestForAccount(ops, now, session.accountId, parsed.data.measurement)
      if (result instanceof Error) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'ingest_failed' }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(result))
    })

    router.on('POST', '/api/test/seed-session', async (_req, res) => {
      const account = await createAccount(ops, now, { name: 'E2E', inviteId: 'test-seed' })
      const credentialId = randomUUID()
      const createdAt = now()
      await storeDevice(ops, {
        credentialId,
        publicKey: 'test-seed',
        signCount: 0,
        label: 'e2e seeded',
        createdAt,
        lastSeenAt: createdAt,
        disabled: false,
        accountId: account.id,
        status: 'active',
        addedVia: 'invite',
      })
      await addDeviceToAccount(ops, account.id, credentialId, { countsAgainstLimit: false })
      const session = await issueSession(ops, deps.authConfig, now, {
        accountId: account.id,
        credentialId,
      })
      res.writeHead(200, {
        'content-type': 'application/json',
        'set-cookie': sessionCookieFor(
          deps.authConfig,
          session.sessionId,
          deps.authConfig.sessionTtlSlidingMs,
        ),
      })
      res.end(JSON.stringify({ accountId: account.id, credentialId, sessionId: session.sessionId }))
    })

    router.on('POST', '/api/test/expire-sessions', async (_req, res) => {
      const keys = await ops.scanKeys('session:')
      for (const key of keys) await ops.del(key)
      res.writeHead(204)
      res.end()
    })

    router.on('POST', '/api/test/revoke-device', async (req, res) => {
      let raw: unknown
      try {
        raw = await readJsonBody(req)
      } catch {
        res.writeHead(400)
        res.end()
        return
      }
      const parsed = RevokeDeviceBodySchema.safeParse(raw)
      if (!parsed.success) {
        res.writeHead(422, { 'content-type': 'application/json' })
        res.end(JSON.stringify(formatZodError(parsed.error)))
        return
      }
      await revokeDevice(ops, parsed.data.credentialId)
      res.writeHead(204)
      res.end()
    })
  }

  const server = createServer((req, res) => {
    if (csrfBlocked(req)) {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: 'csrf_required' }))
      return
    }
    Promise.resolve(router.lookup(req, res)).catch(() => {
      if (!res.writableEnded) {
        res.writeHead(500)
        res.end()
      }
    })
  })

  const recoveryTunnel = makeRecoveryTunnel({
    store: recoveryStore,
    upstreamUrl: deps.recovery.upstreamUrl,
    maxSessionMs: deps.recovery.maxSessionMs,
    cookieName: recoveryCookieName(deps.authConfig.secureCookies),
    resolveSession: async (req) => {
      const session = await requireSession(authDeps, req)
      return isAuthResult(session) ? null : { sessionId: session.sessionId }
    },
  })

  server.on('upgrade', (req, socket, head) => {
    void recoveryTunnel(req, socket, head).catch(() => socket.destroy())
  })

  const close = async (): Promise<void> => {
    unsubscribe()
    hardware.closeAll()
    recoveryStore.revokeAll()
    await cronScheduler.stop()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  return { server, startCron, close }
}

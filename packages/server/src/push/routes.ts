import {
  PushDiagnosticSchema,
  PushSubscriptionBodySchema,
  PushUnsubscribeBodySchema,
} from '@shared/push/contract'
import type Router from 'find-my-way'

import type { AuthDeps } from '../auth/handlers'
import { readBody, requireBoardSession, sendJson } from '../http/json-route'
import type { PushService } from './service'

function sendInternalError(res: Parameters<typeof sendJson>[0], error: Error): void {
  // Name only: store errors can wrap a cause that quotes a subscription endpoint.
  console.error('push request failed', error.name)
  sendJson(res, 500, { error: { code: 'internal_error', message: 'Push request failed' } })
}

/**
 * Session-guarded, like the hardware board routes; the router-level CSRF check covers the
 * mutating ones. A device registers for the account it is signed in to, and can only forget its
 * own account's registration.
 */
export function registerPushRoutes({
  router,
  authDeps,
  push,
}: {
  router: Router.Instance<Router.HTTPVersion.V1>
  authDeps: AuthDeps
  push: PushService
}): void {
  router.on('GET', '/api/push/config', async (req, res) => {
    const session = await requireBoardSession(authDeps, req, res)
    if (session === null) return
    sendJson(res, 200, { publicKey: push.publicKey }, { 'cache-control': 'no-store' })
  })

  router.on('POST', '/api/push/subscriptions', async (req, res) => {
    const session = await requireBoardSession(authDeps, req, res)
    if (session === null) return
    const subscription = await readBody(req, res, PushSubscriptionBodySchema)
    if (subscription === null) return
    const userAgent = req.headers['user-agent']
    const registered = await push.register({
      accountId: session.accountId,
      subscription,
      userAgent: typeof userAgent === 'string' ? userAgent : null,
    })
    if (registered instanceof Error) return sendInternalError(res, registered)
    res.writeHead(204)
    res.end()
  })

  router.on('DELETE', '/api/push/subscriptions', async (req, res) => {
    const session = await requireBoardSession(authDeps, req, res)
    if (session === null) return
    const body = await readBody(req, res, PushUnsubscribeBodySchema)
    if (body === null) return
    const removed = await push.unregister(session.accountId, body.endpoint)
    if (removed instanceof Error) return sendInternalError(res, removed)
    res.writeHead(204)
    res.end()
  })

  // Temporary diagnostics (PushDiagnosticSchema): logged, never stored.
  router.on('POST', '/api/push/diagnostics', async (req, res) => {
    const session = await requireBoardSession(authDeps, req, res)
    if (session === null) return
    const body = await readBody(req, res, PushDiagnosticSchema)
    if (body === null) return
    console.log('push diag', JSON.stringify({ account: session.accountId.slice(0, 6), ...body }))
    res.writeHead(204)
    res.end()
  })
}

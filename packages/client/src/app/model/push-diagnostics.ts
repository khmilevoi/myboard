import type { HttpLike } from '@shared/http/client'
import type { PushDiagnostic } from '@shared/push/contract'

/**
 * Temporary (2026-12-19): the board reports, once per start, every service worker registration of
 * the origin, which one controls the page, and which holds a push subscription — so a push the
 * push service accepted but the phone never showed can be traced from the server log
 * (`PushDiagnosticSchema`). Endpoints are bearer capabilities: only their tail is sent.
 */
export async function reportPushState(http: HttpLike): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  const detail: NonNullable<PushDiagnostic['detail']> = {
    page: window.location.pathname,
    standalone: window.matchMedia('(display-mode: standalone)').matches,
    permission: 'Notification' in window ? Notification.permission : null,
    controller: navigator.serviceWorker.controller?.scriptURL ?? null,
  }
  const registrations = await navigator.serviceWorker.getRegistrations().catch(() => [])
  detail.registrations = registrations.length
  for (const [index, registration] of registrations.slice(0, 4).entries()) {
    const subscription = await registration.pushManager.getSubscription().catch(() => null)
    const worker = registration.active ?? registration.waiting ?? registration.installing
    detail[`r${index}`] = [
      new URL(registration.scope).pathname,
      worker ? `${worker.state} ${new URL(worker.scriptURL).pathname}` : 'no-worker',
      subscription ? `sub …${subscription.endpoint.slice(-12)}` : 'no-sub',
    ].join(' | ')
  }
  const body: PushDiagnostic = { source: 'page', event: 'state', detail }
  await http.post('/api/push/diagnostics', { json: body }).catch(() => undefined)
}

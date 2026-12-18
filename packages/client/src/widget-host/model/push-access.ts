import { BOARD_PATH } from '@shared/app-paths'
import type { HttpLike } from '@shared/http/client'
import { PushConfigSchema, type PushSubscriptionBody } from '@shared/push/contract'
import * as errore from 'errore'
import type { WidgetPushAccess, WidgetPushStatus } from 'widget-runtime'

/** `GET /api/push/config` failed or answered something else than the contract. */
export class PushConfigRequestError extends errore.createTaggedError({
  name: 'PushConfigRequestError',
  message: 'Push config request failed with $status',
}) {}

/** The browser refused to subscribe (no push service, blocked, an aborted registration). */
export class PushSubscribeError extends errore.createTaggedError({
  name: 'PushSubscribeError',
  message: 'The browser could not subscribe to push',
}) {}

/** The server did not take the device's registration. */
export class PushRegisterError extends errore.createTaggedError({
  name: 'PushRegisterError',
  message: 'Push registration failed with $status',
}) {}

export type PushSubscriptionLike = {
  endpoint: string
  options?: { applicationServerKey: ArrayBuffer | null }
  toJSON(): unknown
  unsubscribe(): Promise<boolean>
}

export type PushManagerLike = {
  getSubscription(): Promise<PushSubscriptionLike | null>
  subscribe(options: {
    userVisibleOnly: boolean
    applicationServerKey: Uint8Array<ArrayBuffer>
  }): Promise<PushSubscriptionLike>
}

/** The browser surface push needs; tests pass a fake, the board `makeBrowserPushEnvironment()`. */
export type PushEnvironment = {
  /** Service worker, Push API and notifications exist here (and an iPhone runs installed). */
  supported(): boolean
  permission(): NotificationPermission
  requestPermission(): Promise<NotificationPermission>
  /** The board's service worker push manager, or `null` when the board has no active worker. */
  pushManager(): Promise<PushManagerLike | null>
}

/** How long a still-installing board worker is waited for before push reports `unsupported`. */
const SERVICE_WORKER_WAIT_MS = 3_000

function isIos(nav: Navigator): boolean {
  return (
    /iPad|iPhone|iPod/.test(nav.userAgent) ||
    // iPadOS reports itself as a Mac; only the touch points give it away.
    (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
  )
}

function isStandalone(): boolean {
  const legacy = (navigator as Navigator & { standalone?: boolean }).standalone === true
  return legacy || window.matchMedia('(display-mode: standalone)').matches
}

export function makeBrowserPushEnvironment({
  workerWaitMs = SERVICE_WORKER_WAIT_MS,
}: { workerWaitMs?: number } = {}): PushEnvironment {
  return {
    supported() {
      if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
      if (!('serviceWorker' in navigator)) return false
      if (!('PushManager' in window) || !('Notification' in window)) return false
      // iOS only delivers Web Push to a board added to the home screen.
      return !isIos(navigator) || isStandalone()
    },
    permission: () => Notification.permission,
    requestPermission: () => Notification.requestPermission(),
    async pushManager() {
      const registration = await activeBoardRegistration(navigator.serviceWorker, workerWaitMs)
      return registration?.pushManager ?? null
    },
  }
}

/**
 * The board's own registration, from any page of the origin. A widget app at `/w/…/` lies outside
 * the board's scope, so `getRegistration()` and `ready` would answer with nothing there (or with the
 * retired worker at `/`, which `getRegistration` matches as a prefix). `subscribe` needs an active
 * worker, so one still installing — the first visit after a release — gets up to `waitMs`.
 */
export async function activeBoardRegistration(
  container: ServiceWorkerContainer,
  waitMs: number,
): Promise<ServiceWorkerRegistration | undefined> {
  const found = await container.getRegistration(BOARD_PATH).catch(() => undefined)
  if (!found || new URL(found.scope).pathname !== BOARD_PATH) return undefined
  if (found.active) return found
  const worker = found.installing ?? found.waiting
  if (!worker) return undefined
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, waitMs)
    worker.addEventListener('statechange', () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return
      clearTimeout(timer)
      resolve()
    })
  })
  return found.active ? found : undefined
}

/** A VAPID public key (base64url) as the bytes `pushManager.subscribe` takes. */
export function vapidKeyBytes(publicKey: string): Uint8Array<ArrayBuffer> {
  const base64 = publicKey.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function sameKey(subscription: PushSubscriptionLike, publicKey: string): boolean {
  const current = subscription.options?.applicationServerKey
  // A browser that does not expose the key gets the benefit of the doubt.
  if (current === null || current === undefined) return true
  const expected = vapidKeyBytes(publicKey)
  const actual = new Uint8Array(current)
  return (
    actual.length === expected.length && actual.every((byte, index) => byte === expected[index])
  )
}

/**
 * This device's Web Push for the signed-in viewer. Every `status()` that finds a live
 * subscription registers it again, so the server always holds it for the current account (a
 * device that switched accounts moves with it).
 */
export function makePushAccess(deps: { http: HttpLike; env: PushEnvironment }): WidgetPushAccess {
  const { http, env } = deps

  async function publicKey(): Promise<PushConfigRequestError | string | null> {
    const response = await http.get('/api/push/config')
    if (response instanceof Error) return new PushConfigRequestError({ status: 0, cause: response })
    const parsed = PushConfigSchema.safeParse(response.body)
    if (response.status !== 200 || !parsed.success) {
      return new PushConfigRequestError({ status: response.status })
    }
    return parsed.data.publicKey
  }

  async function register(
    subscription: PushSubscriptionLike,
  ): Promise<PushRegisterError | undefined> {
    const body = subscription.toJSON() as PushSubscriptionBody
    const response = await http.post('/api/push/subscriptions', { json: body })
    if (response instanceof Error) return new PushRegisterError({ status: 0, cause: response })
    if (response.status !== 204) return new PushRegisterError({ status: response.status })
    return undefined
  }

  /** The current subscription; one made with another server key is dropped as stale. */
  async function currentSubscription(
    manager: PushManagerLike,
    key: string | null,
  ): Promise<PushSubscriptionLike | null> {
    const subscription = await manager.getSubscription().catch(() => null)
    if (subscription === null || key === null || sameKey(subscription, key)) return subscription
    await subscription.unsubscribe().catch(() => false)
    return null
  }

  return {
    async status(): Promise<WidgetPushStatus> {
      if (!env.supported()) return 'unsupported'
      const key = await publicKey()
      if (key === null) return 'unconfigured'
      if (env.permission() === 'denied') return 'denied'
      const manager = await env.pushManager()
      if (manager === null) return 'unsupported'

      // Unknown key (the config request failed): trust what the device holds.
      const subscription = await currentSubscription(manager, key instanceof Error ? null : key)
      if (subscription === null || env.permission() !== 'granted') return 'off'
      const registered = await register(subscription)
      if (registered instanceof Error) console.warn('push registration failed', registered.status)
      return 'on'
    },

    async enable() {
      if (!env.supported()) return 'unsupported'
      const key = await publicKey()
      if (key instanceof Error) return key
      if (key === null) return 'unconfigured'

      const permission =
        env.permission() === 'granted' ? 'granted' : await env.requestPermission().catch(() => null)
      if (permission === 'denied') return 'denied'
      if (permission !== 'granted') return 'off'

      const manager = await env.pushManager()
      if (manager === null) return 'unsupported'
      const subscription =
        (await currentSubscription(manager, key)) ??
        (await manager
          .subscribe({ userVisibleOnly: true, applicationServerKey: vapidKeyBytes(key) })
          .catch((cause: unknown) => new PushSubscribeError({ cause })))
      if (subscription instanceof Error) return subscription

      const registered = await register(subscription)
      if (registered instanceof Error) return registered
      return 'on'
    },

    async disable() {
      if (!env.supported()) return 'unsupported'
      const manager = await env.pushManager()
      if (manager === null) return 'unsupported'
      const subscription = await manager.getSubscription().catch(() => null)
      if (subscription === null) return 'off'

      const { endpoint } = subscription
      const unsubscribed = await subscription
        .unsubscribe()
        .catch((cause: unknown) => new PushSubscribeError({ cause }))
      if (unsubscribed instanceof Error) return unsubscribed

      // The device is off either way: a registration the server keeps answers 410 at the next
      // send and is pruned then.
      const removed = await http.delete('/api/push/subscriptions', { json: { endpoint } })
      if (removed instanceof Error || removed.status !== 204) {
        console.warn('push unregistration failed', removed instanceof Error ? 0 : removed.status)
      }
      return 'off'
    },
  }
}

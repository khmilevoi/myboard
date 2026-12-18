import type { HttpLike } from '@shared/http/client'
import type { WidgetPushAccess } from 'widget-runtime'

/**
 * Until the widget apps (2026-12-18) the board registered its service worker at `/`. The board now
 * lives at `/board/` and registers its worker there (vite.config.ts), but a device keeps the old
 * registration next to the new one, and with it the push subscription it made. That worker lies
 * inside no installed app's scope: Android shows its notifications as Chrome's, with Chrome's
 * «Отписаться» that turns notifications off for the whole site; on a widget page it answers with
 * the precached board shell.
 *
 * Startup retires it: its subscription is dropped on the device and on the server, the
 * registration is unregistered, and a device that had push subscribes again under the board's
 * worker. That last step is remembered in localStorage until it succeeds, because a widget page
 * reloads right after retiring (to get out of the stale worker) and could cut it short.
 */

const RESUBSCRIBE_KEY = 'push.resubscribe-after-root-worker'

type SubscriptionLike = { endpoint: string; unsubscribe(): Promise<boolean> }

export type RegistrationLike = {
  scope: string
  pushManager: { getSubscription(): Promise<SubscriptionLike | null> }
  unregister(): Promise<boolean>
}

export type RootWorkerEnv = {
  registrations(): Promise<readonly RegistrationLike[]>
  permission(): NotificationPermission
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
}

export type RootWorkerRetirement = {
  /** Retires the worker at `/`, once per page; `true` when there was one. */
  retire(): Promise<boolean>
  /** Subscribes again under the board's worker, if a retirement left that to do. */
  restorePush(): Promise<void>
}

export function makeRootWorkerRetirement(deps: {
  env: RootWorkerEnv
  http: HttpLike
  push: Pick<WidgetPushAccess, 'enable'>
}): RootWorkerRetirement {
  const { env, http, push } = deps
  let retiring: Promise<boolean> | undefined

  async function retireOnce(): Promise<boolean> {
    const registrations = await env.registrations().catch(() => [])
    const root = registrations.find((registration) => new URL(registration.scope).pathname === '/')
    if (!root) return false

    const subscription = await root.pushManager.getSubscription().catch(() => null)
    if (subscription) {
      env.storage.setItem(RESUBSCRIBE_KEY, '1')
      await subscription.unsubscribe().catch(() => false)
      // Best effort: a registration the server keeps answers 410 at the next send and is pruned.
      const removed = await http.delete('/api/push/subscriptions', {
        json: { endpoint: subscription.endpoint },
      })
      if (removed instanceof Error || removed.status !== 204) {
        console.warn('root worker: push unregistration failed')
      }
    }
    await root.unregister().catch(() => false)
    return true
  }

  return {
    retire() {
      retiring ??= retireOnce()
      return retiring
    },

    async restorePush() {
      if (env.storage.getItem(RESUBSCRIBE_KEY) === null) return
      if (env.permission() !== 'granted') {
        // Nothing to restore without permission; the owner turns push on again from a widget.
        env.storage.removeItem(RESUBSCRIBE_KEY)
        return
      }
      const status = await push.enable()
      if (status === 'on') env.storage.removeItem(RESUBSCRIBE_KEY)
      else console.warn('root worker: push resubscription failed', status)
    },
  }
}

export function makeBrowserRootWorkerEnv(): RootWorkerEnv {
  return {
    registrations: async () =>
      'serviceWorker' in navigator ? navigator.serviceWorker.getRegistrations() : [],
    permission: () => ('Notification' in window ? Notification.permission : 'default'),
    storage: window.localStorage,
  }
}

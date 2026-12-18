import {
  PushNotificationSchema,
  type PushNotification,
  type PushSubscriptionBody,
} from '@shared/push/contract'
import type { WidgetServerPushApi } from '@shared/widgets/contracts'

import type { ValkeyOps } from '../storage/valkey'
import { isSubscriptionGone, PushNotificationInvalidError, type PushStoreError } from './errors'
import {
  hasPushSubscriptions,
  listPushSubscriptions,
  removePushSubscription,
  removeStoredPushSubscription,
  upsertPushSubscription,
} from './store'
import type { PushTransport } from './transport'

/**
 * What the server pushes with: the VAPID public key devices subscribe with and the transport
 * that delivers. `null` when push is off (no VAPID keys): config answers `publicKey: null` and
 * `notify` delivers to nobody.
 */
export type PushSetup = { publicKey: string; transport: PushTransport } | null

export type PushService = WidgetServerPushApi & {
  publicKey: string | null
  register(options: {
    accountId: string
    subscription: PushSubscriptionBody
    userAgent: string | null
  }): Promise<void | PushStoreError>
  unregister(accountId: string, endpoint: string): Promise<void | PushStoreError>
}

export function makePushService({
  ops,
  now,
  setup,
}: {
  ops: ValkeyOps
  now: () => number
  setup: PushSetup
}): PushService {
  async function notify(
    accountId: string,
    notification: PushNotification,
  ): Promise<Error | { delivered: number }> {
    const parsed = PushNotificationSchema.safeParse(notification)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return new PushNotificationInvalidError({
        issue: `${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.trim(),
        cause: parsed.error,
      })
    }
    if (setup === null) return { delivered: 0 }

    const subscriptions = await listPushSubscriptions(ops, accountId)
    if (subscriptions instanceof Error) return subscriptions

    const payload = JSON.stringify(parsed.data)
    const outcomes = await Promise.all(
      subscriptions.map(async (stored) => {
        const sent = await setup.transport(stored.subscription, payload)
        if (!(sent instanceof Error)) return true
        if (isSubscriptionGone(sent)) {
          const removed = await removeStoredPushSubscription(ops, accountId, stored)
          if (removed instanceof Error) console.error('push prune failed', removed.name)
        } else {
          // Status only: the cause can quote the endpoint, which is a bearer capability.
          console.warn('push delivery failed', sent.statusCode)
        }
        return false
      }),
    )
    return { delivered: outcomes.filter(Boolean).length }
  }

  return {
    publicKey: setup?.publicKey ?? null,
    notify,
    async hasSubscribers(accountId) {
      if (setup === null) return false
      return hasPushSubscriptions(ops, accountId)
    },
    register: ({ accountId, subscription, userAgent }) =>
      upsertPushSubscription(ops, { accountId, subscription, userAgent, now: now() }),
    unregister: (accountId, endpoint) => removePushSubscription(ops, accountId, endpoint),
  }
}

/** Push that reaches nobody: for tests and callers built without a push service. */
export const PUSH_NOWHERE: WidgetServerPushApi = {
  notify: async () => ({ delivered: 0 }),
  hasSubscribers: async () => false,
}

/** The widget/module-facing slice: `notify` and `hasSubscribers` only. */
export function pushApiOf(service: PushService): WidgetServerPushApi {
  return { notify: service.notify, hasSubscribers: service.hasSubscribers }
}

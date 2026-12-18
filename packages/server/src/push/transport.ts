import type { PushSubscriptionBody } from '@shared/push/contract'
import webpush from 'web-push'

import type { PushVapidConfig } from './config'
import { PushDeliveryError } from './errors'

/** How long a push service keeps a reminder for an offline device: a stale reminder is noise. */
export const PUSH_TTL_SECONDS = 60 * 60

/**
 * Sends one encrypted payload to one subscription. Never rejects: a refusal or a network failure
 * comes back as a `PushDeliveryError`. Tests and e2e inject a recording transport instead.
 */
export type PushTransport = (
  subscription: PushSubscriptionBody,
  payload: string,
) => Promise<void | PushDeliveryError>

export function makeWebPushTransport(vapid: PushVapidConfig): PushTransport {
  const options: webpush.RequestOptions = {
    vapidDetails: {
      subject: vapid.subject,
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
    },
    TTL: PUSH_TTL_SECONDS,
    urgency: 'high',
  }
  return async (subscription, payload) => {
    const sent = await webpush
      .sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
        },
        payload,
        options,
      )
      .catch((cause: unknown) => (cause instanceof Error ? cause : new Error(String(cause))))
    if (sent instanceof webpush.WebPushError) {
      return new PushDeliveryError({ statusCode: sent.statusCode, cause: sent })
    }
    if (sent instanceof Error) return new PushDeliveryError({ statusCode: 0, cause: sent })
  }
}

import { safeParse } from '@shared/json'
import type { PushSubscriptionBody } from '@shared/push/contract'

import { PushDeliveryError } from '../errors'
import type { PushTransport } from '../transport'

export type RecordedPush = { endpoint: string; notification: unknown }

export type RecordingPushTransport = {
  transport: PushTransport
  sent(): RecordedPush[]
  clear(): void
  /** Answers every later send to `endpoint` with this push-service status (404/410 = gone). */
  failWith(endpoint: string, statusCode: number): void
}

/**
 * A transport that delivers nowhere and remembers what it was asked to send. Unit tests use it
 * directly; test mode (`ALLOW_TEST_DB_RESET=1`) exposes it as `/api/test/push/sent` for e2e.
 */
export function makeRecordingPushTransport(): RecordingPushTransport {
  let sent: RecordedPush[] = []
  const failures = new Map<string, number>()
  return {
    async transport(subscription: PushSubscriptionBody, payload: string) {
      const statusCode = failures.get(subscription.endpoint)
      if (statusCode !== undefined) return new PushDeliveryError({ statusCode })
      const notification = safeParse(payload)
      sent.push({
        endpoint: subscription.endpoint,
        notification: notification instanceof Error ? payload : notification,
      })
    },
    sent: () => [...sent],
    clear() {
      sent = []
      failures.clear()
    },
    failWith(endpoint, statusCode) {
      failures.set(endpoint, statusCode)
    },
  }
}

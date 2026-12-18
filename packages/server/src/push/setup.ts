import webpush from 'web-push'

import { loadPushConfig } from './config'
import type { PushSetup } from './service'
import {
  makeRecordingPushTransport,
  type RecordingPushTransport,
} from './testing/recording-transport'
import { makeWebPushTransport } from './transport'

/**
 * Production push from `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`. Missing or
 * malformed keys never stop the server: push is off and the reason is logged once.
 */
export function makePushSetupFromEnv(env: NodeJS.ProcessEnv): PushSetup {
  const vapid = loadPushConfig(env)
  if (vapid instanceof Error) {
    console.warn(vapid.message)
    return null
  }
  if (vapid === null) {
    console.log('web push disabled: VAPID keys are not configured')
    return null
  }
  return { publicKey: vapid.publicKey, transport: makeWebPushTransport(vapid) }
}

/**
 * Test mode (`ALLOW_TEST_DB_RESET=1`): nothing leaves the machine. Devices still get a usable
 * public key (the configured one, or a throwaway pair) so the board shows push as available, and
 * every send is recorded for `/api/test/push/sent`.
 */
export function makeTestPushSetup(env: NodeJS.ProcessEnv): {
  setup: NonNullable<PushSetup>
  outbox: RecordingPushTransport
} {
  const vapid = loadPushConfig(env)
  const publicKey =
    vapid !== null && !(vapid instanceof Error)
      ? vapid.publicKey
      : webpush.generateVAPIDKeys().publicKey
  const outbox = makeRecordingPushTransport()
  return { setup: { publicKey, transport: outbox.transport }, outbox }
}

import type { ServerResponse } from 'node:http'

import type { HardwareBoardEvent } from '@shared/hardware/board-api'

import { sendJson } from '../http/json-route'
import type { ValkeyOps } from '../storage/valkey'
import type { GatewayConnections } from './connections'
import { HardwareError, type HardwarePublishError } from './errors'

export type HardwareDeps = {
  ops: ValkeyOps
  now: () => number
  connections: GatewayConnections
  /**
   * `publishChange(ops, HARDWARE_EVENTS_KEY, event)`: reaches every board subscriber. Never
   * rejects: a pub/sub failure comes back as a value.
   */
  publish(event: HardwareBoardEvent): Promise<void | HardwarePublishError>
}

/** Logs a failure the request still succeeds past (a missed board refresh); name only. */
export function logHardwareFailure(context: string, error: Error): void {
  console.error(`hardware ${context} failed`, error.name)
}

/**
 * Sends `{ error: { code, message } }`. Anything that is not a `HardwareError` is an internal
 * failure: it is answered as a generic 500 and only its name is logged, never its message (store
 * errors can quote record contents).
 */
export function sendHardwareError(res: ServerResponse, error: Error): void {
  const known = error instanceof HardwareError ? error : new HardwareError()
  if (known.status >= 500) console.error('hardware request failed', error.name)
  sendJson(res, known.status, { error: { code: known.code, message: known.publicMessage } })
}

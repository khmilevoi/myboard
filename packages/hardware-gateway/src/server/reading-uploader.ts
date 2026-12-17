import {
  ACKED_READING_STATUSES,
  type GatewayReading,
  type GatewayReadingsResponse,
} from '@shared/hardware/gateway-protocol'

import { GatewayRevokedError, ServerResponseError } from '../errors'
import type { Logger } from '../log'
import { makeBackoff, sleep, type Backoff } from '../time'
import type { ReadingBuffer } from './reading-buffer'
import type { ServerClient } from './server-client'

const UPLOAD_BATCH_MAX = 100

/** `stop` resolves once an in-flight drain has finished touching the buffer. */
export type ReadingUploader = { kick(): void; stop(): Promise<void> }

export function makeReadingUploader(deps: {
  buffer: ReadingBuffer
  client: ServerClient
  log: Logger
  backoff?: Backoff
  onRevoked: (e: GatewayRevokedError) => void
}): ReadingUploader {
  const { buffer, client, log } = deps
  const backoff = deps.backoff ?? makeBackoff()
  const stopper = new AbortController()
  let running = false
  let draining: Promise<void> = Promise.resolve()

  const isClientError = (e: Error) => e instanceof ServerResponseError && e.status < 500

  // Acks what the server acknowledged; returns how many readings left the buffer.
  const applyResults = async (response: GatewayReadingsResponse) => {
    const counts: Record<string, number> = {}
    const acked: string[] = []
    for (const { ref, status } of response.results) {
      counts[status] = (counts[status] ?? 0) + 1
      if (ACKED_READING_STATUSES.includes(status)) acked.push(ref)
    }
    for (const [status, count] of Object.entries(counts)) {
      const data = { status, count }
      if (status === 'unbound' || status === 'rejected') log.warn('readings not stored', data)
      else log.info('readings uploaded', data)
    }
    if (acked.length === 0) return 0
    const result = await buffer.ack(acked)
    if (result instanceof Error)
      log.error('failed to persist reading ack', { error: result.message })
    return acked.length
  }

  const revoke = (e: GatewayRevokedError) => {
    stopper.abort()
    deps.onRevoked(e)
  }

  // A 4xx on a batch means at least one reading is poison: send them one by one so the good ones
  // still go through. Returns 'revoked' to stop, 'progress' when anything was resolved.
  const isolate = async (batch: GatewayReading[]): Promise<'revoked' | 'progress' | 'stuck'> => {
    let progress = false
    for (const one of batch) {
      if (stopper.signal.aborted) return 'revoked'
      const result = await client.postReadings([one])
      if (stopper.signal.aborted) return 'revoked'
      if (result instanceof GatewayRevokedError) {
        revoke(result)
        return 'revoked'
      }
      if (result instanceof Error && isClientError(result)) {
        log.error('reading rejected by the server, quarantined', { ref: one.ref })
        const q = await buffer.quarantine([one])
        if (q instanceof Error) log.error('failed to quarantine reading', { error: q.message })
        progress = true
        continue
      }
      if (result instanceof Error) return progress ? 'progress' : 'stuck'
      if ((await applyResults(result)) > 0) progress = true
    }
    return progress ? 'progress' : 'stuck'
  }

  const backoffSleep = async (reason: string) => {
    const delay = backoff.next()
    log.warn('reading upload will retry', { reason, retryInMs: delay })
    await sleep(delay, stopper.signal)
  }

  const drain = async () => {
    try {
      while (!stopper.signal.aborted) {
        const batch = buffer.pending(UPLOAD_BATCH_MAX)
        if (batch.length === 0) return
        const result = await client.postReadings(batch)
        if (stopper.signal.aborted) return

        if (result instanceof GatewayRevokedError) {
          revoke(result)
          return
        }
        if (result instanceof Error && isClientError(result)) {
          const outcome = await isolate(batch)
          if (outcome === 'revoked') return
          if (outcome === 'progress') backoff.reset()
          else await backoffSleep(result.message)
          continue
        }
        if (result instanceof Error) {
          await backoffSleep(result.message)
          continue
        }
        if ((await applyResults(result)) === 0) {
          await backoffSleep('no readings acknowledged')
          continue
        }
        backoff.reset()
      }
    } finally {
      // Cleared synchronously with the final check so a kick() can never be lost in between.
      running = false
    }
  }

  return {
    kick() {
      if (running || stopper.signal.aborted) return
      running = true
      draining = drain()
    },
    async stop() {
      stopper.abort()
      await draining
    },
  }
}

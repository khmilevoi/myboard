import { GatewayEventSchema, type GatewayEvent } from '@shared/hardware/gateway-protocol'

import { GatewayRevokedError, ServerResponseError } from '../errors'
import type { Logger } from '../log'
import { makeBackoff, sleep, type Backoff } from '../time'
import type { ServerClient } from './server-client'

export const EVENT_BATCH_MAX = 50
export const EVENT_QUEUE_MAX = 1000
const TEXT_MAX = 64

const clip = (text: string) => text.slice(0, TEXT_MAX)

// Names and reasons come from BLE advertisements and error messages: one over-long value would
// make the server reject (422) a whole batch, so they are cut before the schema check.
export function sanitizeEvent(event: GatewayEvent): GatewayEvent | null {
  const clipped: GatewayEvent = (() => {
    if (event.type === 'scan.result')
      return { ...event, name: clip(event.name), model: clip(event.model) }
    if (event.type === 'pairing.progress')
      return event.reason === undefined ? event : { ...event, reason: clip(event.reason) }
    if (event.type === 'command.failed') return { ...event, reason: clip(event.reason) }
    if (event.type === 'bonded')
      return { ...event, hardware: event.hardware.map((h) => ({ ...h, model: clip(h.model) })) }
    return event
  })()
  const parsed = GatewayEventSchema.safeParse(clipped)
  return parsed.success ? parsed.data : null
}

export type EventOutbox = {
  send(event: GatewayEvent): void
  flush(): Promise<void>
  stop(): void
}

type Entry = { event: GatewayEvent }

export function makeEventOutbox(deps: {
  client: ServerClient
  log: Logger
  backoff?: Backoff
  onRevoked: (e: GatewayRevokedError) => void
}): EventOutbox {
  const { client, log } = deps
  const backoff = deps.backoff ?? makeBackoff()
  const stopper = new AbortController()
  let queue: Entry[] = []
  let flushing: Promise<void> | null = null

  const drain = async () => {
    while (queue.length > 0 && !stopper.signal.aborted) {
      const batch = queue.slice(0, EVENT_BATCH_MAX)
      const result = await client.postEvents(batch.map((e) => e.event))
      if (stopper.signal.aborted) return

      // The queue may have dropped its oldest entries while the post was in flight.
      const removeBatch = () => {
        const gone = new Set(batch)
        queue = queue.filter((e) => !gone.has(e))
      }

      if (result === undefined) {
        removeBatch()
        backoff.reset()
        continue
      }
      if (result instanceof GatewayRevokedError) {
        stopper.abort()
        deps.onRevoked(result)
        return
      }
      if (result instanceof ServerResponseError && result.status < 500) {
        // The batch is all-or-nothing on the server: it can never pass, so retrying only blocks
        // every event behind it.
        log.error('events batch rejected by the server, dropped', {
          status: result.status,
          types: batch.map((e) => e.event.type),
        })
        removeBatch()
        continue
      }
      const delay = backoff.next()
      log.warn('events upload failed, will retry', { error: result.message, retryInMs: delay })
      await sleep(delay, stopper.signal)
    }
  }

  const flush = () => {
    if (stopper.signal.aborted) return Promise.resolve()
    if (flushing !== null) return flushing
    const run = drain().finally(() => {
      flushing = null
    })
    flushing = run
    return run
  }

  return {
    send(event) {
      if (stopper.signal.aborted) return
      const clean = sanitizeEvent(event)
      if (clean === null) {
        log.error('event failed validation, dropped', { type: event.type })
        return
      }
      queue.push({ event: clean })
      if (queue.length > EVENT_QUEUE_MAX) {
        const dropped = queue.length - EVENT_QUEUE_MAX
        queue = queue.slice(dropped)
        log.warn('event queue full, dropped the oldest', { dropped })
      }
      queueMicrotask(() => void flush())
    },
    flush,
    stop() {
      stopper.abort()
    },
  }
}

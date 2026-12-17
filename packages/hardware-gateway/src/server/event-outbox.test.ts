import type { GatewayEvent } from '@shared/hardware/gateway-protocol'
import { describe, expect, it } from 'vitest'

import { GatewayRevokedError, ServerResponseError, ServerUnreachableError } from '../errors'
import { makeRecordingLogger } from '../testing/recording-logger'
import { EVENT_QUEUE_MAX, makeEventOutbox, sanitizeEvent } from './event-outbox'
import type { ServerClient } from './server-client'

type PostResult = void | GatewayRevokedError | ServerUnreachableError | ServerResponseError

function harness(responses: PostResult[] = []) {
  const posts: GatewayEvent[][] = []
  const revoked: GatewayRevokedError[] = []
  const log = makeRecordingLogger()
  let delays = 0
  const client = {
    postEvents: async (events: GatewayEvent[]) => {
      posts.push(events)
      return responses.shift()
    },
  } as unknown as ServerClient
  const outbox = makeEventOutbox({
    client,
    log,
    backoff: {
      next: () => {
        delays += 1
        return 1
      },
      reset: () => undefined,
    },
    onRevoked: (e) => revoked.push(e),
  })
  return { posts, revoked, log, outbox, delays: () => delays }
}

const battery = (percent: number): GatewayEvent => ({ type: 'battery', hardwareId: 'h', percent })

describe('sanitizeEvent', () => {
  it('truncates a 100-char advertisement name to 64', () => {
    const e = sanitizeEvent({
      type: 'scan.result',
      address: 'AA:BB:CC:DD:EE:FF',
      name: 'n'.repeat(100),
      rssi: -50,
      model: 'beurer-bf950',
    })
    expect(e?.type === 'scan.result' && e.name.length).toBe(64)
  })

  it('truncates command.failed reason to 64', () => {
    const e = sanitizeEvent({ type: 'command.failed', commandId: 'c', reason: 'r'.repeat(100) })
    expect(e?.type === 'command.failed' && e.reason.length).toBe(64)
  })

  it('drops an event that still fails the schema', () => {
    expect(sanitizeEvent(battery(150))).toBeNull()
  })
})

describe('event outbox', () => {
  it('batches 120 queued events as 50, 50, 20 in order', async () => {
    const h = harness()
    for (let i = 0; i < 120; i++) h.outbox.send(battery(i % 100))
    await h.outbox.flush()
    expect(h.posts.map((p) => p.length)).toEqual([50, 50, 20])
    expect(h.posts.flat().map((e) => (e as { percent: number }).percent)).toEqual(
      Array.from({ length: 120 }, (_, i) => i % 100),
    )
  })

  it('retries a batch after a 503 with backoff and keeps order', async () => {
    const h = harness([new ServerResponseError({ status: 503 }), new ServerUnreachableError()])
    h.outbox.send(battery(1))
    h.outbox.send(battery(2))
    await h.outbox.flush()
    expect(h.posts).toHaveLength(3)
    expect(h.posts[2]).toEqual([battery(1), battery(2)])
    expect(h.delays()).toBe(2)
  })

  it('drops a batch the server answers 422 and sends the next', async () => {
    const h = harness([new ServerResponseError({ status: 422 })])
    h.outbox.send(battery(1))
    await h.outbox.flush()
    h.outbox.send(battery(2))
    await h.outbox.flush()
    expect(h.posts).toEqual([[battery(1)], [battery(2)]])
    expect(h.log.lines.some((l) => l.level === 'error')).toBe(true)
  })

  it('drops the oldest past 1000 queued', async () => {
    const h = harness()
    for (let i = 0; i < EVENT_QUEUE_MAX + 5; i++)
      h.outbox.send({ type: 'scaleUser.attached', commandId: String(i) })
    await h.outbox.flush()
    const sent = h.posts.flat() as { commandId: string }[]
    expect(sent).toHaveLength(EVENT_QUEUE_MAX)
    expect(sent[0]?.commandId).toBe('5')
    expect(h.log.lines.some((l) => l.level === 'warn')).toBe(true)
  })

  it('calls onRevoked on 401 and sends nothing more', async () => {
    const h = harness([new GatewayRevokedError()])
    h.outbox.send(battery(1))
    await h.outbox.flush()
    h.outbox.send(battery(2))
    await h.outbox.flush()
    expect(h.revoked).toHaveLength(1)
    expect(h.posts).toHaveLength(1)
  })

  it('stop aborts a backoff sleep and flushes nothing after', async () => {
    const posts: number[] = []
    const outbox = makeEventOutbox({
      client: {
        postEvents: async () => {
          posts.push(1)
          return new ServerUnreachableError()
        },
      } as unknown as ServerClient,
      log: makeRecordingLogger(),
      backoff: { next: () => 60_000, reset: () => undefined },
      onRevoked: () => undefined,
    })
    outbox.send(battery(1))
    const pending = outbox.flush()
    await new Promise((r) => setTimeout(r, 10))
    outbox.stop()
    await pending
    outbox.send(battery(2))
    await outbox.flush()
    expect(posts).toHaveLength(1)
  })
})

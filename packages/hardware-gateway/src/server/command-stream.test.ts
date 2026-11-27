import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GatewayRevokedError, ServerUnreachableError } from '../errors'
import { makeRecordingLogger } from '../testing/recording-logger'
import { makeBackoff } from '../time'
import { STREAM_IDLE_MS, runCommandStream } from './command-stream'
import type { ServerClient } from './server-client'

type Conn = { push(text: string): void; end(): void; signal: AbortSignal }

function setup(failures: Error[] = []) {
  const conns: Conn[] = []
  const opens: number[] = []
  const queue: unknown[] = [...failures]
  const enc = new TextEncoder()
  const client = {
    async openStream(signal: AbortSignal) {
      opens.push(Date.now())
      const next = queue.shift()
      if (next instanceof Error) return next
      let controller!: ReadableStreamDefaultController<Uint8Array>
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c
        },
      })
      conns.push({
        push: (t) => controller.enqueue(enc.encode(t)),
        end: () => controller.close(),
        signal,
      })
      return body
    },
  } as unknown as ServerClient
  const ac = new AbortController()
  const ready: string[] = []
  const commands: unknown[] = []
  const invalid: (string | null)[] = []
  const log = makeRecordingLogger()
  const promise = runCommandStream({
    client,
    log,
    signal: ac.signal,
    backoff: makeBackoff({ jitter: 0 }),
    onReady: (r) => ready.push(r.gatewayId),
    onCommand: (c) => commands.push(c),
    onInvalidCommand: (id) => invalid.push(id),
  })
  return { conns, opens, queue, ac, ready, commands, invalid, promise }
}

const READY = 'event: ready\ndata: {"gatewayId":"g1"}\n\n'
const cmd = (id: string) => `event: command\ndata: {"id":"${id}","type":"scan.stop"}\n\n`

describe('command stream', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('delivers ready then commands in order', async () => {
    const t = setup()
    await vi.advanceTimersByTimeAsync(0)
    t.conns[0]!.push(READY + cmd('a') + ': ping\n\n' + cmd('b'))
    await vi.advanceTimersByTimeAsync(0)
    expect(t.ready).toEqual(['g1'])
    expect(t.commands).toEqual([
      { id: 'a', type: 'scan.stop' },
      { id: 'b', type: 'scan.stop' },
    ])
    t.ac.abort()
    await t.promise
  })

  it('reconnects after the body ends, waiting the backoff delay', async () => {
    const t = setup()
    await vi.advanceTimersByTimeAsync(0)
    t.conns[0]!.push(READY)
    t.conns[0]!.end()
    await vi.advanceTimersByTimeAsync(999)
    expect(t.conns).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.conns).toHaveLength(2)
    t.ac.abort()
    await t.promise
  })

  it('resets backoff after ready', async () => {
    const t = setup()
    await vi.advanceTimersByTimeAsync(0)
    for (const delay of [1000, 2000, 4000]) {
      const n = t.conns.length
      t.conns.at(-1)!.end()
      await vi.advanceTimersByTimeAsync(delay - 1)
      expect(t.conns).toHaveLength(n)
      await vi.advanceTimersByTimeAsync(1)
      expect(t.conns).toHaveLength(n + 1)
    }
    t.conns.at(-1)!.push(READY)
    await vi.advanceTimersByTimeAsync(0)
    const n = t.conns.length
    t.conns.at(-1)!.end()
    await vi.advanceTimersByTimeAsync(999)
    expect(t.conns).toHaveLength(n)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.conns).toHaveLength(n + 1)
    t.ac.abort()
    await t.promise
  })

  it('returns GatewayRevokedError on 401 without reconnecting', async () => {
    const ac = new AbortController()
    let opens = 0
    const client = {
      async openStream() {
        opens += 1
        return new GatewayRevokedError()
      },
    } as unknown as ServerClient
    const res = await runCommandStream({
      client,
      log: makeRecordingLogger(),
      signal: ac.signal,
      onReady: () => {},
      onCommand: () => {},
      onInvalidCommand: () => {},
    })
    expect(res).toBeInstanceOf(GatewayRevokedError)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(opens).toBe(1)
  })

  it('retries after an open failure', async () => {
    const t = setup([new ServerUnreachableError({})])
    await vi.advanceTimersByTimeAsync(0)
    expect(t.opens).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.opens).toHaveLength(2)
    t.ac.abort()
    await t.promise
  })

  it('reconnects after 60s of silence and a ping postpones it', async () => {
    const t = setup()
    await vi.advanceTimersByTimeAsync(0)
    t.conns[0]!.push(READY)
    await vi.advanceTimersByTimeAsync(50_000)
    t.conns[0]!.push(': ping\n\n')
    await vi.advanceTimersByTimeAsync(50_000)
    expect(t.conns).toHaveLength(1)
    expect(t.conns[0]!.signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(STREAM_IDLE_MS - 50_000)
    expect(t.conns[0]!.signal.aborted).toBe(true)
    expect(t.conns).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.conns).toHaveLength(2)
    t.ac.abort()
    await t.promise
  })

  it('reports an invalid command with its id', async () => {
    const t = setup()
    await vi.advanceTimersByTimeAsync(0)
    t.conns[0]!.push(READY + 'event: command\ndata: {"id":"c1","type":"nope"}\n\n')
    t.conns[0]!.push('event: command\ndata: not json\n\n')
    await vi.advanceTimersByTimeAsync(0)
    expect(t.invalid).toEqual(['c1', null])
    expect(t.commands).toEqual([])
    t.ac.abort()
    await t.promise
  })

  it('reconnects when the first frame is not ready', async () => {
    const t = setup()
    await vi.advanceTimersByTimeAsync(0)
    t.conns[0]!.push(cmd('a'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.commands).toEqual([])
    expect(t.conns).toHaveLength(2)
    t.ac.abort()
    await t.promise
  })

  it('stops when the signal aborts', async () => {
    const t = setup()
    await vi.advanceTimersByTimeAsync(0)
    t.conns[0]!.push(READY)
    await vi.advanceTimersByTimeAsync(0)
    t.ac.abort()
    expect(await t.promise).toBeUndefined()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(t.conns).toHaveLength(1)
  })
})

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type {
  GatewayReading,
  GatewayReadingsResponse,
  ReadingStatus,
} from '@shared/hardware/gateway-protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { GatewayRevokedError, ServerResponseError, ServerUnreachableError } from '../errors'
import { makeRecordingLogger } from '../testing/recording-logger'
import { makeReadingBuffer, type ReadingBuffer } from './reading-buffer'
import { makeReadingUploader } from './reading-uploader'
import type { ServerClient } from './server-client'

let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'reading-uploader-'))
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

const reading = (n: number): GatewayReading => ({
  ref: `ref-${n}`,
  hardwareId: 'h1',
  scaleUserIndex: 1,
  takenAt: n,
  metrics: { weight: { value: 70 + n, unit: 'kg' } },
})

type PostResult =
  | GatewayReadingsResponse
  | GatewayRevokedError
  | ServerUnreachableError
  | ServerResponseError

async function setup(respond: (readings: GatewayReading[], call: number) => PostResult) {
  const buffer = await makeReadingBuffer(dir, makeRecordingLogger())
  if (buffer instanceof Error) throw buffer
  const posts: GatewayReading[][] = []
  const revoked: GatewayRevokedError[] = []
  const log = makeRecordingLogger()
  let delays = 0
  const client = {
    postReadings: async (readings: GatewayReading[]) => {
      posts.push(readings)
      return respond(readings, posts.length)
    },
  } as unknown as ServerClient
  const uploader = makeReadingUploader({
    buffer,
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
  return { buffer, posts, revoked, log, uploader, delays: () => delays }
}

const allWith = (readings: GatewayReading[], status: ReadingStatus): GatewayReadingsResponse => ({
  results: readings.map((r) => ({ ref: r.ref, status })),
})

async function settle(buffer: ReadingBuffer, until: (b: ReadingBuffer) => boolean) {
  for (let i = 0; i < 200 && !until(buffer); i++) await new Promise((r) => setTimeout(r, 5))
}

describe('reading uploader', () => {
  it('acks stored, duplicate, unbound, rejected and keeps failed', async () => {
    const statuses: ReadingStatus[] = ['stored', 'duplicate', 'unbound', 'rejected', 'failed']
    const h = await setup((readings, call) =>
      call === 1
        ? { results: readings.map((r, i) => ({ ref: r.ref, status: statuses[i] ?? 'stored' })) }
        : allWith(readings, 'failed'),
    )
    await h.buffer.add([1, 2, 3, 4, 5].map(reading))
    h.uploader.kick()
    await settle(h.buffer, () => h.posts.length >= 2)
    h.uploader.stop()
    expect(h.posts[0]).toHaveLength(5)
    expect(h.buffer.pending(10).map((r) => r.ref)).toEqual(['ref-5'])
    expect(
      h.log.lines.some((l) => l.level === 'warn' && /unbound|rejected/.test(JSON.stringify(l))),
    ).toBe(true)
  })

  it('retries after ServerUnreachableError with backoff and nothing is lost', async () => {
    const h = await setup((readings, call) =>
      call <= 2 ? new ServerUnreachableError() : allWith(readings, 'stored'),
    )
    await h.buffer.add([reading(1), reading(2)])
    h.uploader.kick()
    await settle(h.buffer, (b) => b.size() === 0)
    expect(h.buffer.size()).toBe(0)
    expect(h.posts).toHaveLength(3)
    expect(h.delays()).toBe(2)
  })

  it('isolates a 422 batch: good readings stored, the bad one quarantined', async () => {
    const h = await setup((readings) =>
      readings.length > 1 || readings[0]?.ref === 'ref-2'
        ? new ServerResponseError({ status: 422 })
        : allWith(readings, 'stored'),
    )
    await h.buffer.add([reading(1), reading(2), reading(3)])
    h.uploader.kick()
    await settle(h.buffer, (b) => b.size() === 0)
    expect(h.buffer.size()).toBe(0)
    const rejected = JSON.parse(await fs.readFile(path.join(dir, 'readings.rejected.json'), 'utf8'))
    expect(rejected.readings.map((r: GatewayReading) => r.ref)).toEqual(['ref-2'])
  })

  it('stops and calls onRevoked on 401, buffer untouched', async () => {
    const h = await setup(() => new GatewayRevokedError())
    await h.buffer.add([reading(1)])
    h.uploader.kick()
    await settle(h.buffer, () => h.revoked.length > 0)
    h.uploader.kick()
    await new Promise((r) => setTimeout(r, 20))
    expect(h.revoked).toHaveLength(1)
    expect(h.posts).toHaveLength(1)
    expect(h.buffer.size()).toBe(1)
  })

  it('posts at most 100 per request', async () => {
    const h = await setup((readings) => allWith(readings, 'stored'))
    await h.buffer.add(Array.from({ length: 250 }, (_, i) => reading(i)))
    h.uploader.kick()
    await settle(h.buffer, (b) => b.size() === 0)
    expect(h.posts.map((p) => p.length)).toEqual([100, 100, 50])
  })

  it('stop aborts the backoff sleep and nothing more is posted', async () => {
    const buffer = await makeReadingBuffer(dir, makeRecordingLogger())
    if (buffer instanceof Error) throw buffer
    await buffer.add([reading(1)])
    let posts = 0
    const uploader = makeReadingUploader({
      buffer,
      client: {
        postReadings: async () => {
          posts += 1
          return new ServerUnreachableError()
        },
      } as unknown as ServerClient,
      log: makeRecordingLogger(),
      backoff: { next: () => 60_000, reset: () => undefined },
      onRevoked: () => undefined,
    })
    uploader.kick()
    await new Promise((r) => setTimeout(r, 20))
    uploader.stop()
    uploader.kick()
    await new Promise((r) => setTimeout(r, 20))
    expect(posts).toBe(1)
  })

  it('stop resolves only after an in-flight ack has finished writing the buffer', async () => {
    const real = await makeReadingBuffer(dir, makeRecordingLogger())
    if (real instanceof Error) throw real
    await real.add([reading(1)])
    let releaseAck = () => {}
    const ackGate = new Promise<void>((resolve) => {
      releaseAck = resolve
    })
    let ackStarted = false
    let ackDone = false
    const buffer: ReadingBuffer = {
      ...real,
      pending: (n) => real.pending(n),
      ack: async (refs) => {
        ackStarted = true
        await ackGate
        const result = await real.ack(refs)
        ackDone = true
        return result
      },
    }
    const client = {
      postReadings: async (readings: GatewayReading[]) => allWith(readings, 'stored'),
    } as unknown as ServerClient
    const uploader = makeReadingUploader({
      buffer,
      client,
      log: makeRecordingLogger(),
      onRevoked: () => undefined,
    })
    uploader.kick()
    await expect.poll(() => ackStarted).toBe(true)
    let stopped = false
    const stopping = uploader.stop().then(() => {
      stopped = true
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(stopped).toBe(false)
    releaseAck()
    await stopping
    expect(ackDone).toBe(true)
  })
})

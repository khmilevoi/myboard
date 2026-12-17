import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { GatewayReading } from '@shared/hardware/gateway-protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { StateFileError } from '../errors'
import { makeRecordingLogger } from '../testing/recording-logger'
import {
  READING_BUFFER_MAX,
  makeReadingBuffer,
  makeReadingRef,
  toGatewayReading,
  type ReadingBuffer,
} from './reading-buffer'

let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'reading-buffer-'))
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

export const reading = (n: number): GatewayReading => ({
  ref: `ref-${n}`,
  hardwareId: 'h1',
  scaleUserIndex: 1,
  takenAt: n,
  metrics: { weight: { value: 70 + n, unit: 'kg' } },
})

async function open(): Promise<ReadingBuffer> {
  const buffer = await makeReadingBuffer(dir, makeRecordingLogger())
  if (buffer instanceof StateFileError) throw buffer
  return buffer
}

describe('makeReadingRef', () => {
  it('same hardware, index and time give the same ref', () => {
    expect(makeReadingRef('h', 1, 1000)).toBe(makeReadingRef('h', 1, 1000))
    expect(makeReadingRef('h', 1, 1000)).not.toBe(makeReadingRef('h', 2, 1000))
    expect(makeReadingRef('h', 1, 1000)).not.toBe(makeReadingRef('h', 1, 1001))
  })

  it('ref is at most 100 chars', () => {
    const ref = makeReadingRef('h'.repeat(500), 1, 1000)
    expect(ref.length).toBeGreaterThan(0)
    expect(ref.length).toBeLessThanOrEqual(100)
  })
})

describe('toGatewayReading', () => {
  it('keeps weight with unit kg', () => {
    const r = toGatewayReading(
      'h',
      1,
      { takenAt: 1000, metrics: { weight: 72.5 } },
      makeRecordingLogger(),
    )
    expect(r?.metrics).toEqual({ weight: { value: 72.5, unit: 'kg' } })
    expect(r?.ref).toBe(makeReadingRef('h', 1, 1000))
    expect(r?.takenAt).toBe(1000)
  })

  it('drops an unknown kind (visceral-fat) and NaN but keeps the rest', () => {
    const log = makeRecordingLogger()
    const r = toGatewayReading(
      'h',
      1,
      { takenAt: 1000, metrics: { weight: 72.5, 'visceral-fat': 9, 'body-fat': Number.NaN } },
      log,
    )
    expect(Object.keys(r?.metrics ?? {})).toEqual(['weight'])
    expect(log.lines.some((l) => l.level === 'warn')).toBe(true)
  })

  it('returns null when no metric survives', () => {
    const log = makeRecordingLogger()
    expect(
      toGatewayReading('h', 1, { takenAt: 1000, metrics: { 'visceral-fat': 9 } }, log),
    ).toBeNull()
    expect(log.lines.some((l) => l.level === 'warn')).toBe(true)
  })

  it('returns null for a negative or non-finite takenAt', () => {
    const log = makeRecordingLogger()
    expect(toGatewayReading('h', 1, { takenAt: -5, metrics: { weight: 70 } }, log)).toBeNull()
    expect(
      toGatewayReading('h', 1, { takenAt: Number.NaN, metrics: { weight: 70 } }, log),
    ).toBeNull()
  })
})

describe('reading buffer', () => {
  it('persists across a new buffer instance on the same dir', async () => {
    const a = await open()
    await a.add([reading(1), reading(2)])
    const b = await open()
    expect(b.pending(10)).toEqual([reading(1), reading(2)])
  })

  it('dedupes by ref', async () => {
    const buffer = await open()
    await buffer.add([reading(1)])
    await buffer.add([reading(1), reading(2)])
    expect(buffer.size()).toBe(2)
  })

  it('ack removes only the given refs', async () => {
    const buffer = await open()
    await buffer.add([reading(1), reading(2), reading(3)])
    await buffer.ack(['ref-2'])
    expect(buffer.pending(10).map((r) => r.ref)).toEqual(['ref-1', 'ref-3'])
    expect((await open()).size()).toBe(2)
  })

  it('pending honours the limit, oldest first', async () => {
    const buffer = await open()
    await buffer.add([reading(1), reading(2), reading(3)])
    expect(buffer.pending(2).map((r) => r.ref)).toEqual(['ref-1', 'ref-2'])
  })

  it('a corrupt readings.json is quarantined and the buffer starts empty', async () => {
    await fs.writeFile(path.join(dir, 'readings.json'), '{not json')
    const log = makeRecordingLogger()
    const buffer = await makeReadingBuffer(dir, log)
    if (buffer instanceof Error) throw buffer
    expect(buffer.size()).toBe(0)
    const files = await fs.readdir(dir)
    expect(files.some((f) => f.startsWith('readings.json.corrupt-'))).toBe(true)
    expect(log.lines.some((l) => l.level === 'warn')).toBe(true)
  })

  it('drops the oldest past 5000', async () => {
    const buffer = await open()
    await buffer.add(Array.from({ length: READING_BUFFER_MAX + 3 }, (_, i) => reading(i)))
    expect(buffer.size()).toBe(READING_BUFFER_MAX)
    expect(buffer.pending(1)[0]?.ref).toBe('ref-3')
  })

  it('quarantine moves readings to readings.rejected.json', async () => {
    const buffer = await open()
    await buffer.add([reading(1), reading(2)])
    await buffer.quarantine([reading(1)])
    expect(buffer.pending(10).map((r) => r.ref)).toEqual(['ref-2'])
    const rejected = JSON.parse(await fs.readFile(path.join(dir, 'readings.rejected.json'), 'utf8'))
    expect(rejected.readings.map((r: GatewayReading) => r.ref)).toEqual(['ref-1'])
  })
})

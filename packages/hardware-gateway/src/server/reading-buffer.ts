import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { METRIC_KINDS, METRIC_UNITS, type MetricKind } from '@modules/health/domain/metrics'
import { GatewayReadingSchema, type GatewayReading } from '@shared/hardware/gateway-protocol'
import type { ScaleUserIndex } from '@shared/hardware/spike-assumptions'
import { z } from 'zod'

import type { StateFileError } from '../errors'
import type { Logger } from '../log'
import { readJsonFile, writeJsonFile } from '../state/json-file'

export const READING_BUFFER_MAX = 5000

export type DriverMeasurement = { takenAt: number; metrics: Partial<Record<string, number>> }

// Deterministic, so a measurement read twice (ack lost, scale kept the record) is `duplicate`.
export function makeReadingRef(hardwareId: string, index: ScaleUserIndex, takenAt: number): string {
  return createHash('sha256')
    .update(`${hardwareId}\n${index}\n${takenAt}`)
    .digest('hex')
    .slice(0, 40)
}

const isMetricKind = (key: string): key is MetricKind =>
  (METRIC_KINDS as readonly string[]).includes(key)

export function toGatewayReading(
  hardwareId: string,
  index: ScaleUserIndex,
  m: DriverMeasurement,
  log: Logger,
): GatewayReading | null {
  const takenAt = Math.round(m.takenAt)
  if (!Number.isFinite(takenAt) || takenAt < 0) {
    log.warn('measurement dropped: invalid takenAt', { hardwareId, index })
    return null
  }
  const metrics: GatewayReading['metrics'] = {}
  const dropped: string[] = []
  for (const [key, value] of Object.entries(m.metrics)) {
    if (!isMetricKind(key) || typeof value !== 'number' || !Number.isFinite(value)) {
      dropped.push(key)
      continue
    }
    metrics[key] = { value, unit: METRIC_UNITS[key] }
  }
  if (dropped.length > 0) log.warn('metrics dropped from measurement', { hardwareId, dropped })
  if (Object.keys(metrics).length === 0) {
    log.warn('measurement dropped: no valid metric left', { hardwareId, index })
    return null
  }
  return {
    ref: makeReadingRef(hardwareId, index, takenAt),
    hardwareId,
    scaleUserIndex: index,
    takenAt,
    metrics,
  }
}

export type ReadingBuffer = {
  add(readings: GatewayReading[]): Promise<void | StateFileError>
  pending(limit: number): GatewayReading[]
  ack(refs: string[]): Promise<void | StateFileError>
  quarantine(readings: GatewayReading[]): Promise<void | StateFileError>
  size(): number
}

const BufferFileSchema = z.object({ readings: z.array(GatewayReadingSchema) })

export async function makeReadingBuffer(
  stateDir: string,
  log: Logger,
): Promise<ReadingBuffer | StateFileError> {
  const file = path.join(stateDir, 'readings.json')
  const rejectedFile = path.join(stateDir, 'readings.rejected.json')

  const existed = await fs.access(file).then(
    () => true,
    () => false,
  )
  const loaded = await readJsonFile(file, BufferFileSchema)
  if (loaded instanceof Error) return loaded
  if (loaded === null && existed)
    log.warn('reading buffer file was corrupt, quarantined; starting empty', { file })

  let readings: GatewayReading[] = loaded?.readings ?? []
  // Writes are serialized: they share one temp file.
  let chain: Promise<unknown> = Promise.resolve()
  const serialized = <T>(op: () => Promise<T>): Promise<T> => {
    const next = chain.then(op)
    chain = next.catch(() => undefined)
    return next
  }

  const persist = () => writeJsonFile(file, { readings })

  return {
    add: (incoming) =>
      serialized(async () => {
        const known = new Set(readings.map((r) => r.ref))
        const fresh = incoming.filter((r) => !known.has(r.ref) && known.add(r.ref))
        if (fresh.length === 0) return
        readings = [...readings, ...fresh]
        if (readings.length > READING_BUFFER_MAX) {
          const dropped = readings.length - READING_BUFFER_MAX
          readings = readings.slice(dropped)
          log.warn('reading buffer full, dropped the oldest', { dropped })
        }
        return persist()
      }),
    pending: (limit) => readings.slice(0, limit),
    ack: (refs) =>
      serialized(async () => {
        const gone = new Set(refs)
        const before = readings.length
        readings = readings.filter((r) => !gone.has(r.ref))
        if (readings.length === before) return
        return persist()
      }),
    quarantine: (rejected) =>
      serialized(async () => {
        if (rejected.length === 0) return
        const previous = await readJsonFile(rejectedFile, BufferFileSchema)
        if (previous instanceof Error) return previous
        const written = await writeJsonFile(rejectedFile, {
          readings: [...(previous?.readings ?? []), ...rejected],
        })
        if (written instanceof Error) return written
        const gone = new Set(rejected.map((r) => r.ref))
        readings = readings.filter((r) => !gone.has(r.ref))
        return persist()
      }),
    size: () => readings.length,
  }
}

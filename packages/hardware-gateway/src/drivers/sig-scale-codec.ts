import type { ConsentCode, ScaleUserIndex } from '@shared/hardware/spike-assumptions'

import { DriverProtocolError } from '../errors'
import type { UserMeasurement } from './driver'

// Pure Bluetooth SIG codec: Weight Measurement (2A9D), Body Composition Measurement (2A9C),
// Current Time (2A2B) and User Control Point (2A9F). No BLE here.

export type ScaleLocalTime = {
  year: number
  month: number
  day: number
  hours: number
  minutes: number
  seconds: number
}

const LB_TO_KG = 0.45359237
const KJ_PER_KCAL = 4.184

/** The scale stores the time the gateway wrote into it, which is the gateway's local time. */
export function scaleTimeToEpochMs(t: ScaleLocalTime): number {
  // setFullYear, because the Date constructor maps years 0-99 to 19xx.
  const d = new Date(2000, 0, 1, 0, 0, 0, 0)
  d.setFullYear(t.year, t.month - 1, t.day)
  d.setHours(t.hours, t.minutes, t.seconds, 0)
  return d.getTime()
}

/** SIG Date Time: year before 1582, month 0 or day 0 means "unknown". */
const knownTime = (t: ScaleLocalTime): ScaleLocalTime | null =>
  t.year < 1582 || t.month === 0 || t.day === 0 ? null : t

const truncated = (what: string) => new DriverProtocolError({ reason: `${what} is truncated` })

function makeReader(bytes: Uint8Array) {
  let pos = 0
  return {
    has: (n: number) => pos + n <= bytes.length,
    u8: () => bytes[pos++] ?? 0,
    u16: () => {
      const v = (bytes[pos] ?? 0) | ((bytes[pos + 1] ?? 0) << 8)
      pos += 2
      return v
    },
  }
}
type Reader = ReturnType<typeof makeReader>

function readTime(r: Reader): ScaleLocalTime {
  return {
    year: r.u16(),
    month: r.u8(),
    day: r.u8(),
    hours: r.u8(),
    minutes: r.u8(),
    seconds: r.u8(),
  }
}

export type WeightMeasurement = {
  /** Null for the SIG "measurement unsuccessful" value 0xFFFF. */
  weightKg: number | null
  takenAt: ScaleLocalTime | null
  userIndex: number | null
  bmi: number | null
  heightM: number | null
}

export function decodeWeightMeasurement(
  bytes: Uint8Array,
): WeightMeasurement | DriverProtocolError {
  const r = makeReader(bytes)
  if (!r.has(3)) return truncated('weight measurement')
  const flags = r.u8()
  const imperial = (flags & 0x01) !== 0
  const raw = r.u16()
  const weightKg = raw === 0xffff ? null : imperial ? raw * 0.01 * LB_TO_KG : raw * 0.005

  const hasTime = (flags & 0x02) !== 0
  if (hasTime && !r.has(7)) return truncated('weight measurement')
  const takenAt = hasTime ? knownTime(readTime(r)) : null

  const hasUser = (flags & 0x04) !== 0
  if (hasUser && !r.has(1)) return truncated('weight measurement')
  const user = hasUser ? r.u8() : null

  const hasBmi = (flags & 0x08) !== 0
  if (hasBmi && !r.has(4)) return truncated('weight measurement')
  const bmi = hasBmi ? r.u16() * 0.1 : null
  const heightRaw = hasBmi ? r.u16() : null
  const heightM =
    heightRaw === null ? null : imperial ? heightRaw * 0.1 * 0.0254 : heightRaw * 0.001

  return { weightKg, takenAt, userIndex: user === 0xff ? null : user, bmi, heightM }
}

export type BodyComposition = {
  bodyFatPct: number | null
  basalMetabolismKj: number | null
  musclePct: number | null
  softLeanMassKg: number | null
  bodyWaterMassKg: number | null
  impedanceOhm: number | null
  weightKg: number | null
  takenAt: ScaleLocalTime | null
  userIndex: number | null
}

export function decodeBodyComposition(bytes: Uint8Array): BodyComposition | DriverProtocolError {
  const r = makeReader(bytes)
  if (!r.has(4)) return truncated('body composition')
  const flags = r.u16()
  const imperial = (flags & 0x0001) !== 0
  const mass = (raw: number) => (imperial ? raw * 0.01 * LB_TO_KG : raw * 0.005)
  const bit = (n: number) => (flags & (1 << n)) !== 0
  if (bit(12)) return new DriverProtocolError({ reason: 'multi-packet body composition' })

  const fatRaw = r.u16()
  const bodyFatPct = fatRaw === 0xffff ? null : fatRaw * 0.1

  const take = (n: number, present: boolean) => (present && !r.has(n) ? null : present)
  // Layout after body fat: time (bit1), user (2), BMR (3), muscle % (4), muscle mass (5),
  // fat free mass (6), soft lean mass (7), body water mass (8), impedance (9), weight (10), height (11).
  if (take(7, bit(1)) === null) return truncated('body composition')
  const takenAt = bit(1) ? knownTime(readTime(r)) : null
  if (take(1, bit(2)) === null) return truncated('body composition')
  const userRaw = bit(2) ? r.u8() : null

  const fields: Record<number, number | null> = {}
  for (const n of [3, 4, 5, 6, 7, 8, 9, 10, 11]) {
    if (!bit(n)) {
      fields[n] = null
      continue
    }
    if (!r.has(2)) return truncated('body composition')
    fields[n] = r.u16()
  }
  const f = (n: number) => fields[n] ?? null
  const scaled = (n: number, fn: (raw: number) => number) => {
    const raw = f(n)
    return raw === null ? null : fn(raw)
  }
  // 0xfff0-0xffff are SIG special values (invalid / out of range); 0 is a real reading.
  const impedanceRaw = f(9)
  const impedanceOhm = impedanceRaw === null || impedanceRaw >= 0xfff0 ? null : impedanceRaw * 0.1
  return {
    bodyFatPct,
    basalMetabolismKj: f(3),
    musclePct: scaled(4, (raw) => raw * 0.1),
    softLeanMassKg: scaled(7, mass),
    bodyWaterMassKg: scaled(8, mass),
    // 0xfff0-0xffff are SIG special values (invalid / out of range).
    impedanceOhm,
    weightKg: scaled(10, mass),
    takenAt,
    userIndex: userRaw === 0xff ? null : userRaw,
  }
}

export function encodeCurrentTime(now: Date): Uint8Array {
  const year = now.getFullYear()
  const weekday = now.getDay() === 0 ? 7 : now.getDay()
  return Uint8Array.from([
    year & 0xff,
    year >> 8,
    now.getMonth() + 1,
    now.getDate(),
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
    weekday,
    0, // fractions256
    1, // adjust reason: manual time update
  ])
}

export function encodeConsent(index: ScaleUserIndex, code: ConsentCode): Uint8Array {
  const n = Number.parseInt(code, 10)
  return Uint8Array.from([0x02, index, n & 0xff, (n >> 8) & 0xff])
}

export function decodeUserControlPointResponse(
  bytes: Uint8Array,
): { opcode: number; result: number; payload: Uint8Array } | DriverProtocolError {
  if (bytes.length < 3 || bytes[0] !== 0x20) {
    return new DriverProtocolError({ reason: 'not a user control point response' })
  }
  return { opcode: bytes[1] ?? 0, result: bytes[2] ?? 0, payload: bytes.slice(3) }
}

const round1 = (v: number) => Math.round(v * 10) / 10
const round2 = (v: number) => Math.round(v * 100) / 100

export function makeMeasurementAssembler(): {
  weight(bytes: Uint8Array): void | DriverProtocolError
  bodyComposition(bytes: Uint8Array): void | DriverProtocolError
  flush(): UserMeasurement[]
} {
  const done: UserMeasurement[] = []
  type Pending = { w: WeightMeasurement; body: BodyComposition | null }
  let pending: Pending | null = null

  const finish = () => {
    const p = pending
    pending = null
    if (!p || p.w.userIndex === null || p.w.takenAt === null || p.w.weightKg === null) return
    if (p.w.userIndex < 1 || p.w.userIndex > 8) return
    const metrics: Record<string, number> = { weight: round2(p.w.weightKg) }
    if (p.w.bmi !== null) metrics.bmi = round1(p.w.bmi)
    const b = p.body
    if (b) {
      if (b.bodyFatPct !== null) metrics['body-fat'] = round1(b.bodyFatPct)
      if (b.musclePct !== null) metrics.muscle = round1(b.musclePct)
      if (b.bodyWaterMassKg !== null && p.w.weightKg > 0) {
        metrics['body-water'] = round1((b.bodyWaterMassKg / p.w.weightKg) * 100)
      }
      if (b.basalMetabolismKj !== null) {
        metrics['basal-metabolism'] = Math.round(b.basalMetabolismKj / KJ_PER_KCAL)
      }
    }
    done.push({
      index: p.w.userIndex as ScaleUserIndex,
      takenAt: scaleTimeToEpochMs(p.w.takenAt),
      metrics,
    })
  }

  return {
    weight(bytes) {
      const w = decodeWeightMeasurement(bytes)
      finish() // also clears pending, so a 2A9C after a failed 2A9D is an orphan
      if (w instanceof Error) return w
      pending = { w, body: null }
    },
    bodyComposition(bytes) {
      const body = decodeBodyComposition(bytes)
      if (body instanceof Error) return body
      // No 2A9D right before it: orphan, dropped. A second 2A9C for one 2A9D is ignored.
      if (pending && pending.body === null) pending.body = body
    },
    flush() {
      finish()
      return done.splice(0, done.length)
    },
  }
}

import { describe, expect, it } from 'vitest'

import { DriverProtocolError } from '../errors'
import {
  decodeBodyComposition,
  decodeUserControlPointResponse,
  decodeWeightMeasurement,
  encodeConsent,
  encodeCurrentTime,
  makeMeasurementAssembler,
  scaleTimeToEpochMs,
} from './sig-scale-codec'

const hex = (s: string) => Uint8Array.from(s.split(' ').map((b) => Number.parseInt(b, 16)))
const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ')

const W = '0e 14 3f ea 07 0c 11 0f 00 1f 01 fb 00 fe 06'
const C = '98 03 c4 00 74 1d 9a 01 1c 30 60 22 f6 ff'

describe('SIG scale codec', () => {
  it("decodes the spike's 2A9D fixture", () => {
    const m = decodeWeightMeasurement(hex(W))
    if (m instanceof Error) throw m
    expect(m.weightKg).toBeCloseTo(80.74, 5)
    expect(m.takenAt).toEqual({
      year: 2026,
      month: 12,
      day: 17,
      hours: 15,
      minutes: 0,
      seconds: 31,
    })
    expect(m.userIndex).toBe(1)
    expect(m.bmi).toBeCloseTo(25.1, 5)
    expect(m.heightM).toBeCloseTo(1.79, 5)
  })

  it("decodes the spike's 2A9C fixture", () => {
    const m = decodeBodyComposition(hex(C))
    if (m instanceof Error) throw m
    expect(m.bodyFatPct).toBeCloseTo(19.6, 5)
    expect(m.basalMetabolismKj).toBe(7540)
    expect(m.musclePct).toBeCloseTo(41.0, 5)
    expect(m.softLeanMassKg).toBeCloseTo(61.58, 5)
    expect(m.bodyWaterMassKg).toBeCloseTo(44.0, 5)
    expect(m.impedanceOhm).toBeNull()
    expect(m.weightKg).toBeNull()
    expect(m.takenAt).toBeNull()
    expect(m.userIndex).toBeNull()
  })

  it('converts imperial weight to kg and treats user 0xff as unknown', () => {
    // flags: imperial + user id; 16000 * 0.01 lb
    const m = decodeWeightMeasurement(hex('05 80 3e ff'))
    if (m instanceof Error) throw m
    expect(m.weightKg).toBeCloseTo(160 * 0.45359237, 3)
    expect(m.userIndex).toBeNull()
    expect(m.takenAt).toBeNull()
  })

  it('assembles 2A9D + 2A9C into one measurement', () => {
    const a = makeMeasurementAssembler()
    expect(a.weight(hex(W))).toBeUndefined()
    expect(a.bodyComposition(hex(C))).toBeUndefined()
    const out = a.flush()
    expect(out).toHaveLength(1)
    expect(out[0]?.index).toBe(1)
    expect(out[0]?.takenAt).toBe(new Date(2026, 11, 17, 15, 0, 31).getTime())
    expect(out[0]?.metrics).toEqual({
      weight: 80.74,
      bmi: 25.1,
      'body-fat': 19.6,
      muscle: 41,
      'body-water': 54.5,
      'basal-metabolism': 1802,
    })
    expect(a.flush()).toEqual([])
  })

  it('drops an orphan 2A9C', () => {
    const a = makeMeasurementAssembler()
    expect(a.bodyComposition(hex(C))).toBeUndefined()
    expect(a.flush()).toEqual([])
  })

  it('a 2A9D followed by another 2A9D yields two measurements', () => {
    const a = makeMeasurementAssembler()
    a.weight(hex(W))
    a.weight(hex('0e 14 3f ea 07 0c 11 10 00 1f 01 fb 00 fe 06'))
    const out = a.flush()
    expect(out).toHaveLength(2)
    expect(out[1]?.metrics).toEqual({ weight: 80.74, bmi: 25.1 })
  })

  it('drops a 2A9D without user id or time stamp', () => {
    const a = makeMeasurementAssembler()
    a.weight(hex('00 14 3f'))
    expect(a.flush()).toEqual([])
  })

  it('encodes Current Time', () => {
    expect(toHex(encodeCurrentTime(new Date(2026, 11, 17, 15, 0, 31)))).toBe(
      'ea 07 0c 11 0f 00 1f 04 00 01',
    )
    expect(encodeCurrentTime(new Date(2026, 11, 20, 1, 2, 3))[7]).toBe(7) // Sunday
  })

  it('converts a scale time stamp in local time', () => {
    expect(
      scaleTimeToEpochMs({ year: 2026, month: 12, day: 17, hours: 15, minutes: 0, seconds: 31 }),
    ).toBe(new Date(2026, 11, 17, 15, 0, 31).getTime())
  })

  it('keeps year 0 as year 0, not 1900', () => {
    const ms = scaleTimeToEpochMs({ year: 0, month: 1, day: 2, hours: 3, minutes: 4, seconds: 5 })
    expect(new Date(ms).getFullYear()).toBe(0)
  })

  it('treats a zero SIG date time as unknown and drops the record', () => {
    const w = decodeWeightMeasurement(hex('06 14 3f 00 00 00 00 00 00 00 01'))
    if (w instanceof Error) throw w
    expect(w.takenAt).toBeNull()
    const a = makeMeasurementAssembler()
    a.weight(hex('06 14 3f 00 00 00 00 00 00 00 01'))
    expect(a.flush()).toEqual([])
    const c = decodeBodyComposition(hex('02 00 ff ff 00 00 00 00 00 00 00'))
    if (c instanceof Error) throw c
    expect(c.takenAt).toBeNull()
  })

  it('weight 0xFFFF is unsuccessful: the record is dropped', () => {
    const w = decodeWeightMeasurement(hex('06 ff ff ea 07 0c 11 0f 00 1f 01'))
    if (w instanceof Error) throw w
    expect(w.weightKg).toBeNull()
    const a = makeMeasurementAssembler()
    a.weight(hex('06 ff ff ea 07 0c 11 0f 00 1f 01'))
    expect(a.flush()).toEqual([])
  })

  it('a failed 2A9D leaves the next 2A9C an orphan', () => {
    const a = makeMeasurementAssembler()
    a.weight(hex(W))
    expect(a.weight(hex('0e 14'))).toBeInstanceOf(DriverProtocolError)
    expect(a.bodyComposition(hex(C))).toBeUndefined()
    const out = a.flush()
    expect(out).toHaveLength(1)
    expect(out[0]?.metrics).toEqual({ weight: 80.74, bmi: 25.1 })
  })

  it('rejects a multi-packet 2A9C', () => {
    expect(decodeBodyComposition(hex('98 13 c4 00'))).toBeInstanceOf(DriverProtocolError)
  })

  it('maps impedance special values to null and keeps zero', () => {
    // flags 0x0200 (impedance), body fat unknown
    const zero = decodeBodyComposition(hex('00 02 ff ff 00 00'))
    if (zero instanceof Error) throw zero
    expect(zero.impedanceOhm).toBe(0)
    const bad = decodeBodyComposition(hex('00 02 ff ff f0 ff'))
    if (bad instanceof Error) throw bad
    expect(bad.impedanceOhm).toBeNull()
  })

  it('ignores a second 2A9C for the same 2A9D', () => {
    const a = makeMeasurementAssembler()
    a.weight(hex(W))
    a.bodyComposition(hex(C))
    a.bodyComposition(hex('00 00 ff ff'))
    expect(a.flush()[0]?.metrics['body-fat']).toBe(19.6)
  })

  it('encodes Consent', () => {
    expect(toHex(encodeConsent(1, '4817'))).toBe('02 01 d1 12')
  })

  it('decodes a UCP success response', () => {
    expect(decodeUserControlPointResponse(hex('20 02 01'))).toEqual({
      opcode: 2,
      result: 1,
      payload: new Uint8Array(),
    })
    expect(decodeUserControlPointResponse(hex('21 02 01'))).toBeInstanceOf(DriverProtocolError)
  })

  it('rejects a truncated 2A9D with DriverProtocolError', () => {
    expect(decodeWeightMeasurement(hex('0e 14 3f ea 07'))).toBeInstanceOf(DriverProtocolError)
    expect(decodeBodyComposition(hex('98'))).toBeInstanceOf(DriverProtocolError)
  })
})

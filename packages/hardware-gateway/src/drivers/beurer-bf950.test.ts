import { afterEach, describe, expect, it, vi } from 'vitest'

import { uuid16 } from '../ble/transport'
import type { BleConnection, GattRef } from '../ble/transport'
import {
  BleOperationError,
  ConsentRejectedError,
  DriverNotImplementedError,
  DriverProtocolError,
} from '../errors'
import {
  BF950_CONNECTION_PARAMS,
  BF950_GATT,
  CONSENT_RESPONSE_MS,
  decodeUserList,
  makeBeurerBf950Driver,
} from './beurer-bf950'
import type { DriverSession } from './driver'

const adv = (name: string | null, services: string[]) => ({
  address: 'AA:BB:CC:DD:EE:01',
  name,
  serviceUuids: services,
  manufacturerData: {},
})

const hex = (s: string) => Uint8Array.from(s.split(' ').map((b) => Number.parseInt(b, 16)))
const key = (r: GattRef) => `${r.service}|${r.characteristic}`

// Fixtures in the real scale's wire format (bf950-spike.md); the values are synthetic placeholders.
const WEIGHT_FIXTURE = hex('0e a4 38 ea 07 0c 11 0f 00 1f 01 e0 00 08 07')
const BODY_FIXTURE = hex('98 03 d2 00 58 1b 90 01 f8 2a 40 1f f6 ff')
const USER_LIST_FIXTURE = [
  hex('00 01 41 42 20 c6 07 06 0f b4 01 03'),
  hex('00 03 43 44 20 c4 07 03 0a a0 00 02'),
  hex('01'),
]

type FakeScale = {
  conn: BleConnection
  writes: Array<{ ref: string; value: number[] }>
  subscribed: string[]
  indicate(ref: GattRef, value: Uint8Array): void
  drop(): void
  consentResult: number | null
}

function makeFakeScale(): FakeScale {
  const subs = new Map<string, (v: Uint8Array) => void>()
  let drop!: () => void
  const disconnected = new Promise<void>((resolve) => (drop = resolve))
  const scale: FakeScale = {
    writes: [],
    subscribed: [],
    consentResult: 0x01,
    indicate: (ref, value) => subs.get(key(ref))?.(value),
    drop: () => drop(),
    conn: {
      address: 'AA:BB:CC:DD:EE:01',
      disconnected,
      async read(ref) {
        if (key(ref) === key(BF950_GATT.battery)) return Uint8Array.of(100)
        return new BleOperationError({ operation: 'read' })
      },
      async write(ref, value) {
        scale.writes.push({ ref: key(ref), value: [...value] })
        if (key(ref) === key(BF950_GATT.userControlPoint) && value[0] === 0x02) {
          const result = scale.consentResult
          if (result !== null)
            queueMicrotask(() => scale.indicate(ref, Uint8Array.of(0x20, 0x02, result)))
        }
        if (key(ref) === key(BF950_GATT.userList)) {
          queueMicrotask(() => {
            for (const frame of USER_LIST_FIXTURE) scale.indicate(ref, frame)
          })
        }
      },
      async subscribe(ref, onValue) {
        subs.set(key(ref), onValue)
        scale.subscribed.push(key(ref))
        return async () => void subs.delete(key(ref))
      },
      async disconnect() {
        drop()
      },
    },
  }
  return scale
}

async function open(scale: FakeScale, now = new Date(2026, 11, 17, 15, 0, 31)) {
  const session = await makeBeurerBf950Driver().openSession(scale.conn, now)
  if (session instanceof Error) throw session
  return session as DriverSession
}

afterEach(() => vi.useRealTimers())

describe('Beurer BF 950 driver', () => {
  const driver = makeBeurerBf950Driver()

  it('recognizes a BF950 advertisement with 0x181d', () => {
    expect(driver.recognize(adv('BF950', [uuid16(0x181d)]))).toBe(true)
    expect(driver.recognize(adv('BF 950', [uuid16(0x181d)]))).toBe(true)
  })

  it('ignores a heart-rate strap', () => {
    expect(driver.recognize(adv('Polar H10', [uuid16(0x180d)]))).toBe(false)
    expect(driver.recognize(adv('BF950', []))).toBe(false)
    expect(driver.recognize(adv(null, [uuid16(0x181d)]))).toBe(false)
  })

  it('is just-works with pinned connection params', () => {
    expect(driver.model).toBe('beurer-bf950')
    expect(driver.pairing).toBe('just-works')
    expect(driver.connectionParams).toEqual(BF950_CONNECTION_PARAMS)
    expect(BF950_CONNECTION_PARAMS).toEqual({
      minInterval: 24,
      maxInterval: 40,
      latency: 0,
      supervisionTimeout: 42,
    })
  })

  it('opens a session: indications first, then the clock', async () => {
    const scale = makeFakeScale()
    await open(scale)
    expect(scale.subscribed).toEqual([
      key(BF950_GATT.weight),
      key(BF950_GATT.bodyComposition),
      key(BF950_GATT.userControlPoint),
    ])
    // 2026-12-17 15:00:31, a Thursday (4), fractions 0, adjust reason 1
    expect(scale.writes).toEqual([
      { ref: key(BF950_GATT.currentTime), value: [0xea, 0x07, 12, 17, 15, 0, 31, 4, 0, 1] },
    ])
  })

  it('fails the session when an indication cannot be enabled', async () => {
    const scale = makeFakeScale()
    scale.conn.subscribe = async () => new BleOperationError({ operation: 'subscribe' })
    expect(await driver.openSession(scale.conn, new Date())).toBeInstanceOf(BleOperationError)
  })

  it('reads the battery level', async () => {
    expect(await (await open(makeFakeScale())).readBattery()).toBe(100)
  })

  it('sends Consent and accepts `20 02 01`', async () => {
    const scale = makeFakeScale()
    const session = await open(scale)
    expect(await session.consent({ index: 1, consentCode: '1234' })).toBeUndefined()
    expect(scale.writes.at(-1)).toEqual({
      ref: key(BF950_GATT.userControlPoint),
      value: [0x02, 0x01, 0xd2, 0x04],
    })
  })

  it('maps "user not authorized" to ConsentRejectedError', async () => {
    const scale = makeFakeScale()
    scale.consentResult = 0x05
    const session = await open(scale)
    expect(await session.consent({ index: 1, consentCode: '0000' })).toBeInstanceOf(
      ConsentRejectedError,
    )
  })

  it('reports a missing Consent response as a protocol error', async () => {
    vi.useFakeTimers()
    const scale = makeFakeScale()
    scale.consentResult = null
    const session = await open(scale)
    const pending = session.consent({ index: 1, consentCode: '1234' })
    await vi.advanceTimersByTimeAsync(CONSENT_RESPONSE_MS)
    expect(await pending).toBeInstanceOf(DriverProtocolError)
  })

  it('lists the scale users from the vendor user list', async () => {
    const scale = makeFakeScale()
    const session = await open(scale)
    expect(await session.listUsers()).toEqual([
      { index: 1, initials: 'AB' },
      { index: 3, initials: 'CD' },
    ])
    expect(scale.writes.at(-1)).toEqual({ ref: key(BF950_GATT.userList), value: [0x00] })
    expect(decodeUserList([hex('02')])).toEqual([])
    expect(decodeUserList(USER_LIST_FIXTURE.slice(0, 2))).toBeNull()
  })

  it('leaves out initials that are blank or not printable', () => {
    expect(
      decodeUserList([
        hex('00 01 20 20 20 c6 07 06 0f b4 01 03'),
        hex('00 02 41 00 00 c6 07 06 0f b4 01 03'),
        hex('00 04 41 07 42 c6 07 06 0f b4 01 03'),
        hex('01'),
      ]),
    ).toEqual([{ index: 1 }, { index: 2, initials: 'A' }, { index: 4 }])
  })

  it('collects the readings pushed after Consent, pairing 2A9D with 2A9C', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(new Date(2026, 11, 17, 15, 5, 0))
    const scale = makeFakeScale()
    const session = await open(scale)
    await session.consent({ index: 1, consentCode: '1234' })
    scale.indicate(BF950_GATT.weight, WEIGHT_FIXTURE)
    scale.indicate(BF950_GATT.bodyComposition, BODY_FIXTURE)
    const pending = session.collect({
      quietMs: 5_000,
      maxMs: 30_000,
      signal: new AbortController().signal,
    })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await pending).toEqual([
      {
        index: 1,
        takenAt: new Date(2026, 11, 17, 15, 0, 31).getTime(),
        metrics: {
          weight: 72.5,
          bmi: 22.4,
          'body-fat': 21,
          muscle: 40,
          'body-water': 55.2,
          'basal-metabolism': 1673,
        },
      },
    ])
  })

  it('ends collect early when the link drops', async () => {
    const scale = makeFakeScale()
    const session = await open(scale)
    scale.indicate(BF950_GATT.weight, WEIGHT_FIXTURE)
    const pending = session.collect({
      quietMs: 60_000,
      maxMs: 60_000,
      signal: new AbortController().signal,
    })
    scale.drop()
    expect(await pending).toHaveLength(1)
  })

  it('keeps user creation and profile writes unsupported', async () => {
    const session = await open(makeFakeScale())
    const profile = { heightCm: 180, birthDate: '2000-01-01', sex: 'male' as const }
    expect(await session.createUser({ consentCode: '1234', profile })).toBeInstanceOf(
      DriverNotImplementedError,
    )
    expect(await session.updateUser({ index: 1, consentCode: '1234' }, profile)).toBeInstanceOf(
      DriverNotImplementedError,
    )
  })
})

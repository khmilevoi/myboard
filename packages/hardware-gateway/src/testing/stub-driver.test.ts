import { describe, expect, it } from 'vitest'

import type { BleConnection } from '../ble/transport'
import type { DriverSession } from '../drivers/driver'
import { ConsentRejectedError, ScaleUserSlotsFullError } from '../errors'
import { makeStubDriver } from './stub-driver'

const ADDRESS = 'AA:BB:CC:DD:EE:01'
const conn = { address: ADDRESS } as unknown as BleConnection
const profile = { heightCm: 170, birthDate: '1990-06-15', sex: 'female' as const }
const signal = new AbortController().signal

async function open(driver: ReturnType<typeof makeStubDriver>): Promise<DriverSession> {
  const session = await driver.openSession(conn, new Date())
  if (session instanceof Error) throw session
  return session
}

describe('stub driver', () => {
  it('creates users in the lowest free slot', async () => {
    const driver = makeStubDriver()
    driver.setUsers(ADDRESS, [{ index: 1, consentCode: '1111' }])
    const session = await open(driver)
    expect(await session.createUser({ consentCode: '2222', profile })).toBe(2)
    expect(await session.listUsers()).toEqual([{ index: 1 }, { index: 2 }])
  })

  it('rejects a wrong consent code', async () => {
    const driver = makeStubDriver()
    driver.setUsers(ADDRESS, [{ index: 1, consentCode: '1111' }])
    const session = await open(driver)
    expect(await session.consent({ index: 1, consentCode: '9999' })).toBeInstanceOf(
      ConsentRejectedError,
    )
    expect(await session.consent({ index: 1, consentCode: '1111' })).toBeUndefined()
  })

  it('returns ScaleUserSlotsFullError when 8 slots are taken', async () => {
    const driver = makeStubDriver()
    const session = await open(driver)
    for (let i = 0; i < 8; i++) {
      expect(await session.createUser({ consentCode: '1234', profile })).toBe(i + 1)
    }
    expect(await session.createUser({ consentCode: '1234', profile })).toBeInstanceOf(
      ScaleUserSlotsFullError,
    )
  })

  it("collect returns only consented users' measurements and clears them", async () => {
    const driver = makeStubDriver()
    driver.setUsers(ADDRESS, [
      { index: 1, consentCode: '1111' },
      { index: 2, consentCode: '2222' },
    ])
    driver.setMeasurements(ADDRESS, 1, [{ takenAt: 1000, metrics: { weight: 80 } }])
    driver.setMeasurements(ADDRESS, 2, [{ takenAt: 2000, metrics: { weight: 60 } }])
    const session = await open(driver)
    await session.consent({ index: 1, consentCode: '1111' })
    const opts = { quietMs: 1, maxMs: 10, signal }
    expect(await session.collect(opts)).toEqual([
      { index: 1, takenAt: 1000, metrics: { weight: 80 } },
    ])
    expect(await session.collect(opts)).toEqual([])
    const again = await open(driver)
    await again.consent({ index: 2, consentCode: '2222' })
    expect(await again.collect(opts)).toEqual([
      { index: 2, takenAt: 2000, metrics: { weight: 60 } },
    ])
  })

  it('reports battery and honours failNext', async () => {
    const driver = makeStubDriver()
    driver.setBattery(ADDRESS, 77)
    const session = await open(driver)
    expect(await session.readBattery()).toBe(77)
    driver.failNext('readBattery', new ConsentRejectedError())
    expect(await session.readBattery()).toBeInstanceOf(ConsentRejectedError)
    expect(await session.readBattery()).toBe(77)
    expect(driver.calls.map((c) => c.op)).toContain('readBattery')
  })
})

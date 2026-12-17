import { describe, expect, it } from 'vitest'

import { uuid16 } from '../ble/transport'
import type { BleConnection } from '../ble/transport'
import { DriverNotImplementedError } from '../errors'
import { BF950_CONNECTION_PARAMS, makeBeurerBf950Driver } from './beurer-bf950'

const adv = (name: string | null, services: string[]) => ({
  address: 'AA:BB:CC:DD:EE:01',
  name,
  serviceUuids: services,
  manufacturerData: {},
})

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

  it('openSession returns DriverNotImplementedError', async () => {
    const result = await driver.openSession({} as BleConnection, new Date())
    expect(result).toBeInstanceOf(DriverNotImplementedError)
  })
})

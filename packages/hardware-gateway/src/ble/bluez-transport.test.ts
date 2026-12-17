import type { BleAddress } from '@shared/hardware/models'
import { describe, expect, it } from 'vitest'

import { TransportUnavailableError } from '../errors'
import { makeBluezTransport } from './bluez-transport'

const address = 'AA:BB:CC:DD:EE:FF' as BleAddress
const signal = new AbortController().signal
const agent = { requestPasskey: async () => '123456' }

describe('bluez transport seam', () => {
  it('every bluez transport method returns TransportUnavailableError', async () => {
    const t = makeBluezTransport()
    const results = await Promise.all([
      t.adapterState(),
      t.startDiscovery(() => undefined),
      t.listBonded(),
      t.isBonded(address),
      t.pinConnectionParams(address, {
        minInterval: 6,
        maxInterval: 12,
        latency: 0,
        supervisionTimeout: 500,
      }),
      t.pair(address, agent, signal),
      t.removeBond(address),
      t.connect(address, signal),
    ])
    for (const r of results) expect(r).toBeInstanceOf(TransportUnavailableError)
  })
})

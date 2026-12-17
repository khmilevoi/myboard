import { describe, expect, it } from 'vitest'

import { TransportUnavailableError } from '../errors'
import { makeMgmtHelperPinner } from './conn-params-pinner'

describe('MGMT helper pinner', () => {
  it('reports a missing helper as an unavailable transport', async () => {
    const pin = makeMgmtHelperPinner('/nonexistent/mgmt-conn-params')
    const result = await pin({
      adapterIndex: 0,
      address: 'AA:BB:CC:DD:EE:01',
      addressType: 'public',
      params: { minInterval: 24, maxInterval: 40, latency: 0, supervisionTimeout: 42 },
    })
    expect(result).toBeInstanceOf(TransportUnavailableError)
  })
})

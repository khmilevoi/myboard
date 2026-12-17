import { describe, expect, it } from 'vitest'

import { TransportUnavailableError } from '../errors'
import { registerBluezPairingAgent } from './bluez-pairing-agent'

describe('bluez pairing agent seam', () => {
  it('registerBluezPairingAgent returns TransportUnavailableError', async () => {
    const result = await registerBluezPairingAgent({
      requestPasskey: async () => '123456',
    })
    expect(result).toBeInstanceOf(TransportUnavailableError)
  })
})

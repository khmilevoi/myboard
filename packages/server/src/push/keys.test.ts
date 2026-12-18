import { describe, expect, it } from 'vitest'

import { endpointHash, pushEndpointOwnerKey, pushSubscriptionKey } from './keys'

describe('push: keys (persistence contract)', () => {
  it('keeps the exact shapes', () => {
    expect(pushSubscriptionKey('acc1', 'h1')).toBe('push:sub:acc1:h1')
    expect(pushEndpointOwnerKey('h1')).toBe('push:endpoint:h1')
  })

  it('hashes an endpoint to a stable base64url sha256', () => {
    expect(endpointHash('https://push.example/a')).toBe(endpointHash('https://push.example/a'))
    expect(endpointHash('https://push.example/a')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(endpointHash('https://push.example/a')).not.toBe(endpointHash('https://push.example/b'))
  })
})

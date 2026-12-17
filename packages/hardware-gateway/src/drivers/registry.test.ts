import { describe, expect, it } from 'vitest'

import { makeStubDriver } from '../testing/stub-driver'
import { makeDriverRegistry } from './registry'

const info = (name: string | null) => ({
  address: 'AA:BB:CC:DD:EE:01',
  name,
  serviceUuids: [],
  manufacturerData: {},
})

describe('driver registry', () => {
  it('recognizes a model and returns null for an unknown advertisement', () => {
    const registry = makeDriverRegistry([makeStubDriver({ recognize: (i) => i.name === 'Scale' })])
    expect(registry.recognize(info('Scale'))).toBe('beurer-bf950')
    expect(registry.recognize(info('Other'))).toBeNull()
    expect(registry.get('beurer-bf950')).not.toBeNull()
  })
})

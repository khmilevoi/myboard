import { describe, expect, it } from 'vitest'

import { MEDS_KEY, SETTINGS_KEY, logKey, pushSentKey, stockKey } from './keys'

// These strings are the persisted shape: a change here orphans every account's data.
describe('medication keys', () => {
  it('keeps the exact stored shapes', () => {
    expect(MEDS_KEY).toBe('meds')
    expect(SETTINGS_KEY).toBe('settings')
    expect(logKey('2026-12')).toBe('log/2026-12')
    expect(stockKey('m1')).toBe('stock/m1')
    expect(pushSentKey('2026-12-18')).toBe('push/sent/2026-12-18')
  })

  it('builds keys the storage key pattern accepts', () => {
    const pattern = /^[A-Za-z0-9._:/-]{1,128}$/
    for (const key of [logKey('2026-12'), stockKey('a1b2-c3'), pushSentKey('2026-12-18')]) {
      expect(key).toMatch(pattern)
    }
  })
})

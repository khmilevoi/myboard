import { fileSlotRelativeKey } from '@shared/files/contract'
import { instanceNamespace } from '@shared/storage/scope'
import { describe, expect, it } from 'vitest'

import {
  CAT_AVATAR_SLOT_PATTERN,
  CARD_CAT_KEY,
  CARD_LITTER_KEY,
  CATS_REGISTRY_KEY,
  catAvatarSlotKey,
  catGoalKey,
  catProfileKey,
  catStoolKey,
  catWeightKey,
  commentsKey,
  ledgerKey,
  LITTERS_REGISTRY_KEY,
  litterSettingsKey,
} from './keys'

describe('cats keys', () => {
  it('scopes the litter keys under litter/<id>/', () => {
    expect(ledgerKey('ofelia')).toBe('litter/ofelia/ledger')
    expect(commentsKey('ofelia', '2026-06-15')).toBe('litter/ofelia/comments:2026-06-15')
    expect(litterSettingsKey('ofelia')).toBe('litter/ofelia/settings')
  })

  it('scopes the cat keys under cat/<id>/', () => {
    expect(catProfileKey('ofelia')).toBe('cat/ofelia/profile')
    expect(catGoalKey('ofelia')).toBe('cat/ofelia/goal')
    expect(catWeightKey('ofelia')).toBe('cat/ofelia/weight')
    expect(catStoolKey('ofelia')).toBe('cat/ofelia/stool')
  })

  it('pins the registry keys', () => {
    expect(CATS_REGISTRY_KEY).toBe('registry/cats')
    expect(LITTERS_REGISTRY_KEY).toBe('registry/litters')
  })

  it('pins the card choice keys, relative to the widget instance scope', () => {
    expect(CARD_CAT_KEY).toBe('card/cat')
    expect(CARD_LITTER_KEY).toBe('card/litter')
    expect(instanceNamespace('inst-1') + CARD_LITTER_KEY).toBe('w:i:inst-1:card/litter')
    expect(instanceNamespace('inst-1') + CARD_CAT_KEY).toBe('w:i:inst-1:card/cat')
  })

  it('keeps the avatar in a file slot under cat/<id>/avatar', () => {
    expect(catAvatarSlotKey('ofelia')).toBe('cat/ofelia/avatar')
    expect(fileSlotRelativeKey(catAvatarSlotKey('ofelia'))).toBe('@files/cat/ofelia/avatar')
    expect(CAT_AVATAR_SLOT_PATTERN.test('cat/ofelia/avatar')).toBe(true)
    for (const key of ['cat/ofelia/profile', 'cat/A/avatar', 'cat/a/b/avatar'])
      expect(CAT_AVATAR_SLOT_PATTERN.test(key)).toBe(false)
  })
})

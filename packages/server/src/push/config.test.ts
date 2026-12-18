import { describe, expect, it } from 'vitest'
import webpush from 'web-push'

import { loadPushConfig, PushConfigError } from './config'

const keys = webpush.generateVAPIDKeys()
const full = {
  VAPID_PUBLIC_KEY: keys.publicKey,
  VAPID_PRIVATE_KEY: keys.privateKey,
  VAPID_SUBJECT: 'mailto:owner@example.com',
}

describe('loadPushConfig', () => {
  it('is off without any VAPID variable', () => {
    expect(loadPushConfig({})).toBeNull()
    expect(loadPushConfig({ VAPID_PUBLIC_KEY: ' ' })).toBeNull()
  })

  it('reads a complete key pair and subject', () => {
    expect(loadPushConfig(full)).toEqual({
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
      subject: 'mailto:owner@example.com',
    })
    expect(loadPushConfig({ ...full, VAPID_SUBJECT: 'https://board.example' })).not.toBeInstanceOf(
      Error,
    )
  })

  it('names the missing variable of a partial configuration', () => {
    const { VAPID_PRIVATE_KEY: _omitted, ...partial } = full
    const result = loadPushConfig(partial)
    expect(result).toBeInstanceOf(PushConfigError)
    expect((result as PushConfigError).message).toContain('VAPID_PRIVATE_KEY')
  })

  it.each([
    ['VAPID_PUBLIC_KEY', keys.privateKey],
    ['VAPID_PRIVATE_KEY', keys.publicKey],
    ['VAPID_SUBJECT', 'owner@example.com'],
    ['VAPID_SUBJECT', 'http://board.example'],
  ])('refuses a malformed %s', (field, value) => {
    const result = loadPushConfig({ ...full, [field]: value })
    expect(result).toBeInstanceOf(PushConfigError)
    expect((result as PushConfigError).message).toContain(field)
  })
})

import type { PushNotification } from '@shared/push/contract'
import { describe, expect, it } from 'vitest'

import { createMemoryOps, createMemoryPubSub } from '../test/memory-ops'
import { PushNotificationInvalidError } from './errors'
import { makePushService, type PushSetup } from './service'
import { listPushSubscriptions, upsertPushSubscription } from './store'
import { makeRecordingPushTransport } from './testing/recording-transport'

const notification: PushNotification = {
  title: 'Время лекарств',
  body: 'Витамин D',
  tag: 'medications:2026-12-18:09:00',
  renotify: true,
  requireInteraction: true,
  url: '/',
  actions: [
    { id: 'taken', title: 'Принял' },
    { id: 'snooze', title: 'Отложить 30 мин' },
  ],
  onAction: { typeId: 'module:medications', event: 'pushAction', payload: { time: '09:00' } },
}

const endpoint = (name: string) => `https://push.example/${name}`

async function setup(
  setupOf: (outbox: ReturnType<typeof makeRecordingPushTransport>) => PushSetup,
) {
  const ops = createMemoryOps(createMemoryPubSub())
  const outbox = makeRecordingPushTransport()
  const service = makePushService({ ops, now: () => 1, setup: setupOf(outbox) })
  for (const name of ['a', 'b', 'c']) {
    await upsertPushSubscription(ops, {
      accountId: 'acc1',
      subscription: { endpoint: endpoint(name), keys: { p256dh: 'p', auth: 'a' } },
      userAgent: null,
      now: 1,
    })
  }
  return { ops, outbox, service }
}

const enabled = (outbox: ReturnType<typeof makeRecordingPushTransport>): PushSetup => ({
  publicKey: 'public',
  transport: outbox.transport,
})

describe('push service', () => {
  it('sends the notification JSON to every device of the account', async () => {
    const { outbox, service } = await setup(enabled)
    expect(await service.notify('acc1', notification)).toEqual({ delivered: 3 })
    expect(outbox.sent()).toHaveLength(3)
    expect(outbox.sent()[0]?.notification).toEqual(notification)
    expect(await service.notify('acc2', notification)).toEqual({ delivered: 0 })
  })

  it('forgets devices the push service answers 404 or 410 for, and keeps the rest', async () => {
    const { ops, outbox, service } = await setup(enabled)
    outbox.failWith(endpoint('a'), 410)
    outbox.failWith(endpoint('b'), 404)
    outbox.failWith(endpoint('c'), 500)
    expect(await service.notify('acc1', notification)).toEqual({ delivered: 0 })

    const left = await listPushSubscriptions(ops, 'acc1')
    if (left instanceof Error) throw left
    expect(left.map((entry) => entry.subscription.endpoint)).toEqual([endpoint('c')])
  })

  it('rejects a notification outside the contract without sending', async () => {
    const { outbox, service } = await setup(enabled)
    const result = await service.notify('acc1', { ...notification, url: 'https://evil.example' })
    expect(result).toBeInstanceOf(PushNotificationInvalidError)
    expect(outbox.sent()).toEqual([])
  })

  it('accepts widget and module action targets only', async () => {
    const { service } = await setup(enabled)
    const target = (typeId: string) =>
      service.notify('acc1', {
        ...notification,
        onAction: { typeId, event: 'pushAction', payload: {} },
      })
    expect(await target('medications')).toEqual({ delivered: 3 })
    expect(await target('module:medications')).toEqual({ delivered: 3 })
    expect(await target('widget:medications')).toBeInstanceOf(PushNotificationInvalidError)
    expect(await target('module:../x')).toBeInstanceOf(PushNotificationInvalidError)
  })

  it('delivers to nobody when push is not configured', async () => {
    const { outbox, service } = await setup(() => null)
    expect(service.publicKey).toBeNull()
    expect(await service.notify('acc1', notification)).toEqual({ delivered: 0 })
    expect(await service.hasSubscribers('acc1')).toBe(false)
    expect(outbox.sent()).toEqual([])
  })

  it('reports whether an account has devices', async () => {
    const { service } = await setup(enabled)
    expect(await service.hasSubscribers('acc1')).toBe(true)
    expect(await service.hasSubscribers('acc2')).toBe(false)
  })
})

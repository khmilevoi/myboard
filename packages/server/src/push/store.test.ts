import { describe, expect, it } from 'vitest'

import { createMemoryOps, createMemoryPubSub } from '../test/memory-ops'
import { endpointHash, pushEndpointOwnerKey, pushSubscriptionKey } from './keys'
import {
  hasPushSubscriptions,
  listPushSubscriptions,
  removePushSubscription,
  upsertPushSubscription,
} from './store'

const subscription = (endpoint: string) => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
})

const A = 'https://push.example/device-a'
const B = 'https://push.example/device-b'

function setup() {
  return createMemoryOps(createMemoryPubSub())
}

describe('push subscription store', () => {
  it('registers devices per account and lists them', async () => {
    const ops = setup()
    await upsertPushSubscription(ops, {
      accountId: 'acc1',
      subscription: subscription(A),
      userAgent: 'phone',
      now: 5,
    })
    await upsertPushSubscription(ops, {
      accountId: 'acc1',
      subscription: subscription(B),
      userAgent: null,
      now: 6,
    })

    const listed = await listPushSubscriptions(ops, 'acc1')
    if (listed instanceof Error) throw listed
    expect(listed.map((entry) => entry.subscription.endpoint).sort()).toEqual([A, B])
    expect(listed.find((entry) => entry.subscription.endpoint === A)).toMatchObject({
      createdAt: 5,
      userAgent: 'phone',
      key: pushSubscriptionKey('acc1', endpointHash(A)),
    })
    expect(await hasPushSubscriptions(ops, 'acc1')).toBe(true)
    expect(await hasPushSubscriptions(ops, 'acc2')).toBe(false)
  })

  it('re-registering the same endpoint replaces the record instead of adding one', async () => {
    const ops = setup()
    for (const now of [1, 2]) {
      await upsertPushSubscription(ops, {
        accountId: 'acc1',
        subscription: subscription(A),
        userAgent: null,
        now,
      })
    }
    const listed = await listPushSubscriptions(ops, 'acc1')
    if (listed instanceof Error) throw listed
    expect(listed).toHaveLength(1)
    expect(listed[0]?.createdAt).toBe(2)
  })

  it('moves an endpoint to the account that registers it last', async () => {
    const ops = setup()
    await upsertPushSubscription(ops, {
      accountId: 'acc1',
      subscription: subscription(A),
      userAgent: null,
      now: 1,
    })
    await upsertPushSubscription(ops, {
      accountId: 'acc2',
      subscription: subscription(A),
      userAgent: null,
      now: 2,
    })
    expect(await hasPushSubscriptions(ops, 'acc1')).toBe(false)
    expect(await hasPushSubscriptions(ops, 'acc2')).toBe(true)
    expect(await ops.get(pushEndpointOwnerKey(endpointHash(A)))).toBe('acc2')
  })

  it('removes only the given account’s registration', async () => {
    const ops = setup()
    await upsertPushSubscription(ops, {
      accountId: 'acc2',
      subscription: subscription(A),
      userAgent: null,
      now: 1,
    })
    await removePushSubscription(ops, 'acc1', A)
    expect(await hasPushSubscriptions(ops, 'acc2')).toBe(true)
    expect(await ops.get(pushEndpointOwnerKey(endpointHash(A)))).toBe('acc2')

    await removePushSubscription(ops, 'acc2', A)
    expect(await hasPushSubscriptions(ops, 'acc2')).toBe(false)
    expect(await ops.get(pushEndpointOwnerKey(endpointHash(A)))).toBeNull()
  })

  it('skips an unreadable record rather than failing the account', async () => {
    const ops = setup()
    await upsertPushSubscription(ops, {
      accountId: 'acc1',
      subscription: subscription(A),
      userAgent: null,
      now: 1,
    })
    await ops.set(pushSubscriptionKey('acc1', 'broken'), '{"nope":true}')
    const listed = await listPushSubscriptions(ops, 'acc1')
    if (listed instanceof Error) throw listed
    expect(listed.map((entry) => entry.subscription.endpoint)).toEqual([A])
  })
})

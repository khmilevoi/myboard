import { safeParse } from '@shared/json'
import { PushSubscriptionBodySchema, type PushSubscriptionBody } from '@shared/push/contract'
import { z } from 'zod'

import { runExclusive } from '../storage/key-lock'
import type { ValkeyOps } from '../storage/valkey'
import { PushRecordInvalidError, PushStoreError } from './errors'
import {
  endpointHash,
  pushEndpointOwnerKey,
  pushSubscriptionKey,
  pushSubscriptionsPrefix,
} from './keys'

const USER_AGENT_MAX = 256

/** One subscribed device of an account, at `push:sub:<accountId>:<endpointHash>`. */
export const PushSubscriptionRecordSchema = z.object({
  subscription: PushSubscriptionBodySchema,
  createdAt: z.number(),
  userAgent: z.string().max(USER_AGENT_MAX).nullable(),
})
export type PushSubscriptionRecord = z.infer<typeof PushSubscriptionRecordSchema>

export type StoredPushSubscription = PushSubscriptionRecord & { key: string }

function storeError(operation: string, cause: unknown): PushStoreError {
  return new PushStoreError({ operation, cause })
}

/**
 * Registers a device for `accountId`, replacing its earlier registration. An endpoint another
 * account held moves here: a shared phone signed in to a new account must stop getting the old
 * account's reminders. Serialized per endpoint so two concurrent registrations cannot both keep it.
 */
export function upsertPushSubscription(
  ops: ValkeyOps,
  options: {
    accountId: string
    subscription: PushSubscriptionBody
    userAgent: string | null
    now: number
  },
): Promise<void | PushStoreError> {
  const hash = endpointHash(options.subscription.endpoint)
  const ownerKey = pushEndpointOwnerKey(hash)
  return runExclusive(ownerKey, async () => {
    const owner = await ops.get(ownerKey).catch((cause) => storeError('owner.get', cause))
    if (owner instanceof Error) return owner
    if (owner !== null && owner !== options.accountId) {
      const moved = await ops
        .del(pushSubscriptionKey(owner, hash))
        .catch((cause) => storeError('move.del', cause))
      if (moved instanceof Error) return moved
    }

    const record: PushSubscriptionRecord = {
      subscription: options.subscription,
      createdAt: options.now,
      userAgent: options.userAgent?.slice(0, USER_AGENT_MAX) ?? null,
    }
    const written = await ops
      .set(pushSubscriptionKey(options.accountId, hash), JSON.stringify(record))
      .catch((cause) => storeError('set', cause))
    if (written instanceof Error) return written

    const owned = await ops
      .set(ownerKey, options.accountId)
      .catch((cause) => storeError('owner.set', cause))
    if (owned instanceof Error) return owned
  })
}

/** Forgets `accountId`'s registration of `endpoint`; another account's registration stays. */
export function removePushSubscription(
  ops: ValkeyOps,
  accountId: string,
  endpoint: string,
): Promise<void | PushStoreError> {
  return removeByHash(ops, accountId, endpointHash(endpoint))
}

/** The same, for a record found by `listPushSubscriptions` (its key carries the hash). */
export function removeStoredPushSubscription(
  ops: ValkeyOps,
  accountId: string,
  stored: StoredPushSubscription,
): Promise<void | PushStoreError> {
  return removeByHash(ops, accountId, stored.key.slice(pushSubscriptionsPrefix(accountId).length))
}

function removeByHash(
  ops: ValkeyOps,
  accountId: string,
  hash: string,
): Promise<void | PushStoreError> {
  const ownerKey = pushEndpointOwnerKey(hash)
  return runExclusive(ownerKey, async () => {
    const deleted = await ops
      .del(pushSubscriptionKey(accountId, hash))
      .catch((cause) => storeError('del', cause))
    if (deleted instanceof Error) return deleted

    const owner = await ops.get(ownerKey).catch((cause) => storeError('owner.get', cause))
    if (owner instanceof Error) return owner
    if (owner !== accountId) return
    const released = await ops.del(ownerKey).catch((cause) => storeError('owner.del', cause))
    if (released instanceof Error) return released
  })
}

/**
 * Every device `accountId` subscribed. An unreadable record is skipped with a warning (its key
 * only — records hold push credentials) rather than failing the whole account.
 */
export async function listPushSubscriptions(
  ops: ValkeyOps,
  accountId: string,
): Promise<StoredPushSubscription[] | PushStoreError> {
  const keys = await ops
    .scanKeys(pushSubscriptionsPrefix(accountId))
    .catch((cause) => storeError('scan', cause))
  if (keys instanceof Error) return keys

  const out: StoredPushSubscription[] = []
  for (const key of keys.sort()) {
    const raw = await ops.get(key).catch((cause) => storeError('get', cause))
    if (raw instanceof Error) return raw
    if (raw === null) continue
    const json = safeParse(raw)
    const parsed = json instanceof Error ? null : PushSubscriptionRecordSchema.safeParse(json)
    if (parsed === null || !parsed.success) {
      console.warn(new PushRecordInvalidError({ key }).message)
      continue
    }
    out.push({ ...parsed.data, key })
  }
  return out
}

/** Whether `accountId` has at least one subscribed device. */
export async function hasPushSubscriptions(
  ops: ValkeyOps,
  accountId: string,
): Promise<boolean | PushStoreError> {
  const keys = await ops
    .scanKeys(pushSubscriptionsPrefix(accountId))
    .catch((cause) => storeError('scan', cause))
  if (keys instanceof Error) return keys
  return keys.length > 0
}

import { createHash } from 'node:crypto'

/**
 * Web Push subscription keys are a persistence contract — never change how a key is derived
 * without shipping a data migration in the same release. Every key starts with `push:`, is
 * server-owned, and is never reachable through the generic `/api/storage` routes (`push:` is not
 * an allowed namespace). Renaming a prefix silently forgets every subscribed device: its owner
 * stops getting reminders until the device registers again. Server code builds these keys only
 * through this file.
 *
 * - `push:sub:<accountId>:<endpointHash>` — one subscribed device of an account (a
 *   `PushSubscriptionRecord`). Account ids are base64url, so they never contain a colon.
 * - `push:endpoint:<endpointHash>` — the account that currently holds an endpoint, so a device that
 *   signs in to another account moves instead of being held twice.
 */

/** A push endpoint's stable id: sha256 of the endpoint URL, base64url. */
export function endpointHash(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('base64url')
}

export function pushSubscriptionsPrefix(accountId: string): string {
  return `push:sub:${accountId}:`
}

export function pushSubscriptionKey(accountId: string, hash: string): string {
  return `${pushSubscriptionsPrefix(accountId)}${hash}`
}

export function pushEndpointOwnerKey(hash: string): string {
  return `push:endpoint:${hash}`
}

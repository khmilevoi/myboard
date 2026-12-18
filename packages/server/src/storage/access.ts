import { FILE_SLOT_PREFIX } from '@shared/files/contract'

/**
 * Storage namespaces the board legitimately owns through the generic
 * `/api/storage` routes: widget instance/shared scopes (`w:i:`/`w:t:`, see
 * packages/shared/storage/scope.ts) and the board's own root scope (`root:`,
 * see packages/client/src/board/storage.ts).
 *
 * Everything else lives in the same flat Valkey keyspace but must never be
 * reachable through this generic surface: auth records (`session:`,
 * `device:`, `account:`, `invite:`, `deviceadd:`, `wachal:`, `pending:`, see
 * packages/server/src/auth/records.ts), the hardware registry (`hw:`, see
 * packages/server/src/hardware/keys.ts), Web Push subscriptions (`push:`, see
 * packages/server/src/push/keys.ts) and cron scheduler bookkeeping
 * (`cron:`, which also covers module cursors `cron:module:<id>:<job>`; see
 * packages/server/src/widgets/cron-state.ts). `migration:` completion markers (see
 * packages/server/src/migrations/runner.ts) must stay out of this list too. Most critically,
 * `session:<id>` is keyed by the literal session cookie value, so an
 * unguarded prefix listing would hand out every live session token.
 */
export const ALLOWED_STORAGE_NAMESPACES = ['root:', 'w:i:', 'w:t:'] as const

/**
 * A file slot (`<namespace>@files/<key>`, packages/shared/files/contract.ts) is written only by the
 * file routes: a generic PUT/append/DELETE over it would orphan its blob.
 */
export function isAllowedStorageKey(key: string): boolean {
  if (key.includes(FILE_SLOT_PREFIX)) return false
  return ALLOWED_STORAGE_NAMESPACES.some((namespace) => key.startsWith(namespace))
}

/**
 * A prefix query must already be inside an allowed namespace, not merely
 * overlap with one. A strict prefix of a namespace (e.g. '', 's', or 'w:')
 * would let `scanKeys` enumerate keys outside the allowlist, including live
 * session tokens.
 */
export function isAllowedStoragePrefix(prefix: string): boolean {
  return ALLOWED_STORAGE_NAMESPACES.some((namespace) => prefix.startsWith(namespace))
}

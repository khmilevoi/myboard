import { ApiError } from '../errors'
import { writeData } from '../output'
import { readPayload, type CommandHandler } from '../run'

/**
 * Raw access to the storage API by full key. The server only reaches `root:`, `w:i:` and `w:t:`
 * keys; any other key answers 403 `storage_forbidden`, which is reported unchanged.
 */
const keyPath = (key: string) => `/api/storage/${encodeURIComponent(key)}`

/** `myboard storage get <key>`: the stored value, or `null` when the key does not exist. */
export const storageGetCommand: CommandHandler<'storage-get'> = async (command, context) => {
  const res = await context.api.request('GET', keyPath(command.key))
  if (res instanceof ApiError && res.status === 404) {
    writeData(context.io, null)
    return
  }
  if (res instanceof Error) return res

  const body = res.body as { value?: unknown } | undefined
  writeData(context.io, body?.value ?? null)
}

/** `myboard storage set <key> <json|@file|->`: replaces the whole value (no validation here). */
export const storageSetCommand: CommandHandler<'storage-set'> = async (command, context) => {
  const value = await readPayload(command.value, context.io)
  if (value instanceof Error) return value

  const res = await context.api.request('PUT', keyPath(command.key), { value })
  if (res instanceof Error) return res

  writeData(context.io, { ok: true })
}

/** `myboard storage del <key>`. */
export const storageDelCommand: CommandHandler<'storage-del'> = async (command, context) => {
  const res = await context.api.request('DELETE', keyPath(command.key))
  if (res instanceof Error) return res

  writeData(context.io, { ok: true })
}

/** `myboard storage ls [<prefix>]`: the keys under a prefix. */
export const storageLsCommand: CommandHandler<'storage-ls'> = async (command, context) => {
  const res = await context.api.request(
    'GET',
    `/api/storage?prefix=${encodeURIComponent(command.prefix)}`,
  )
  if (res instanceof Error) return res

  const body = res.body as { keys?: unknown } | undefined
  writeData(context.io, { keys: Array.isArray(body?.keys) ? body.keys : [] })
}

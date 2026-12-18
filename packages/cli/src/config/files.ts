import fs from 'node:fs/promises'
import path from 'node:path'

import * as errore from 'errore'

import { LocalIoError } from '../errors'

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

function isMissingFile(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

export async function readTextFile(filePath: string) {
  return fs
    .readFile(filePath, 'utf8')
    .catch((e) => new LocalIoError({ message: `Cannot read ${filePath}`, cause: e }))
}

/**
 * The parsed contents of a JSON file, or `null` when the file does not exist. A file that holds
 * the literal `null` reads the same as an absent one; none of the CLI's files ever stores that.
 */
export async function readJsonFile(filePath: string): Promise<LocalIoError | JsonValue | null> {
  const text = await fs
    .readFile(filePath, 'utf8')
    .catch((e) =>
      isMissingFile(e) ? null : new LocalIoError({ message: `Cannot read ${filePath}`, cause: e }),
    )
  if (text instanceof Error) return text
  if (text === null) return null

  return errore.try({
    try: () => JSON.parse(text) as JsonValue,
    catch: (e) => new LocalIoError({ message: `${filePath} is not valid JSON`, cause: e }),
  })
}

type FileModeDeps = { chmod(filePath: string, mode: number): Promise<void> }

const nodeFileModes: FileModeDeps = { chmod: (filePath, mode) => fs.chmod(filePath, mode) }

/**
 * Writes JSON readable by the owner only (credentials and session cookies). `mode` covers a new
 * file; the `chmod` afterwards tightens an existing one. That chmod is best effort: on Windows it
 * cannot express owner-only and may reject, which is not a failure of the write. It is not logged
 * either, because stderr carries exactly one JSON error line and nothing else.
 */
export async function writePrivateJsonFile(
  filePath: string,
  value: unknown,
  deps: FileModeDeps = nodeFileModes,
): Promise<LocalIoError | void> {
  const dir = await fs
    .mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
    .catch(
      (e) => new LocalIoError({ message: `Cannot create ${path.dirname(filePath)}`, cause: e }),
    )
  if (dir instanceof Error) return dir

  const written = await fs
    .writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
    .catch((e) => new LocalIoError({ message: `Cannot write ${filePath}`, cause: e }))
  if (written instanceof Error) return written

  await deps.chmod(filePath, 0o600).catch(() => undefined)
}

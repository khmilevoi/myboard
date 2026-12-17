import fs from 'node:fs/promises'
import path from 'node:path'

import * as errore from 'errore'
import type { z } from 'zod'

import { StateFileError } from '../errors'

export async function readJsonFile<T>(
  filePath: string,
  schema: z.ZodType<T>,
): Promise<T | null | StateFileError> {
  const text = await fs
    .readFile(filePath, 'utf8')
    .catch((e: unknown) =>
      (e as NodeJS.ErrnoException)?.code === 'ENOENT'
        ? null
        : new StateFileError({ path: filePath, cause: e }),
    )
  if (text === null || text instanceof Error) return text

  const json = errore.try(() => JSON.parse(text) as unknown)
  const parsed = json instanceof Error ? null : schema.safeParse(json)
  if (parsed?.success) return parsed.data

  const moved = await fs
    .rename(filePath, `${filePath}.corrupt-${Date.now()}`)
    .catch((e: unknown) => new StateFileError({ path: filePath, cause: e }))
  if (moved instanceof Error) return moved
  return null
}

export async function writeJsonFile(
  filePath: string,
  value: unknown,
  opts: { mode?: number } = {},
): Promise<void | StateFileError> {
  const tmp = `${filePath}.tmp`
  return fs
    .mkdir(path.dirname(filePath), { recursive: true })
    .then(() => fs.writeFile(tmp, JSON.stringify(value), { mode: opts.mode }))
    .then(() => fs.rename(tmp, filePath))
    .catch((e: unknown) => new StateFileError({ path: filePath, cause: e }))
}

export async function removeFile(filePath: string): Promise<void | StateFileError> {
  return fs
    .rm(filePath, { force: true })
    .catch((e: unknown) => new StateFileError({ path: filePath, cause: e }))
}

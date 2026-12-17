import path from 'node:path'

import { z } from 'zod'

import type { StateFileError } from '../errors'
import { readJsonFile, removeFile, writeJsonFile } from './json-file'

export type StoredToken = { serverUrl: string; gatewayId: string; token: string }

const StoredTokenSchema = z.object({
  serverUrl: z.string(),
  gatewayId: z.string(),
  token: z.string(),
})

export type TokenStore = {
  load(): Promise<StoredToken | null | StateFileError>
  save(t: StoredToken): Promise<void | StateFileError>
  clear(): Promise<void | StateFileError>
}

export function makeTokenStore(stateDir: string): TokenStore {
  const file = path.join(stateDir, 'token.json')
  return {
    load: () => readJsonFile(file, StoredTokenSchema),
    save: (t) => writeJsonFile(file, t, { mode: 0o600 }),
    clear: () => removeFile(file),
  }
}

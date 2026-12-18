import fs from 'node:fs/promises'
import path from 'node:path'

import { readJsonFile, writePrivateJsonFile } from '../config/files'
import { LocalIoError } from '../errors'
import { CookieJar } from '../http/cookie-jar'
import type { StoredCredential } from '../webauthn/authenticator'

/** One board's private state: its software passkey (`credential.json`) and cookies (`session.json`). */
export class BoardStore {
  readonly #credentialPath: string
  readonly #jarPath: string

  constructor(dir: string) {
    this.#credentialPath = path.join(dir, 'credential.json')
    this.#jarPath = path.join(dir, 'session.json')
  }

  async readCredential(): Promise<LocalIoError | StoredCredential | null> {
    const value = await readJsonFile(this.#credentialPath)
    if (value === null || value instanceof Error) return value
    return value as unknown as StoredCredential
  }

  writeCredential(credential: StoredCredential): Promise<LocalIoError | void> {
    return writePrivateJsonFile(this.#credentialPath, credential)
  }

  async deleteCredential(): Promise<LocalIoError | void> {
    return fs
      .rm(this.#credentialPath, { force: true })
      .catch(
        (e) => new LocalIoError({ message: `Cannot delete ${this.#credentialPath}`, cause: e }),
      )
  }

  async readJar(): Promise<LocalIoError | CookieJar> {
    const value = await readJsonFile(this.#jarPath)
    if (value instanceof Error) return value
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return new CookieJar()
    const entries: Record<string, string> = {}
    for (const [name, cookie] of Object.entries(value)) {
      if (typeof cookie === 'string') entries[name] = cookie
    }
    return new CookieJar(entries)
  }

  writeJar(jar: CookieJar): Promise<LocalIoError | void> {
    return writePrivateJsonFile(this.#jarPath, jar.toJSON())
  }
}

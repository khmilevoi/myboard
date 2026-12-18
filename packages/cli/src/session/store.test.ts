import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { CookieJar } from '../http/cookie-jar'
import type { StoredCredential } from '../webauthn/authenticator'
import { BoardStore } from './store'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true })
})
async function tempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mb-store-'))
  dirs.push(dir)
  return new BoardStore(path.join(dir, 'board'))
}

const credential: StoredCredential = {
  credentialId: 'cid',
  privateKeyJwk: { kty: 'EC' },
  userHandle: 'uh',
  rpId: 'board.test',
  createdAt: 1,
}

describe('BoardStore', () => {
  it('reads absent files as null and an empty jar', async () => {
    const store = await tempStore()
    expect(await store.readCredential()).toBeNull()
    const jar = await store.readJar()
    expect(jar).toBeInstanceOf(CookieJar)
    expect((jar as CookieJar).header()).toBeNull()
  })

  it('round-trips the credential and the jar', async () => {
    const store = await tempStore()
    expect(await store.writeCredential(credential)).toBeUndefined()
    expect(await store.readCredential()).toEqual(credential)
    const jar = new CookieJar()
    jar.absorb(['s=1'])
    expect(await store.writeJar(jar)).toBeUndefined()
    expect(((await store.readJar()) as CookieJar).header()).toBe('s=1')
  })

  it('deletes the credential', async () => {
    const store = await tempStore()
    await store.writeCredential(credential)
    expect(await store.deleteCredential()).toBeUndefined()
    expect(await store.readCredential()).toBeNull()
  })
})

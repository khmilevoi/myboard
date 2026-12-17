import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { makeTokenStore } from './token-store'

describe('token store', () => {
  it('save then load returns it; clear then load returns null', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hw-tok-'))
    const store = makeTokenStore(dir)
    const t = { serverUrl: 'https://b', gatewayId: 'g1', token: 'secret' }
    expect(await store.load()).toBeNull()
    expect(await store.save(t)).toBeUndefined()
    expect(await store.load()).toEqual(t)
    expect(await store.clear()).toBeUndefined()
    expect(await store.load()).toBeNull()
    expect(await store.clear()).toBeUndefined()
  })
})

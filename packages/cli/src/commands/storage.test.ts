import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import { describe, expect, it } from 'vitest'

import {
  storageDelCommand,
  storageGetCommand,
  storageLsCommand,
  storageSetCommand,
} from './storage'
import { exitCode, makeTestContext } from './test-support'

describe('myboard storage', () => {
  it('get encodes the full key and prints the value', async () => {
    const { http, calls } = makeScriptedHttp({
      '/api/storage/w%3Ai%3Aabc%3Acard%2Fcat': [{ status: 200, body: { value: { n: 1 } } }],
    })
    const t = makeTestContext({ http })

    const result = await storageGetCommand(
      { name: 'storage-get', key: 'w:i:abc:card/cat' },
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls[0]?.url).toBe('/api/storage/w%3Ai%3Aabc%3Acard%2Fcat')
    expect(JSON.parse(t.out.join(''))).toEqual({ n: 1 })
  })

  it('get of a missing key prints null and exits 0', async () => {
    const { http } = makeScriptedHttp({ '/api/storage/root%3Anope': [{ status: 404 }] })
    const t = makeTestContext({ http })

    const result = await storageGetCommand({ name: 'storage-get', key: 'root:nope' }, t.context)
    expect(exitCode(t.io, result)).toBe(0)
    expect(JSON.parse(t.out.join(''))).toBeNull()
    expect(t.err).toEqual([])
  })

  it('a 403 storage_forbidden passes through', async () => {
    const { http } = makeScriptedHttp({
      '/api/storage/auth%3Ax': [
        {
          status: 403,
          body: { error: { code: 'storage_forbidden', message: 'This key is not reachable here' } },
        },
      ],
    })
    const t = makeTestContext({ http })

    const result = await storageGetCommand({ name: 'storage-get', key: 'auth:x' }, t.context)
    expect(exitCode(t.io, result)).toBe(1)
    expect(JSON.parse(t.err.join('')).error.code).toBe('storage_forbidden')
    expect(t.out).toEqual([])
  })

  it('set reads the value from stdin and PUTs { value }', async () => {
    const { http, calls } = makeScriptedHttp({ '/api/storage/root%3Aboards': [{ status: 204 }] })
    const t = makeTestContext({ http })
    t.io.readStdin = async () => '[{"id":"b1"}]'

    const result = await storageSetCommand(
      { name: 'storage-set', key: 'root:boards', value: { kind: 'stdin' } },
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls[0]).toMatchObject({ method: 'PUT', json: { value: [{ id: 'b1' }] } })
    expect(JSON.parse(t.out.join(''))).toEqual({ ok: true })
  })

  it('set with invalid JSON is a usage error and sends nothing', async () => {
    const { http, calls } = makeScriptedHttp({})
    const t = makeTestContext({ http })

    const result = await storageSetCommand(
      { name: 'storage-set', key: 'root:x', value: { kind: 'inline', text: '{nope' } },
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(2)
    expect(calls).toEqual([])
  })

  it('del sends DELETE', async () => {
    const { http, calls } = makeScriptedHttp({ '/api/storage/root%3Ax': [{ status: 204 }] })
    const t = makeTestContext({ http })

    const result = await storageDelCommand({ name: 'storage-del', key: 'root:x' }, t.context)
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls[0]?.method).toBe('DELETE')
    expect(JSON.parse(t.out.join(''))).toEqual({ ok: true })
  })

  it('ls passes the encoded prefix and prints the keys', async () => {
    const { http, calls } = makeScriptedHttp({
      '/api/storage?prefix=w%3Ai%3Aabc%3A': [{ status: 200, body: { keys: ['w:i:abc:x'] } }],
    })
    const t = makeTestContext({ http })

    const result = await storageLsCommand({ name: 'storage-ls', prefix: 'w:i:abc:' }, t.context)
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls[0]?.method).toBe('GET')
    expect(JSON.parse(t.out.join(''))).toEqual({ keys: ['w:i:abc:x'] })
  })
})

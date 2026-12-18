import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import { afterEach, describe, expect, it } from 'vitest'

import { BoardStore } from '../session/store'
import { statusCommand } from './status'
import { exitCode, makeTestContext } from './test-support'

const ACCOUNT = '/api/auth/account'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true })
})

async function storeDir(input: { credential: boolean }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mb-status-'))
  dirs.push(dir)
  if (input.credential) await fs.writeFile(path.join(dir, 'credential.json'), '{"id":"cred"}')
  return new BoardStore(dir)
}

describe('myboard status', () => {
  it('signed in prints the board, the account and exits 0', async () => {
    const { http, calls } = makeScriptedHttp({
      [ACCOUNT]: [
        {
          status: 200,
          body: { id: 'acc1', name: 'Owner', deviceLimit: 5, createdAt: '2026-01-01T00:00:00Z' },
        },
      ],
    })
    const t = makeTestContext({ http })
    const context = { ...t.context, store: await storeDir({ credential: true }) }

    const result = await statusCommand({ name: 'status' }, context)
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${ACCOUNT}`])
    expect(JSON.parse(t.out.join(''))).toEqual({
      board: 'local',
      url: 'http://localhost:5173',
      signedIn: true,
      account: { id: 'acc1', name: 'Owner' },
      credential: true,
    })
  })

  it('signed out still prints JSON on stdout and exits 3', async () => {
    const { http } = makeScriptedHttp({
      [ACCOUNT]: [{ status: 401, body: { code: 'session_missing' } }],
    })
    const t = makeTestContext({ http })
    const context = { ...t.context, store: await storeDir({ credential: false }) }

    const result = await statusCommand({ name: 'status' }, context)
    expect(exitCode(t.io, result)).toBe(3)
    expect(JSON.parse(t.out.join(''))).toEqual({
      board: 'local',
      url: 'http://localhost:5173',
      signedIn: false,
      account: null,
      credential: false,
    })
    expect(JSON.parse(t.err.join('')).error.code).toBe('not_signed_in')
  })

  it('signs in again with the saved passkey when the session expired', async () => {
    const { http } = makeScriptedHttp({
      [ACCOUNT]: [
        { status: 401, body: { code: 'session_missing' } },
        { status: 200, body: { id: 'acc1', name: 'Owner' } },
      ],
    })
    let relogins = 0
    const t = makeTestContext({
      http,
      relogin: async () => {
        relogins += 1
      },
    })
    const context = { ...t.context, store: await storeDir({ credential: true }) }

    const result = await statusCommand({ name: 'status' }, context)
    expect(exitCode(t.io, result)).toBe(0)
    expect(relogins).toBe(1)
    expect(JSON.parse(t.out.join('')).signedIn).toBe(true)
  })

  it('a server error is an API error, not a signed-out status', async () => {
    const { http } = makeScriptedHttp({ [ACCOUNT]: [{ status: 500 }] })
    const t = makeTestContext({ http })
    const context = { ...t.context, store: await storeDir({ credential: true }) }

    const result = await statusCommand({ name: 'status' }, context)
    expect(exitCode(t.io, result)).toBe(1)
    expect(t.out).toEqual([])
  })
})

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { runCli, type CliIo } from '../run'
import { loginCommand } from './login'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true })
})

async function makeIo() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'mb-login-'))
  dirs.push(home)
  const out: string[] = []
  const err: string[] = []
  const requests: string[] = []
  const io: CliIo = {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    readStdin: async () => '',
    env: { MYBOARD_HOME: home },
    homeDir: home,
    hostname: 'pc',
    fetch: (async (input: string | URL | Request) => {
      requests.push(String(input))
      return new Response(null, { status: 500 })
    }) as typeof fetch,
    now: () => 0,
    sleep: async () => {},
  }
  return { io, out, err, requests }
}

describe('myboard login', () => {
  it('without a saved passkey answers not signed in and sends nothing', async () => {
    const t = await makeIo()
    const code = await runCli(['login', '--board', 'local'], t.io, { login: loginCommand })
    expect(code).toBe(3)
    expect(JSON.parse(t.err.join('')).error.code).toBe('not_signed_in')
    expect(t.requests).toEqual([])
  })

  it('refuses a malformed add code with a usage error', async () => {
    const t = await makeIo()
    const code = await runCli(['login', '--board', 'local', '--code', 'OOOO-OOOO'], t.io, {
      login: loginCommand,
    })
    expect(code).toBe(2)
    expect(JSON.parse(t.err.join('')).error.code).toBe('invalid_add_code')
    expect(t.requests).toEqual([])
  })
})

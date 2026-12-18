import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { generateRegistrationOptions } from '@simplewebauthn/server'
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

  it('writes the approval prompt and retry warnings to stderr and only JSON to stdout', async () => {
    const t = await makeIo()
    const options = await generateRegistrationOptions({
      rpName: 'Board',
      rpID: 'localhost',
      userName: 'Owner',
      attestationType: 'none',
      authenticatorSelection: { userVerification: 'required', residentKey: 'required' },
      supportedAlgorithmIDs: [-7, -8],
    })
    const pending = [new Response(null, { status: 503 }), Response.json({ status: 'approved' })]
    t.io.fetch = (async (input: string | URL | Request) => {
      const { pathname } = new URL(input instanceof Request ? input.url : String(input))
      if (pathname === '/api/auth/devices/register/options') return Response.json({ options })
      if (pathname === '/api/auth/devices/register/verify') return Response.json({ ok: true })
      if (pathname === '/api/auth/devices/pending-status') {
        return pending.shift() ?? Response.json({ status: 'pending' })
      }
      if (pathname === '/api/auth/devices/claim-session') {
        return Response.json({ status: 'approved' })
      }
      return new Response(null, { status: 404 })
    }) as typeof fetch

    const code = await runCli(['login', '--board', 'local', '--code', 'ABCD-EFGH'], t.io, {
      login: loginCommand,
    })
    expect(code).toBe(0)
    expect(JSON.parse(t.out.join('')).board).toBe('local')
    const stderr = t.err.join('')
    expect(stderr).toContain('Open Устройства on your phone and approve')
    expect(stderr).toContain('Checking the approval failed with HTTP 503, retrying\n')
  })
})

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { BoardTarget } from '../config/profiles'
import { ApiError, UsageError } from '../errors'
import { BoardStore } from '../session/store'
import { TEST_ORIGIN } from '../webauthn/test-credential'
import { inviteTokenFrom, loginWithInvite } from './invite'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true })
})
async function tempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mb-invite-'))
  dirs.push(dir)
  return new BoardStore(path.join(dir, 'board'))
}

const target: BoardTarget = { name: 'local', url: TEST_ORIGIN, origin: TEST_ORIGIN }
const TOKEN = 'abcDEF0123456789_-xyz'
const INVITE_URL = `${TEST_ORIGIN}/activate?token=${TOKEN}`

function makeRegistrationOptions() {
  return generateRegistrationOptions({
    rpName: 'Board',
    rpID: 'localhost',
    userName: 'Board device',
    attestationType: 'none',
    authenticatorSelection: { userVerification: 'required', residentKey: 'required' },
    supportedAlgorithmIDs: [-7, -8],
  })
}

describe('inviteTokenFrom', () => {
  it('reads the token of an /activate link on the target board', () => {
    expect(inviteTokenFrom(INVITE_URL, TEST_ORIGIN)).toBe(TOKEN)
  })

  it('refuses a link to another board', () => {
    const result = inviteTokenFrom(`https://evil.test/activate?token=${TOKEN}`, TEST_ORIGIN)
    expect(result).toBeInstanceOf(UsageError)
    expect((result as UsageError).code).toBe('wrong_board')
  })

  it('refuses a link without a usable token', () => {
    for (const url of [
      `${TEST_ORIGIN}/activate`,
      `${TEST_ORIGIN}/activate?token=short`,
      `${TEST_ORIGIN}/add-device?token=${TOKEN}`,
      'not a url',
    ]) {
      const result = inviteTokenFrom(url, TEST_ORIGIN)
      expect(result).toBeInstanceOf(UsageError)
      expect((result as UsageError).code).toBe('invalid_invite')
    }
  })
})

describe('loginWithInvite', () => {
  it('registers a new account on the invite and saves the passkey', async () => {
    const options = await makeRegistrationOptions()
    const { http, calls } = makeScriptedHttp({
      '/api/auth/register/options': [{ status: 200, body: { options, invite: { expiresAt: 9 } } }],
      '/api/auth/register/verify': [
        { status: 200, body: { accountId: 'acc-1', credentialId: 'server-cid' } },
      ],
    })
    const store = await tempStore()
    const persist = vi.fn(async () => {})

    const result = await loginWithInvite({
      http,
      store,
      target,
      inviteUrl: INVITE_URL,
      accountName: 'agent',
      now: () => 5,
      persist,
    })
    if (result instanceof Error) throw result

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'POST /api/auth/register/options',
      'POST /api/auth/register/verify',
    ])
    expect(calls[0]?.json).toEqual({ token: TOKEN })
    const verifyBody = calls[1]?.json as {
      token: string
      name: string
      attestationResponse: RegistrationResponseJSON
    }
    expect(verifyBody.token).toBe(TOKEN)
    expect(verifyBody.name).toBe('agent')
    const verification = await verifyRegistrationResponse({
      response: verifyBody.attestationResponse,
      expectedChallenge: options.challenge,
      expectedOrigin: TEST_ORIGIN,
      expectedRPID: 'localhost',
      requireUserVerification: true,
    })
    expect(verification.verified).toBe(true)

    const saved = await store.readCredential()
    if (saved instanceof Error || saved === null) throw new Error('credential not saved')
    expect(saved.credentialId).toBe(verifyBody.attestationResponse.id)
    expect(saved.createdAt).toBe(5)
    expect(result).toEqual({ accountId: 'acc-1', credentialId: saved.credentialId })
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('refuses a foreign invite before any request', async () => {
    const { http, calls } = makeScriptedHttp({})
    const result = await loginWithInvite({
      http,
      store: await tempStore(),
      target,
      inviteUrl: `https://evil.test/activate?token=${TOKEN}`,
      accountName: 'agent',
      now: () => 0,
      persist: async () => {},
    })
    expect((result as UsageError).code).toBe('wrong_board')
    expect(calls).toHaveLength(0)
  })

  it('refuses a missing token', async () => {
    const { http, calls } = makeScriptedHttp({})
    const result = await loginWithInvite({
      http,
      store: await tempStore(),
      target,
      inviteUrl: `${TEST_ORIGIN}/activate`,
      accountName: 'agent',
      now: () => 0,
      persist: async () => {},
    })
    expect(result).toBeInstanceOf(UsageError)
    expect(calls).toHaveLength(0)
  })

  it('refuses an account name the board would reject', async () => {
    const { http, calls } = makeScriptedHttp({})
    const result = await loginWithInvite({
      http,
      store: await tempStore(),
      target,
      inviteUrl: INVITE_URL,
      accountName: 'x'.repeat(41),
      now: () => 0,
      persist: async () => {},
    })
    expect((result as UsageError).code).toBe('invalid_name')
    expect(calls).toHaveLength(0)
  })

  it('passes the board code through when the invite is spent', async () => {
    const { http } = makeScriptedHttp({
      '/api/auth/register/options': [
        { status: 409, body: { code: 'invite_consumed', canLogin: true } },
      ],
    })
    const store = await tempStore()
    const result = await loginWithInvite({
      http,
      store,
      target,
      inviteUrl: INVITE_URL,
      accountName: 'agent',
      now: () => 0,
      persist: async () => {},
    })
    expect(result).toBeInstanceOf(ApiError)
    expect((result as ApiError).code).toBe('invite_consumed')
    expect(await store.readCredential()).toBeNull()
  })
})

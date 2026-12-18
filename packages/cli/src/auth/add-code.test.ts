import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { makeScriptedHttp, type ScriptedStep } from '@shared/http/test/scripted-http'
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
import { addCodeFrom, loginWithAddCode, normalizeAddCode } from './add-code'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true })
})
async function tempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mb-add-code-'))
  dirs.push(dir)
  return new BoardStore(path.join(dir, 'board'))
}

const target: BoardTarget = { name: 'local', url: TEST_ORIGIN, origin: TEST_ORIGIN }

function makeRegistrationOptions() {
  return generateRegistrationOptions({
    rpName: 'Board',
    rpID: 'localhost',
    userName: 'Owner',
    attestationType: 'none',
    authenticatorSelection: { userVerification: 'required', residentKey: 'required' },
    supportedAlgorithmIDs: [-7, -8],
  })
}

/** A clock that only moves when the flow sleeps, so polling is deterministic. */
function makeClock() {
  let time = 1_000
  return {
    now: () => time,
    sleep: vi.fn(async (ms: number) => {
      time += ms
    }),
  }
}

async function setup(input: {
  pending: ScriptedStep[]
  claim?: ScriptedStep[]
  timeoutMs?: number
}) {
  const options = await makeRegistrationOptions()
  const scripted = makeScriptedHttp({
    '/api/auth/devices/register/options': [{ status: 200, body: { options } }],
    '/api/auth/devices/register/verify': [{ status: 200, body: { credentialId: 'server-cid' } }],
    '/api/auth/devices/pending-status': input.pending,
    '/api/auth/devices/claim-session': input.claim ?? [],
  })
  const store = await tempStore()
  const clock = makeClock()
  const persist = vi.fn(async () => {})
  const onPending = vi.fn()
  const warn = vi.fn()
  // Snapshot the store when the first poll goes out: the credential must already be saved.
  const credentialAtFirstPoll: { value: unknown } = { value: undefined }
  const http = {
    ...scripted.http,
    get: async (url: string, opts?: Parameters<typeof scripted.http.get>[1]) => {
      if (url === '/api/auth/devices/pending-status' && credentialAtFirstPoll.value === undefined) {
        credentialAtFirstPoll.value = await store.readCredential()
      }
      return scripted.http.get(url, opts)
    },
  }
  const run = () =>
    loginWithAddCode({
      http,
      store,
      target,
      code: 'abcd-efgh',
      hostname: 'KHMIL-PC',
      now: clock.now,
      sleep: clock.sleep,
      onPending,
      warn,
      persist,
      pollIntervalMs: 2_000,
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
    })
  return {
    options,
    calls: scripted.calls,
    store,
    clock,
    persist,
    onPending,
    warn,
    credentialAtFirstPoll,
    run,
  }
}

describe('normalizeAddCode', () => {
  it('accepts the formatted, lowercase and bare forms', () => {
    expect(normalizeAddCode('abcd-efgh')).toBe('ABCDEFGH')
    expect(normalizeAddCode('ABCDEFGH')).toBe('ABCDEFGH')
    expect(normalizeAddCode(' abcd efgh ')).toBe('ABCDEFGH')
  })

  it('rejects letters outside the Crockford alphabet and wrong lengths', () => {
    expect(normalizeAddCode('ABCDEFGI')).toBeNull()
    expect(normalizeAddCode('ABCDEFGL')).toBeNull()
    expect(normalizeAddCode('ABCDEFGO')).toBeNull()
    expect(normalizeAddCode('ABCDEFGU')).toBeNull()
    expect(normalizeAddCode('ABCDEFG')).toBeNull()
  })
})

describe('addCodeFrom', () => {
  it('takes the code out of an /add-device link on the target board', () => {
    expect(addCodeFrom('http://localhost/add-device?token=ABCDEFGH', TEST_ORIGIN)).toBe('ABCDEFGH')
  })

  it('refuses a link minted on another board', () => {
    const result = addCodeFrom('https://evil.test/add-device?token=ABCDEFGH', TEST_ORIGIN)
    expect(result).toBeInstanceOf(UsageError)
    expect((result as UsageError).code).toBe('wrong_board')
  })

  it('refuses a malformed code', () => {
    const result = addCodeFrom('ABCD-EFGU', TEST_ORIGIN)
    expect(result).toBeInstanceOf(UsageError)
    expect((result as UsageError).code).toBe('invalid_add_code')
  })
})

describe('loginWithAddCode', () => {
  it('runs the /add-device sequence and claims the session once approved', async () => {
    const t = await setup({
      pending: [
        { status: 200, body: { status: 'pending' } },
        { status: 200, body: { status: 'pending' } },
        { status: 200, body: { status: 'approved' } },
      ],
      claim: [{ status: 200, body: { status: 'approved', credentialId: 'server-cid' } }],
    })

    const result = await t.run()
    if (result instanceof Error) throw result

    expect(t.calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'POST /api/auth/devices/register/options',
      'POST /api/auth/devices/register/verify',
      'GET /api/auth/devices/pending-status',
      'GET /api/auth/devices/pending-status',
      'GET /api/auth/devices/pending-status',
      'POST /api/auth/devices/claim-session',
    ])
    expect(t.calls[0]?.json).toEqual({ token: 'ABCDEFGH' })
    const verifyBody = t.calls[1]?.json as {
      token: string
      attestationResponse: RegistrationResponseJSON
    }
    expect(verifyBody.token).toBe('ABCDEFGH')
    const verification = await verifyRegistrationResponse({
      response: verifyBody.attestationResponse,
      expectedChallenge: t.options.challenge,
      expectedOrigin: TEST_ORIGIN,
      expectedRPID: 'localhost',
      requireUserVerification: true,
    })
    expect(verification.verified).toBe(true)

    const saved = await t.store.readCredential()
    if (saved instanceof Error || saved === null) throw new Error('credential not saved')
    expect(saved.credentialId).toBe(verifyBody.attestationResponse.id)
    expect(t.credentialAtFirstPoll.value).toEqual(saved)
    expect(result).toEqual({ credentialId: saved.credentialId })

    expect(t.onPending).toHaveBeenCalledWith('CLI · KHMIL-PC')
    expect(t.clock.sleep).toHaveBeenCalledTimes(2)
    expect(t.clock.sleep).toHaveBeenCalledWith(2_000)
    // Once after verify (the pending ticket) and once after the claim (the session).
    expect(t.persist).toHaveBeenCalledTimes(2)
  })

  it('deletes the credential when the owner denies the device', async () => {
    const t = await setup({ pending: [{ status: 200, body: { status: 'denied' } }] })

    const result = await t.run()
    expect(result).toBeInstanceOf(ApiError)
    expect((result as ApiError).code).toBe('device_denied')
    expect(await t.store.readCredential()).toBeNull()
  })

  it('treats a claim that answers denied as a denial', async () => {
    const t = await setup({
      pending: [{ status: 200, body: { status: 'approved' } }],
      claim: [{ status: 200, body: { status: 'denied' } }],
    })

    const result = await t.run()
    expect((result as ApiError).code).toBe('device_denied')
    expect(await t.store.readCredential()).toBeNull()
  })

  it('gives up after the timeout and keeps the credential for a later approval', async () => {
    const t = await setup({
      pending: Array.from({ length: 10 }, () => ({ status: 200, body: { status: 'pending' } })),
      timeoutMs: 6_000,
    })

    const result = await t.run()
    expect(result).toBeInstanceOf(ApiError)
    expect((result as ApiError).code).toBe('approval_timeout')
    const saved = await t.store.readCredential()
    expect(saved).not.toBeNull()
    expect(saved).not.toBeInstanceOf(Error)
    expect(t.calls.some((call) => call.url === '/api/auth/devices/claim-session')).toBe(false)
  })

  it('keeps polling through a network blip', async () => {
    const t = await setup({
      pending: ['network-error', { status: 200, body: { status: 'approved' } }],
      claim: [{ status: 200, body: { status: 'approved', credentialId: 'server-cid' } }],
    })

    const result = await t.run()
    expect(result).not.toBeInstanceOf(Error)
    expect(t.warn).toHaveBeenCalledTimes(1)
    expect(t.warn.mock.calls[0]?.[0]).toMatch(/^Checking the approval failed, retrying: /)
  })

  it('warns through the callback, not the console, when a poll answers 5xx', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = await setup({
      pending: [
        { status: 503, body: {} },
        { status: 200, body: { status: 'approved' } },
      ],
      claim: [{ status: 200, body: { status: 'approved', credentialId: 'server-cid' } }],
    })

    const result = await t.run()
    expect(result).not.toBeInstanceOf(Error)
    expect(t.warn).toHaveBeenCalledWith('Checking the approval failed with HTTP 503, retrying')
    expect(consoleWarn).not.toHaveBeenCalled()
    consoleWarn.mockRestore()
  })

  it('reports a code the board rejects as add_token_invalid', async () => {
    const store = await tempStore()
    const { http, calls } = makeScriptedHttp({
      '/api/auth/devices/register/options': [{ status: 400, body: { code: 'add_token_invalid' } }],
    })
    const clock = makeClock()

    const result = await loginWithAddCode({
      http,
      store,
      target,
      code: 'ABCDEFGH',
      hostname: 'pc',
      now: clock.now,
      sleep: clock.sleep,
      onPending: () => {},
      warn: () => {},
      persist: async () => {},
    })
    expect(result).toBeInstanceOf(ApiError)
    expect((result as ApiError).code).toBe('add_token_invalid')
    expect(calls).toHaveLength(1)
    expect(await store.readCredential()).toBeNull()
  })

  it('refuses a code with I, L, O or U before any request', async () => {
    const store = await tempStore()
    const { http, calls } = makeScriptedHttp({})
    const clock = makeClock()

    for (const code of ['ABCDEFGI', 'ABCDEFGL', 'ABCDEFGO', 'ABCDEFGU']) {
      const result = await loginWithAddCode({
        http,
        store,
        target,
        code,
        hostname: 'pc',
        now: clock.now,
        sleep: clock.sleep,
        onPending: () => {},
        warn: () => {},
        persist: async () => {},
      })
      expect(result).toBeInstanceOf(UsageError)
    }
    expect(calls).toHaveLength(0)
  })
})

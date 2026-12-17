import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import type { GatewayConfig } from '../config'
import { RegistrationCodeMissingError, ServerUnreachableError } from '../errors'
import { makeTokenStore } from '../state/token-store'
import { makeRecordingLogger } from '../testing/recording-logger'
import { ensureRegistered, forgetRevokedToken } from './registration'
import type { ServerClient } from './server-client'

async function setup(overrides: Partial<GatewayConfig> = {}) {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hw-reg-'))
  const config: GatewayConfig = {
    serverUrl: 'https://board',
    stateDir,
    label: 'pi',
    registrationCode: null,
    sessionIntervalMs: 300_000,
    ...overrides,
  }
  const store = makeTokenStore(stateDir)
  const log = makeRecordingLogger()
  const registerCalls: { code: string; label: string }[] = []
  const client = {
    register: async (body: { code: string; label: string }) => {
      registerCalls.push(body)
      return { gatewayId: 'g-new', token: 'tok-new-secret' }
    },
  } as unknown as ServerClient
  return { config, store, log, client, registerCalls }
}

describe('ensureRegistered', () => {
  it('uses a stored token for the same server and does not call register even with a code', async () => {
    const { config, store, log, client, registerCalls } = await setup({
      registrationCode: 'code-123456',
    })
    const stored = { serverUrl: 'https://board', gatewayId: 'g1', token: 'old-token' }
    await store.save(stored)
    expect(await ensureRegistered({ config, store, client, log })).toEqual(stored)
    expect(registerCalls).toEqual([])
    expect(log.lines.some((l) => l.msg === 'registration code ignored: token present')).toBe(true)
  })

  it('registers with the code and persists the token', async () => {
    const { config, store, log, client, registerCalls } = await setup({
      registrationCode: 'code-123456',
    })
    const res = await ensureRegistered({ config, store, client, log })
    expect(res).toEqual({ serverUrl: 'https://board', gatewayId: 'g-new', token: 'tok-new-secret' })
    expect(registerCalls).toEqual([{ code: 'code-123456', label: 'pi' }])
    expect(await store.load()).toEqual(res)
  })

  it('returns RegistrationCodeMissingError with no token and no code', async () => {
    const { config, store, log, client } = await setup()
    expect(await ensureRegistered({ config, store, client, log })).toBeInstanceOf(
      RegistrationCodeMissingError,
    )
  })

  it('keeps the old token file when registering against a new server fails', async () => {
    const { config, store, log } = await setup({ registrationCode: 'code-123456' })
    const old = { serverUrl: 'https://other', gatewayId: 'g0', token: 'old-token' }
    await store.save(old)
    const client = {
      register: async () => new ServerUnreachableError(),
    } as unknown as ServerClient
    expect(await ensureRegistered({ config, store, client, log })).toBeInstanceOf(
      ServerUnreachableError,
    )
    expect(await store.load()).toEqual(old)
  })

  it('never logs the token or the code', async () => {
    const { config, store, log, client } = await setup({ registrationCode: 'code-123456' })
    await ensureRegistered({ config, store, client, log })
    await ensureRegistered({ config, store, client, log })
    await forgetRevokedToken(store, log)
    const text = JSON.stringify(log.lines)
    expect(text).not.toContain('tok-new-secret')
    expect(text).not.toContain('code-123456')
  })
})

describe('forgetRevokedToken', () => {
  it('clears the file and logs', async () => {
    const { store, log } = await setup()
    await store.save({ serverUrl: 'https://board', gatewayId: 'g', token: 't' })
    expect(await forgetRevokedToken(store, log)).toBeUndefined()
    expect(await store.load()).toBeNull()
    expect(log.lines.some((l) => l.msg === 'gateway token revoked')).toBe(true)
  })
})

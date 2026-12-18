import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import { describe, expect, it } from 'vitest'

import { signInWithCredential } from '../auth/sign-in'
import { ApiError, NotSignedInError, TransportError } from '../errors'
import { makeLoginOptions, makeVerifiedCredential, TEST_ORIGIN } from '../webauthn/test-credential'
import { ApiClient } from './api-client'

const MANIFEST = '/api/agent/manifest'

async function makeLoginSteps(verifyStatus: number, verifyBody: unknown) {
  const { credential } = await makeVerifiedCredential()
  const options = await makeLoginOptions(credential.credentialId)
  return {
    credential,
    script: {
      '/api/auth/login/options': [{ status: 200, body: { options } }],
      '/api/auth/login/verify': [{ status: verifyStatus, body: verifyBody }],
    },
  }
}

describe('ApiClient', () => {
  it('returns status and body of a 2xx answer', async () => {
    const { http, calls } = makeScriptedHttp({
      '/api/agent/boards/b1/widgets': [{ status: 201, body: { instanceId: 'w1' } }],
    })
    const api = new ApiClient({ http, relogin: null })

    const result = await api.request('POST', '/api/agent/boards/b1/widgets', { typeId: 'clock' })
    expect(result).toEqual({ status: 201, body: { instanceId: 'w1' } })
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: '/api/agent/boards/b1/widgets',
        json: { typeId: 'clock' },
      }),
    ])
  })

  it('sends no body when none is given', async () => {
    const { http, calls } = makeScriptedHttp({ [MANIFEST]: [{ status: 200, body: {} }] })
    await new ApiClient({ http, relogin: null }).request('GET', MANIFEST)
    expect(calls[0]?.json).toBeUndefined()
  })

  it('401 then relogin then 200 returns the retry body', async () => {
    const { credential, script } = await makeLoginSteps(200, { accountId: 'a1' })
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [
        { status: 401, body: { code: 'unauthenticated' } },
        { status: 200, body: { version: 1 } },
      ],
      ...script,
    })
    const api = new ApiClient({
      http,
      relogin: () => signInWithCredential({ http, credential, origin: TEST_ORIGIN }),
    })

    expect(await api.request('GET', MANIFEST)).toEqual({ status: 200, body: { version: 1 } })
    expect(calls.map((call) => call.url)).toEqual([
      MANIFEST,
      '/api/auth/login/options',
      '/api/auth/login/verify',
      MANIFEST,
    ])
  })

  it('relogin is attempted once only', async () => {
    let relogins = 0
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [{ status: 401 }, { status: 401 }],
    })
    const api = new ApiClient({
      http,
      relogin: async () => {
        relogins += 1
      },
    })

    const result = await api.request('GET', MANIFEST)
    expect(result).toBeInstanceOf(NotSignedInError)
    expect((result as NotSignedInError).code).toBe('not_signed_in')
    expect(relogins).toBe(1)
    expect(calls).toHaveLength(2)
  })

  it('no credential: NotSignedInError without any login request', async () => {
    const { http, calls } = makeScriptedHttp({ [MANIFEST]: [{ status: 401 }] })
    const result = await new ApiClient({ http, relogin: null }).request('GET', MANIFEST)

    expect(result).toBeInstanceOf(NotSignedInError)
    expect((result as NotSignedInError).code).toBe('not_signed_in')
    expect(calls.map((call) => call.url)).toEqual([MANIFEST])
  })

  it('relogin failing with 403 device_disabled gives NotSignedInError device_disabled', async () => {
    const { credential, script } = await makeLoginSteps(403, { code: 'device_disabled' })
    const { http, calls } = makeScriptedHttp({ [MANIFEST]: [{ status: 401 }], ...script })
    const api = new ApiClient({
      http,
      relogin: () => signInWithCredential({ http, credential, origin: TEST_ORIGIN }),
    })

    const result = await api.request('GET', MANIFEST)
    expect(result).toBeInstanceOf(NotSignedInError)
    expect((result as NotSignedInError).code).toBe('device_disabled')
    expect(calls.filter((call) => call.url === MANIFEST)).toHaveLength(1)
  })

  it('a relogin that fails with another error becomes NotSignedInError keeping its code', async () => {
    const { http } = makeScriptedHttp({ [MANIFEST]: [{ status: 401 }] })
    const api = new ApiClient({
      http,
      relogin: async () => new ApiError({ status: 500, code: 'boom', message: 'Boom' }),
    })

    const result = await api.request('GET', MANIFEST)
    expect(result).toBeInstanceOf(NotSignedInError)
    expect((result as NotSignedInError).code).toBe('boom')
  })

  it('a relogin that cannot reach the board stays a TransportError', async () => {
    const { http } = makeScriptedHttp({ [MANIFEST]: [{ status: 401 }] })
    const api = new ApiClient({
      http,
      relogin: async () => new TransportError({ message: 'Cannot reach the board' }),
    })

    expect(await api.request('GET', MANIFEST)).toBeInstanceOf(TransportError)
  })

  it('422 module error keeps code and message', async () => {
    const { http } = makeScriptedHttp({
      '/api/modules/cats/actions/comment': [
        { status: 422, body: { error: { code: 'week_closed', message: 'The week is closed' } } },
      ],
    })
    const result = await new ApiClient({ http, relogin: null }).request(
      'POST',
      '/api/modules/cats/actions/comment',
      {},
    )

    expect(result).toBeInstanceOf(ApiError)
    expect(result).toMatchObject({
      status: 422,
      code: 'week_closed',
      message: 'The week is closed',
    })
  })

  it('zod 422 becomes validation_failed', async () => {
    const { http } = makeScriptedHttp({
      '/api/storage/root%3Aboards': [
        { status: 422, body: { errors: [{ path: ['value'], message: 'Required' }] } },
      ],
    })
    const result = await new ApiClient({ http, relogin: null }).request(
      'PUT',
      '/api/storage/root%3Aboards',
      {},
    )

    expect(result).toBeInstanceOf(ApiError)
    expect(result).toMatchObject({ code: 'validation_failed', message: 'value: Required' })
  })

  it('maps a transport failure to the CLI TransportError', async () => {
    const { http } = makeScriptedHttp({ [MANIFEST]: ['network-error'] })
    const result = await new ApiClient({ http, relogin: null }).request('GET', MANIFEST)

    expect(result).toBeInstanceOf(TransportError)
    expect((result as TransportError).code).toBe('network')
  })
})

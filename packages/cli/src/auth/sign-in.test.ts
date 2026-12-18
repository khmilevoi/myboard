import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import type { AuthenticationResponseJSON } from '@simplewebauthn/server'
import { describe, expect, it } from 'vitest'

import { AuthenticatorError, NotSignedInError, TransportError } from '../errors'
import {
  makeLoginOptions,
  makeVerifiedCredential,
  TEST_ORIGIN,
  verifyLoginAssertion,
} from '../webauthn/test-credential'
import { signInWithCredential } from './sign-in'

describe('signInWithCredential', () => {
  it('sends the credential hint and an assertion the board verifies', async () => {
    const { credential, publicKey } = await makeVerifiedCredential()
    const options = await makeLoginOptions(credential.credentialId)
    const { http, calls } = makeScriptedHttp({
      '/api/auth/login/options': [{ status: 200, body: { options } }],
      '/api/auth/login/verify': [
        { status: 200, body: { accountId: 'a1', credentialId: credential.credentialId } },
      ],
    })

    const result = await signInWithCredential({ http, credential, origin: TEST_ORIGIN })
    expect(result).toBeUndefined()

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'POST /api/auth/login/options',
      'POST /api/auth/login/verify',
    ])
    expect(calls[0]?.json).toEqual({ credentialIdHint: credential.credentialId })

    const verifyBody = calls[1]?.json as { authenticationResponse: AuthenticationResponseJSON }
    const { authenticationResponse } = verifyBody
    expect(
      await verifyLoginAssertion({
        assertion: authenticationResponse,
        challenge: options.challenge,
        credentialId: credential.credentialId,
        publicKey,
      }),
    ).toBe(true)
  })

  it('answers a refused verify with NotSignedInError carrying the server code', async () => {
    const { credential } = await makeVerifiedCredential()
    const options = await makeLoginOptions(credential.credentialId)
    const { http } = makeScriptedHttp({
      '/api/auth/login/options': [{ status: 200, body: { options } }],
      '/api/auth/login/verify': [{ status: 403, body: { code: 'device_disabled' } }],
    })

    const result = await signInWithCredential({ http, credential, origin: TEST_ORIGIN })
    expect(result).toBeInstanceOf(NotSignedInError)
    expect((result as NotSignedInError).code).toBe('device_disabled')
  })

  it('answers a refused options request with NotSignedInError and sends no assertion', async () => {
    const { credential } = await makeVerifiedCredential()
    const { http, calls } = makeScriptedHttp({
      '/api/auth/login/options': [{ status: 429, body: { code: 'rate_limited' } }],
    })

    const result = await signInWithCredential({ http, credential, origin: TEST_ORIGIN })
    expect(result).toBeInstanceOf(NotSignedInError)
    expect((result as NotSignedInError).code).toBe('rate_limited')
    expect(calls).toHaveLength(1)
  })

  it('answers a malformed options envelope with NotSignedInError', async () => {
    const { credential } = await makeVerifiedCredential()
    const { http } = makeScriptedHttp({
      '/api/auth/login/options': [{ status: 200, body: { nope: true } }],
    })

    const result = await signInWithCredential({ http, credential, origin: TEST_ORIGIN })
    expect(result).toBeInstanceOf(NotSignedInError)
    expect((result as NotSignedInError).code).toBe('unexpected_response')
  })

  it('passes the authenticator refusal through', async () => {
    const { credential } = await makeVerifiedCredential()
    const options = await makeLoginOptions(credential.credentialId)
    const { http } = makeScriptedHttp({
      '/api/auth/login/options': [{ status: 200, body: { options } }],
    })

    const result = await signInWithCredential({
      http,
      credential,
      origin: 'https://elsewhere.example',
    })
    expect(result).toBeInstanceOf(AuthenticatorError)
    expect((result as AuthenticatorError).code).toBe('rp_mismatch')
  })

  it('reports a transport failure as the CLI TransportError', async () => {
    const { credential } = await makeVerifiedCredential()
    const { http } = makeScriptedHttp({ '/api/auth/login/options': ['network-error'] })

    const result = await signInWithCredential({ http, credential, origin: TEST_ORIGIN })
    expect(result).toBeInstanceOf(TransportError)
    expect((result as TransportError).code).toBe('network')
  })
})

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server'
import { describe, expect, it } from 'vitest'

import { AuthenticatorError } from '../errors'
import { registerCredential, signAssertion } from './authenticator'
import { toBase64Url } from './base64url'

const ORIGIN = 'http://localhost'

async function makeRegistrationOptions() {
  return generateRegistrationOptions({
    rpName: 'Board',
    rpID: 'localhost',
    userName: 'agent',
    attestationType: 'none',
    authenticatorSelection: { userVerification: 'required', residentKey: 'required' },
    supportedAlgorithmIDs: [-7, -8],
  })
}

async function registerVerified() {
  const options = await makeRegistrationOptions()
  const registered = registerCredential(options, ORIGIN, 0)
  if (registered instanceof Error) throw registered
  const verification = await verifyRegistrationResponse({
    response: registered.response,
    expectedChallenge: options.challenge,
    expectedOrigin: ORIGIN,
    expectedRPID: 'localhost',
    requireUserVerification: true,
  })
  return { options, registered, verification }
}

describe('registerCredential', () => {
  it('produces an attestation the server verifies', async () => {
    const { options, registered, verification } = await registerVerified()

    expect(verification.verified).toBe(true)
    expect(verification.registrationInfo?.credential.id).toBe(registered.credential.credentialId)
    expect(registered.credential.userHandle).toBe(options.user.id)
    expect(registered.credential.rpId).toBe('localhost')
    expect(registered.credential.createdAt).toBe(0)
    expect(registered.response.id).toBe(registered.credential.credentialId)
  })

  it('refuses options without ES256', async () => {
    const options = await makeRegistrationOptions()
    const result = registerCredential(
      { ...options, pubKeyCredParams: [{ type: 'public-key', alg: -257 }] },
      ORIGIN,
      0,
    )
    expect(result).toBeInstanceOf(AuthenticatorError)
    expect((result as AuthenticatorError).code).toBe('unsupported_algorithm')
  })

  it('refuses an rpId that is not the origin host', async () => {
    const options = await makeRegistrationOptions()
    const result = registerCredential(
      { ...options, rp: { ...options.rp, id: 'example.com' } },
      ORIGIN,
      0,
    )
    expect(result).toBeInstanceOf(AuthenticatorError)
    expect((result as AuthenticatorError).code).toBe('rp_mismatch')
  })

  it('accepts an rpId that is a registrable suffix of the origin host', async () => {
    const options = await makeRegistrationOptions()
    const result = registerCredential(
      { ...options, rp: { ...options.rp, id: 'iiskelo.com' } },
      'https://board-dev.iiskelo.com',
      0,
    )
    expect(result).not.toBeInstanceOf(Error)
  })
})

describe('signAssertion', () => {
  it('produces assertions the server verifies, repeatedly', async () => {
    const { registered, verification } = await registerVerified()
    const info = verification.registrationInfo
    if (!info) throw new Error('registration info missing')

    for (let round = 0; round < 2; round += 1) {
      const options = await generateAuthenticationOptions({
        rpID: 'localhost',
        userVerification: 'required',
        allowCredentials: [{ id: registered.credential.credentialId }],
      })
      const assertion = signAssertion(options, registered.credential, ORIGIN)
      if (assertion instanceof Error) throw assertion

      const result = await verifyAuthenticationResponse({
        response: assertion,
        expectedChallenge: options.challenge,
        expectedOrigin: ORIGIN,
        expectedRPID: 'localhost',
        requireUserVerification: true,
        credential: { id: info.credential.id, publicKey: info.credential.publicKey, counter: 0 },
      })
      expect(result.verified).toBe(true)
      expect(assertion.response.userHandle).toBe(registered.credential.userHandle)
    }
  })

  it('signs for a discoverable request with no allowCredentials', async () => {
    const { registered } = await registerVerified()
    const options = await generateAuthenticationOptions({
      rpID: 'localhost',
      userVerification: 'required',
    })
    const assertion = signAssertion(options, registered.credential, ORIGIN)
    expect(assertion).not.toBeInstanceOf(Error)
  })

  it('refuses when allowCredentials does not name our credential', async () => {
    const { registered } = await registerVerified()
    const options = await generateAuthenticationOptions({
      rpID: 'localhost',
      userVerification: 'required',
      allowCredentials: [{ id: toBase64Url(new Uint8Array(32).fill(7)) }],
    })
    const result = signAssertion(options, registered.credential, ORIGIN)
    expect(result).toBeInstanceOf(AuthenticatorError)
    expect((result as AuthenticatorError).code).toBe('credential_not_allowed')
  })

  it('refuses an rpId that is not the origin host', async () => {
    const { registered } = await registerVerified()
    const options = await generateAuthenticationOptions({
      rpID: 'example.com',
      userVerification: 'required',
    })
    const result = signAssertion(options, registered.credential, ORIGIN)
    expect(result).toBeInstanceOf(AuthenticatorError)
    expect((result as AuthenticatorError).code).toBe('rp_mismatch')
  })
})

// Test-only: imports `@simplewebauthn/server` at runtime, so production code must never import it.
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server'

import { registerCredential } from './authenticator'

export const TEST_ORIGIN = 'http://localhost'
const TEST_RP_ID = 'localhost'

/** A software passkey registered the way the board registers one, plus what the board stores. */
export async function makeVerifiedCredential() {
  const options = await generateRegistrationOptions({
    rpName: 'Board',
    rpID: TEST_RP_ID,
    userName: 'agent',
    attestationType: 'none',
    authenticatorSelection: { userVerification: 'required', residentKey: 'required' },
    supportedAlgorithmIDs: [-7, -8],
  })
  const registered = registerCredential(options, TEST_ORIGIN, 0)
  if (registered instanceof Error) throw registered

  const verification = await verifyRegistrationResponse({
    response: registered.response,
    expectedChallenge: options.challenge,
    expectedOrigin: TEST_ORIGIN,
    expectedRPID: TEST_RP_ID,
    requireUserVerification: true,
  })
  const info = verification.registrationInfo
  if (!info) throw new Error('registration info missing')

  return {
    credential: registered.credential,
    publicKey: info.credential.publicKey,
  }
}

/** Login options as `POST /api/auth/login/options` returns them for a credential hint. */
export function makeLoginOptions(credentialId: string) {
  return generateAuthenticationOptions({
    rpID: TEST_RP_ID,
    userVerification: 'required',
    allowCredentials: [{ id: credentialId }],
  })
}

/** What `POST /api/auth/login/verify` does with the assertion: true when the board accepts it. */
export async function verifyLoginAssertion(input: {
  assertion: AuthenticationResponseJSON
  challenge: string
  credentialId: string
  publicKey: Awaited<ReturnType<typeof makeVerifiedCredential>>['publicKey']
}) {
  const result = await verifyAuthenticationResponse({
    response: input.assertion,
    expectedChallenge: input.challenge,
    expectedOrigin: TEST_ORIGIN,
    expectedRPID: TEST_RP_ID,
    requireUserVerification: true,
    credential: { id: input.credentialId, publicKey: input.publicKey, counter: 0 },
  })
  return result.verified
}

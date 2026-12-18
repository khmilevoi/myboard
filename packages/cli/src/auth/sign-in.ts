import type { HttpLike } from '@shared/http/client'
// Type-only: erased from the bundle, so the CLI keeps zero runtime dependencies.
import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/server'

import { toApiError, toTransportError } from '../api/normalize-error'
import { AuthenticatorError, NotSignedInError, TransportError } from '../errors'
import { signAssertion, type StoredCredential } from '../webauthn/authenticator'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The `{ options }` envelope of `POST /api/auth/login/options`, checked as far as signing needs. */
function loginOptionsFrom(body: unknown): PublicKeyCredentialRequestOptionsJSON | null {
  if (!isRecord(body) || !isRecord(body.options)) return null
  if (typeof body.options.challenge !== 'string') return null
  return body.options as unknown as PublicKeyCredentialRequestOptionsJSON
}

function refused(step: string, status: number, body: unknown) {
  const error = toApiError(status, body)
  return new NotSignedInError({
    code: error.code,
    message: `The board refused to sign this CLI in (${step}): ${error.message}`,
    cause: error,
  })
}

/**
 * Signs in with the stored software passkey through the board's own login ceremony
 * (`/api/auth/login/options` → assertion → `/api/auth/login/verify`). The session cookie arrives
 * in the HTTP transport's jar; the caller persists it.
 */
export async function signInWithCredential(input: {
  http: HttpLike
  credential: StoredCredential
  origin: string
}): Promise<NotSignedInError | TransportError | AuthenticatorError | void> {
  const optionsRes = await input.http.post('/api/auth/login/options', {
    json: { credentialIdHint: input.credential.credentialId },
  })
  if (optionsRes instanceof Error) return toTransportError(optionsRes)
  if (!optionsRes.ok) return refused('login options', optionsRes.status, optionsRes.body)

  const options = loginOptionsFrom(optionsRes.body)
  if (options === null) {
    return new NotSignedInError({
      code: 'unexpected_response',
      message: 'The board answered the login options request without WebAuthn options',
    })
  }

  const assertion = signAssertion(options, input.credential, input.origin)
  if (assertion instanceof Error) return assertion

  const verifyRes = await input.http.post('/api/auth/login/verify', {
    json: { authenticationResponse: assertion },
  })
  if (verifyRes instanceof Error) return toTransportError(verifyRes)
  if (!verifyRes.ok) return refused('login verify', verifyRes.status, verifyRes.body)
}

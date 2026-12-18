// Type-only: erased from the bundle, so the CLI keeps zero runtime dependencies.
import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/server'

import { ApiError } from '../errors'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The `{ options }` envelope of the board's registration-options routes (invite and add-device),
 * checked as far as the software authenticator needs it.
 */
export function registrationOptionsFrom(
  status: number,
  body: unknown,
): ApiError | PublicKeyCredentialCreationOptionsJSON {
  const options = isRecord(body) ? body.options : null
  if (
    !isRecord(options) ||
    typeof options.challenge !== 'string' ||
    !isRecord(options.rp) ||
    !isRecord(options.user) ||
    !Array.isArray(options.pubKeyCredParams)
  ) {
    return new ApiError({
      status,
      code: 'unexpected_response',
      message: 'The board answered the registration options request without WebAuthn options',
    })
  }
  return options as unknown as PublicKeyCredentialCreationOptionsJSON
}

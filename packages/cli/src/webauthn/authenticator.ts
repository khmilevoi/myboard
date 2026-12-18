import crypto from 'node:crypto'

// Type-only: erased from the bundle, so the CLI keeps zero runtime dependencies.
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server'
import * as errore from 'errore'

import { AuthenticatorError } from '../errors'
import { fromBase64Url, toBase64Url } from './base64url'
import { encodeCbor, type CborValue } from './cbor'

type JsonWebKey = crypto.webcrypto.JsonWebKey

/**
 * A pure-Node software passkey: one ES256 (P-256) key pair the CLI keeps in a private file and
 * uses to answer the board's existing WebAuthn registration and sign-in ceremonies.
 */
export type StoredCredential = {
  /** base64url credential id */
  credentialId: string
  privateKeyJwk: JsonWebKey
  /** base64url user handle, as the board's registration options named the user */
  userHandle: string
  rpId: string
  createdAt: number
}

const ES256 = -7
const CREDENTIAL_ID_BYTES = 32
const FLAG_UP = 0x01
const FLAG_UV = 0x04
const FLAG_AT = 0x40
const ZERO_AAGUID = new Uint8Array(16)
// The server only enforces a rising counter once a stored count is above zero, so 0 always passes.
const SIGN_COUNT = new Uint8Array(4)

function sha256(data: Uint8Array | string): Uint8Array {
  return new Uint8Array(crypto.createHash('sha256').update(data).digest())
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  return new Uint8Array(Buffer.concat(parts))
}

function clientDataJson(input: {
  type: 'webauthn.create' | 'webauthn.get'
  challenge: string
  origin: string
}) {
  return new TextEncoder().encode(
    JSON.stringify({
      type: input.type,
      challenge: input.challenge,
      origin: input.origin,
      crossOrigin: false,
    }),
  )
}

/**
 * The rpId the ceremony uses must be the origin's host or a parent domain of it. The parent must
 * itself contain a dot, so a bare public suffix such as `com` is never accepted.
 */
function checkRpId(input: { rpId: string | undefined; origin: string }) {
  const url = errore.try({
    try: () => new URL(input.origin),
    catch: (e) =>
      new AuthenticatorError({
        code: 'invalid_origin',
        message: `Invalid board origin: ${input.origin}`,
        cause: e,
      }),
  })
  if (url instanceof Error) return url

  const host = url.hostname
  const rpId = input.rpId ?? host
  if (rpId === host) return rpId
  if (rpId.includes('.') && host.endsWith(`.${rpId}`)) return rpId
  return new AuthenticatorError({
    code: 'rp_mismatch',
    message: `The board asked for relying party ${rpId}, which does not match ${host}`,
  })
}

function coseKeyFromJwk(jwk: JsonWebKey) {
  return encodeCbor(
    new Map<number, number | Uint8Array>([
      [1, 2], // kty: EC2
      [3, ES256], // alg
      [-1, 1], // crv: P-256
      [-2, fromBase64Url(jwk.x ?? '')],
      [-3, fromBase64Url(jwk.y ?? '')],
    ]),
  )
}

export function registerCredential(
  options: PublicKeyCredentialCreationOptionsJSON,
  origin: string,
  now: number,
): AuthenticatorError | { credential: StoredCredential; response: RegistrationResponseJSON } {
  if (!options.pubKeyCredParams.some((param) => param.alg === ES256)) {
    return new AuthenticatorError({
      code: 'unsupported_algorithm',
      message: 'The board does not accept ES256 (alg -7) passkeys',
    })
  }

  const rpId = checkRpId({ rpId: options.rp.id, origin })
  if (rpId instanceof Error) return rpId

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const privateKeyJwk = privateKey.export({ format: 'jwk' })
  const publicKeyJwk = publicKey.export({ format: 'jwk' })
  const credentialIdBytes = new Uint8Array(crypto.randomBytes(CREDENTIAL_ID_BYTES))
  const credentialId = toBase64Url(credentialIdBytes)

  const credentialIdLength = new Uint8Array([
    credentialIdBytes.length >>> 8,
    credentialIdBytes.length & 0xff,
  ])
  const authData = concatBytes([
    sha256(rpId),
    new Uint8Array([FLAG_UP | FLAG_UV | FLAG_AT]),
    SIGN_COUNT,
    ZERO_AAGUID,
    credentialIdLength,
    credentialIdBytes,
    coseKeyFromJwk(publicKeyJwk),
  ])
  const attestationObject = encodeCbor(
    new Map<string, CborValue>([
      ['fmt', 'none'],
      ['attStmt', new Map<string, CborValue>()],
      ['authData', authData],
    ]),
  )
  const clientData = clientDataJson({
    type: 'webauthn.create',
    challenge: options.challenge,
    origin,
  })

  return {
    credential: { credentialId, privateKeyJwk, userHandle: options.user.id, rpId, createdAt: now },
    response: {
      id: credentialId,
      rawId: credentialId,
      type: 'public-key',
      response: {
        clientDataJSON: toBase64Url(clientData),
        attestationObject: toBase64Url(attestationObject),
        transports: ['internal'],
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    },
  }
}

export function signAssertion(
  options: PublicKeyCredentialRequestOptionsJSON,
  credential: StoredCredential,
  origin: string,
): AuthenticatorError | AuthenticationResponseJSON {
  const rpId = checkRpId({ rpId: options.rpId, origin })
  if (rpId instanceof Error) return rpId
  if (rpId !== credential.rpId) {
    return new AuthenticatorError({
      code: 'rp_mismatch',
      message: `The stored passkey belongs to ${credential.rpId}, not ${rpId}`,
    })
  }

  const allowed = options.allowCredentials ?? []
  if (
    allowed.length > 0 &&
    !allowed.some((descriptor) => descriptor.id === credential.credentialId)
  ) {
    return new AuthenticatorError({
      code: 'credential_not_allowed',
      message: 'The board asked for a passkey this CLI does not hold',
    })
  }

  const authData = concatBytes([sha256(rpId), new Uint8Array([FLAG_UP | FLAG_UV]), SIGN_COUNT])
  const clientData = clientDataJson({ type: 'webauthn.get', challenge: options.challenge, origin })
  const signature = errore.try({
    try: () =>
      crypto.sign('sha256', concatBytes([authData, sha256(clientData)]), {
        key: crypto.createPrivateKey({ key: credential.privateKeyJwk, format: 'jwk' }),
        dsaEncoding: 'der',
      }),
    catch: (e) =>
      new AuthenticatorError({
        code: 'invalid_key',
        message: 'The stored passkey could not sign',
        cause: e,
      }),
  })
  if (signature instanceof Error) return signature

  return {
    id: credential.credentialId,
    rawId: credential.credentialId,
    type: 'public-key',
    response: {
      clientDataJSON: toBase64Url(clientData),
      authenticatorData: toBase64Url(authData),
      signature: toBase64Url(new Uint8Array(signature)),
      userHandle: credential.userHandle,
    },
    clientExtensionResults: {},
    authenticatorAttachment: 'platform',
  }
}

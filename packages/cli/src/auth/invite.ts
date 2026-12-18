import type { HttpLike } from '@shared/http/client'
import * as errore from 'errore'

import { toApiError, toTransportError } from '../api/normalize-error'
import type { BoardTarget } from '../config/profiles'
import { UsageError } from '../errors'
import type { BoardStore } from '../session/store'
import { registerCredential } from '../webauthn/authenticator'
import { registrationOptionsFrom } from './registration-options'

const ACTIVATE_PATH = '/activate'
// Invite tokens are 32 random bytes in base64url; the same range the `/activate` page accepts.
const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/
// `RegisterVerifyBodySchema.name` on the server.
const MAX_ACCOUNT_NAME_LENGTH = 40

function invalidInvite(cause?: unknown) {
  return new UsageError({
    code: 'invalid_invite',
    message: 'Not an invite link: expect <board>/activate?token=…',
    cause,
  })
}

/** The token of an `<origin>/activate?token=…` invite link for the board this login targets. */
export function inviteTokenFrom(inviteUrl: string, origin: string): UsageError | string {
  const url = errore.try({
    try: () => new URL(inviteUrl.trim()),
    catch: (e) => invalidInvite(e),
  })
  if (url instanceof Error) return url
  if (url.origin !== origin) {
    return new UsageError({
      code: 'wrong_board',
      message: `The invite is for ${url.origin}, but this login targets ${origin} (pass --board)`,
    })
  }
  if (url.pathname !== ACTIVATE_PATH && url.pathname !== `${ACTIVATE_PATH}/`) return invalidInvite()
  const token = url.searchParams.get('token')
  if (token === null || !INVITE_TOKEN_RE.test(token)) return invalidInvite()
  return token
}

/**
 * Registers a new account on an invite, as the `/activate` page does (`/api/auth/register/options`
 * → passkey → `/api/auth/register/verify`), and keeps its passkey and session. Meant for stands,
 * where the agent gets its own account.
 */
export async function loginWithInvite(input: {
  http: HttpLike
  store: BoardStore
  target: BoardTarget
  inviteUrl: string
  accountName: string
  now(): number
  /** Writes the cookie jar (the new session) to the board's store. */
  persist(): Promise<Error | void>
}): Promise<Error | { accountId: string; credentialId: string }> {
  const token = inviteTokenFrom(input.inviteUrl, input.target.origin)
  if (token instanceof Error) return token

  const name = input.accountName.trim()
  if (name === '' || name.length > MAX_ACCOUNT_NAME_LENGTH) {
    return new UsageError({
      code: 'invalid_name',
      message: `The account name must be 1 to ${MAX_ACCOUNT_NAME_LENGTH} characters`,
    })
  }

  const optionsRes = await input.http.post('/api/auth/register/options', { json: { token } })
  if (optionsRes instanceof Error) return toTransportError(optionsRes)
  if (!optionsRes.ok) return toApiError(optionsRes.status, optionsRes.body)
  const options = registrationOptionsFrom(optionsRes.status, optionsRes.body)
  if (options instanceof Error) return options

  const registered = registerCredential(options, input.target.origin, input.now())
  if (registered instanceof Error) return registered

  const verifyRes = await input.http.post('/api/auth/register/verify', {
    json: { token, name, attestationResponse: registered.response },
  })
  if (verifyRes instanceof Error) return toTransportError(verifyRes)
  if (!verifyRes.ok) return toApiError(verifyRes.status, verifyRes.body)

  const saved = await input.store.writeCredential(registered.credential)
  if (saved instanceof Error) return saved
  const persisted = await input.persist()
  if (persisted instanceof Error) return persisted

  const body = verifyRes.body as { accountId?: unknown } | null
  const accountId = typeof body?.accountId === 'string' ? body.accountId : ''
  return { accountId, credentialId: registered.credential.credentialId }
}

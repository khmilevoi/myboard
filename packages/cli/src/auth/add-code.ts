import { cliDeviceLabel } from '@shared/agent/cli-device'
import type { HttpLike } from '@shared/http/client'
import * as errore from 'errore'

import { toApiError, toTransportError } from '../api/normalize-error'
import type { BoardTarget } from '../config/profiles'
import { ApiError, UsageError } from '../errors'
import type { BoardStore } from '../session/store'
import { registerCredential } from '../webauthn/authenticator'
import { registrationOptionsFrom } from './registration-options'

// Crockford base32 without I L O U, 8 characters: the same rule as the server's `normalizeAddCode`
// (packages/server/src/auth/add-tokens.ts) and the `/add-device` page's copy of it.
const ADD_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const ADD_CODE_LENGTH = 8
const ADD_DEVICE_PATH = '/add-device'
const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//

const DEFAULT_POLL_INTERVAL_MS = 2_000
// The `/add-device` page waits as long for the owner's approval.
const DEFAULT_TIMEOUT_MS = 10 * 60_000

export function normalizeAddCode(input: string): string | null {
  const cleaned = input.toUpperCase().replace(/[^0-9A-Z]/g, '')
  if (cleaned.length !== ADD_CODE_LENGTH) return null
  for (const ch of cleaned) if (!ADD_CODE_ALPHABET.includes(ch)) return null
  return cleaned
}

function invalidCode() {
  return new UsageError({
    code: 'invalid_add_code',
    message:
      'Not an add-device code: expect 8 characters like ABCD-EFGH (no I, L, O or U) or the /add-device link',
  })
}

/**
 * The add code in what the owner pasted: the code itself (`ABCD-EFGH`, any case) or the
 * `/add-device?token=…` link, which must point at the board this login targets.
 */
export function addCodeFrom(input: string, origin: string): UsageError | string {
  const trimmed = input.trim()
  if (!URL_SCHEME_RE.test(trimmed)) return normalizeAddCode(trimmed) ?? invalidCode()

  const url = errore.try({
    try: () => new URL(trimmed),
    catch: (e) => new UsageError({ code: 'invalid_add_code', message: 'Not a URL', cause: e }),
  })
  if (url instanceof Error) return url
  if (url.origin !== origin) {
    return new UsageError({
      code: 'wrong_board',
      message: `The link is for ${url.origin}, but this login targets ${origin} (pass --board)`,
    })
  }
  if (url.pathname !== ADD_DEVICE_PATH) return invalidCode()
  const token = url.searchParams.get('token')
  if (token === null) return invalidCode()
  return normalizeAddCode(token) ?? invalidCode()
}

type PendingStatus = 'pending' | 'approved' | 'denied'

function statusOf(body: unknown): PendingStatus | null {
  if (typeof body !== 'object' || body === null) return null
  const status = (body as { status?: unknown }).status
  if (status === 'pending' || status === 'approved' || status === 'denied') return status
  return null
}

function deniedError() {
  return new ApiError({
    status: 403,
    code: 'device_denied',
    message: 'The owner denied this device in «Устройства»',
  })
}

/**
 * Adds this CLI to the owner's account with a code minted in «Устройства», exactly as the
 * `/add-device` page does (`packages/client/activation/src/model/add-device-model.ts` against
 * `packages/server/src/auth/device-handlers.ts`): register a passkey on the code, wait for the
 * owner to approve the pending device, then claim the session. The passkey is saved as soon as
 * the board accepts it, so an approval that arrives after a timeout still lets the CLI sign in
 * later with `myboard login`.
 */
export async function loginWithAddCode(input: {
  http: HttpLike
  store: BoardStore
  target: BoardTarget
  code: string
  /** This machine's name; the board labels the device `CLI · <hostname>` from the User-Agent. */
  hostname: string
  now(): number
  sleep(ms: number): Promise<void>
  onPending(label: string): void
  /** Reports a poll that failed and will be retried; the CLI writes it to stderr. */
  warn(text: string): void
  /** Writes the cookie jar (pending ticket, then session) to the board's store. */
  persist(): Promise<Error | void>
  pollIntervalMs?: number
  timeoutMs?: number
}): Promise<Error | { credentialId: string }> {
  const code = addCodeFrom(input.code, input.target.origin)
  if (code instanceof Error) return code

  // 1. Options on the code; the challenge cookie lands in the jar.
  const optionsRes = await input.http.post('/api/auth/devices/register/options', {
    json: { token: code },
  })
  if (optionsRes instanceof Error) return toTransportError(optionsRes)
  if (optionsRes.status >= 400 && optionsRes.status < 500) {
    return new ApiError({
      status: optionsRes.status,
      code: 'add_token_invalid',
      message:
        'The board rejected the add code: it is unknown, expired, already used or locked. Mint a new one in «Устройства»',
    })
  }
  if (!optionsRes.ok) return toApiError(optionsRes.status, optionsRes.body)
  const options = registrationOptionsFrom(optionsRes.status, optionsRes.body)
  if (options instanceof Error) return options

  // 2. The software passkey answers the registration ceremony.
  const registered = registerCredential(options, input.target.origin, input.now())
  if (registered instanceof Error) return registered

  // 3. The board stores the device as pending and hands out a pending-ticket cookie.
  const verifyRes = await input.http.post('/api/auth/devices/register/verify', {
    json: { token: code, attestationResponse: registered.response },
  })
  if (verifyRes instanceof Error) return toTransportError(verifyRes)
  if (!verifyRes.ok) return toApiError(verifyRes.status, verifyRes.body)

  const savedCredential = await input.store.writeCredential(registered.credential)
  if (savedCredential instanceof Error) return savedCredential
  const savedTicket = await input.persist()
  if (savedTicket instanceof Error) return savedTicket

  // 4. The owner approves the device on another signed-in device.
  input.onPending(cliDeviceLabel(input.hostname))

  // 5. Poll until approved, denied or out of time.
  const interval = input.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const deadline = input.now() + (input.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  for (;;) {
    const outcome = await pollOnce(input.http, input.warn)
    if (outcome instanceof Error) return outcome

    if (outcome === 'denied') {
      const deleted = await input.store.deleteCredential()
      if (deleted instanceof Error) return deleted
      return deniedError()
    }

    if (outcome === 'approved') {
      // 6. Mint the session from the pending ticket.
      const claimed = await claimSession(input.http)
      if (claimed instanceof Error) return claimed
      if (claimed === 'denied') {
        const deleted = await input.store.deleteCredential()
        if (deleted instanceof Error) return deleted
        return deniedError()
      }
      if (claimed === 'approved') {
        const savedSession = await input.persist()
        if (savedSession instanceof Error) return savedSession
        return { credentialId: registered.credential.credentialId }
      }
      // Defensive, like the page: a claim that still sees the device pending keeps polling.
    }

    if (input.now() + interval > deadline) {
      return new ApiError({
        status: 408,
        code: 'approval_timeout',
        message:
          'Nobody approved this device in time. The passkey is kept: approve it in «Устройства», then run `myboard login`',
      })
    }
    await input.sleep(interval)
  }
}

/** One pending-status poll; a transport blip or a 5xx counts as still pending, like the page. */
async function pollOnce(
  http: HttpLike,
  warn: (text: string) => void,
): Promise<ApiError | PendingStatus> {
  const res = await http.get('/api/auth/devices/pending-status')
  if (res instanceof Error) {
    warn(`Checking the approval failed, retrying: ${res.message}`)
    return 'pending'
  }
  if (res.status >= 500) {
    warn(`Checking the approval failed with HTTP ${res.status}, retrying`)
    return 'pending'
  }
  if (!res.ok) return toApiError(res.status, res.body)
  return statusOf(res.body) ?? 'pending'
}

async function claimSession(http: HttpLike) {
  const res = await http.post('/api/auth/devices/claim-session')
  if (res instanceof Error) return toTransportError(res)
  if (!res.ok) return toApiError(res.status, res.body)
  return statusOf(res.body) ?? 'pending'
}

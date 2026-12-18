import * as errore from 'errore'

/**
 * Every error the CLI reports. `code` is the stable machine-readable part of the one-line stderr
 * JSON (`{"error":{"code","message"}}`); `message` is for the reader.
 */

/** The command line itself is wrong: unknown command or flag, bad JSON, unknown board. Exit 2. */
export class UsageError extends errore.createTaggedError({ name: 'UsageError' }) {
  readonly code: string

  constructor(args: { code: string; message: string; cause?: unknown }) {
    super({ message: args.message, cause: args.cause })
    this.code = args.code
  }
}

/** No usable session for the board and no way to get one without the owner. Exit 3. */
export class NotSignedInError extends errore.createTaggedError({ name: 'NotSignedInError' }) {
  readonly code: string

  constructor(args: { message: string; code?: string; cause?: unknown }) {
    super({ message: args.message, cause: args.cause })
    this.code = args.code ?? 'not_signed_in'
  }
}

/** The board answered with an error; `code` and `message` are the server's when it sent them. Exit 1. */
export class ApiError extends errore.createTaggedError({ name: 'ApiError' }) {
  readonly status: number
  readonly code: string

  constructor(args: { status: number; code: string; message: string; cause?: unknown }) {
    super({ message: args.message, cause: args.cause })
    this.status = args.status
    this.code = args.code
  }
}

/** The request never got an answer (DNS, refused connection, TLS, reset). Exit 1. */
export class TransportError extends errore.createTaggedError({ name: 'TransportError' }) {
  readonly code = 'network'
}

/** Reading or writing a local file (config, credential, session, payload) failed. Exit 1. */
export class LocalIoError extends errore.createTaggedError({ name: 'LocalIoError' }) {
  readonly code = 'local_io'
}

/**
 * The software authenticator refused the board's WebAuthn options: `unsupported_algorithm` (no
 * ES256 offered), `rp_mismatch` (rpId is not the board's host or a parent domain of it),
 * `credential_not_allowed` (the board asked for credentials that are not ours), `invalid_origin`,
 * `invalid_key` (the stored private key cannot sign). Exit 1.
 */
export class AuthenticatorError extends errore.createTaggedError({ name: 'AuthenticatorError' }) {
  readonly code: string

  constructor(args: { code: string; message: string; cause?: unknown }) {
    super({ message: args.message, cause: args.cause })
    this.code = args.code
  }
}

/** A handler threw instead of returning an error value: a bug, reported rather than crashing. */
export class UnexpectedError extends errore.createTaggedError({ name: 'UnexpectedError' }) {
  readonly code = 'internal'
}

export function exitCodeFor(error: Error): 1 | 2 | 3 {
  if (error instanceof UsageError) return 2
  if (error instanceof NotSignedInError) return 3
  return 1
}

export function errorCode(error: Error): string {
  if ('code' in error && typeof error.code === 'string') return error.code
  return 'internal'
}

import { ApiError, TransportError } from '../errors'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function formatPath(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) return '(root)'
  return value.map(String).join('.')
}

/**
 * One error shape for every non-2xx answer the board gives, whichever route family sent it:
 * `{ error: { code, message } }` (agent routes, module and widget actions), `{ code }` (auth
 * routes), `{ errors: [{ path, message }] }` (`formatZodError`, the 422 of a bad body).
 */
export function toApiError(status: number, body: unknown): ApiError {
  if (isRecord(body) && isRecord(body.error)) {
    const code = nonEmptyString(body.error.code)
    if (code !== null) {
      const message = nonEmptyString(body.error.message) ?? code
      return new ApiError({ status, code, message })
    }
  }

  if (isRecord(body)) {
    const code = nonEmptyString(body.code)
    if (code !== null) return new ApiError({ status, code, message: code })
  }

  if (isRecord(body) && Array.isArray(body.errors)) {
    const message = body.errors
      .filter(isRecord)
      .map((issue) => `${formatPath(issue.path)}: ${String(issue.message ?? 'invalid')}`)
      .join('; ')
    return new ApiError({
      status,
      code: 'validation_failed',
      message: message === '' ? 'The board rejected the payload' : message,
    })
  }

  return new ApiError({ status, code: `http_${status}`, message: `HTTP ${status}` })
}

/**
 * `HttpLike` names the shared client's `HttpTransportError`; the CLI reports every transport
 * failure as its own `TransportError` (code `network`, exit 1), whichever transport produced it.
 */
export function toTransportError(error: Error): TransportError {
  if (error instanceof TransportError) return error
  return new TransportError({ message: error.message, cause: error })
}

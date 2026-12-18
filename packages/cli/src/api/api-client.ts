import type { HttpLike, HttpRequestOptions } from '@shared/http/client'

import { ApiError, errorCode, NotSignedInError, TransportError } from '../errors'
import { toApiError, toTransportError } from './normalize-error'

export type ApiOk = { status: number; body: unknown }

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

/**
 * The board's API as the commands see it: a 2xx is `ApiOk`, every other answer an error value.
 * A 401 signs in again with the stored passkey (`relogin`) once and repeats the request once;
 * without a passkey, or when that does not help, the answer is `NotSignedInError` (exit 3).
 */
export class ApiClient {
  readonly #http: HttpLike
  readonly #relogin: (() => Promise<Error | void>) | null

  constructor(input: { http: HttpLike; relogin: (() => Promise<Error | void>) | null }) {
    this.#http = input.http
    this.#relogin = input.relogin
  }

  async request(
    method: ApiMethod,
    path: string,
    json?: unknown,
  ): Promise<ApiError | NotSignedInError | TransportError | ApiOk> {
    const first = await this.#send(method, path, json)
    if (first instanceof Error) return first
    if (first.status !== 401) return answer(first)

    if (this.#relogin === null) {
      return new NotSignedInError({
        message: 'Not signed in to this board: run `myboard login --code <ADD-CODE>`',
      })
    }

    const relogged = await this.#relogin()
    if (relogged instanceof NotSignedInError) return relogged
    if (relogged instanceof TransportError) return relogged
    if (relogged instanceof Error) {
      return new NotSignedInError({
        code: errorCode(relogged),
        message: `Signing in again failed: ${relogged.message}`,
        cause: relogged,
      })
    }

    const second = await this.#send(method, path, json)
    if (second instanceof Error) return second
    if (second.status === 401) {
      return new NotSignedInError({
        message: 'The board still refuses the session after signing in again',
        cause: toApiError(second.status, second.body),
      })
    }
    return answer(second)
  }

  async #send(method: ApiMethod, path: string, json: unknown) {
    const options: HttpRequestOptions | undefined = json === undefined ? undefined : { json }
    const res = await (() => {
      if (method === 'GET') return this.#http.get(path, options)
      if (method === 'POST') return this.#http.post(path, options)
      if (method === 'PUT') return this.#http.put(path, options)
      return this.#http.delete(path, options)
    })()
    if (res instanceof Error) return toTransportError(res)
    return res
  }
}

function answer(res: { status: number; ok: boolean; body: unknown }): ApiError | ApiOk {
  if (!res.ok) return toApiError(res.status, res.body)
  return { status: res.status, body: res.body }
}

import {
  GatewayReadingsResponseSchema,
  GatewayRegisterResponseSchema,
  type GatewayEvent,
  type GatewayReading,
  type GatewayReadingsResponse,
  type GatewayRegisterResponse,
} from '@shared/hardware/gateway-protocol'
import * as errore from 'errore'

import {
  GatewayRevokedError,
  RegistrationCodeInvalidError,
  ServerResponseError,
  ServerUnreachableError,
} from '../errors'

export type FetchLike = typeof fetch

export type ServerClient = ReturnType<typeof makeServerClient>

const BASE_PATH = '/api/hardware/gateway'

export const POST_TIMEOUT_MS = 30_000

export function makeServerClient(opts: {
  baseUrl: string
  getToken: () => string | null
  fetch?: FetchLike
  postTimeoutMs?: number
}) {
  const postTimeoutMs = opts.postTimeoutMs ?? POST_TIMEOUT_MS
  const doFetch: FetchLike = opts.fetch ?? fetch
  const baseUrl = opts.baseUrl.replace(/\/+$/, '')

  const send = (args: {
    path: string
    method: 'GET' | 'POST'
    body?: unknown
    bearer: boolean
    signal?: AbortSignal
  }) => {
    const headers: Record<string, string> = {}
    const signal = args.method === 'POST' ? AbortSignal.timeout(postTimeoutMs) : args.signal
    if (args.bearer) {
      const token = opts.getToken()
      if (token !== null) headers.authorization = `Bearer ${token}`
    }
    if (args.body !== undefined) headers['content-type'] = 'application/json'
    return errore.tryAsync({
      try: () =>
        doFetch(`${baseUrl}${BASE_PATH}${args.path}`, {
          method: args.method,
          headers,
          body: args.body === undefined ? undefined : JSON.stringify(args.body),
          signal,
        }),
      catch: (cause) => new ServerUnreachableError({ cause }),
    })
  }

  // Release the socket of a response whose body we will never read.
  const discard = async (res: Response) => {
    await res.body?.cancel().catch(() => undefined)
  }

  // Wrapped so the `unknown` body cannot collapse the error union.
  const readJson = (res: Response) =>
    errore.tryAsync({
      try: async () => ({ body: (await res.json()) as unknown }),
      catch: (cause) => new ServerResponseError({ status: res.status, cause }),
    })

  return {
    async register(body: {
      code: string
      label: string
    }): Promise<
      | GatewayRegisterResponse
      | RegistrationCodeInvalidError
      | ServerUnreachableError
      | ServerResponseError
    > {
      const res = await send({ path: '/register', method: 'POST', body, bearer: false })
      if (res instanceof Error) return res
      if (res.status === 400) {
        await discard(res)
        return new RegistrationCodeInvalidError()
      }
      if (res.status !== 201) {
        await discard(res)
        return new ServerResponseError({ status: res.status })
      }
      const json = await readJson(res)
      if (json instanceof Error) return json
      const parsed = GatewayRegisterResponseSchema.safeParse(json.body)
      if (!parsed.success)
        return new ServerResponseError({ status: res.status, cause: parsed.error })
      return parsed.data
    },

    async postEvents(
      events: GatewayEvent[],
    ): Promise<void | GatewayRevokedError | ServerUnreachableError | ServerResponseError> {
      const res = await send({ path: '/events', method: 'POST', body: { events }, bearer: true })
      if (res instanceof Error) return res
      if (res.status === 401) {
        await discard(res)
        return new GatewayRevokedError()
      }
      if (res.status !== 204) {
        await discard(res)
        return new ServerResponseError({ status: res.status })
      }
    },

    async postReadings(
      readings: GatewayReading[],
    ): Promise<
      GatewayReadingsResponse | GatewayRevokedError | ServerUnreachableError | ServerResponseError
    > {
      const res = await send({
        path: '/readings',
        method: 'POST',
        body: { readings },
        bearer: true,
      })
      if (res instanceof Error) return res
      if (res.status === 401) {
        await discard(res)
        return new GatewayRevokedError()
      }
      if (res.status !== 200) {
        await discard(res)
        return new ServerResponseError({ status: res.status })
      }
      const json = await readJson(res)
      if (json instanceof Error) return json
      const parsed = GatewayReadingsResponseSchema.safeParse(json.body)
      if (!parsed.success)
        return new ServerResponseError({ status: res.status, cause: parsed.error })
      return parsed.data
    },

    async openStream(
      signal: AbortSignal,
    ): Promise<
      | ReadableStream<Uint8Array>
      | GatewayRevokedError
      | ServerUnreachableError
      | ServerResponseError
    > {
      const res = await send({ path: '/stream', method: 'GET', bearer: true, signal })
      if (res instanceof Error) return res
      if (res.status === 401) {
        await discard(res)
        return new GatewayRevokedError()
      }
      if (res.status !== 200 || res.body === null) {
        await discard(res)
        return new ServerResponseError({ status: res.status })
      }
      return res.body
    },
  }
}

import { cliUserAgent } from '@shared/agent/cli-device'
import type { HttpLike, HttpRequestOptions, HttpResponse } from '@shared/http/client'
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared/http/csrf'

import { TransportError } from '../errors'
import { CLI_VERSION } from '../version'
import type { CookieJar } from './cookie-jar'

export function userAgentFor(hostname: string) {
  return cliUserAgent(CLI_VERSION, hostname)
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'

/** The board's HTTP port over `fetch` and a cookie jar; non-2xx answers are values, not errors. */
export function makeCliHttp(input: {
  baseUrl: string
  jar: CookieJar
  fetch: typeof fetch
  userAgent: string
}): HttpLike {
  async function send(
    method: Method,
    url: string,
    options?: HttpRequestOptions,
  ): Promise<TransportError | HttpResponse> {
    const target = new URL(url, input.baseUrl)
    for (const [key, value] of Object.entries(options?.searchParams ?? {})) {
      target.searchParams.set(key, value)
    }

    const headers = new Headers({
      accept: 'application/json',
      'user-agent': input.userAgent,
      [CSRF_HEADER]: CSRF_HEADER_VALUE,
    })
    const cookie = input.jar.header()
    if (cookie !== null) headers.set('cookie', cookie)
    for (const [name, value] of Object.entries(options?.headers ?? {})) headers.set(name, value)

    let body: string | Blob | undefined
    if (options?.json !== undefined) {
      headers.set('content-type', 'application/json')
      body = JSON.stringify(options.json)
    } else if (options?.body !== undefined) {
      body = options.body
    }

    const res = await input
      .fetch(target, { method, headers, body, redirect: 'manual' })
      .catch((e) => new TransportError({ message: `Cannot reach ${target.origin}`, cause: e }))
    if (res instanceof Error) return res

    input.jar.absorb(res.headers.getSetCookie())

    const text = await res
      .text()
      .catch(
        (e) =>
          new TransportError({ message: `Cannot read the answer of ${target.origin}`, cause: e }),
      )
    if (text instanceof Error) return text

    const isJson = (res.headers.get('content-type') ?? '').toLowerCase().includes('json')
    let parsed: unknown = null
    if (isJson && text !== '') {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = null
      }
    }
    return { status: res.status, ok: res.ok, body: parsed }
  }

  // HttpLike names the shared client's own transport error; the CLI's TransportError plays that role.
  return {
    get: (url, options) => send('GET', url, options),
    post: (url, options) => send('POST', url, options),
    put: (url, options) => send('PUT', url, options),
    delete: (url, options) => send('DELETE', url, options),
    patch: (url, options) => send('PATCH', url, options),
  } as HttpLike
}

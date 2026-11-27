import { describe, expect, it } from 'vitest'

import {
  GatewayRevokedError,
  RegistrationCodeInvalidError,
  ServerResponseError,
  ServerUnreachableError,
} from '../errors'
import { POST_TIMEOUT_MS, makeServerClient } from './server-client'

type Call = { url: string; init: RequestInit | undefined }

function stub(respond: () => Response | Promise<Response>) {
  const calls: Call[] = []
  const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    return respond()
  }) as typeof fetch
  return { calls, fetchStub }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const headerOf = (call: Call | undefined, name: string) =>
  new Headers(call?.init?.headers).get(name)

describe('server client', () => {
  it('register posts code and label without a bearer and parses 201', async () => {
    const { calls, fetchStub } = stub(() => json({ gatewayId: 'g1', token: 't1' }, 201))
    const client = makeServerClient({
      baseUrl: 'https://board',
      getToken: () => 'ignored',
      fetch: fetchStub,
    })
    const res = await client.register({ code: 'abc', label: 'pi' })
    expect(res).toEqual({ gatewayId: 'g1', token: 't1' })
    expect(calls[0]?.url).toBe('https://board/api/hardware/gateway/register')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(headerOf(calls[0], 'authorization')).toBeNull()
    expect(headerOf(calls[0], 'content-type')).toBe('application/json')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ code: 'abc', label: 'pi' })
  })

  it('register maps 400 to RegistrationCodeInvalidError', async () => {
    const { fetchStub } = stub(() => json({ error: 'gateway_code_invalid' }, 400))
    const client = makeServerClient({
      baseUrl: 'https://b',
      getToken: () => null,
      fetch: fetchStub,
    })
    expect(await client.register({ code: 'x', label: 'l' })).toBeInstanceOf(
      RegistrationCodeInvalidError,
    )
  })

  it('postEvents sends bearer and json body {events}', async () => {
    const { calls, fetchStub } = stub(() => new Response(null, { status: 204 }))
    const client = makeServerClient({
      baseUrl: 'https://b',
      getToken: () => 'tok',
      fetch: fetchStub,
    })
    const events = [{ type: 'scan.finished' as const }]
    expect(await client.postEvents(events)).toBeUndefined()
    expect(calls[0]?.url).toBe('https://b/api/hardware/gateway/events')
    expect(headerOf(calls[0], 'authorization')).toBe('Bearer tok')
    expect(headerOf(calls[0], 'content-type')).toBe('application/json')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ events })
  })

  it('postEvents maps 401 to GatewayRevokedError', async () => {
    const { fetchStub } = stub(() => new Response(null, { status: 401 }))
    const client = makeServerClient({
      baseUrl: 'https://b',
      getToken: () => 'tok',
      fetch: fetchStub,
    })
    expect(await client.postEvents([{ type: 'scan.finished' }])).toBeInstanceOf(GatewayRevokedError)
  })

  it('postEvents maps a fetch rejection to ServerUnreachableError', async () => {
    const { fetchStub } = stub(() => Promise.reject(new TypeError('fetch failed')))
    const client = makeServerClient({
      baseUrl: 'https://b',
      getToken: () => 'tok',
      fetch: fetchStub,
    })
    expect(await client.postEvents([{ type: 'scan.finished' }])).toBeInstanceOf(
      ServerUnreachableError,
    )
  })

  it('postReadings maps 503 to ServerResponseError with status 503', async () => {
    const { fetchStub } = stub(() => new Response('down', { status: 503 }))
    const client = makeServerClient({
      baseUrl: 'https://b',
      getToken: () => 'tok',
      fetch: fetchStub,
    })
    const res = await client.postReadings([])
    expect(res).toBeInstanceOf(ServerResponseError)
    expect((res as ServerResponseError).status).toBe(503)
  })

  it('postReadings treats a body that fails GatewayReadingsResponseSchema as ServerResponseError', async () => {
    const { fetchStub } = stub(() => json({ results: [{ ref: 'r', status: 'nope' }] }))
    const client = makeServerClient({
      baseUrl: 'https://b',
      getToken: () => 'tok',
      fetch: fetchStub,
    })
    const res = await client.postReadings([])
    expect(res).toBeInstanceOf(ServerResponseError)
    expect((res as ServerResponseError).status).toBe(200)
  })

  it('postReadings parses a valid response', async () => {
    const { fetchStub } = stub(() => json({ results: [{ ref: 'r', status: 'stored' }] }))
    const client = makeServerClient({
      baseUrl: 'https://b',
      getToken: () => 'tok',
      fetch: fetchStub,
    })
    expect(await client.postReadings([])).toEqual({ results: [{ ref: 'r', status: 'stored' }] })
  })

  it('openStream returns the body on 200', async () => {
    const { calls, fetchStub } = stub(() => new Response('event: ready\n\n', { status: 200 }))
    const client = makeServerClient({
      baseUrl: 'https://b',
      getToken: () => 'tok',
      fetch: fetchStub,
    })
    const ac = new AbortController()
    const body = await client.openStream(ac.signal)
    expect(body).toBeInstanceOf(ReadableStream)
    expect(calls[0]?.url).toBe('https://b/api/hardware/gateway/stream')
    expect(headerOf(calls[0], 'authorization')).toBe('Bearer tok')
    expect(calls[0]?.init?.signal).toBe(ac.signal)
  })

  it('a post that never answers fails with ServerUnreachableError after 30s', async () => {
    const hang = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })) as typeof fetch
    const client = makeServerClient({
      baseUrl: 'https://b',
      getToken: () => 'tok',
      fetch: hang,
      postTimeoutMs: 20,
    })
    expect(await client.postEvents([{ type: 'scan.finished' }])).toBeInstanceOf(
      ServerUnreachableError,
    )
  })

  it('postEvents sets a 30s timeout signal by default', async () => {
    const { calls, fetchStub } = stub(() => new Response(null, { status: 204 }))
    const client = makeServerClient({ baseUrl: 'https://b', getToken: () => 't', fetch: fetchStub })
    await client.postEvents([{ type: 'scan.finished' }])
    expect(POST_TIMEOUT_MS).toBe(30_000)
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('register rejects 200 and cancels the unread body', async () => {
    let cancelled = false
    const body = new ReadableStream({
      cancel() {
        cancelled = true
      },
    })
    const { fetchStub } = stub(() => new Response(body, { status: 200 }))
    const client = makeServerClient({
      baseUrl: 'https://b',
      getToken: () => null,
      fetch: fetchStub,
    })
    expect(await client.register({ code: 'c', label: 'l' })).toBeInstanceOf(ServerResponseError)
    expect(cancelled).toBe(true)
  })
})

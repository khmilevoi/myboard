import { describe, expect, it } from 'vitest'

import { TransportError } from '../errors'
import { makeCliHttp, userAgentFor } from './cli-http'
import { CookieJar } from './cookie-jar'

function setup(respond: (req: Request) => Response | Promise<Response>) {
  const seen: Request[] = []
  const jar = new CookieJar({ a: '1' })
  const fakeFetch = (async (input: URL, init: RequestInit) => {
    const req = new Request(input, init)
    seen.push(req)
    return respond(req)
  }) as unknown as typeof fetch
  const http = makeCliHttp({
    baseUrl: 'http://board.test',
    jar,
    fetch: fakeFetch,
    userAgent: userAgentFor('HOST'),
  })
  return { http, jar, seen }
}

describe('makeCliHttp', () => {
  it('sends csrf header, user agent, cookie and a json body, and parses json', async () => {
    const { http, seen } = setup(
      () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }),
    )
    const res = await http.post('/api/x', { json: { n: 1 } })
    expect(res).toMatchObject({ status: 200, ok: true, body: { ok: true } })
    const req = seen[0]!
    expect(req.url).toBe('http://board.test/api/x')
    expect(req.headers.get('x-requested-with')).toBe('MyBoard')
    expect(req.headers.get('user-agent')).toMatch(/^MyBoardCLI\/\S+ \(HOST\)$/)
    expect(req.headers.get('cookie')).toBe('a=1')
    expect(req.headers.get('content-type')).toBe('application/json')
    expect(await req.json()).toEqual({ n: 1 })
  })

  it('absorbs Set-Cookie into the jar', async () => {
    const { http, jar } = setup(() => {
      const headers = new Headers()
      headers.append('set-cookie', 'b=2; Path=/')
      return new Response(null, { status: 204, headers })
    })
    await http.get('/api/y')
    expect(jar.header()).toBe('a=1; b=2')
  })

  it('maps a 204 to a null body', async () => {
    const { http } = setup(() => new Response(null, { status: 204 }))
    expect(await http.delete('/api/z')).toMatchObject({ status: 204, body: null })
  })

  it('turns a rejected fetch into TransportError', async () => {
    const { http } = setup(() => Promise.reject(new TypeError('fetch failed')))
    expect(await http.get('/api/y')).toBeInstanceOf(TransportError)
  })
})

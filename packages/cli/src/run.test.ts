import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { ApiClient } from './api/api-client'
import { boardDir } from './config/paths'
import { ApiError, LocalIoError, NotSignedInError, TransportError, UsageError } from './errors'
import { readPayload, runCli, type CliIo, type CommandHandlers } from './run'
import { BoardStore } from './session/store'
import { CLI_VERSION } from './version'
import { makeLoginOptions, makeVerifiedCredential } from './webauthn/test-credential'

type FakeIo = CliIo & { out: string[]; err: string[] }

function makeFakeIo(overrides: Partial<CliIo> = {}): FakeIo {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    readStdin: () => Promise.resolve(''),
    env: { MYBOARD_HOME: path.join(os.tmpdir(), 'myboard-cli-run-absent-home') },
    homeDir: os.tmpdir(),
    hostname: 'TEST-PC',
    fetch: () => Promise.reject(new Error('no network in tests')),
    now: () => 0,
    sleep: () => Promise.resolve(),
    ...overrides,
  }
}

function parseErrorLine(io: FakeIo) {
  const text = io.err.join('')
  expect(text.endsWith('\n')).toBe(true)
  expect(text.trimEnd().split('\n')).toHaveLength(1)
  return JSON.parse(text) as { error: { code: string; message: string } }
}

describe('runCli', () => {
  it('prints the version and returns 0', async () => {
    const io = makeFakeIo()
    expect(await runCli(['--version'], io, {})).toBe(0)
    expect(io.out.join('')).toBe('0.1.0\n')
    expect(io.err).toEqual([])
  })

  it('keeps CLI_VERSION equal to the package version', () => {
    const pkg = JSON.parse(
      fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version: string }
    expect(CLI_VERSION).toBe(pkg.version)
  })

  it('prints usage for help and returns 0', async () => {
    const io = makeFakeIo()
    expect(await runCli(['help'], io, {})).toBe(0)
    expect(io.out.join('')).toContain('myboard call <module>.<action>')
  })

  it('reports a usage error as one JSON line on stderr and returns 2', async () => {
    const io = makeFakeIo()
    expect(await runCli(['status', '--frobnicate'], io, {})).toBe(2)
    expect(parseErrorLine(io).error.code).toBe('invalid_arguments')
    expect(io.out).toEqual([])
  })

  it('answers a command without a handler with command_unavailable', async () => {
    const io = makeFakeIo()
    expect(await runCli(['status'], io, {})).toBe(2)
    expect(parseErrorLine(io).error.code).toBe('command_unavailable')
  })

  it('returns 3 when a handler answers NotSignedInError', async () => {
    const io = makeFakeIo()
    const handlers: CommandHandlers = {
      status: async () => new NotSignedInError({ message: 'Not signed in' }),
    }
    expect(await runCli(['status'], io, handlers)).toBe(3)
    expect(parseErrorLine(io).error).toEqual({ code: 'not_signed_in', message: 'Not signed in' })
  })

  it('returns 1 when a handler answers ApiError and keeps its code', async () => {
    const io = makeFakeIo()
    const handlers: CommandHandlers = {
      boards: async () =>
        new ApiError({ status: 404, code: 'no_shared_board', message: 'No shared board' }),
    }
    expect(await runCli(['boards'], io, handlers)).toBe(1)
    expect(parseErrorLine(io).error).toEqual({
      code: 'no_shared_board',
      message: 'No shared board',
    })
  })

  it('returns 1 with code network for a TransportError', async () => {
    const io = makeFakeIo()
    const handlers: CommandHandlers = {
      widgets: async () => new TransportError({ message: 'fetch failed' }),
    }
    expect(await runCli(['widgets'], io, handlers)).toBe(1)
    expect(parseErrorLine(io).error.code).toBe('network')
  })

  it('returns 1 with code internal when a handler throws', async () => {
    const io = makeFakeIo()
    const handlers: CommandHandlers = {
      widgets: async () => {
        throw new Error('boom')
      },
    }
    expect(await runCli(['widgets'], io, handlers)).toBe(1)
    expect(parseErrorLine(io).error).toEqual({ code: 'internal', message: 'boom' })
  })

  it('hands the handler its command, the resolved board target and its board context', async () => {
    const io = makeFakeIo({ env: { MYBOARD_HOME: '/nowhere-myboard', MYBOARD_BOARD: 'dev' } })
    const seen: unknown[] = []
    const handlers: CommandHandlers = {
      'board-add': async (command, context) => {
        seen.push(command, context.target)
        expect(context.store).toBeInstanceOf(BoardStore)
        expect(context.api).toBeInstanceOf(ApiClient)
        context.io.stdout('done\n')
      },
    }
    expect(await runCli(['board', 'add', 'clock'], io, handlers)).toBe(0)
    expect(seen).toEqual([
      { name: 'board-add', typeId: 'clock', boardId: null },
      {
        name: 'dev',
        url: 'https://board-dev.iiskelo.com',
        origin: 'https://board-dev.iiskelo.com',
      },
    ])
    expect(io.out).toEqual(['done\n'])
  })

  it('answers an unknown board with a usage error before running the handler', async () => {
    const io = makeFakeIo()
    let ran = false
    const handlers: CommandHandlers = {
      status: async () => {
        ran = true
      },
    }
    expect(await runCli(['--board', 'nope', 'status'], io, handlers)).toBe(2)
    expect(parseErrorLine(io).error.code).toBe('unknown_board')
    expect(ran).toBe(false)
  })
})

describe('readPayload', () => {
  const dirs: string[] = []

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })))
  })

  it('reads no payload as an empty object', async () => {
    expect(await readPayload({ kind: 'none' }, makeFakeIo())).toEqual({})
  })

  it('parses an inline payload', async () => {
    expect(await readPayload({ kind: 'inline', text: '{"a":1}' }, makeFakeIo())).toEqual({ a: 1 })
  })

  it('parses a payload file', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'myboard-cli-payload-'))
    dirs.push(dir)
    const file = path.join(dir, 'payload.json')
    await fsp.writeFile(file, '[1,2]')
    expect(await readPayload({ kind: 'file', path: file }, makeFakeIo())).toEqual([1, 2])
  })

  it('reports a missing payload file as LocalIoError', async () => {
    const file = path.join(os.tmpdir(), 'myboard-cli-no-such-payload.json')
    expect(await readPayload({ kind: 'file', path: file }, makeFakeIo())).toBeInstanceOf(
      LocalIoError,
    )
  })

  it('parses stdin', async () => {
    const io = makeFakeIo({ readStdin: () => Promise.resolve('"text"\n') })
    expect(await readPayload({ kind: 'stdin' }, io)).toBe('text')
  })

  it('answers invalid JSON with UsageError invalid_json', async () => {
    const result = await readPayload({ kind: 'inline', text: '{nope' }, makeFakeIo())
    expect(result).toBeInstanceOf(UsageError)
    if (!(result instanceof UsageError)) return
    expect(result.code).toBe('invalid_json')
  })
})

describe('runCli board context', () => {
  const dirs: string[] = []

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })))
  })

  async function makeHome() {
    const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'myboard-cli-context-'))
    dirs.push(home)
    return home
  }

  /** A fake board on http://localhost: answers by pathname, records what it was asked. */
  function makeFakeBoard(routes: Record<string, (req: Request) => Response | Promise<Response>>) {
    const seen: Request[] = []
    const fakeFetch = (async (input: URL, init: RequestInit) => {
      const req = new Request(input, init)
      seen.push(req)
      const route = routes[new URL(req.url).pathname]
      if (!route) return new Response(null, { status: 404 })
      return route(req)
    }) as unknown as typeof fetch
    return { fetch: fakeFetch, seen }
  }

  function json(status: number, body: unknown, headers: Record<string, string> = {}) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    })
  }

  it('persists the jar after a command that got a new cookie', async () => {
    const home = await makeHome()
    const board = makeFakeBoard({
      '/api/agent/manifest': () => json(200, {}, { 'set-cookie': 'mb_session=s1; Path=/' }),
    })
    const io = makeFakeIo({ env: { MYBOARD_HOME: home }, fetch: board.fetch })
    const handlers: CommandHandlers = {
      status: async (_command, context) => {
        const res = await context.api.request('GET', '/api/agent/manifest')
        if (res instanceof Error) return res
      },
    }

    expect(await runCli(['--board', 'http://localhost', 'status'], io, handlers)).toBe(0)
    const jar = await new BoardStore(boardDir(home, 'url-localhost')).readJar()
    if (jar instanceof Error) throw jar
    expect(jar.header()).toBe('mb_session=s1')
  })

  it('persists the jar even when the command fails', async () => {
    const home = await makeHome()
    const board = makeFakeBoard({
      '/api/agent/manifest': () =>
        json(404, { error: { code: 'nope', message: 'Nope' } }, { 'set-cookie': 'mb_session=s2' }),
    })
    const io = makeFakeIo({ env: { MYBOARD_HOME: home }, fetch: board.fetch })
    const handlers: CommandHandlers = {
      status: async (_command, context) => {
        const res = await context.api.request('GET', '/api/agent/manifest')
        if (res instanceof Error) return res
      },
    }

    expect(await runCli(['--board', 'http://localhost', 'status'], io, handlers)).toBe(1)
    expect(parseErrorLine(io).error).toEqual({ code: 'nope', message: 'Nope' })
    const jar = await new BoardStore(boardDir(home, 'url-localhost')).readJar()
    if (jar instanceof Error) throw jar
    expect(jar.header()).toBe('mb_session=s2')
  })

  it('writes no session file when the jar did not change', async () => {
    const home = await makeHome()
    const io = makeFakeIo({ env: { MYBOARD_HOME: home } })
    const handlers: CommandHandlers = { status: async () => undefined }

    expect(await runCli(['--board', 'http://localhost', 'status'], io, handlers)).toBe(0)
    expect(fs.existsSync(path.join(boardDir(home, 'url-localhost'), 'session.json'))).toBe(false)
  })

  it('signs in again with the stored credential when the session expired', async () => {
    const home = await makeHome()
    const { credential } = await makeVerifiedCredential()
    const options = await makeLoginOptions(credential.credentialId)
    const written = await new BoardStore(boardDir(home, 'url-localhost')).writeCredential(
      credential,
    )
    if (written instanceof Error) throw written

    let manifestCalls = 0
    const board = makeFakeBoard({
      '/api/agent/manifest': (req) => {
        manifestCalls += 1
        if (req.headers.get('cookie') !== 'mb_session=fresh') return json(401, {})
        return json(200, { ok: true })
      },
      '/api/auth/login/options': () => json(200, { options }),
      '/api/auth/login/verify': () =>
        json(200, { accountId: 'a1' }, { 'set-cookie': 'mb_session=fresh; Path=/; HttpOnly' }),
    })
    const io = makeFakeIo({ env: { MYBOARD_HOME: home }, fetch: board.fetch })
    const handlers: CommandHandlers = {
      status: async (_command, context) => {
        const res = await context.api.request('GET', '/api/agent/manifest')
        if (res instanceof Error) return res
        context.io.stdout(JSON.stringify(res.body))
      },
    }

    expect(await runCli(['--board', 'http://localhost', 'status'], io, handlers)).toBe(0)
    expect(io.out).toEqual(['{"ok":true}'])
    expect(manifestCalls).toBe(2)
    const loginOptions = board.seen.find((req) => req.url.endsWith('/api/auth/login/options'))
    expect(await loginOptions?.json()).toEqual({ credentialIdHint: credential.credentialId })
    const jar = await new BoardStore(boardDir(home, 'url-localhost')).readJar()
    if (jar instanceof Error) throw jar
    expect(jar.header()).toBe('mb_session=fresh')
  })

  it('answers 401 without a stored credential with exit 3 and no login request', async () => {
    const home = await makeHome()
    const board = makeFakeBoard({ '/api/agent/manifest': () => json(401, {}) })
    const io = makeFakeIo({ env: { MYBOARD_HOME: home }, fetch: board.fetch })
    const handlers: CommandHandlers = {
      status: async (_command, context) => {
        const res = await context.api.request('GET', '/api/agent/manifest')
        if (res instanceof Error) return res
      },
    }

    expect(await runCli(['--board', 'http://localhost', 'status'], io, handlers)).toBe(3)
    expect(parseErrorLine(io).error.code).toBe('not_signed_in')
    expect(board.seen.map((req) => new URL(req.url).pathname)).toEqual(['/api/agent/manifest'])
  })
})

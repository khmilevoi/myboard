import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import { afterEach, describe, expect, it } from 'vitest'

import type { Command } from '../args'
import { callCommand } from './call'
import { exitCode, makeTestContext, TEST_MANIFEST } from './test-support'

const MANIFEST = '/api/agent/manifest'
const BOARDS = '/api/agent/boards'

type CallCommand = Extract<Command, { name: 'call' }>

function call(input: Partial<CallCommand> & { owner: string; action: string }): CallCommand {
  return { name: 'call', payload: { kind: 'none' }, instance: null, force: null, ...input }
}

function boards(...instances: { id: string; typeId: string }[]) {
  return {
    boards: [
      {
        id: 'b1',
        name: 'Home',
        isDefault: true,
        instances: instances.map((i) => ({ ...i, title: null })),
      },
    ],
  }
}

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true })
})

describe('myboard call', () => {
  it('resolves a module action and prints data', async () => {
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }],
      '/api/modules/cats/actions/listCats': [{ status: 200, body: { data: [{ id: 'c1' }] } }],
    })
    const t = makeTestContext({ http })

    const result = await callCommand(call({ owner: 'cats', action: 'listCats' }), t.context)
    expect(exitCode(t.io, result)).toBe(0)
    expect(JSON.parse(t.out.join(''))).toEqual([{ id: 'c1' }])
    expect(calls[1]).toMatchObject({ method: 'POST', json: { payload: {} } })
  })

  it('fetches the manifest before the action', async () => {
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }],
      '/api/modules/cats/actions/weigh': [{ status: 200, body: { data: { id: 'w1' } } }],
    })
    const t = makeTestContext({ http })

    const payload = { kind: 'inline', text: '{"catId":"c1","grams":4200}' } as const
    await callCommand(call({ owner: 'cats', action: 'weigh', payload }), t.context)
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${MANIFEST}`,
      'POST /api/modules/cats/actions/weigh',
    ])
    expect(calls[1]?.json).toEqual({ payload: { catId: 'c1', grams: 4200 } })
  })

  it('a 401 on the manifest triggers relogin before the action is sent', async () => {
    const order: string[] = []
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [
        { status: 401, body: { code: 'session_missing' } },
        { status: 200, body: TEST_MANIFEST },
      ],
      '/api/modules/cats/actions/weigh': [{ status: 200, body: { data: { id: 'w1' } } }],
    })
    const recordingHttp = {
      ...http,
      post: (url: string, options?: Parameters<typeof http.post>[1]) => {
        order.push(`POST ${url}`)
        return http.post(url, options)
      },
      get: (url: string, options?: Parameters<typeof http.get>[1]) => {
        order.push(`GET ${url}`)
        return http.get(url, options)
      },
    }
    const t = makeTestContext({
      http: recordingHttp,
      relogin: async () => {
        order.push('relogin')
      },
    })

    const result = await callCommand(call({ owner: 'cats', action: 'weigh' }), t.context)
    expect(exitCode(t.io, result)).toBe(0)
    expect(order).toEqual([
      `GET ${MANIFEST}`,
      'relogin',
      `GET ${MANIFEST}`,
      'POST /api/modules/cats/actions/weigh',
    ])
    expect(calls).toHaveLength(3)
  })

  it('an expired session without a passkey sends no action', async () => {
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [{ status: 401, body: { code: 'session_missing' } }],
    })
    const t = makeTestContext({ http })

    const result = await callCommand(call({ owner: 'cats', action: 'weigh' }), t.context)
    expect(exitCode(t.io, result)).toBe(3)
    expect(calls).toHaveLength(1)
  })

  it('--module forces the module', async () => {
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }],
      '/api/modules/cats/actions/feed': [{ status: 200, body: { data: { ok: true } } }],
    })
    const t = makeTestContext({ http })

    const result = await callCommand(
      call({ owner: 'cats', action: 'feed', force: 'module' }),
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls.at(-1)?.url).toBe('/api/modules/cats/actions/feed')
  })

  it('ambiguous_action when both the module and the widget define it', async () => {
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }],
    })
    const t = makeTestContext({ http })

    const result = await callCommand(call({ owner: 'cats', action: 'feed' }), t.context)
    expect(exitCode(t.io, result)).toBe(2)
    expect(JSON.parse(t.err.join('')).error.code).toBe('ambiguous_action')
    expect(calls).toHaveLength(1)
  })

  it('unknown_action when neither defines it', async () => {
    const { http } = makeScriptedHttp({ [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }] })
    const t = makeTestContext({ http })

    const result = await callCommand(call({ owner: 'cats', action: 'nope' }), t.context)
    expect(exitCode(t.io, result)).toBe(2)
    expect(JSON.parse(t.err.join('')).error.code).toBe('unknown_action')
  })

  it('a widget event picks the only placed instance', async () => {
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }],
      [BOARDS]: [
        {
          status: 200,
          body: boards({ id: 'w1', typeId: 'clock' }, { id: 'p1', typeId: 'passport-checker' }),
        },
      ],
      '/api/widgets/passport-checker/check': [{ status: 200, body: { data: { status: 'ok' } } }],
    })
    const t = makeTestContext({ http })

    const result = await callCommand(
      call({ owner: 'passport-checker', action: 'check' }),
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls.at(-1)?.json).toEqual({ instanceId: 'p1', payload: {} })
    expect(JSON.parse(t.out.join(''))).toEqual({ status: 'ok' })
  })

  it('--instance addresses that instance without listing boards', async () => {
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }],
      '/api/widgets/cats/feed': [{ status: 200, body: { data: null } }],
    })
    const t = makeTestContext({ http })

    const result = await callCommand(
      call({ owner: 'cats', action: 'feed', instance: 'w9' }),
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls.map((c) => c.url)).toEqual([MANIFEST, '/api/widgets/cats/feed'])
    expect(calls[1]?.json).toEqual({ instanceId: 'w9', payload: {} })
    expect(t.out.join('')).toBe('null\n')
  })

  it('instance_required with two placed instances', async () => {
    const { http } = makeScriptedHttp({
      [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }],
      [BOARDS]: [
        {
          status: 200,
          body: boards(
            { id: 'p1', typeId: 'passport-checker' },
            { id: 'p2', typeId: 'passport-checker' },
          ),
        },
      ],
    })
    const t = makeTestContext({ http })

    const result = await callCommand(
      call({ owner: 'passport-checker', action: 'check' }),
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(2)
    const error = JSON.parse(t.err.join('')).error
    expect(error.code).toBe('instance_required')
    expect(error.message).toContain('p1, p2')
  })

  it('no_instance when none is placed', async () => {
    const { http } = makeScriptedHttp({
      [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }],
      [BOARDS]: [{ status: 200, body: boards() }],
    })
    const t = makeTestContext({ http })

    const result = await callCommand(
      call({ owner: 'passport-checker', action: 'check' }),
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(1)
    const error = JSON.parse(t.err.join('')).error
    expect(error.code).toBe('no_instance')
    expect(error.message).toContain('myboard board add passport-checker')
  })

  it('prints the server 422 unchanged', async () => {
    const { http } = makeScriptedHttp({
      [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }],
      '/api/modules/cats/actions/weigh': [
        {
          status: 422,
          body: { error: { code: 'payload_invalid', message: 'grams: expected number' } },
        },
      ],
    })
    const t = makeTestContext({ http })

    const result = await callCommand(call({ owner: 'cats', action: 'weigh' }), t.context)
    expect(exitCode(t.io, result)).toBe(1)
    expect(t.err.join('')).toBe(
      '{"error":{"code":"payload_invalid","message":"grams: expected number"}}\n',
    )
    expect(t.out).toEqual([])
  })

  it('reads an @file payload', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mb-call-'))
    dirs.push(dir)
    const file = path.join(dir, 'payload.json')
    await fs.writeFile(file, '{"catId":"c2","grams":3900}')
    const { http, calls } = makeScriptedHttp({
      [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }],
      '/api/modules/cats/actions/weigh': [{ status: 200, body: { data: { id: 'w2' } } }],
    })
    const t = makeTestContext({ http })

    const result = await callCommand(
      call({ owner: 'cats', action: 'weigh', payload: { kind: 'file', path: file } }),
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls[1]?.json).toEqual({ payload: { catId: 'c2', grams: 3900 } })
  })

  it('invalid JSON fails before any request', async () => {
    const { http, calls } = makeScriptedHttp({})
    const t = makeTestContext({ http })

    const payload = { kind: 'inline', text: '{nope' } as const
    const result = await callCommand(call({ owner: 'cats', action: 'weigh', payload }), t.context)
    expect(exitCode(t.io, result)).toBe(2)
    expect(calls).toEqual([])
  })

  it('a manifest the CLI cannot read is invalid_manifest', async () => {
    const { http } = makeScriptedHttp({ [MANIFEST]: [{ status: 200, body: { version: 99 } }] })
    const t = makeTestContext({ http })

    const result = await callCommand(call({ owner: 'cats', action: 'weigh' }), t.context)
    expect(exitCode(t.io, result)).toBe(1)
    expect(JSON.parse(t.err.join('')).error.code).toBe('invalid_manifest')
  })
})

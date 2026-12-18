import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import { describe, expect, it } from 'vitest'

import { boardsCommand } from './boards'
import { exitCode, makeTestContext } from './test-support'

describe('myboard boards', () => {
  it('prints the parsed board list', async () => {
    const body = {
      boards: [
        {
          id: 'b1',
          name: 'Home',
          isDefault: true,
          instances: [{ id: 'i1', typeId: 'cats', title: null }],
        },
      ],
    }
    const { http } = makeScriptedHttp({ '/api/agent/boards': [{ status: 200, body }] })
    const t = makeTestContext({ http })

    const result = await boardsCommand({ name: 'boards' }, t.context)
    expect(exitCode(t.io, result)).toBe(0)
    expect(JSON.parse(t.out.join(''))).toEqual(body)
  })

  it('an unreadable board list is invalid_boards', async () => {
    const { http } = makeScriptedHttp({ '/api/agent/boards': [{ status: 200, body: { x: 1 } }] })
    const t = makeTestContext({ http })

    const result = await boardsCommand({ name: 'boards' }, t.context)
    expect(exitCode(t.io, result)).toBe(1)
    expect(JSON.parse(t.err.join('')).error.code).toBe('invalid_boards')
  })
})

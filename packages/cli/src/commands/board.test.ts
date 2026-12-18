import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import { describe, expect, it } from 'vitest'

import { boardAddCommand, boardRmCommand } from './board'
import { exitCode, makeTestContext } from './test-support'

const BOARDS = '/api/agent/boards'

const TWO_BOARDS = {
  boards: [
    {
      id: 'b1',
      name: 'Home',
      isDefault: true,
      instances: [{ id: 'i1', typeId: 'cats', title: null }],
    },
    {
      id: 'b 2',
      name: 'Work',
      isDefault: false,
      instances: [{ id: 'i/2', typeId: 'clock', title: 'Часы' }],
    },
  ],
}

const PLACED = { boardId: 'b1', instance: { id: 'i9', typeId: 'clock', title: null } }

describe('myboard board add', () => {
  it('without --board-id places on the default board', async () => {
    const { http, calls } = makeScriptedHttp({
      [BOARDS]: [{ status: 200, body: TWO_BOARDS }],
      '/api/agent/boards/b1/instances': [{ status: 201, body: PLACED }],
    })
    const t = makeTestContext({ http })

    const result = await boardAddCommand(
      { name: 'board-add', typeId: 'clock', boardId: null },
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${BOARDS}`,
      'POST /api/agent/boards/b1/instances',
    ])
    expect(calls[1]?.json).toEqual({ typeId: 'clock' })
    expect(JSON.parse(t.out.join(''))).toEqual(PLACED)
  })

  it('with --board-id skips the board list and encodes the id', async () => {
    const placed = { ...PLACED, boardId: 'b 2' }
    const { http, calls } = makeScriptedHttp({
      '/api/agent/boards/b%202/instances': [{ status: 201, body: placed }],
    })
    const t = makeTestContext({ http })

    const result = await boardAddCommand(
      { name: 'board-add', typeId: 'clock', boardId: 'b 2' },
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls).toHaveLength(1)
    expect(JSON.parse(t.out.join(''))).toEqual(placed)
  })

  it('with no shared board answers no_shared_board', async () => {
    const { http, calls } = makeScriptedHttp({
      [BOARDS]: [{ status: 200, body: { boards: [] } }],
    })
    const t = makeTestContext({ http })

    const result = await boardAddCommand(
      { name: 'board-add', typeId: 'clock', boardId: null },
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(1)
    expect(JSON.parse(t.err.join('')).error.code).toBe('no_shared_board')
    expect(calls).toHaveLength(1)
  })

  it('passes the server 404 no_shared_board through unchanged', async () => {
    const { http } = makeScriptedHttp({
      '/api/agent/boards/b1/instances': [
        {
          status: 404,
          body: { error: { code: 'no_shared_board', message: 'Create a board in the UI first' } },
        },
      ],
    })
    const t = makeTestContext({ http })

    const result = await boardAddCommand(
      { name: 'board-add', typeId: 'clock', boardId: 'b1' },
      t.context,
    )
    expect(exitCode(t.io, result)).toBe(1)
    expect(JSON.parse(t.err.join(''))).toEqual({
      error: { code: 'no_shared_board', message: 'Create a board in the UI first' },
    })
  })
})

describe('myboard board rm', () => {
  it('finds the board that holds the instance', async () => {
    const { http, calls } = makeScriptedHttp({
      [BOARDS]: [{ status: 200, body: TWO_BOARDS }],
      '/api/agent/boards/b%202/instances/i%2F2': [{ status: 204 }],
    })
    const t = makeTestContext({ http })

    const result = await boardRmCommand({ name: 'board-rm', instanceId: 'i/2' }, t.context)
    expect(exitCode(t.io, result)).toBe(0)
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${BOARDS}`,
      'DELETE /api/agent/boards/b%202/instances/i%2F2',
    ])
    expect(JSON.parse(t.out.join(''))).toEqual({ removed: 'i/2', boardId: 'b 2' })
  })

  it('an instance on no board is instance_not_found', async () => {
    const { http, calls } = makeScriptedHttp({
      [BOARDS]: [{ status: 200, body: TWO_BOARDS }],
    })
    const t = makeTestContext({ http })

    const result = await boardRmCommand({ name: 'board-rm', instanceId: 'nope' }, t.context)
    expect(exitCode(t.io, result)).toBe(1)
    expect(JSON.parse(t.err.join('')).error.code).toBe('instance_not_found')
    expect(calls).toHaveLength(1)
  })
})

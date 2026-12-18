import os from 'node:os'
import path from 'node:path'

import type { AgentManifest } from '@shared/agent/contract'
import type { HttpLike } from '@shared/http/client'

import { ApiClient } from '../api/api-client'
import { exitCodeFor } from '../errors'
import { writeError } from '../output'
import type { CliIo, CommandContext } from '../run'
import { BoardStore } from '../session/store'

/** Test-only helpers for the command handlers. Import from tests only. */

const OBJECT = { type: 'object', properties: {}, additionalProperties: false }

export const TEST_MANIFEST: AgentManifest = {
  version: 1,
  modules: [
    {
      id: 'cats',
      scopes: ['shared'],
      actions: [
        {
          name: 'feed',
          kind: 'command',
          description: 'Mark a meal as given.',
          payload: OBJECT,
          result: OBJECT,
        },
        {
          name: 'listCats',
          kind: 'query',
          description: 'List the cats.',
          payload: OBJECT,
          result: { type: 'array' },
        },
        {
          name: 'weigh',
          kind: 'command',
          description: 'Record a weight.\nGrams, not kilograms.',
          payload: {
            type: 'object',
            properties: { catId: { type: 'string' }, grams: { type: 'number' } },
            required: ['catId', 'grams'],
          },
          result: { type: 'object', properties: { id: { type: 'string' } } },
        },
      ],
    },
  ],
  widgets: [
    {
      typeId: 'cats',
      title: 'Кошки',
      description: 'The cats card.',
      group: 'home',
      defaultSize: { w: 2, h: 2 },
      modules: ['cats'],
      events: [
        {
          name: 'feed',
          kind: 'command',
          description: 'Feed from the card.',
          payload: OBJECT,
          result: OBJECT,
        },
      ],
    },
    {
      typeId: 'clock',
      title: 'Часы',
      description: 'A clock.',
      group: 'tools',
      defaultSize: { w: 1, h: 1, minW: 1, minH: 1 },
      modules: [],
      events: [],
    },
    {
      typeId: 'passport-checker',
      title: 'Паспорт',
      description: 'Passport status checks.',
      group: 'tools',
      defaultSize: { w: 2, h: 1 },
      modules: [],
      events: [
        {
          name: 'check',
          kind: 'command',
          description: 'Run a check.',
          payload: OBJECT,
          result: OBJECT,
        },
      ],
    },
  ],
}

export function makeTestContext(input: {
  http: HttpLike
  relogin?: (() => Promise<Error | void>) | null
}) {
  const out: string[] = []
  const err: string[] = []
  const io: CliIo = {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    readStdin: async () => '',
    env: {},
    homeDir: os.tmpdir(),
    hostname: 'pc',
    fetch: (async () => new Response(null, { status: 500 })) as typeof fetch,
    now: () => 0,
    sleep: async () => {},
  }
  const context: CommandContext = {
    io,
    target: { name: 'local', url: 'http://localhost:5173', origin: 'http://localhost:5173' },
    store: new BoardStore(path.join(os.tmpdir(), 'mb-commands-unused')),
    http: input.http,
    api: new ApiClient({ http: input.http, relogin: input.relogin ?? null }),
    persist: async () => {},
  }
  return { io, context, out, err }
}

/** Runs a handler result the way `runCli` reports it: the error line on stderr and the exit code. */
export function exitCode(io: CliIo, result: Error | void) {
  if (result instanceof Error) {
    writeError(io, result)
    return exitCodeFor(result)
  }
  return 0
}

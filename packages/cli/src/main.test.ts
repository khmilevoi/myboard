import { describe, expect, it, vi } from 'vitest'

import type { CommandName } from './args'

// main.ts runs the CLI at import time; stub the runner so importing it only builds the handler map.
vi.mock('./run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./run')>()),
  runCli: vi.fn(async () => 0),
}))

/** Every command name, checked by the type: adding a command to `Command` breaks this record. */
const COMMAND_NAMES: Record<CommandName, true> = {
  help: true,
  version: true,
  status: true,
  boards: true,
  widgets: true,
  describe: true,
  call: true,
  'board-add': true,
  'board-rm': true,
  'storage-get': true,
  'storage-del': true,
  'storage-set': true,
  'storage-ls': true,
  login: true,
  'skill-install': true,
}

/** `runCli` answers these itself; they never reach a handler. */
const ANSWERED_BY_RUNNER: readonly CommandName[] = ['help', 'version']

/** Task 18 adds `skill install`; until then it is the only command allowed to have no handler. */
const NOT_YET_IMPLEMENTED: readonly CommandName[] = ['skill-install']

describe('main', () => {
  it('registers a handler for every command', async () => {
    const { commandHandlers } = await import('./main')
    const missing = (Object.keys(COMMAND_NAMES) as CommandName[]).filter(
      (name) =>
        !ANSWERED_BY_RUNNER.includes(name) &&
        !NOT_YET_IMPLEMENTED.includes(name) &&
        commandHandlers[name] === undefined,
    )
    expect(missing).toEqual([])
  })
})

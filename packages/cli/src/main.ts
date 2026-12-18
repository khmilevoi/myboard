import os from 'node:os'
import { fileURLToPath } from 'node:url'

import { boardAddCommand, boardRmCommand } from './commands/board'
import { boardsCommand } from './commands/boards'
import { callCommand } from './commands/call'
import { describeCommand } from './commands/describe'
import { loginCommand } from './commands/login'
import { makeSkillInstallCommand } from './commands/skill'
import { statusCommand } from './commands/status'
import {
  storageDelCommand,
  storageGetCommand,
  storageLsCommand,
  storageSetCommand,
} from './commands/storage'
import { widgetsCommand } from './commands/widgets'
import { runCli, type CliIo, type CommandHandlers } from './run'

function readStdin() {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []
    process.stdin.on('data', (chunk: Buffer) => chunks.push(chunk))
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    process.stdin.on('error', reject)
  })
}

/**
 * The skill shipped beside the CLI: `skill/SKILL.md` of the package. The same relative path holds
 * from `src/main.ts` (tests, tsx) and from `dist/myboard.mjs` (the installed bundle).
 */
const SKILL_PATH = fileURLToPath(new URL('../skill/SKILL.md', import.meta.url))

const io: CliIo = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  readStdin,
  env: process.env,
  homeDir: os.homedir(),
  hostname: os.hostname(),
  fetch: globalThis.fetch,
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

/**
 * One handler per command (`help` and `version` are answered by `runCli`); a command without a
 * handler answers `command_unavailable`. `main.test.ts` checks that none is missing.
 */
export const commandHandlers: CommandHandlers = {
  status: statusCommand,
  boards: boardsCommand,
  widgets: widgetsCommand,
  describe: describeCommand,
  call: callCommand,
  'board-add': boardAddCommand,
  'board-rm': boardRmCommand,
  'storage-get': storageGetCommand,
  'storage-set': storageSetCommand,
  'storage-del': storageDelCommand,
  'storage-ls': storageLsCommand,
  login: loginCommand,
  'skill-install': makeSkillInstallCommand(SKILL_PATH),
}

// exitCode, not exit(): stdout and stderr flush before the process ends.
process.exitCode = await runCli(process.argv.slice(2), io, commandHandlers)

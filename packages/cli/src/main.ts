import os from 'node:os'

import { callCommand } from './commands/call'
import { describeCommand } from './commands/describe'
import { loginCommand } from './commands/login'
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

/** Filled in command by command; a command without a handler answers `command_unavailable`. */
const handlers: CommandHandlers = {
  login: loginCommand,
  widgets: widgetsCommand,
  describe: describeCommand,
  call: callCommand,
}

// exitCode, not exit(): stdout and stderr flush before the process ends.
process.exitCode = await runCli(process.argv.slice(2), io, handlers)

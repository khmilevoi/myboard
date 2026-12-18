import util from 'node:util'

import * as errore from 'errore'

import { UsageError } from './errors'

/** Where a JSON argument comes from: `@path` is a file, `-` is stdin, anything else is inline. */
export type PayloadSource =
  | { kind: 'none' }
  | { kind: 'inline'; text: string }
  | { kind: 'file'; path: string }
  | { kind: 'stdin' }

export type LoginMode =
  | { kind: 'code'; code: string }
  | { kind: 'invite'; url: string; accountName: string | null }
  | { kind: 'credential' }

export type Command =
  | { name: 'help' }
  | { name: 'version' }
  | { name: 'status' }
  | { name: 'boards' }
  | { name: 'widgets' }
  | { name: 'describe'; target: string | null; json: boolean }
  | {
      name: 'call'
      owner: string
      action: string
      payload: PayloadSource
      instance: string | null
      force: 'module' | 'widget' | null
    }
  | { name: 'board-add'; typeId: string; boardId: string | null }
  | { name: 'board-rm'; instanceId: string }
  | { name: 'storage-get'; key: string }
  | { name: 'storage-del'; key: string }
  | { name: 'storage-set'; key: string; value: PayloadSource }
  | { name: 'storage-ls'; prefix: string }
  | { name: 'login'; mode: LoginMode }
  | { name: 'skill-install' }

export type CommandName = Command['name']

export type ParsedCli = { board: string | null; command: Command }

const OPTIONS = {
  board: { type: 'string' },
  json: { type: 'boolean' },
  instance: { type: 'string' },
  'board-id': { type: 'string' },
  code: { type: 'string' },
  invite: { type: 'string' },
  name: { type: 'string' },
  module: { type: 'boolean' },
  widget: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
} as const satisfies util.ParseArgsConfig['options']

type OptionName = keyof typeof OPTIONS
type Values = {
  [K in OptionName]?: (typeof OPTIONS)[K]['type'] extends 'string' ? string : boolean
}

/** Options a command accepts beyond the global `--board`, `--help` and `--version`. */
const COMMAND_OPTIONS: Record<CommandName, readonly OptionName[]> = {
  help: [],
  version: [],
  status: [],
  boards: [],
  widgets: [],
  describe: ['json'],
  call: ['instance', 'module', 'widget'],
  'board-add': ['board-id'],
  'board-rm': [],
  'storage-get': [],
  'storage-del': [],
  'storage-set': [],
  'storage-ls': [],
  login: ['code', 'invite', 'name'],
  'skill-install': [],
}

const GLOBAL_OPTIONS: readonly OptionName[] = ['board', 'help', 'version']

function payloadSource(text: string | undefined): PayloadSource {
  if (text === undefined) return { kind: 'none' }
  if (text === '-') return { kind: 'stdin' }
  if (text.startsWith('@')) return { kind: 'file', path: text.slice(1) }
  return { kind: 'inline', text }
}

function positionals(input: { usage: string; args: string[]; min: number; max: number }) {
  if (input.args.length < input.min) {
    return new UsageError({ code: 'missing_argument', message: `Usage: ${input.usage}` })
  }
  if (input.args.length > input.max) {
    return new UsageError({
      code: 'unexpected_argument',
      message: `Unexpected argument "${input.args[input.max]}". Usage: ${input.usage}`,
    })
  }
  return input.args
}

function unknownCommand(words: string) {
  return new UsageError({
    code: 'unknown_command',
    message: `Unknown command "${words}". Run "myboard help" for the list`,
  })
}

function parseCall(args: string[], values: Values): UsageError | Command {
  const usage =
    'myboard call <owner>.<action> [<json> | @file | -] [--instance <id>] [--module | --widget]'
  const checked = positionals({ usage, args, min: 1, max: 2 })
  if (checked instanceof Error) return checked
  const [target, payload] = checked

  const dot = target.indexOf('.')
  const owner = dot === -1 ? '' : target.slice(0, dot)
  const action = dot === -1 ? '' : target.slice(dot + 1)
  if (!owner || !action) {
    return new UsageError({
      code: 'invalid_target',
      message: `"${target}" is not <owner>.<action>. Usage: ${usage}`,
    })
  }
  if (values.module && values.widget) {
    return new UsageError({
      code: 'conflicting_options',
      message: 'Pass --module or --widget, not both',
    })
  }
  if (values.module && values.instance !== undefined) {
    return new UsageError({
      code: 'conflicting_options',
      message: '--instance addresses a widget event; it cannot be combined with --module',
    })
  }

  const force = values.module ? 'module' : values.widget ? 'widget' : null
  return {
    name: 'call',
    owner,
    action,
    payload: payloadSource(payload),
    instance: values.instance ?? null,
    force,
  }
}

function parseBoard(args: string[], values: Values): UsageError | Command {
  const [sub, ...rest] = args
  if (sub === undefined) {
    return new UsageError({
      code: 'missing_argument',
      message:
        'Usage: myboard board add <typeId> [--board-id <id>] | myboard board rm <instanceId>',
    })
  }
  if (sub === 'add') {
    const checked = positionals({
      usage: 'myboard board add <typeId> [--board-id <id>]',
      args: rest,
      min: 1,
      max: 1,
    })
    if (checked instanceof Error) return checked
    return { name: 'board-add', typeId: checked[0], boardId: values['board-id'] ?? null }
  }
  if (sub === 'rm') {
    const checked = positionals({
      usage: 'myboard board rm <instanceId>',
      args: rest,
      min: 1,
      max: 1,
    })
    if (checked instanceof Error) return checked
    return { name: 'board-rm', instanceId: checked[0] }
  }
  return unknownCommand(`board ${sub}`)
}

function parseStorage(args: string[]): UsageError | Command {
  const [sub, ...rest] = args
  if (sub === 'get' || sub === 'del') {
    const checked = positionals({
      usage: `myboard storage ${sub} <fullKey>`,
      args: rest,
      min: 1,
      max: 1,
    })
    if (checked instanceof Error) return checked
    const key = checked[0]
    return sub === 'get' ? { name: 'storage-get', key } : { name: 'storage-del', key }
  }
  if (sub === 'set') {
    const usage = 'myboard storage set <fullKey> <json> | @file | -'
    const checked = positionals({ usage, args: rest, min: 2, max: 2 })
    if (checked instanceof Error) return checked
    return { name: 'storage-set', key: checked[0], value: payloadSource(checked[1]) }
  }
  if (sub === 'ls') {
    const checked = positionals({
      usage: 'myboard storage ls [<prefix>]',
      args: rest,
      min: 0,
      max: 1,
    })
    if (checked instanceof Error) return checked
    return { name: 'storage-ls', prefix: checked[0] ?? '' }
  }
  if (sub === undefined) {
    return new UsageError({
      code: 'missing_argument',
      message: 'Usage: myboard storage get|set|del|ls <fullKey>',
    })
  }
  return unknownCommand(`storage ${sub}`)
}

function parseLogin(args: string[], values: Values): UsageError | Command {
  const usage = 'myboard login [--code <ADD-CODE> | --invite <url> [--name <account>]]'
  const checked = positionals({ usage, args, min: 0, max: 0 })
  if (checked instanceof Error) return checked
  if (values.code !== undefined && values.invite !== undefined) {
    return new UsageError({
      code: 'conflicting_options',
      message: 'Pass --code or --invite, not both',
    })
  }
  if (values.name !== undefined && values.invite === undefined) {
    return new UsageError({
      code: 'unexpected_option',
      message: '--name only applies to login --invite',
    })
  }
  if (values.code !== undefined) return { name: 'login', mode: { kind: 'code', code: values.code } }
  if (values.invite !== undefined) {
    return {
      name: 'login',
      mode: { kind: 'invite', url: values.invite, accountName: values.name ?? null },
    }
  }
  return { name: 'login', mode: { kind: 'credential' } }
}

function parseCommand(words: string[], values: Values): UsageError | Command {
  const [word, ...args] = words
  const none = (name: 'status' | 'boards' | 'widgets'): UsageError | Command => {
    const checked = positionals({ usage: `myboard ${name}`, args, min: 0, max: 0 })
    if (checked instanceof Error) return checked
    if (name === 'status') return { name: 'status' }
    if (name === 'boards') return { name: 'boards' }
    return { name: 'widgets' }
  }

  if (word === undefined || word === 'help') return { name: 'help' }
  if (word === 'version') return { name: 'version' }
  if (word === 'status' || word === 'boards' || word === 'widgets') return none(word)
  if (word === 'describe') {
    const usage = 'myboard describe [<module|widget>[.<action>]] [--json]'
    const checked = positionals({ usage, args, min: 0, max: 1 })
    if (checked instanceof Error) return checked
    return { name: 'describe', target: checked[0] ?? null, json: values.json === true }
  }
  if (word === 'call') return parseCall(args, values)
  if (word === 'board') return parseBoard(args, values)
  if (word === 'storage') return parseStorage(args)
  if (word === 'login') return parseLogin(args, values)
  if (word === 'skill') {
    if (args[0] !== 'install') return unknownCommand(['skill', ...args].join(' '))
    const checked = positionals({
      usage: 'myboard skill install',
      args: args.slice(1),
      min: 0,
      max: 0,
    })
    if (checked instanceof Error) return checked
    return { name: 'skill-install' }
  }
  return unknownCommand(word)
}

/** A flag that the parsed command does not read is an error, never silently ignored. */
function checkOptions(command: Command, values: Values) {
  const allowed = new Set([...GLOBAL_OPTIONS, ...COMMAND_OPTIONS[command.name]])
  const stray = (Object.keys(values) as OptionName[]).find(
    (option) => values[option] !== undefined && !allowed.has(option),
  )
  if (stray === undefined) return null
  return new UsageError({
    code: 'unexpected_option',
    message: `--${stray} does not apply to this command`,
  })
}

export function parseCliArgs(argv: readonly string[]): UsageError | ParsedCli {
  const parsed = errore.try({
    try: () =>
      util.parseArgs({ args: [...argv], options: OPTIONS, strict: true, allowPositionals: true }),
    catch: (e) =>
      new UsageError({
        code: 'invalid_arguments',
        message: e.message,
        cause: e,
      }),
  })
  if (parsed instanceof Error) return parsed

  const values: Values = parsed.values
  const board = values.board ?? null
  if (values.help) return { board, command: { name: 'help' } }
  if (values.version) return { board, command: { name: 'version' } }

  const command = parseCommand(parsed.positionals, values)
  if (command instanceof Error) return command

  const stray = checkOptions(command, values)
  if (stray instanceof Error) return stray

  return { board, command }
}

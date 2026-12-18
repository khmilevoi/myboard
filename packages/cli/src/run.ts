import type { HttpLike } from '@shared/http/client'
import * as errore from 'errore'

import { ApiClient } from './api/api-client'
import { parseCliArgs, type Command, type CommandName, type PayloadSource } from './args'
import { signInWithCredential } from './auth/sign-in'
import { readTextFile, type JsonValue } from './config/files'
import { boardDir, myboardHome } from './config/paths'
import { readCliConfig, resolveBoardTarget, type BoardTarget } from './config/profiles'
import { exitCodeFor, LocalIoError, UnexpectedError, UsageError } from './errors'
import { makeCliHttp, userAgentFor } from './http/cli-http'
import { writeError, writeText, type OutputSink } from './output'
import { BoardStore } from './session/store'
import { CLI_VERSION } from './version'

/** Everything the CLI touches outside its own code, so tests can run it in-process. */
export type CliIo = OutputSink & {
  readStdin(): Promise<string>
  env: Record<string, string | undefined>
  homeDir: string
  hostname: string
  fetch: typeof fetch
  now(): number
  sleep(ms: number): Promise<void>
}

/** What a command handler gets besides its parsed command. */
export type CommandContext = {
  io: CliIo
  target: BoardTarget
  /** The board's passkey and cookies under `~/.myboard/boards/<name>/`. */
  store: BoardStore
  /** The raw transport, for the login flows that run the auth ceremonies themselves. */
  http: HttpLike
  /** The session-aware API: normalized errors, automatic re-login on 401. */
  api: ApiClient
  /** Writes the cookie jar back when a response changed it; `runCli` calls it after every command. */
  persist(): Promise<Error | void>
}

export type CommandHandler<N extends CommandName> = (
  command: Extract<Command, { name: N }>,
  context: CommandContext,
) => Promise<Error | void>

export type CommandHandlers = { [N in CommandName]?: CommandHandler<N> }

export const USAGE = `myboard ${CLI_VERSION} — read and drive the board from the command line

Usage:
  myboard status                                    board, URL, account, session validity
  myboard boards                                    boards and their placed widget instances
  myboard widgets                                   widgets that can be placed, with their modules
  myboard describe [<module|widget>[.<action>]] [--json]
  myboard call <module>.<action> [<json> | @file | -] [--module]
  myboard call <widgetType>.<event> [<json> | @file | -] [--instance <id>] [--widget]
  myboard board add <typeId> [--board-id <id>]
  myboard board rm <instanceId>
  myboard storage get|del <fullKey>
  myboard storage set <fullKey> <json> | @file | -
  myboard storage ls [<prefix>]
  myboard login --code <ADD-CODE>                   approve this device from the phone
  myboard login --invite <url> [--name <account>]   register a new account on an invite
  myboard login                                     sign in again with the saved passkey
  myboard skill install                             install the Claude Code skill
  myboard help | --help | -h
  myboard version | --version

Global:
  --board <name|url>   prod (default), dev, branch, local, a ~/.myboard/config.json board, or a URL;
                       also MYBOARD_BOARD

Output: data as JSON on stdout; errors as one line {"error":{"code","message"}} on stderr.
Exit codes: 0 ok, 1 API error, 2 usage error, 3 not signed in.
`

function parseJson(text: string, source: string) {
  return errore.try({
    try: () => JSON.parse(text) as JsonValue,
    catch: (e) =>
      new UsageError({ code: 'invalid_json', message: `${source} is not valid JSON`, cause: e }),
  })
}

/** The JSON a command sends; the CLI never validates it, the server answers 422 when it is wrong. */
export async function readPayload(
  source: PayloadSource,
  io: CliIo,
): Promise<UsageError | LocalIoError | JsonValue> {
  if (source.kind === 'none') return {}
  if (source.kind === 'inline') return parseJson(source.text, 'The payload')
  if (source.kind === 'stdin') {
    const text = await io
      .readStdin()
      .catch((e) => new LocalIoError({ message: 'Cannot read stdin', cause: e }))
    if (text instanceof Error) return text
    return parseJson(text, 'stdin')
  }

  const text = await readTextFile(source.path)
  if (text instanceof Error) return text
  return parseJson(text, source.path)
}

/** Builds the per-board context: stored jar and passkey, the HTTP transport and the API client. */
export async function makeCommandContext(
  target: BoardTarget,
  io: CliIo,
): Promise<Error | CommandContext> {
  const store = new BoardStore(boardDir(myboardHome(io.env, io.homeDir), target.name))

  const jar = await store.readJar()
  if (jar instanceof Error) return jar
  const credential = await store.readCredential()
  if (credential instanceof Error) return credential

  const http = makeCliHttp({
    baseUrl: target.url,
    jar,
    fetch: io.fetch,
    userAgent: userAgentFor(io.hostname),
  })
  const relogin =
    credential === null
      ? null
      : () => signInWithCredential({ http, credential, origin: target.origin })
  const api = new ApiClient({ http, relogin })

  return {
    io,
    target,
    store,
    http,
    api,
    persist: async () => {
      if (!jar.changed) return
      return store.writeJar(jar)
    },
  }
}

function fail(io: CliIo, error: Error) {
  writeError(io, error)
  return exitCodeFor(error)
}

/** Parses `argv`, runs the matching handler and returns the process exit code. */
export async function runCli(
  argv: readonly string[],
  io: CliIo,
  handlers: CommandHandlers,
): Promise<number> {
  const parsed = parseCliArgs(argv)
  if (parsed instanceof Error) return fail(io, parsed)

  const { command } = parsed
  if (command.name === 'help') {
    writeText(io, USAGE)
    return 0
  }
  if (command.name === 'version') {
    writeText(io, CLI_VERSION)
    return 0
  }

  const handler = handlers[command.name] as CommandHandler<CommandName> | undefined
  if (handler === undefined) {
    return fail(
      io,
      new UsageError({
        code: 'command_unavailable',
        message: `"${command.name}" is not available in this build`,
      }),
    )
  }

  const config = await readCliConfig(myboardHome(io.env, io.homeDir))
  if (config instanceof Error) return fail(io, config)

  const target = resolveBoardTarget({ flag: parsed.board, env: io.env.MYBOARD_BOARD, config })
  if (target instanceof Error) return fail(io, target)

  const context = await makeCommandContext(target, io)
  if (context instanceof Error) return fail(io, context)

  const result = await handler(command, context).catch(
    (e) => new UnexpectedError({ message: e instanceof Error ? e.message : String(e), cause: e }),
  )
  // A failed command may still have been given a fresh session cookie (a re-login before a 4xx).
  const persisted = await context.persist()
  // The command's own error wins: stderr carries exactly one error line, and a jar that could not
  // be saved only costs one extra re-login next time.
  if (result instanceof Error) return fail(io, result)
  if (persisted instanceof Error) return fail(io, persisted)
  return 0
}

import { errorCode } from './errors'

/** The two streams every command writes to; `CliIo` extends it. */
export type OutputSink = {
  stdout(text: string): void
  stderr(text: string): void
}

/** Command results go to stdout as pretty JSON so an agent can parse them directly. */
export function writeData(io: OutputSink, value: unknown) {
  io.stdout(`${JSON.stringify(value, null, 2)}\n`)
}

export function writeText(io: OutputSink, text: string) {
  io.stdout(text.endsWith('\n') ? text : `${text}\n`)
}

/** Exactly one line on stderr, so a caller can parse it without guessing where it ends. */
export function writeError(io: OutputSink, error: Error) {
  io.stderr(`${JSON.stringify({ error: { code: errorCode(error), message: error.message } })}\n`)
}

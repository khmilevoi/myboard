import path from 'node:path'

import * as errore from 'errore'
import { z } from 'zod'

import { LocalIoError, UsageError } from '../errors'
import { readJsonFile } from './files'

export const BUILT_IN_BOARDS = {
  prod: 'https://board.iiskelo.com',
  dev: 'https://board-dev.iiskelo.com',
  branch: 'https://board-branch.iiskelo.com',
  local: 'http://localhost:5173',
} as const

/** `name` keys the per-board directory; `origin` is what WebAuthn client data must carry. */
export type BoardTarget = { name: string; url: string; origin: string }

/** Board names become directory names under `~/.myboard/boards/`, so they stay path-safe. */
const BOARD_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

const CliConfigSchema = z.object({
  default: z.string().min(1).optional(),
  boards: z.record(z.string().regex(BOARD_NAME), z.object({ url: z.string() })).optional(),
})

/** `~/.myboard/config.json`. */
export type CliConfig = z.infer<typeof CliConfigSchema>

export async function readCliConfig(home: string): Promise<LocalIoError | CliConfig> {
  const filePath = path.join(home, 'config.json')
  const raw = await readJsonFile(filePath)
  if (raw instanceof Error) return raw
  if (raw === null) return {}

  const parsed = CliConfigSchema.safeParse(raw)
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ')
    return new LocalIoError({ message: `${filePath} is invalid: ${detail}`, cause: parsed.error })
  }
  return parsed.data
}

function isUrl(value: string) {
  return value.startsWith('http://') || value.startsWith('https://')
}

function targetFromUrl(input: { name: string; url: string }) {
  const parsed = errore.try({
    try: () => new URL(input.url),
    catch: (e) =>
      new UsageError({
        code: 'invalid_board_url',
        message: `Board ${input.name} has an invalid URL: ${input.url}`,
        cause: e,
      }),
  })
  if (parsed instanceof Error) return parsed
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return new UsageError({
      code: 'invalid_board_url',
      message: `Board ${input.name} must use http or https: ${input.url}`,
    })
  }

  return { name: input.name, url: input.url.replace(/\/+$/, ''), origin: parsed.origin }
}

/**
 * Picks the board a command talks to: `--board`, then `MYBOARD_BOARD`, then the config default,
 * then `prod`. A value starting with `http://` or `https://` is a URL and gets the directory name
 * `url-<host>`; any other value names a config board (which overrides a built-in of that name) or
 * a built-in one.
 */
export function resolveBoardTarget(input: {
  flag: string | null
  env: string | undefined
  config: CliConfig
}): UsageError | BoardTarget {
  const selected = input.flag || input.env || input.config.default || 'prod'

  if (isUrl(selected)) {
    const target = targetFromUrl({ name: selected, url: selected })
    if (target instanceof Error) return target
    const host = new URL(target.url).host
    return { ...target, name: `url-${host.replaceAll(':', '_')}` }
  }

  const boards: Record<string, string> = {
    ...BUILT_IN_BOARDS,
    ...Object.fromEntries(
      Object.entries(input.config.boards ?? {}).map(([name, board]) => [name, board.url]),
    ),
  }
  const url = Object.hasOwn(boards, selected) ? boards[selected] : undefined
  if (url === undefined) {
    return new UsageError({
      code: 'unknown_board',
      message: `Unknown board "${selected}". Known boards: ${Object.keys(boards).join(', ')}; or pass a URL`,
    })
  }

  return targetFromUrl({ name: selected, url })
}

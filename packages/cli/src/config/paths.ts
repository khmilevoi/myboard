import path from 'node:path'

/** `MYBOARD_HOME` (tests, multiple setups) or `~/.myboard`. */
export function myboardHome(env: Record<string, string | undefined>, homeDir: string) {
  const override = env.MYBOARD_HOME
  if (override) return override
  return path.join(homeDir, '.myboard')
}

/** Per-board state (`credential.json`, `session.json`); `name` is a validated board name. */
export function boardDir(home: string, name: string) {
  return path.join(home, 'boards', name)
}

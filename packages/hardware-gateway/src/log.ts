export type Logger = {
  info(msg: string, data?: Record<string, unknown>): void
  warn(msg: string, data?: Record<string, unknown>): void
  error(msg: string, data?: Record<string, unknown>): void
}

export function makeConsoleLogger(): Logger {
  const line = (level: string, msg: string, data?: Record<string, unknown>) =>
    JSON.stringify({ ts: new Date().toISOString(), level, msg, ...data })
  return {
    info: (msg, data) => console.log(line('info', msg, data)),
    warn: (msg, data) => console.error(line('warn', msg, data)),
    error: (msg, data) => console.error(line('error', msg, data)),
  }
}

import type { Logger } from '../log'

export type LogLine = {
  level: 'info' | 'warn' | 'error'
  msg: string
  data: Record<string, unknown> | undefined
}

export function makeRecordingLogger(): Logger & { lines: LogLine[] } {
  const lines: LogLine[] = []
  const push = (level: LogLine['level']) => (msg: string, data?: Record<string, unknown>) => {
    lines.push({ level, msg, data })
  }
  return { lines, info: push('info'), warn: push('warn'), error: push('error') }
}

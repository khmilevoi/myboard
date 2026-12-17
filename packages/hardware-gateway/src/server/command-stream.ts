import { GatewayCommandSchema, type GatewayCommand } from '@shared/hardware/gateway-protocol'
import * as errore from 'errore'
import { z } from 'zod'

import { GatewayRevokedError } from '../errors'
import type { Logger } from '../log'
import { makeBackoff, sleep, type Backoff } from '../time'
import type { ServerClient } from './server-client'
import { makeSseParser, type SseFrame } from './sse-parser'

export const STREAM_IDLE_MS = 60_000

const ReadySchema = z.object({ gatewayId: z.string() })

type Deps = {
  client: ServerClient
  log: Logger
  onReady: (ready: { gatewayId: string }) => void
  onCommand: (command: GatewayCommand) => void
  onInvalidCommand: (commandId: string | null) => void
  backoff?: Backoff
  signal: AbortSignal
}

function parseJson(text: string | null) {
  if (text === null) return new Error('empty data')
  return errore.try({
    try: () => ({ value: JSON.parse(text) as unknown }),
    catch: (e) => new Error('bad json', { cause: e }),
  })
}

export async function runCommandStream(deps: Deps): Promise<GatewayRevokedError | void> {
  const { client, log, signal } = deps
  const backoff = deps.backoff ?? makeBackoff()

  const handleFrame = (frame: SseFrame, state: { ready: boolean }): boolean => {
    if (!state.ready) {
      if (frame.event !== 'ready') {
        log.warn('stream: first frame was not ready', { event: frame.event })
        return false
      }
      const json = parseJson(frame.data)
      const ready = json instanceof Error ? null : ReadySchema.safeParse(json.value)
      if (ready === null || !ready.success) {
        log.warn('stream: ready frame is invalid')
        return false
      }
      state.ready = true
      backoff.reset()
      deps.onReady(ready.data)
      return true
    }
    if (frame.event !== 'command') return true
    const json = parseJson(frame.data)
    if (json instanceof Error) {
      log.warn('stream: command is not json')
      deps.onInvalidCommand(null)
      return true
    }
    const parsed = GatewayCommandSchema.safeParse(json.value)
    if (parsed.success) {
      deps.onCommand(parsed.data)
      return true
    }
    const id = (json.value as { id?: unknown } | null)?.id
    const commandId = typeof id === 'string' ? id : null
    log.warn('stream: invalid command', { commandId })
    deps.onInvalidCommand(commandId)
    return true
  }

  // One connection. Resolves with the revocation error, or null when the connection ended.
  const connect = async (): Promise<GatewayRevokedError | null> => {
    const conn = new AbortController()
    const onOuterAbort = () => conn.abort()
    signal.addEventListener('abort', onOuterAbort, { once: true })
    let idle: ReturnType<typeof setTimeout> | undefined
    const armIdle = () => {
      clearTimeout(idle)
      idle = setTimeout(() => {
        log.warn('stream: idle timeout')
        conn.abort()
      }, STREAM_IDLE_MS)
    }
    armIdle()
    try {
      const body = await client.openStream(conn.signal)
      if (body instanceof GatewayRevokedError) return body
      if (body instanceof Error) {
        log.warn('stream: open failed', { reason: body.message })
        return null
      }
      const reader = body.getReader()
      const onConnAbort = () => void reader.cancel().catch(() => undefined)
      if (conn.signal.aborted) onConnAbort()
      conn.signal.addEventListener('abort', onConnAbort, { once: true })
      const decoder = new TextDecoder()
      const parser = makeSseParser()
      const state = { ready: false }
      for (;;) {
        const chunk = await reader
          .read()
          .catch((cause: unknown) => new Error('read failed', { cause }))
        if (chunk instanceof Error) {
          log.warn('stream: read failed', { reason: chunk.message })
          return null
        }
        if (chunk.done) {
          log.warn('stream: ended')
          return null
        }
        armIdle()
        for (const frame of parser.push(decoder.decode(chunk.value, { stream: true }))) {
          if (!handleFrame(frame, state)) {
            await reader.cancel().catch(() => undefined)
            return null
          }
        }
      }
    } finally {
      clearTimeout(idle)
      signal.removeEventListener('abort', onOuterAbort)
    }
  }

  while (!signal.aborted) {
    const result = await connect()
    if (result !== null) return result
    if (signal.aborted) return
    await sleep(backoff.next(), signal)
  }
}

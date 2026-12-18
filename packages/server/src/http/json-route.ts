import type { IncomingMessage, ServerResponse } from 'node:http'

import type { z } from 'zod'

import type { AuthDeps } from '../auth/handlers'
import type { SessionRecord } from '../auth/records'
import { isAuthResult, requireSession } from '../auth/session-guard'
import { formatZodError } from '../storage/schemas'
import { readJsonBody } from './body'

/** Helpers for the session-guarded JSON routes (hardware board routes, push subscriptions). */

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { ...headers, 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

/** Parsed body, or `null` once `400` (malformed JSON), `413` (too large) or `422` was sent. */
export async function readBody<S extends z.ZodType>(
  req: IncomingMessage,
  res: ServerResponse,
  schema: S,
): Promise<z.output<S> | null> {
  const raw = await readJsonBody(req).catch((cause: unknown) =>
    cause instanceof Error ? cause : new Error('invalid body', { cause }),
  )
  if (raw instanceof Error) {
    res.writeHead(raw.message === 'request body too large' ? 413 : 400)
    res.end()
    return null
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    sendJson(res, 422, formatZodError(parsed.error))
    return null
  }
  return parsed.data
}

/** The signed-in session, or `null` once the auth failure was sent. */
export async function requireBoardSession(
  authDeps: AuthDeps,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<SessionRecord | null> {
  const session = await requireSession(authDeps, req)
  if (isAuthResult(session)) {
    sendJson(res, session.status, session.body)
    return null
  }
  return session
}

import type { z } from 'zod'

import type { PushNotification } from '../push/contract'
import type { WidgetServerBrowserApi } from './browser-contracts'

/** Whether an action only reads (`query`) or changes state (`command`). */
export type ActionKind = 'query' | 'command'

export type WidgetEventSchema = {
  payload: z.ZodType
  result: z.ZodType
  /** For agents: what it does, side effects, id/date formats, which query lists the ids. */
  description?: string
  /** Absent means 'command'. */
  kind?: ActionKind
}

export type WidgetEventSchemas = Record<string, WidgetEventSchema>

export type WidgetEventMap = Record<
  string,
  {
    payload: unknown
    result: unknown
  }
>

export type InferWidgetEvents<Schemas extends WidgetEventSchemas> = {
  [Event in keyof Schemas]: {
    payload: z.input<Schemas[Event]['payload']>
    result: z.output<Schemas[Event]['result']>
  }
}

export type WidgetApi<Events extends WidgetEventMap, ApiError extends Error = Error> = {
  invoke<Event extends keyof Events & string>(
    event: Event,
    payload: Events[Event]['payload'],
  ): Promise<ApiError | Events[Event]['result']>
}

export type WidgetServerStorage = {
  get<T>(key: string, schema?: z.ZodType<T>): Promise<Error | T | null>
  set<T>(key: string, value: T, options?: { ttlMs?: number }): Promise<Error | void>
  delete(key: string): Promise<Error | void>
  has(key: string): Promise<Error | boolean>
  keys(prefix?: string): Promise<Error | string[]>
  append<T extends Record<string, unknown>>(
    key: string,
    entry: T,
    options?: { cap?: number },
  ): Promise<Error | void>
}

type Awaitable<T> = T | Promise<T>

export type WidgetViewer = { accountId: string; name: string }

/**
 * Web Push to an account's subscribed devices (`packages/server/src/push`). Without VAPID keys
 * configured, or with no subscribed device, `notify` delivers to nobody and resolves to 0.
 */
export type WidgetServerPushApi = {
  /** Sends to every device the account subscribed; a device whose subscription is gone is forgotten. */
  notify(accountId: string, notification: PushNotification): Promise<Error | { delivered: number }>
  /** Whether any device of the account is subscribed. */
  hasSubscribers(accountId: string): Promise<Error | boolean>
}

/** Per-account access for background jobs: a cron has no viewer, so it walks the accounts itself. */
export type WidgetCronAccountsApi = {
  /** Every account on the board. */
  list(): Promise<Error | string[]>
  /** The owner's account scope for one account: `w:a:<typeId>:<accountId>:` for a widget cron,
   * `m:<moduleId>:a:<accountId>:` for a module cron. */
  storage(accountId: string): WidgetServerStorage
}

export type WidgetServerContext = {
  typeId: string
  instanceId: string
  ip: string | null
  /** The signed-in account, or null when the request carries no live session
   * (widget dev harnesses and e2e runs without the nginx gate). Not an error:
   * the event still runs and the record is written unattributed. */
  viewer: WidgetViewer | null
  now: () => number
  api: {
    storage: {
      instance: WidgetServerStorage
      shared: WidgetServerStorage
      /** Bound to the viewer's account; every call resolves to an
       * `account_required` error when the request has no live session. */
      account: WidgetServerStorage
    }
    browser: WidgetServerBrowserApi
    push: WidgetServerPushApi
  }
}

export type WidgetCronContext = {
  typeId: string
  now: () => number
  /**
   * The scheduled moment this run stands for, in epoch ms. After a catch-up
   * this is the missed occurrence, not the wall clock — handlers that reason
   * about "which day is being closed" want this one, not now().
   */
  scheduledFor: number
  api: {
    storage: { shared: WidgetServerStorage }
    browser: WidgetServerBrowserApi
    accounts: WidgetCronAccountsApi
    push: WidgetServerPushApi
  }
}

export type WidgetCronJob = {
  /** Cron expression, 5 or 6 fields (croner syntax). */
  schedule: string
  /** IANA time zone the expression is evaluated in. */
  timeZone: string
  run: (context: WidgetCronContext) => Awaitable<Error | void>
}

export type WidgetServerDefinition<Schemas extends WidgetEventSchemas> = {
  schemas: Schemas
  handlers: {
    [Event in keyof Schemas]: (
      payload: z.output<Schemas[Event]['payload']>,
      context: WidgetServerContext,
    ) => Awaitable<Error | z.input<Schemas[Event]['result']>>
  }
  crons?: Record<string, WidgetCronJob>
}

export type RuntimeWidgetServerDefinition = {
  typeId: string
  schemas: WidgetEventSchemas
  handlers: Record<
    string,
    (payload: unknown, context: WidgetServerContext) => Awaitable<Error | unknown>
  >
  crons: Record<string, WidgetCronJob>
}

export function defineWidgetServer<const Schemas extends WidgetEventSchemas>(
  definition: WidgetServerDefinition<Schemas>,
): WidgetServerDefinition<Schemas> {
  return definition
}

export function toRuntimeWidgetServerDefinition<const Schemas extends WidgetEventSchemas>({
  typeId,
  definition,
}: {
  typeId: string
  definition: WidgetServerDefinition<Schemas>
}): RuntimeWidgetServerDefinition {
  return {
    typeId,
    schemas: definition.schemas,
    handlers: definition.handlers,
    crons: definition.crons ?? {},
  } as unknown as RuntimeWidgetServerDefinition
}

import { typeNamespace, widgetAccountNamespace } from '@shared/storage/scope'
import type {
  WidgetCronAccountsApi,
  WidgetCronContext,
  WidgetServerContext,
  WidgetServerPushApi,
} from '@shared/widgets/contracts'
import * as errore from 'errore'

import { listAccounts } from '../auth/accounts'
import type { BrowserAutomationClient } from '../browser/client'
import { createWidgetBrowserApi } from '../browser/widget-api'
import type { ValkeyOps } from '../storage/valkey'
import {
  createWidgetServerStorageApi,
  makeWidgetScopedStorage,
  type CreateWidgetServerStorageApiOptions,
} from './storage'

export class CronAccountsListError extends errore.createTaggedError({
  name: 'CronAccountsListError',
  message: 'Listing the board accounts failed',
}) {}

export type CreateWidgetServerApiOptions = CreateWidgetServerStorageApiOptions & {
  browserClient: BrowserAutomationClient
  push: WidgetServerPushApi
}

export function createWidgetServerApi(
  options: CreateWidgetServerApiOptions,
): WidgetServerContext['api'] {
  return {
    storage: createWidgetServerStorageApi(options),
    browser: createWidgetBrowserApi({
      widgetId: options.typeId,
      client: options.browserClient,
    }),
    push: options.push,
  }
}

/**
 * A cron's walk over the board's accounts: `list()` names every account, `storage(accountId)` is
 * the caller's account scope for one of them (`namespaceOf` picks the widget or module namespace).
 * Writes publish to SSE like any other scoped write, so open boards update live.
 */
export function makeCronAccountsApi({
  ops,
  now,
  namespaceOf,
}: {
  ops: ValkeyOps
  now: () => number
  namespaceOf: (accountId: string) => string
}): WidgetCronAccountsApi {
  return {
    async list() {
      const accounts = await listAccounts(ops).catch(
        (cause: unknown) => new CronAccountsListError({ cause }),
      )
      if (accounts instanceof Error) return accounts
      return accounts.map((account) => account.id)
    },
    storage: (accountId) =>
      makeWidgetScopedStorage({ ops, namespace: namespaceOf(accountId), now }),
  }
}

export type MakeWidgetCronApiOptions = {
  ops: ValkeyOps
  typeId: string
  now: () => number
  browserClient: BrowserAutomationClient
  push: WidgetServerPushApi
}

export function makeWidgetCronApi({
  ops,
  typeId,
  now,
  browserClient,
  push,
}: MakeWidgetCronApiOptions): WidgetCronContext['api'] {
  return {
    storage: {
      shared: makeWidgetScopedStorage({ ops, namespace: typeNamespace(typeId), now }),
    },
    browser: createWidgetBrowserApi({ widgetId: typeId, client: browserClient }),
    accounts: makeCronAccountsApi({
      ops,
      now,
      namespaceOf: (accountId) => widgetAccountNamespace(typeId, accountId),
    }),
    push,
  }
}

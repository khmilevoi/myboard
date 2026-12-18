import { defineWidgetBrowserTasks } from '@shared/widgets/browser-contracts'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { createAccount } from '../auth/accounts'
import { makeFakeBrowserAutomationClient } from '../browser/testing/fake-client'
import { PUSH_NOWHERE } from '../push/service'
import { createMemoryOps, createMemoryPubSub } from '../test/memory-ops'
import { CronAccountsListError, createWidgetServerApi, makeWidgetCronApi } from './api'

const tasks = defineWidgetBrowserTasks({
  check: {
    payload: z.object({ value: z.string() }),
    result: z.object({ echoed: z.string() }),
  },
})

describe('createWidgetServerApi', () => {
  it('composes storage scopes with a widget-scoped browser client', async () => {
    const pubsub = createMemoryPubSub()
    const ops = createMemoryOps(pubsub)
    const fake = makeFakeBrowserAutomationClient()
    fake.setResult({ result: { echoed: 'ok' } })

    const api = createWidgetServerApi({
      ops,
      typeId: 'demo',
      viewer: null,
      instanceId: 'placement-1',
      now: () => 123,
      browserClient: fake.client,
      push: PUSH_NOWHERE,
    })

    expect(await api.storage.instance.set('value', 1)).toBeUndefined()
    expect(await api.browser.invoke(tasks.check, { value: 'ok' })).toEqual({ echoed: 'ok' })
    expect(fake.calls[0]).toMatchObject({ widgetId: 'demo', taskId: 'check' })
  })
})

describe('makeWidgetCronApi', () => {
  it('walks every account and scopes storage to this widget type per account', async () => {
    const pubsub = createMemoryPubSub()
    const ops = createMemoryOps(pubsub)
    const first = await createAccount(ops, () => 1, { name: 'Ann', inviteId: 'i' })
    const second = await createAccount(ops, () => 2, { name: 'Bob', inviteId: 'i' })
    const published: string[] = []
    pubsub.subscribe('storage:events', (message) => published.push(message))

    const api = makeWidgetCronApi({
      ops,
      typeId: 'meds',
      now: () => 3,
      browserClient: makeFakeBrowserAutomationClient().client,
      push: PUSH_NOWHERE,
    })

    expect(await api.accounts.list()).toEqual([first.id, second.id])
    expect(await api.accounts.storage(second.id).set('doses', [1])).toBeUndefined()
    expect(await ops.get(`w:a:meds:${second.id}:doses`)).toBe('[1]')
    expect(published.map((message) => JSON.parse(message) as { key: string })).toMatchObject([
      { key: `w:a:meds:${second.id}:doses` },
    ])
    expect(api.push).toBe(PUSH_NOWHERE)
  })

  it('returns a failed account listing as a value', async () => {
    const ops = createMemoryOps(createMemoryPubSub())
    const api = makeWidgetCronApi({
      ops: { ...ops, scanKeys: () => Promise.reject(new Error('down')) },
      typeId: 'meds',
      now: () => 3,
      browserClient: makeFakeBrowserAutomationClient().client,
      push: PUSH_NOWHERE,
    })
    expect(await api.accounts.list()).toBeInstanceOf(CronAccountsListError)
  })
})

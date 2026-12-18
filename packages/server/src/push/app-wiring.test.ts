import type { AddressInfo } from 'node:net'

import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared/http/csrf'
import type { PushNotification } from '@shared/push/contract'
import { defineWidgetServer, toRuntimeWidgetServerDefinition } from '@shared/widgets/contracts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { createApp, type App } from '../app'
import { issueSession } from '../auth/sessions'
import { makeFakeBrowserAutomationClient } from '../browser/testing/fake-client'
import { makeMemoryBlobStore } from '../files/memory-blob-store'
import { makeFilePolicies } from '../files/policies'
import { makeScopedOwners } from '../storage/scoped'
import { makeConfig, seedAccountWithDevice } from '../test/auth-fixtures'
import { testImageDecoder } from '../test/image-decoder'
import { createMemoryOps, createMemoryPubSub } from '../test/memory-ops'
import { createWidgetServerRegistry } from '../widgets/registry'
import { makeRecordingPushTransport } from './testing/recording-transport'

const reminder = (body: string): PushNotification => ({
  title: 'Лекарства',
  body,
  tag: 'meds',
  renotify: true,
  requireInteraction: true,
  url: '/',
  actions: [],
  onAction: null,
})

const pushWidget = defineWidgetServer({
  schemas: {
    ping: { payload: z.object({}), result: z.object({ delivered: z.number() }) },
  },
  handlers: {
    async ping(_payload, context) {
      if (context.viewer === null) return new Error('no viewer')
      const sent = await context.api.push.notify(context.viewer.accountId, reminder('ping'))
      if (sent instanceof Error) return sent
      return sent
    },
  },
  crons: {
    remind: {
      schedule: '* * * * *',
      timeZone: 'UTC',
      async run(context) {
        const accounts = await context.api.accounts.list()
        if (accounts instanceof Error) throw accounts
        for (const accountId of accounts) {
          const written = await context.api.accounts.storage(accountId).set('reminded', true)
          if (written instanceof Error) throw written
          const sent = await context.api.push.notify(accountId, reminder('cron'))
          if (sent instanceof Error) throw sent
        }
      },
    },
  },
})

describe('push wiring through the app', () => {
  let app: App
  let base: string
  let now: number
  const ops = createMemoryOps(createMemoryPubSub())
  const config = makeConfig()
  const outbox = makeRecordingPushTransport()

  beforeEach(async () => {
    ops.clear()
    outbox.clear()
    now = Date.parse('2026-12-18T09:00:30.000Z')
    const registry = createWidgetServerRegistry([
      toRuntimeWidgetServerDefinition({ typeId: 'push-widget', definition: pushWidget }),
    ])
    if (registry instanceof Error) throw registry
    app = createApp({
      ops,
      subscribe: () => () => {},
      now: () => now,
      widgetRegistry: registry,
      moduleRegistry: new Map(),
      browserClient: makeFakeBrowserAutomationClient().client,
      authConfig: config,
      scopedOwners: makeScopedOwners({ widgetTypeIds: [], moduleScopes: {} }),
      files: {
        blobs: makeMemoryBlobStore(),
        policies: makeFilePolicies([]),
        images: testImageDecoder,
      },
      recovery: { tokenTtlMs: 60_000, maxSessionMs: 60_000, upstreamUrl: 'http://127.0.0.1:1' },
      push: { publicKey: 'BTest', transport: outbox.transport },
      testControls: {
        setNow: (ms) => {
          now = ms
        },
        reset: () => ops.clear(),
        pushOutbox: outbox,
      },
    })
    await new Promise<void>((resolve) => app.server.listen(0, resolve))
    base = `http://localhost:${(app.server.address() as AddressInfo).port}`
  })

  afterEach(async () => {
    await app.close()
  })

  async function signedInDevice(endpoint: string) {
    const account = await seedAccountWithDevice(ops, () => now, `cred-${endpoint}`)
    const session = await issueSession(ops, config, () => now, {
      accountId: account.id,
      credentialId: `cred-${endpoint}`,
    })
    const cookie = `${config.sessionCookieName}=${session.sessionId}`
    const res = await fetch(`${base}/api/push/subscriptions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CSRF_HEADER]: CSRF_HEADER_VALUE, cookie },
      body: JSON.stringify({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
    })
    expect(res.status).toBe(204)
    return { accountId: account.id, cookie }
  }

  const sent = async () =>
    ((await (await fetch(`${base}/api/test/push/sent`)).json()) as { sent: unknown[] }).sent

  it('lets a widget handler push to the viewer’s devices', async () => {
    const { cookie } = await signedInDevice('https://push.example/a')
    const res = await fetch(`${base}/api/widgets/push-widget/ping`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CSRF_HEADER]: CSRF_HEADER_VALUE, cookie },
      body: JSON.stringify({ instanceId: 'i1', payload: {} }),
    })
    expect(await res.json()).toEqual({ data: { delivered: 1 } })
    expect(await sent()).toEqual([
      { endpoint: 'https://push.example/a', notification: reminder('ping') },
    ])

    expect((await fetch(`${base}/api/test/push/sent`, { method: 'DELETE' })).status).toBe(204)
    expect(await sent()).toEqual([])
  })

  it('lets a widget cron walk every account and push to each', async () => {
    const ann = await signedInDevice('https://push.example/ann')
    const bob = await signedInDevice('https://push.example/bob')
    const tick = () => fetch(`${base}/api/test/cron/tick`, { method: 'POST' })
    await tick() // first sight seeds the cursor
    now += 60_000
    await tick()

    const endpoints = ((await sent()) as { endpoint: string }[]).map((entry) => entry.endpoint)
    expect(endpoints.sort()).toEqual(['https://push.example/ann', 'https://push.example/bob'])
    for (const { accountId } of [ann, bob]) {
      expect(await ops.get(`w:a:push-widget:${accountId}:reminded`)).toBe('true')
    }

    await fetch(`${base}/api/test/reset`, { method: 'POST' })
    expect(await sent()).toEqual([])
  })
})

import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared/http/csrf'
import { afterEach, describe, expect, it } from 'vitest'

import { startTestApp, type TestApp } from '../test/app-fixture'
import { endpointHash, pushEndpointOwnerKey } from './keys'
import { listPushSubscriptions } from './store'
import { makeRecordingPushTransport } from './testing/recording-transport'

let app: TestApp | undefined
afterEach(async () => {
  await app?.close()
  app = undefined
})

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-1'
const subscription = {
  endpoint: ENDPOINT,
  expirationTime: null,
  keys: { p256dh: 'BPublicKeyOfTheDevice', auth: 'authSecret' },
}

function call(
  path: string,
  init: { method?: string; cookie?: string; body?: unknown; csrf?: boolean } = {},
) {
  return fetch(`${app!.base}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Test Phone',
      ...(init.csrf === false ? {} : { [CSRF_HEADER]: CSRF_HEADER_VALUE }),
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  })
}

async function enabledApp() {
  app = await startTestApp({
    push: { publicKey: 'BTestPublicKey', transport: makeRecordingPushTransport().transport },
  })
  return app
}

describe('push routes', () => {
  it('answers the public key, or null when push is off', async () => {
    const enabled = await enabledApp()
    const { cookie } = await enabled.seedSession('Ann')
    const res = await call('/api/push/config', { cookie })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ publicKey: 'BTestPublicKey' })
    await enabled.close()

    app = await startTestApp()
    const other = await app.seedSession('Bob')
    expect(await (await call('/api/push/config', { cookie: other.cookie })).json()).toEqual({
      publicKey: null,
    })
  })

  it('requires a session (401) and the CSRF header (403)', async () => {
    await enabledApp()
    expect((await call('/api/push/config')).status).toBe(401)
    expect(
      (await call('/api/push/subscriptions', { method: 'POST', body: subscription })).status,
    ).toBe(401)
    const { cookie } = await app!.seedSession('Ann')
    expect(
      (
        await call('/api/push/subscriptions', {
          method: 'POST',
          body: subscription,
          cookie,
          csrf: false,
        })
      ).status,
    ).toBe(403)
  })

  it('refuses a malformed subscription with 422', async () => {
    await enabledApp()
    const { cookie } = await app!.seedSession('Ann')
    for (const body of [
      { ...subscription, endpoint: 'http://insecure.example/x' },
      { endpoint: ENDPOINT },
      { ...subscription, keys: { p256dh: '', auth: 'x' } },
    ]) {
      const res = await call('/api/push/subscriptions', { method: 'POST', body, cookie })
      expect(res.status).toBe(422)
    }
    const res = await call('/api/push/subscriptions', { method: 'DELETE', body: {}, cookie })
    expect(res.status).toBe(422)
  })

  it('registers the device for the session account and forgets it on DELETE', async () => {
    await enabledApp()
    const { accountId, cookie } = await app!.seedSession('Ann')
    const posted = await call('/api/push/subscriptions', {
      method: 'POST',
      body: subscription,
      cookie,
    })
    expect(posted.status).toBe(204)
    const listed = await listPushSubscriptions(app!.ops, accountId)
    if (listed instanceof Error) throw listed
    expect(listed).toMatchObject([{ subscription, userAgent: 'Test Phone' }])

    const deleted = await call('/api/push/subscriptions', {
      method: 'DELETE',
      body: { endpoint: ENDPOINT },
      cookie,
    })
    expect(deleted.status).toBe(204)
    expect(await listPushSubscriptions(app!.ops, accountId)).toEqual([])
  })

  it('cannot forget another account’s device', async () => {
    await enabledApp()
    const ann = await app!.seedSession('Ann')
    const bob = await app!.seedSession('Bob')
    await call('/api/push/subscriptions', {
      method: 'POST',
      body: subscription,
      cookie: ann.cookie,
    })
    const res = await call('/api/push/subscriptions', {
      method: 'DELETE',
      body: { endpoint: ENDPOINT },
      cookie: bob.cookie,
    })
    expect(res.status).toBe(204)
    expect(await app!.ops.get(pushEndpointOwnerKey(endpointHash(ENDPOINT)))).toBe(ann.accountId)
  })

  it('keeps push keys out of the generic storage routes', async () => {
    await enabledApp()
    const res = await call(`/api/storage?prefix=${encodeURIComponent('push:')}`)
    expect(res.status).toBe(403)
  })
})

import { HttpTransportError, type HttpLike, type HttpResponse } from '@shared/http/client'
import { describe, expect, it, vi } from 'vitest'

import {
  makePushAccess,
  PushConfigRequestError,
  PushRegisterError,
  PushSubscribeError,
  vapidKeyBytes,
  type PushEnvironment,
  type PushManagerLike,
  type PushSubscriptionLike,
} from './push-access'

const KEY =
  'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'
const OTHER_KEY =
  'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM'
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-1'

type Fake = {
  config: HttpResponse | HttpTransportError
  registerStatus: number
  permission: NotificationPermission
  answer: NotificationPermission
  supported: boolean
  withWorker: boolean
  subscription: PushSubscriptionLike | null
  subscribeFails: boolean
}

function fakeSubscription(
  key = KEY,
): PushSubscriptionLike & { unsubscribe: ReturnType<typeof vi.fn> } {
  return {
    endpoint: ENDPOINT,
    options: { applicationServerKey: vapidKeyBytes(key).buffer },
    toJSON: () => ({ endpoint: ENDPOINT, expirationTime: null, keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: vi.fn(async () => true),
  }
}

function setup(overrides: Partial<Fake> = {}) {
  const state: Fake = {
    config: { status: 200, ok: true, body: { publicKey: KEY } },
    registerStatus: 204,
    permission: 'default',
    answer: 'granted',
    supported: true,
    withWorker: true,
    subscription: null,
    subscribeFails: false,
    ...overrides,
  }
  const subscribe = vi.fn(async () => {
    if (state.subscribeFails) throw new Error('push service unavailable')
    state.subscription = fakeSubscription()
    return state.subscription
  })
  const manager: PushManagerLike = {
    getSubscription: async () => state.subscription,
    subscribe,
  }
  const env: PushEnvironment = {
    supported: () => state.supported,
    permission: () => state.permission,
    requestPermission: vi.fn(async () => {
      state.permission = state.answer
      return state.answer
    }),
    pushManager: async () => (state.withWorker ? manager : null),
  }
  const post = vi.fn(async () => ({ status: state.registerStatus, ok: true, body: undefined }))
  const del = vi.fn(async () => ({ status: 204, ok: true, body: undefined }))
  const http = {
    get: vi.fn(async () => state.config),
    post,
    delete: del,
  } as unknown as HttpLike
  return { access: makePushAccess({ http, env }), state, env, subscribe, post, del }
}

describe('makePushAccess.status', () => {
  it('is unsupported without the browser APIs or a service worker', async () => {
    expect(await setup({ supported: false }).access.status()).toBe('unsupported')
    expect(await setup({ withWorker: false }).access.status()).toBe('unsupported')
  })

  it('is unconfigured when the server has no VAPID key', async () => {
    const t = setup({ config: { status: 200, ok: true, body: { publicKey: null } } })
    expect(await t.access.status()).toBe('unconfigured')
  })

  it('is denied when the owner blocked notifications', async () => {
    expect(await setup({ permission: 'denied' }).access.status()).toBe('denied')
  })

  it('is off without a subscription', async () => {
    expect(await setup({ permission: 'granted' }).access.status()).toBe('off')
  })

  it('is on with a subscription, and registers it again for the current account', async () => {
    const t = setup({ permission: 'granted', subscription: fakeSubscription() })
    expect(await t.access.status()).toBe('on')
    expect(t.post).toHaveBeenCalledWith('/api/push/subscriptions', {
      json: { endpoint: ENDPOINT, expirationTime: null, keys: { p256dh: 'p', auth: 'a' } },
    })
  })

  it('drops a subscription made with another server key', async () => {
    const stale = fakeSubscription(OTHER_KEY)
    const t = setup({ permission: 'granted', subscription: stale })
    expect(await t.access.status()).toBe('off')
    expect(stale.unsubscribe).toHaveBeenCalled()
    expect(t.post).not.toHaveBeenCalled()
  })

  it('trusts the device when the config request fails', async () => {
    const t = setup({
      permission: 'granted',
      subscription: fakeSubscription(),
      config: new HttpTransportError({ reason: 'offline' }),
    })
    expect(await t.access.status()).toBe('on')
  })
})

describe('makePushAccess.enable', () => {
  it('asks for permission, subscribes with the server key and registers the device', async () => {
    const t = setup()
    expect(await t.access.enable()).toBe('on')
    expect(t.env.requestPermission).toHaveBeenCalled()
    expect(t.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: vapidKeyBytes(KEY),
    })
    expect(t.post).toHaveBeenCalledTimes(1)
  })

  it('reuses an existing subscription', async () => {
    const t = setup({ permission: 'granted', subscription: fakeSubscription() })
    expect(await t.access.enable()).toBe('on')
    expect(t.subscribe).not.toHaveBeenCalled()
  })

  it('reports a refused or dismissed permission prompt', async () => {
    expect(await setup({ answer: 'denied' }).access.enable()).toBe('denied')
    expect(await setup({ answer: 'default' }).access.enable()).toBe('off')
  })

  it('returns the failures as values', async () => {
    expect(
      await setup({ config: { status: 500, ok: false, body: null } }).access.enable(),
    ).toBeInstanceOf(PushConfigRequestError)
    expect(await setup({ subscribeFails: true }).access.enable()).toBeInstanceOf(PushSubscribeError)
    expect(await setup({ registerStatus: 422 }).access.enable()).toBeInstanceOf(PushRegisterError)
  })

  it('does not ask when push cannot work here', async () => {
    const t = setup({ config: { status: 200, ok: true, body: { publicKey: null } } })
    expect(await t.access.enable()).toBe('unconfigured')
    expect(t.env.requestPermission).not.toHaveBeenCalled()
    expect(await setup({ supported: false }).access.enable()).toBe('unsupported')
  })
})

describe('makePushAccess.disable', () => {
  it('unsubscribes the device and forgets it on the server', async () => {
    const subscription = fakeSubscription()
    const t = setup({ permission: 'granted', subscription })
    expect(await t.access.disable()).toBe('off')
    expect(subscription.unsubscribe).toHaveBeenCalled()
    expect(t.del).toHaveBeenCalledWith('/api/push/subscriptions', { json: { endpoint: ENDPOINT } })
  })

  it('is off already without a subscription', async () => {
    const t = setup({ permission: 'granted' })
    expect(await t.access.disable()).toBe('off')
    expect(t.del).not.toHaveBeenCalled()
  })
})

describe('vapidKeyBytes', () => {
  it('decodes a base64url P-256 public key', () => {
    const bytes = vapidKeyBytes(KEY)
    expect(bytes).toHaveLength(65)
    expect(bytes[0]).toBe(4)
  })
})

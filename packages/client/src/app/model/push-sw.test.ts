import SOURCE from '/public/push-sw.js?raw'
// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
const ORIGIN = 'https://board.example'

type Listener = (event: Record<string, unknown>) => void

/** Runs public/push-sw.js against a fake ServiceWorkerGlobalScope. */
function loadWorker(options: { fetchOk?: boolean; windows?: { url: string }[] } = {}) {
  const listeners = new Map<string, Listener>()
  const shown: { title: string; options: Record<string, unknown> }[] = []
  const requests: { url: string; init: RequestInit | undefined }[] = []
  const focused: string[] = []
  const opened: string[] = []
  const windows = (options.windows ?? []).map((win) => ({
    url: win.url,
    focus: vi.fn(async function (this: { url: string }) {
      focused.push(this.url)
      return this
    }),
    navigate: vi.fn(async (url: string) => ({ url })),
  }))

  const manifest = {
    icons: [
      { src: '/env/dev/pwa-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    ],
  }
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, init })
    if (url === '/manifest.webmanifest') return { ok: true, json: async () => manifest }
    return { ok: options.fetchOk ?? true, json: async () => ({}) }
  })

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    registration: {
      showNotification: vi.fn(async (title: string, opts: Record<string, unknown>) => {
        shown.push({ title, options: opts })
      }),
      pushManager: { subscribe: vi.fn() },
    },
    clients: {
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async (url: string) => {
        opened.push(url)
        return null
      }),
    },
  }
  // The worker script sees only these globals by name; everything else is the test realm's.
  const run = new Function('self', 'caches', 'fetch', SOURCE) as (
    self: unknown,
    caches: unknown,
    fetch: unknown,
  ) => void
  run(self, { match: async () => undefined }, fetchImpl)

  async function dispatch(type: string, event: Record<string, unknown>) {
    const pending: Promise<unknown>[] = []
    listeners.get(type)!({
      ...event,
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    })
    await Promise.all(pending)
  }

  return { dispatch, shown, requests, focused, opened, windows }
}

const reminder = {
  title: 'Лекарства',
  body: 'Витамин D, 09:00',
  tag: 'medications:09:00',
  renotify: true,
  requireInteraction: true,
  url: '/board/?widget=medications',
  actions: [
    { id: 'taken', title: 'Принял' },
    { id: 'snooze', title: 'Отложить 30 мин' },
  ],
  onAction: { typeId: 'module:medications', event: 'pushAction', payload: { time: '09:00' } },
}

const pushEvent = (payload: unknown) => ({
  data: {
    json: () => {
      if (typeof payload === 'string') return JSON.parse(payload) as unknown
      return payload
    },
  },
})

async function shownNotification(
  worker: ReturnType<typeof loadWorker>,
  payload: unknown = reminder,
) {
  await worker.dispatch('push', pushEvent(payload))
  const options = worker.shown[0]!.options
  return { options, close: vi.fn() }
}

describe('push-sw.js', () => {
  it('shows the notification with its actions and the environment icon', async () => {
    const worker = loadWorker()
    const { options } = await shownNotification(worker)
    expect(worker.shown[0]!.title).toBe('Лекарства')
    expect(options).toMatchObject({
      body: 'Витамин D, 09:00',
      tag: 'medications:09:00',
      renotify: true,
      requireInteraction: true,
      icon: '/env/dev/pwa-icon-192.png',
      actions: [
        { action: 'taken', title: 'Принял' },
        { action: 'snooze', title: 'Отложить 30 мин' },
      ],
    })
  })

  it('reports each push it receives and that it was shown', async () => {
    const worker = loadWorker()
    await worker.dispatch('push', pushEvent(reminder))
    const reports = worker.requests
      .filter((request) => request.url === '/api/push/diagnostics')
      .map((request) => JSON.parse(request.init?.body as string) as { event: string })
    expect(reports.map((report) => report.event).sort()).toEqual(['received', 'shown'])
  })

  it('ignores a payload that is not a notification', async () => {
    const worker = loadWorker()
    await worker.dispatch('push', pushEvent('not json'))
    await worker.dispatch('push', pushEvent({ body: 'no title' }))
    expect(worker.shown).toEqual([])
  })

  it('posts a module action click to the module action route and closes', async () => {
    const worker = loadWorker()
    const { options, close } = await shownNotification(worker)
    await worker.dispatch('notificationclick', {
      action: 'taken',
      notification: { data: options.data, close },
    })
    const post = worker.requests.find(
      (request) => request.init?.method === 'POST' && request.url !== '/api/push/diagnostics',
    )!
    expect(post.url).toBe('/api/modules/medications/actions/pushAction')
    expect(post.init?.credentials).toBe('same-origin')
    expect(post.init?.headers).toMatchObject({
      'content-type': 'application/json',
      'x-requested-with': 'MyBoard',
    })
    expect(JSON.parse(post.init?.body as string)).toEqual({
      payload: { time: '09:00', action: 'taken' },
    })
    expect(close).toHaveBeenCalled()
    expect(worker.opened).toEqual([])
  })

  it('posts a widget action click to the widget dispatch route with the push instance id', async () => {
    const worker = loadWorker()
    const { options, close } = await shownNotification(worker, {
      ...reminder,
      onAction: { typeId: 'medications', event: 'pushAction', payload: { time: '09:00' } },
    })
    await worker.dispatch('notificationclick', {
      action: 'snooze',
      notification: { data: options.data, close },
    })
    const post = worker.requests.find(
      (request) => request.init?.method === 'POST' && request.url !== '/api/push/diagnostics',
    )!
    expect(post.url).toBe('/api/widgets/medications/pushAction')
    expect(JSON.parse(post.init?.body as string)).toEqual({
      instanceId: 'push',
      payload: { time: '09:00', action: 'snooze' },
    })
  })

  it('opens the board when the action request fails', async () => {
    const worker = loadWorker({ fetchOk: false })
    const { options, close } = await shownNotification(worker)
    await worker.dispatch('notificationclick', {
      action: 'taken',
      notification: { data: options.data, close },
    })
    expect(close).not.toHaveBeenCalled()
    expect(worker.opened).toEqual([`${ORIGIN}/board/?widget=medications`])
  })

  it('focuses an open board window on a body click', async () => {
    const worker = loadWorker({ windows: [{ url: `${ORIGIN}/board/` }] })
    const { options, close } = await shownNotification(worker)
    await worker.dispatch('notificationclick', {
      action: '',
      notification: { data: options.data, close },
    })
    expect(close).toHaveBeenCalled()
    expect(worker.focused).toEqual([`${ORIGIN}/board/`])
    expect(worker.windows[0]!.navigate).toHaveBeenCalledWith(`${ORIGIN}/board/?widget=medications`)
    expect(
      worker.requests.some(
        (request) => request.init?.method === 'POST' && request.url !== '/api/push/diagnostics',
      ),
    ).toBe(false)
  })

  it('never takes over a widget app window for a board notification', async () => {
    const worker = loadWorker({
      windows: [{ url: `${ORIGIN}/w/passport-checker/abc/` }, { url: `${ORIGIN}/board/` }],
    })
    const { options, close } = await shownNotification(worker)
    await worker.dispatch('notificationclick', {
      action: '',
      notification: { data: options.data, close },
    })
    expect(worker.focused).toEqual([`${ORIGIN}/board/`])
    expect(worker.windows[0]!.navigate).not.toHaveBeenCalled()
  })

  it('opens a new board window when only a widget app is open', async () => {
    const worker = loadWorker({ windows: [{ url: `${ORIGIN}/w/passport-checker/abc/` }] })
    const { options, close } = await shownNotification(worker)
    await worker.dispatch('notificationclick', {
      action: '',
      notification: { data: options.data, close },
    })
    expect(worker.focused).toEqual([])
    expect(worker.opened).toEqual([`${ORIGIN}/board/?widget=medications`])
  })

  it('opens a widget app notification in that widget app', async () => {
    const worker = loadWorker({
      windows: [{ url: `${ORIGIN}/board/` }, { url: `${ORIGIN}/w/passport-checker/abc/` }],
    })
    const { options, close } = await shownNotification(worker, {
      ...reminder,
      url: '/w/passport-checker/abc/?launch=app',
    })
    await worker.dispatch('notificationclick', {
      action: '',
      notification: { data: options.data, close },
    })
    expect(worker.focused).toEqual([`${ORIGIN}/w/passport-checker/abc/`])
  })

  it('sends a notification naming the old root `/` to the board', async () => {
    const worker = loadWorker()
    const { options, close } = await shownNotification(worker, { ...reminder, url: '/' })
    await worker.dispatch('notificationclick', {
      action: '',
      notification: { data: options.data, close },
    })
    expect(worker.opened).toEqual([`${ORIGIN}/board/`])
  })

  it('re-registers a rotated subscription', async () => {
    const worker = loadWorker()
    const subscription = { toJSON: () => ({ endpoint: 'https://push.example/new', keys: {} }) }
    await worker.dispatch('pushsubscriptionchange', { newSubscription: subscription })
    const post = worker.requests.find((request) => request.url === '/api/push/subscriptions')!
    expect(post.init?.method).toBe('POST')
    expect(JSON.parse(post.init?.body as string)).toMatchObject({
      endpoint: 'https://push.example/new',
    })
  })
})

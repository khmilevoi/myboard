import {
  AGENT_PATHS,
  AgentBoardsSchema,
  AgentManifestSchema,
  AgentPlacedSchema,
} from '@shared/agent/contract'
import { BoardSnapshotsShema } from '@shared/board/types'
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared/http/csrf'
import { afterEach, describe, expect, it } from 'vitest'

import { productionModuleServerRegistry } from '../modules/production-registry'
import { openSse, startTestApp, type TestApp } from '../test/app-fixture'
import { productionWidgetServerRegistry } from '../widgets/production-registry'
import { serverWidgetCatalog } from '../widgets/widget-catalog.generated'

describe('GET /api/agent/manifest', () => {
  let app: TestApp | null = null

  afterEach(async () => {
    await app?.close()
    app = null
  })

  async function start(): Promise<TestApp> {
    app = await startTestApp({
      moduleRegistry: productionModuleServerRegistry,
      widgetRegistry: productionWidgetServerRegistry,
      widgetCatalog: serverWidgetCatalog,
    })
    return app
  }

  it('answers 401 without a session', async () => {
    const { base } = await start()
    const res = await fetch(`${base}${AGENT_PATHS.manifest}`, {
      headers: { [CSRF_HEADER]: CSRF_HEADER_VALUE },
    })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ code: 'session_missing' })
  })

  it('serves the same manifest to every signed-in call', async () => {
    const started = await start()
    const { cookie } = await started.seedSession('Agent')
    const get = async () => {
      const res = await fetch(`${started.base}${AGENT_PATHS.manifest}`, {
        headers: { cookie, [CSRF_HEADER]: CSRF_HEADER_VALUE },
      })
      expect(res.status).toBe(200)
      return (await res.json()) as unknown
    }

    const first = await get()
    const second = await get()
    expect(second).toEqual(first)
    const manifest = AgentManifestSchema.parse(first)
    expect(manifest.modules.map((module) => module.id)).toContain('cats')
    expect(manifest.widgets.map((widget) => widget.typeId)).toContain('passport-checker')
  })
})

describe('agent board routes', () => {
  let app: TestApp | null = null

  afterEach(async () => {
    await app?.close()
    app = null
  })

  const board = {
    id: 'home',
    name: 'Home',
    instances: [{ id: 'a', typeId: 'clock' }],
    layout: [{ i: 'a', x: 0, y: 0, w: 2, h: 4 }],
  }

  async function start(boards: unknown = [board]): Promise<TestApp> {
    app = await startTestApp({ widgetCatalog: serverWidgetCatalog })
    await app.ops.set('root:boards', JSON.stringify(boards))
    return app
  }

  const jsonHeaders = (cookie?: string) => ({
    'content-type': 'application/json',
    [CSRF_HEADER]: CSRF_HEADER_VALUE,
    ...(cookie ? { cookie } : {}),
  })

  it('lists boards with instance titles from the catalog', async () => {
    const started = await start()
    const { cookie } = await started.seedSession('Agent')
    const res = await fetch(`${started.base}${AGENT_PATHS.boards}`, { headers: { cookie } })
    expect(res.status).toBe(200)
    const clockTitle = serverWidgetCatalog.find((entry) => entry.typeId === 'clock')?.title
    expect(AgentBoardsSchema.parse(await res.json())).toEqual({
      boards: [
        {
          id: 'home',
          name: 'Home',
          isDefault: true,
          instances: [{ id: 'a', typeId: 'clock', title: clockTitle }],
        },
      ],
    })
  })

  it('answers 401 without a session', async () => {
    const started = await start()
    const list = await fetch(`${started.base}${AGENT_PATHS.boards}`)
    expect(list.status).toBe(401)
    const place = await fetch(`${started.base}${AGENT_PATHS.instances('home')}`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ typeId: 'clock' }),
    })
    expect(place.status).toBe(401)
    const remove = await fetch(`${started.base}${AGENT_PATHS.instance('home', 'a')}`, {
      method: 'DELETE',
      headers: jsonHeaders(),
    })
    expect(remove.status).toBe(401)
  })

  it('answers 403 to a POST without the CSRF header', async () => {
    const started = await start()
    const { cookie } = await started.seedSession('Agent')
    const res = await fetch(`${started.base}${AGENT_PATHS.instances('home')}`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ typeId: 'clock' }),
    })
    expect(res.status).toBe(403)
  })

  it('places a widget and publishes the new boards to SSE subscribers', async () => {
    const started = await start()
    const { cookie } = await started.seedSession('Agent')
    const sse = await openSse(started.base, cookie)
    try {
      const sub = await fetch(`${started.base}/api/storage/events/${sse.connId}`, {
        method: 'POST',
        headers: jsonHeaders(cookie),
        body: JSON.stringify({ subscribe: ['root:boards'] }),
      })
      expect(sub.status).toBe(204)

      const res = await fetch(`${started.base}${AGENT_PATHS.instances('home')}`, {
        method: 'POST',
        headers: jsonHeaders(cookie),
        body: JSON.stringify({ typeId: 'cats' }),
      })
      expect(res.status).toBe(201)
      const placed = AgentPlacedSchema.parse(await res.json())
      expect(placed.boardId).toBe('home')
      expect(placed.instance.typeId).toBe('cats')

      const frame = await sse.nextFrame()
      expect(frame.key).toBe('root:boards')
      const boards = BoardSnapshotsShema.parse(frame.value)
      expect(boards[0]!.instances.map((instance) => instance.id)).toEqual([placed.instance.id, 'a'])
      expect(frame.value).toEqual(JSON.parse((await started.ops.get('root:boards')) ?? 'null'))
    } finally {
      sse.close()
    }
  })

  it('answers 422 request_invalid for a body without typeId', async () => {
    const started = await start()
    const { cookie } = await started.seedSession('Agent')
    const res = await fetch(`${started.base}${AGENT_PATHS.instances('home')}`, {
      method: 'POST',
      headers: jsonHeaders(cookie),
      body: JSON.stringify({}),
    })
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ error: { code: 'request_invalid' } })
  })

  it('answers 404 no_shared_board when only the device-local board exists', async () => {
    const started = await start([])
    const { cookie } = await started.seedSession('Agent')
    const res = await fetch(`${started.base}${AGENT_PATHS.instances('local')}`, {
      method: 'POST',
      headers: jsonHeaders(cookie),
      body: JSON.stringify({ typeId: 'clock' }),
    })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({
      error: {
        code: 'no_shared_board',
        message: 'No shared board exists; create one on the board first',
      },
    })
  })

  it('answers 422 unknown_widget_type for a type the catalog lacks', async () => {
    const started = await start()
    const { cookie } = await started.seedSession('Agent')
    const res = await fetch(`${started.base}${AGENT_PATHS.instances('home')}`, {
      method: 'POST',
      headers: jsonHeaders(cookie),
      body: JSON.stringify({ typeId: 'no-such-widget' }),
    })
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ error: { code: 'unknown_widget_type' } })
  })

  it('removes an instance with 204 and answers 404 the second time', async () => {
    const started = await start()
    const { cookie } = await started.seedSession('Agent')
    const remove = () =>
      fetch(`${started.base}${AGENT_PATHS.instance('home', 'a')}`, {
        method: 'DELETE',
        headers: jsonHeaders(cookie),
      })
    const first = await remove()
    expect(first.status).toBe(204)
    const second = await remove()
    expect(second.status).toBe(404)
    expect(await second.json()).toMatchObject({ error: { code: 'instance_not_found' } })
  })
})

import { AGENT_PATHS, AgentManifestSchema } from '@shared/agent/contract'
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared/http/csrf'
import { afterEach, describe, expect, it } from 'vitest'

import { productionModuleServerRegistry } from '../modules/production-registry'
import { startTestApp, type TestApp } from '../test/app-fixture'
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

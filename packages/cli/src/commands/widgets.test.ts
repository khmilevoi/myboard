import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import { describe, expect, it } from 'vitest'

import { exitCode, makeTestContext, TEST_MANIFEST } from './test-support'
import { widgetsCommand } from './widgets'

describe('myboard widgets', () => {
  it('prints every placeable widget with its event names', async () => {
    const { http } = makeScriptedHttp({
      '/api/agent/manifest': [{ status: 200, body: TEST_MANIFEST }],
    })
    const t = makeTestContext({ http })

    const result = await widgetsCommand({ name: 'widgets' }, t.context)
    expect(exitCode(t.io, result)).toBe(0)
    const { widgets } = JSON.parse(t.out.join(''))
    expect(widgets).toHaveLength(3)
    expect(widgets[0]).toEqual({
      typeId: 'cats',
      title: 'Кошки',
      description: 'The cats card.',
      group: 'home',
      modules: ['cats'],
      defaultSize: { w: 2, h: 2 },
      events: ['feed'],
    })
    expect(widgets[1].events).toEqual([])
  })
})

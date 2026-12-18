import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import { describe, expect, it } from 'vitest'

import { describeCommand } from './describe'
import { exitCode, makeTestContext, TEST_MANIFEST } from './test-support'

const MANIFEST = '/api/agent/manifest'

async function run(target: string | null, json = false) {
  const { http } = makeScriptedHttp({ [MANIFEST]: [{ status: 200, body: TEST_MANIFEST }] })
  const t = makeTestContext({ http })
  const result = await describeCommand({ name: 'describe', target, json }, t.context)
  return { code: exitCode(t.io, result), out: t.out.join(''), err: t.err.join('') }
}

const [catsModule] = TEST_MANIFEST.modules
const weigh = catsModule?.actions.find((action) => action.name === 'weigh')
const EMPTY = JSON.stringify({ type: 'object', properties: {}, additionalProperties: false })

describe('myboard describe', () => {
  it('lists modules and widgets without a target', async () => {
    const { code, out } = await run(null)
    expect(code).toBe(0)
    expect(out).toBe(
      [
        'Modules',
        '  cats (shared) — 3 actions: feed, listCats, weigh',
        '',
        'Widgets',
        '  cats "Кошки" [home] modules: cats events: feed',
        '  clock "Часы" [tools] modules: none events: none',
        '  passport-checker "Паспорт" [tools] modules: none events: check',
        '',
        'Run "myboard describe <module|widget>[.<action>]" for details.',
        '',
      ].join('\n'),
    )
  })

  it('describes every match of a name: the module and the widget', async () => {
    const { code, out } = await run('cats')
    expect(code).toBe(0)
    expect(out).toBe(
      [
        'Module cats (shared)',
        '  cats.feed (command)',
        '    Mark a meal as given.',
        `    payload: ${EMPTY}`,
        '  cats.listCats (query)',
        '    List the cats.',
        `    payload: ${EMPTY}`,
        '  cats.weigh (command)',
        '    Record a weight.',
        '    Grams, not kilograms.',
        `    payload: ${JSON.stringify(weigh?.payload)}`,
        '',
        'Widget cats "Кошки" [home] modules: cats',
        '  cats.feed (command)',
        '    Feed from the card.',
        `    payload: ${EMPTY}`,
        '',
      ].join('\n'),
    )
  })

  it('says so for a widget without events', async () => {
    const { out } = await run('clock')
    expect(out).toBe('Widget clock "Часы" [tools] modules: none\n  (no actions)\n')
  })

  it('describes one action with its payload and result schemas', async () => {
    const { code, out } = await run('cats.weigh')
    expect(code).toBe(0)
    expect(out).toBe(
      [
        'cats.weigh (command) — module cats',
        '  Record a weight.',
        '  Grams, not kilograms.',
        'payload:',
        JSON.stringify(weigh?.payload, null, 2),
        'result:',
        JSON.stringify(weigh?.result, null, 2),
        '',
      ].join('\n'),
    )
  })

  it('--json with an action prints the action', async () => {
    const { code, out } = await run('cats.weigh', true)
    expect(code).toBe(0)
    expect(JSON.parse(out)).toEqual(weigh)
  })

  it('--json with an action both define prints both', async () => {
    const { out } = await run('cats.feed', true)
    expect(Object.keys(JSON.parse(out))).toEqual(['module', 'widget'])
  })

  it('--json with a name prints the matching module and widget', async () => {
    const { out } = await run('cats', true)
    const parsed = JSON.parse(out)
    expect(parsed.modules.map((m: { id: string }) => m.id)).toEqual(['cats'])
    expect(parsed.widgets.map((w: { typeId: string }) => w.typeId)).toEqual(['cats'])
  })

  it('--json without a target prints the manifest', async () => {
    const { out } = await run(null, true)
    expect(JSON.parse(out)).toEqual(TEST_MANIFEST)
  })

  it('an unknown name or action is unknown_target', async () => {
    const unknownName = await run('dogs')
    expect(unknownName.code).toBe(2)
    expect(JSON.parse(unknownName.err).error.code).toBe('unknown_target')

    const unknownAction = await run('cats.bark')
    expect(unknownAction.code).toBe(2)
    expect(JSON.parse(unknownAction.err).error.code).toBe('unknown_target')
  })
})

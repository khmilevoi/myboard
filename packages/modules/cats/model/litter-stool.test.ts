import { atom, context, wrap } from '@reatom/core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { defaultCatProfile } from '../domain/cat'
import type { StoolEvent } from '../domain/stool'
import type { CatSummary } from './cats-model'
import { makeLitterStool } from './litter-stool'
import { STOOL_SAVE_ERROR } from './stool-form'
import { makeTestCatsModel } from './testing'

afterEach(() => {
  context.reset()
})

const NOW =
  Temporal.PlainDateTime.from('2026-12-17T12:00').toZonedDateTime('Europe/Warsaw')
    .epochMilliseconds + 30_000

const summary = (id: string, name: string): CatSummary => ({
  id,
  name,
  avatar: null,
  litterId: 'litter',
  tone: 'a',
})

const HOUR = 3_600_000
const KARINA = { accountId: 'a1', name: 'Карина' }
const log = (
  id: string,
  at: number,
  score: number,
  flags: { blood?: boolean; mucus?: boolean } = {},
): StoolEvent => ({
  id,
  ts: at,
  op: 'log',
  at,
  score,
  blood: flags.blood ?? false,
  mucus: flags.mucus ?? false,
  createdBy: KARINA,
})

function makeStool(
  cats: CatSummary[],
  invoke?: (action: string, payload: unknown) => Promise<unknown>,
  stools?: Record<string, StoolEvent[]>,
) {
  const { model, calls } = makeTestCatsModel({
    nowMs: NOW,
    invoke,
    stools,
    profiles: {
      ofelia: defaultCatProfile('Офелия', 'ofelia'),
      busya: defaultCatProfile('Буся', 'busya'),
    },
  })
  const stool = makeLitterStool({
    model: atom(model, 'test.model'),
    cats: atom(cats, 'test.cats'),
    name: 'test.litterStool',
  })
  return { stool, calls }
}

describe('makeLitterStool', () => {
  it('saves the only cat’s stool now with the chosen flags', async () => {
    const { stool, calls } = makeStool([summary('ofelia', 'Офелия')])
    wrap(() => {
      stool.open()
      stool.blood.set(true)
    })()
    expect(wrap(() => [stool.needsChoice(), stool.catId()])()).toEqual([false, 'ofelia'])

    expect(await wrap(() => stool.log(2))()).toBeUndefined()
    expect(calls).toEqual([
      {
        action: 'logStool',
        payload: { catId: 'ofelia', at: NOW, score: 2, blood: true, mucus: false },
      },
    ])
  })

  it('sends nothing in a shared litter until a cat is picked', async () => {
    const { stool, calls } = makeStool([summary('ofelia', 'Офелия'), summary('busya', 'Буся')])
    wrap(() => {
      stool.picked.set('busya')
      stool.mucus.set(true)
      stool.open()
    })()
    expect(wrap(() => [stool.needsChoice(), stool.catId(), stool.mucus()])()).toEqual([
      true,
      null,
      false,
    ])
    await wrap(() => stool.log(4))()
    expect(calls).toEqual([])

    wrap(() => stool.picked.set('busya'))()
    await wrap(() => stool.log(4))()
    expect(calls).toEqual([
      {
        action: 'logStool',
        payload: { catId: 'busya', at: NOW, score: 4, blood: false, mucus: false },
      },
    ])
  })

  it('says so when saving fails and ignores a pick outside the litter', async () => {
    const failure = new Error('boom')
    const { stool } = makeStool([summary('ofelia', 'Офелия')], async () => failure)
    const result = await wrap(() => stool.log(3))()
    expect(result).toBeInstanceOf(Error)
    expect(wrap(() => stool.failure())()).toBe(STOOL_SAVE_ERROR)

    const shared = makeStool([summary('ofelia', 'Офелия'), summary('busya', 'Буся')])
    wrap(() => shared.stool.picked.set('stranger'))()
    expect(wrap(() => shared.stool.catId())()).toBeNull()
    expect(wrap(() => makeStool([]).stool.available())()).toBe(false)
  })

  it('prefills the chips from today’s entry on open; a chip alone writes nothing', async () => {
    const { stool, calls } = makeStool([summary('ofelia', 'Офелия')], undefined, {
      ofelia: [log('old', NOW - 30 * HOUR, 6), log('today', NOW - HOUR, 3, { blood: true })],
    })

    await context.start(async () => {
      const offs = [stool.today.subscribe(() => {}), stool.blood.subscribe(() => {})]
      const read = wrap(() => ({
        score: stool.today()?.score ?? null,
        blood: stool.blood(),
        mucus: stool.mucus(),
      }))
      const toggleOff = wrap(() => stool.blood.set(false))
      const open = wrap(() => stool.open())
      const toggleMucus = wrap(() => stool.mucus.set(true))
      await vi.waitFor(() => expect(read()).toEqual({ score: 3, blood: true, mucus: false }))

      toggleOff()
      expect(read()).toEqual({ score: 3, blood: false, mucus: false })
      open()
      expect(read()).toEqual({ score: 3, blood: true, mucus: false })

      toggleMucus()
      expect(calls).toEqual([])
      for (const off of offs) off()
    })
  })

  it('opens empty with nothing logged today', async () => {
    const { stool } = makeStool([summary('ofelia', 'Офелия')], undefined, {
      ofelia: [log('yesterday', NOW - 30 * HOUR, 5, { blood: true, mucus: true })],
    })

    await context.start(async () => {
      const offs = [stool.today.subscribe(() => {}), stool.litterToday.subscribe(() => {})]
      const loaded = wrap(() => stool.catId() !== null)
      const open = wrap(() => stool.open())
      const read = wrap(() => [stool.today(), stool.litterToday(), stool.blood(), stool.mucus()])
      await vi.waitFor(() => expect(loaded()).toBe(true))
      open()
      expect(read()).toEqual([null, null, false, false])
      for (const off of offs) off()
    })
  })

  it('follows the picked cat in a shared litter, and the row shows the litter’s newest', async () => {
    const { stool } = makeStool(
      [summary('ofelia', 'Офелия'), summary('busya', 'Буся')],
      undefined,
      {
        ofelia: [log('o', NOW - 3 * HOUR, 2)],
        busya: [log('b', NOW - HOUR, 5, { mucus: true })],
      },
    )

    await context.start(async () => {
      const offs = [
        stool.litterToday.subscribe(() => {}),
        stool.today.subscribe(() => {}),
        stool.mucus.subscribe(() => {}),
      ]
      const litter = wrap(() => stool.litterToday()?.id)
      const read = wrap(() => [stool.today()?.id ?? null, stool.mucus()])
      const open = wrap(() => stool.open())
      const pickBusya = wrap(() => stool.picked.set('busya'))
      const pickOfelia = wrap(() => stool.picked.set('ofelia'))
      await vi.waitFor(() => expect(litter()).toBe('b'))
      open()
      expect(read()).toEqual([null, false])

      pickBusya()
      await vi.waitFor(() => expect(read()).toEqual(['b', true]))
      pickOfelia()
      await vi.waitFor(() => expect(read()).toEqual(['o', false]))
      for (const off of offs) off()
    })
  })
})

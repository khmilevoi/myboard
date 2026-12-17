import { atom, context, wrap } from '@reatom/core'
import { afterEach, describe, expect, it } from 'vitest'

import { defaultCatProfile } from '../domain/cat'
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

function makeStool(
  cats: CatSummary[],
  invoke?: (action: string, payload: unknown) => Promise<unknown>,
) {
  const { model, calls } = makeTestCatsModel({
    nowMs: NOW,
    invoke,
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
})

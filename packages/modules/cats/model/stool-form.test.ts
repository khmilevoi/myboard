import { atom, context, wrap } from '@reatom/core'
import { afterEach, describe, expect, it } from 'vitest'

import { defaultCatProfile } from '../domain/cat'
import {
  STOOL_FUTURE_ERROR,
  STOOL_SAVE_ERROR,
  STOOL_WHEN_ERROR,
  makeStoolForm,
  parseLocalInput,
  toLocalInput,
} from './stool-form'
import { makeTestCatsModel } from './testing'

afterEach(() => {
  context.reset()
})

const at = (iso: string) =>
  Temporal.PlainDateTime.from(iso).toZonedDateTime('Europe/Warsaw').epochMilliseconds
// 2026-12-17 12:00:30 in Warsaw.
const NOW = at('2026-12-17T12:00') + 30_000

function makeForm(invoke?: (action: string, payload: unknown) => Promise<unknown>) {
  const { model, calls } = makeTestCatsModel({
    nowMs: NOW,
    invoke,
    profiles: { ofelia: defaultCatProfile('Офелия', 'ofelia') },
  })
  const cat = model.cat('ofelia')
  return { form: makeStoolForm(atom(cat, 'test.cat'), 'test.stoolForm'), calls }
}

describe('local input conversion', () => {
  it('round-trips a Warsaw minute', () => {
    expect(toLocalInput(NOW)).toBe('2026-12-17T12:00')
    expect(parseLocalInput('2026-12-17T12:00')).toBe(at('2026-12-17T12:00'))
  })

  it('rejects what is not a real minute', () => {
    for (const value of ['', '2026-12-17', '2026-02-30T10:00', '2026-12-17T25:00'])
      expect(parseLocalInput(value), value).toBeNull()
  })
})

describe('makeStoolForm', () => {
  it('opens at the server minute, with nothing chosen', () => {
    const { form } = makeForm()
    wrap(() => form.open())()
    expect(
      wrap(() => ({
        when: form.whenText(),
        max: form.maxWhen(),
        score: form.score(),
        canSend: form.canSend(),
      }))(),
    ).toEqual({ when: '2026-12-17T12:00', max: '2026-12-17T12:00', score: null, canSend: false })
  })

  it('accepts a past time, refuses a later one and an empty one', () => {
    const { form } = makeForm()
    wrap(() => {
      form.open()
      form.score.set(3)
      form.whenText.set('2026-12-16T21:10')
    })()
    expect(wrap(() => [form.whenError(), form.canSend()])()).toEqual([null, true])

    wrap(() => form.whenText.set('2026-12-17T12:01'))()
    expect(wrap(() => [form.whenError(), form.canSend()])()).toEqual([STOOL_FUTURE_ERROR, false])

    wrap(() => form.whenText.set(''))()
    expect(wrap(() => form.whenError())()).toBe(STOOL_WHEN_ERROR)
  })

  it('sends the chosen stool at the picked instant', async () => {
    const { form, calls } = makeForm()
    wrap(() => {
      form.open()
      form.score.set(5)
      form.blood.set(true)
      form.mucus.set(true)
      form.whenText.set('2026-12-16T21:10')
    })()

    expect(await wrap(() => form.submit())()).toBeUndefined()
    expect(calls).toEqual([
      {
        action: 'logStool',
        payload: {
          catId: 'ofelia',
          at: at('2026-12-16T21:10'),
          score: 5,
          blood: true,
          mucus: true,
        },
      },
    ])
  })

  it('sends nothing without a score', async () => {
    const { form, calls } = makeForm()
    wrap(() => form.open())()
    await wrap(() => form.submit())()
    expect(calls).toEqual([])
  })

  it('keeps the choices and says so when saving fails', async () => {
    const failure = new Error('boom')
    const { form } = makeForm(async () => failure)
    wrap(() => {
      form.open()
      form.score.set(2)
    })()

    const result = await wrap(() => form.submit())()
    expect(result).toBeInstanceOf(Error)
    expect(wrap(() => [form.failure(), form.score()])()).toEqual([STOOL_SAVE_ERROR, 2])
  })
})

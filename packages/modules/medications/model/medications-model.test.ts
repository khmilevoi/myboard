import { context, wrap } from '@reatom/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ModuleApiError } from 'widget-runtime'

import { logKey } from '../domain/keys'
import { GARDIMAX, SINUPRET } from '../domain/testing'
import { makeTestMedicationsModel } from './testing'

const NOW = Date.parse('2026-12-18T12:06:00+01:00')

afterEach(() => {
  context.reset()
})

describe('medications model', () => {
  it('follows the course and the month log, and marks through the server', async () => {
    const { model, storage, ready } = makeTestMedicationsModel({
      seed: { meds: [GARDIMAX, SINUPRET], stocks: { sinupret: 8 } },
      now: () => NOW,
    })
    await ready
    await context.start(async () => {
      // Bound before the first await, so every call lands in this test's context.
      const doMark = wrap((marks: Parameters<typeof model.mark>[0]) => model.mark(marks))
      const read = wrap(() => ({
        meds: model.meds(),
        log: model.month('2026-12')(),
        stock: model.stock('sinupret')(),
      }))
      const offs = [
        model.entries.subscribe(() => {}),
        model.month('2026-12').subscribe(() => {}),
        model.stock('sinupret').subscribe(() => {}),
      ]
      await vi.waitFor(() =>
        expect(read().meds?.map((med) => med.id)).toEqual(['gardimax', 'sinupret']),
      )
      await vi.waitFor(() => expect(read().log).toEqual([]))

      const marking = doMark([
        {
          date: '2026-12-18',
          medId: 'sinupret',
          slot: '10:00',
          status: 'taken',
          takenAt: '12:06',
          dose: 2,
          note: null,
        },
      ])
      // Shown before the server answers.
      expect(read().log?.at(-1)).toMatchObject({ medId: 'sinupret', status: 'taken' })
      expect(await marking).toBeUndefined()
      await vi.waitFor(() => expect(read().stock?.amount).toBe(6))
      expect(((await storage.get(logKey('2026-12'))) as unknown[]).length).toBe(1)
      offs.forEach((off) => off())
    })
  })

  it('takes an optimistic mark back when the server refuses it', async () => {
    const { model, ready } = makeTestMedicationsModel({
      seed: { meds: [GARDIMAX] },
      now: () => NOW,
    })
    await ready
    await context.start(async () => {
      // Bound before the first await, so every call lands in this test's context.
      const doMark = wrap((marks: Parameters<typeof model.mark>[0]) => model.mark(marks))
      const readLog = wrap(() => model.month('2026-12')())
      const off = model.month('2026-12').subscribe(() => {})
      await vi.waitFor(() => expect(readLog()).toEqual([]))
      const result = await doMark([
        {
          date: '2026-12-19',
          medId: 'gardimax',
          slot: '10:00',
          status: 'taken',
          takenAt: null,
          dose: null,
          note: null,
        },
      ])
      expect(result).toBeInstanceOf(ModuleApiError)
      expect(readLog()).toEqual([])
      off()
    })
  })

  it('settings change at once and come back on failure', async () => {
    const { model, ready } = makeTestMedicationsModel({ now: () => NOW, viewer: null })
    await ready
    await context.start(async () => {
      const read = wrap(() => model.settings())
      const update = wrap((change: Parameters<typeof model.updateSettings>[0]) =>
        model.updateSettings(change),
      )
      const off = model.storedSettings.subscribe(() => {})
      expect(await update({ repeatMinutes: 5 })).toBeUndefined()
      expect(read().repeatMinutes).toBe(5)
      const failed = await update({ timeZone: 'Nowhere/City' })
      expect(failed).toBeInstanceOf(ModuleApiError)
      expect(read().timeZone).toBe('Europe/Warsaw')
      off()
    })
  })
})

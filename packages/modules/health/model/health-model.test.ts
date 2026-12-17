import { atom, context, wrap } from '@reatom/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ModuleApiError, StorageError, type StorageApi } from 'widget-runtime'

import { latestKey } from '../domain/keys'
import type { Measurement } from '../domain/measurement'
import { makeTestHealthModel } from './testing'

const D = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 8)

function reading(id: string, takenAt: number, kg?: number, fat?: number): Measurement {
  const metrics: Measurement['metrics'] = {}
  if (kg !== undefined) metrics.weight = { value: kg, unit: 'kg' }
  if (fat !== undefined) metrics['body-fat'] = { value: fat, unit: '%' }
  return { id, takenAt, metrics, source: { kind: 'hardware', hardwareId: 'h', model: 'm' } }
}

afterEach(() => {
  context.reset()
})

describe('health model latest', () => {
  it('reflects the seeded latest and follows later changes of the key', async () => {
    const { model, storage, ready } = makeTestHealthModel({
      measurements: [reading('a', D(2026, 5, 1), 80)],
    })
    await ready

    await context.start(async () => {
      const latest = model.latest('weight')
      const off = latest.subscribe(() => {})
      const read = wrap(() => latest())
      await vi.waitFor(() => expect(read()?.id).toBe('a'))

      const newer = reading('b', D(2026, 5, 2), 79)
      await storage.set(latestKey('weight'), newer)
      await vi.waitFor(() => expect(read()).toEqual(newer))

      off()
    })
  })

  it('is memoized per kind', () => {
    const { model } = makeTestHealthModel()
    expect(model.latest('weight')).toBe(model.latest('weight'))
    expect(model.latest('weight')).not.toBe(model.latest('bmi'))
  })

  it('stays null for a kind that was never measured', async () => {
    const { model, ready } = makeTestHealthModel({
      measurements: [reading('a', D(2026, 5, 1), 80)],
    })
    await ready
    await context.start(async () => {
      const latest = model.latest('body-fat')
      const off = latest.subscribe(() => {})
      const read = wrap(() => ({ value: latest(), loading: latest.isLoading() }))
      await vi.waitFor(() => expect(read().loading).toBe(false))
      expect(read().value).toBeNull()
      off()
    })
  })
})

describe('health model series', () => {
  const MEASUREMENTS = [
    reading('w2', D(2026, 6, 3), 79),
    reading('w1', D(2026, 5, 30), 80),
    reading('w1', D(2026, 5, 30), 80), // same id ingested twice
    reading('fat-only', D(2026, 6, 1), undefined, 20),
    reading('w0', D(2026, 5, 1), 81), // before the range
  ]

  it('merges months, sorts, ignores other kinds and drops duplicate ids', async () => {
    const { model, storage, ready } = makeTestHealthModel({ measurements: MEASUREMENTS })
    await ready
    // Read-side dedupe: force a raw duplicate into the ledger, bypassing ingest.
    await storage.append('measurements/2026-05', reading('w1', D(2026, 5, 30), 80))

    const range = atom({ from: D(2026, 5, 15), to: D(2026, 6, 15) }, 'test.range')
    const series = model.series('weight', range)

    await context.start(async () => {
      const off = series.subscribe(() => {})
      const read = wrap(() => series())
      await vi.waitFor(() => expect(read()).not.toBeNull())
      expect(read()!.map((m) => m.id)).toEqual(['w1', 'w2'])
      off()
    })
  })

  it('is null until the months load', () => {
    const { model } = makeTestHealthModel()
    const range = atom({ from: D(2026, 5, 15), to: D(2026, 6, 15) }, 'test.range')
    expect(model.series('weight', range)()).toBeNull()
  })

  it('treats a month with no ledger as empty, not as loading, when the range moves', async () => {
    const { model, ready } = makeTestHealthModel({ measurements: MEASUREMENTS })
    await ready
    const range = atom({ from: D(2026, 5, 15), to: D(2026, 6, 15) }, 'test.range')
    const series = model.series('weight', range)

    await context.start(async () => {
      const off = series.subscribe(() => {})
      const read = wrap(() => series())
      const setRange = wrap((next: { from: number; to: number }) => range.set(next))
      await vi.waitFor(() => expect(read()).toHaveLength(2))

      setRange({ from: D(2025, 1, 1), to: D(2025, 1, 31) })
      await vi.waitFor(() => expect(read()).toEqual([]))
      off()
    })
  })

  it('clips to [from, to] inclusive', async () => {
    const { model, ready } = makeTestHealthModel({ measurements: MEASUREMENTS })
    await ready
    const range = atom({ from: D(2026, 5, 30), to: D(2026, 6, 3) }, 'test.range')
    const series = model.series('weight', range)

    await context.start(async () => {
      const off = series.subscribe(() => {})
      const read = wrap(() => series())
      await vi.waitFor(() => expect(read()?.map((m) => m.id)).toEqual(['w1', 'w2']))
      off()
    })
  })
})

// Fails reads (initial subscribe and public get) of the keys in `broken`, passes the rest through.
function flaky(storage: StorageApi, broken: Set<string>): StorageApi {
  const failure = new StorageError({ reason: 'down' })
  return {
    ...storage,
    get: ((key: string, schema?: never) =>
      broken.has(key) ? Promise.resolve(failure) : storage.get(key, schema)) as StorageApi['get'],
    subscribe: ((key: string, listener: (event: unknown) => void, schema?: never) => {
      if (!broken.has(key)) return storage.subscribe(key, listener as never, schema)
      listener(failure)
      return () => {}
    }) as StorageApi['subscribe'],
  }
}

describe('health model load failures', () => {
  const MAY = reading('m', D(2026, 5, 20), 80)

  it('shows a failed month in rangeError, keeps series null, and retry heals it', async () => {
    const base = makeTestHealthModel({ measurements: [MAY] })
    await base.ready
    const broken = new Set(['measurements/2026-05'])
    const { model } = makeTestHealthModel({ storage: flaky(base.storage, broken) })
    const range = atom({ from: D(2026, 5, 15), to: D(2026, 5, 31) }, 'test.range')
    const series = model.series('weight', range)
    const rangeError = model.rangeError(range)

    await context.start(async () => {
      const offs = [series.subscribe(() => {}), rangeError.subscribe(() => {})]
      const retry = wrap(() => model.retry())
      const read = wrap(() => ({ error: rangeError(), series: series() }))
      await vi.waitFor(() => expect(read().error).toBeInstanceOf(StorageError))
      expect(read().series).toBeNull()

      broken.clear()
      await retry()
      expect(read().error).toBeNull()
      expect(read().series?.map((m) => m.id)).toEqual(['m'])
      for (const off of offs) off()
    })
  })

  it('shows a failed latest read on latest(kind).error() and retry heals it', async () => {
    const base = makeTestHealthModel({ measurements: [MAY] })
    await base.ready
    const broken = new Set([latestKey('weight')])
    const { model } = makeTestHealthModel({ storage: flaky(base.storage, broken) })

    await context.start(async () => {
      const latest = model.latest('weight')
      const off = latest.subscribe(() => {})
      const retry = wrap(() => model.retry())
      const read = wrap(() => ({
        error: latest.error(),
        value: latest(),
        loading: latest.isLoading(),
      }))
      await vi.waitFor(() => expect(read().error).toBeInstanceOf(StorageError))

      broken.clear()
      await retry()
      const healed = read()
      expect(healed.error).toBeNull()
      expect(healed.loading).toBe(false)
      expect(healed.value?.id).toBe('m')
      off()
    })
  })

  it('records a failed retry instead of leaving the atom loading', async () => {
    const base = makeTestHealthModel()
    const broken = new Set([latestKey('weight')])
    const { model } = makeTestHealthModel({ storage: flaky(base.storage, broken) })

    await context.start(async () => {
      const latest = model.latest('weight')
      const off = latest.subscribe(() => {})
      const retry = wrap(() => model.retry())
      const read = wrap(() => ({ error: latest.error(), loading: latest.isLoading() }))
      await vi.waitFor(() => expect(read().error).not.toBeNull())
      await retry()
      expect(read().error).toBeInstanceOf(StorageError)
      expect(read().loading).toBe(false)
      off()
    })
  })
})

describe('health model profile', () => {
  const PROFILE = { heightCm: 180, birthDate: '1990-01-01', sex: 'male' as const }

  it('loads the stored profile', async () => {
    const { model } = makeTestHealthModel({ profile: PROFILE })
    await context.start(async () => {
      const off = model.profile.subscribe(() => {})
      const read = wrap(() => model.profile())
      await vi.waitFor(() => expect(read()).toEqual(PROFILE))
      off()
    })
  })

  it('setProfile invokes the setProfile action', async () => {
    const { model, calls } = makeTestHealthModel()
    const result = await context.start(() => wrap(() => model.setProfile(PROFILE))())
    expect(result).toBeUndefined()
    expect(calls).toEqual([{ action: 'setProfile', payload: PROFILE }])
  })

  it('returns an API failure as a value', async () => {
    const failure = new ModuleApiError({ code: 'payload_invalid', reason: 'bad' } as never)
    const { model } = makeTestHealthModel({ invoke: async () => failure })
    const result = await context.start(() => wrap(() => model.setProfile(PROFILE))())
    expect(result).toBe(failure)
  })
})

describe('health model nutrition', () => {
  const WEEK = {
    version: 1 as const,
    updatedAt: '2026-12-17T11:40:00Z',
    weekStart: '2026-12-14',
    targetKcal: null,
    days: Array.from({ length: 7 }, (_, i) => ({
      date: `2026-12-${14 + i}`,
      kcal: null,
      estimated: false,
      complete: false,
      expenditureKcal: null,
    })),
    workouts: null,
    workoutGoal: 4 as const,
  }

  it('mirrors the stored week and resolves an absent key to null', async () => {
    const empty = makeTestHealthModel()
    await context.start(async () => {
      const off = empty.model.nutrition.subscribe(() => {})
      const read = wrap(() => empty.model.nutrition.isLoading())
      await vi.waitFor(() => expect(read()).toBe(false))
      off()
    })
    context.reset()

    const { model, ready } = makeTestHealthModel({ nutrition: WEEK })
    await ready
    await context.start(async () => {
      const off = model.nutrition.subscribe(() => {})
      const read = wrap(() => model.nutrition())
      await vi.waitFor(() => expect(read()).toEqual(WEEK))
      off()
    })
  })

  it('sends imports through the importNutrition action', async () => {
    const { model, calls } = makeTestHealthModel({ invoke: async () => ({ stored: true }) })
    await context.start(async () => {
      expect(await model.importNutrition(WEEK)).toEqual({ stored: true })
    })
    expect(calls).toEqual([{ action: 'importNutrition', payload: WEEK }])
  })
})

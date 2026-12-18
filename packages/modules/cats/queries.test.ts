// @vitest-environment node

import { context as reatomContext, wrap } from '@reatom/core'
import type { ModuleServerContext } from '@shared/modules/contracts'
import { PublicWidgetError } from '@shared/widgets/public-error'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeStorage } from 'widget-runtime/storage/test/fakes'

import { catsActionSchemas } from './domain/actions'
import {
  defaultCatProfile,
  goalOn,
  latestWeighing,
  type CatProfile,
  type GoalEntry,
  type Weighing,
} from './domain/cat'
import { OFELIA_ID } from './domain/ids'
import {
  CATS_REGISTRY_KEY,
  LITTERS_REGISTRY_KEY,
  catGoalKey,
  catProfileKey,
  catStoolKey,
  catWeightKey,
  litterSettingsKey,
} from './domain/keys'
import type { CatRegistryEvent, LitterRegistryEvent } from './domain/registry'
import { DEFAULT_LITTER_SETTINGS, DUTY_TIME_ZONE, type LitterSettings } from './domain/roster'
import {
  STOOL_WEEK_DAYS,
  activeStools,
  stoolAlerts,
  stoolDays,
  stoolSummary,
  type StoolEvent,
} from './domain/stool'
import { makeTestCatsModel } from './model/testing'
import catsServer from './server'

afterEach(() => {
  reatomContext.reset()
})

// 2026-06-16 12:00 Europe/Warsaw
const NOW = Date.UTC(2026, 5, 16, 10, 0, 0)
const TODAY = Temporal.PlainDate.from('2026-06-16')
const HOUR = 3_600_000
const DAY = 24 * HOUR

const KARINA = { accountId: 'a1', name: 'Карина' }
const LESHA = { accountId: 'a2', name: 'Леша' }

const SWAPPED: LitterSettings = { rotation: ['Карина', 'Леша'], baseDate: '2026-06-01' }

const catEvent = (catId: string, op: CatRegistryEvent['op'], ts: number): CatRegistryEvent => ({
  id: `cat-${catId}-${op}-${ts}`,
  ts,
  catId,
  op,
})

const litterAdd = (litterId: string, ts: number): LitterRegistryEvent => ({
  id: `litter-${litterId}-${ts}`,
  ts,
  litterId,
  op: 'add',
})

const PROFILES: Record<string, CatProfile> = {
  [OFELIA_ID]: {
    ...defaultCatProfile('Офелия', OFELIA_ID),
    sex: 'female',
    birthDate: '2021-04-01',
  },
  busya: defaultCatProfile('Буся', 'l2'),
  murka: defaultCatProfile('Мурка', OFELIA_ID),
}

const GOALS: GoalEntry[] = [
  { id: 'g3', ts: 3, kcal: 250, since: '2026-07-01' },
  { id: 'g1', ts: 1, kcal: 200, since: '2026-01-01' },
  { id: 'g2', ts: 2, kcal: 220, since: '2026-06-01' },
]

const WEIGHINGS: Weighing[] = [
  { id: 'w1', ts: 1, at: '2026-04-01', kg: 4.0, createdBy: null },
  { id: 'w2', ts: 3, at: '2026-06-10', kg: 4.2, createdBy: KARINA },
  { id: 'w3', ts: 2, at: '2026-05-20', kg: 4.1 },
]

const STOOLS: StoolEvent[] = [
  { id: 's3', ts: 1, op: 'log', at: NOW - 40 * DAY, score: 3, blood: false, mucus: false },
  {
    id: 's2',
    ts: 2,
    op: 'log',
    at: NOW - 2 * DAY,
    score: 5,
    blood: true,
    mucus: false,
    createdBy: KARINA,
  },
  {
    id: 's4',
    ts: 3,
    op: 'log',
    at: NOW - 3 * HOUR,
    score: 4,
    blood: false,
    mucus: true,
    createdBy: LESHA,
  },
  {
    id: 's1',
    ts: 4,
    op: 'log',
    at: NOW - HOUR,
    score: 2,
    blood: false,
    mucus: false,
    createdBy: KARINA,
  },
  // Removed by its author: folded away.
  { id: 'r1', ts: 5, op: 'remove', entryId: 's4', createdBy: LESHA },
  // Not the author's removal: ignored.
  { id: 'r2', ts: 6, op: 'remove', entryId: 's1', createdBy: LESHA },
]

type Seed = {
  catRegistry: CatRegistryEvent[]
  litterRegistry: LitterRegistryEvent[]
  profiles: Record<string, unknown>
  extra?: Record<string, unknown>
}

const SEED: Seed = {
  catRegistry: [
    catEvent(OFELIA_ID, 'add', 1),
    catEvent('busya', 'add', 2),
    catEvent('murka', 'add', 3),
    catEvent('murka', 'archive', 4),
  ],
  litterRegistry: [litterAdd(OFELIA_ID, 1), litterAdd('l2', 2), litterAdd('l3', 3)],
  profiles: PROFILES,
  extra: {
    [catGoalKey(OFELIA_ID)]: GOALS,
    [catWeightKey(OFELIA_ID)]: WEIGHINGS,
    [catStoolKey(OFELIA_ID)]: STOOLS,
    [litterSettingsKey('l2')]: SWAPPED,
  },
}

function seededStorage(seed: Seed) {
  const storage = createFakeStorage()
  // The fake's `set` writes synchronously before its first await.
  void storage.set(CATS_REGISTRY_KEY, seed.catRegistry)
  void storage.set(LITTERS_REGISTRY_KEY, seed.litterRegistry)
  for (const [catId, profile] of Object.entries(seed.profiles))
    void storage.set(catProfileKey(catId), profile)
  for (const [key, value] of Object.entries(seed.extra ?? {})) void storage.set(key, value)
  return storage
}

function makeQueryContext(seed: Seed) {
  const storage = seededStorage(seed)
  const context = {
    moduleId: 'cats',
    viewer: KARINA,
    now: () => NOW,
    api: { storage: { shared: storage } },
  } as unknown as ModuleServerContext<'shared'>
  return { storage, context }
}

const run = (
  event: keyof typeof catsServer.handlers,
  payload: unknown,
  context: ModuleServerContext<'shared'>,
) =>
  catsServer.handlers[event](
    catsServer.contract.actions[event].payload.parse(payload) as never,
    context,
  )

/** What the client model shows for the same storage, once everything has loaded. */
async function modelView(seed: Seed) {
  const { model } = makeTestCatsModel({ storage: seededStorage(seed) })
  return reatomContext.start(async () => {
    const offs = [
      model.cats.subscribe(() => {}),
      model.archivedCats.subscribe(() => {}),
      model.litters.subscribe(() => {}),
    ]
    const read = wrap(() => ({
      cats: model.cats(),
      archivedCats: model.archivedCats(),
      litters: model.litters(),
    }))
    await vi.waitFor(() => {
      const view = read()
      expect(view.cats).not.toBeNull()
      expect(view.archivedCats).not.toBeNull()
      expect(view.litters).not.toBeNull()
    })
    const view = read()
    for (const off of offs) off()
    return view
  })
}

describe('cats queries: listCats', () => {
  it('lists active then archived cats exactly as the model shows them', async () => {
    const { context } = makeQueryContext(SEED)

    const result = await run('listCats', {}, context)
    const parsed = catsActionSchemas.listCats.result.parse(result)

    const view = await modelView(SEED)
    const expected = [...(view.cats ?? []), ...(view.archivedCats ?? [])]
    expect(parsed.today).toBe('2026-06-16')
    expect(parsed.cats.map((cat) => [cat.id, cat.name, cat.litterId])).toEqual(
      expected.map((cat) => [cat.id, cat.name, cat.litterId]),
    )
    expect(parsed.cats.map((cat) => cat.status)).toEqual(['active', 'active', 'archived'])
    expect(parsed.cats.map((cat) => cat.archivedAt)).toEqual([null, null, 4])

    const ofelia = parsed.cats[0]
    expect(ofelia).toMatchObject({
      sex: 'female',
      birthDate: '2021-04-01',
      goalKcalToday: goalOn(GOALS, TODAY),
      latestWeighing: { at: latestWeighing(WEIGHINGS)?.at, kg: latestWeighing(WEIGHINGS)?.kg },
    })
    expect(ofelia?.goalKcalToday).toBe(220)
    expect(parsed.cats[1]).toMatchObject({
      sex: null,
      birthDate: null,
      goalKcalToday: null,
      latestWeighing: null,
    })
  })

  it('skips a cat whose profile does not parse', async () => {
    const seed: Seed = {
      ...SEED,
      catRegistry: [...SEED.catRegistry, catEvent('ghost', 'add', 5)],
      profiles: { ...PROFILES, ghost: { name: '' } },
    }
    const { context } = makeQueryContext(seed)

    const parsed = catsActionSchemas.listCats.result.parse(await run('listCats', {}, context))

    expect(parsed.cats.map((cat) => cat.id)).toEqual([OFELIA_ID, 'busya', 'murka'])
    const view = await modelView(seed)
    expect(view.cats?.map((cat) => cat.id)).toEqual([OFELIA_ID, 'busya'])
  })
})

describe('cats queries: listLitters', () => {
  it('lists the litters an active cat uses, as the model does', async () => {
    const { context } = makeQueryContext(SEED)

    const parsed = catsActionSchemas.listLitters.result.parse(await run('listLitters', {}, context))

    const view = await modelView(SEED)
    expect(parsed.litters.map(({ id, title, catIds }) => ({ id, title, catIds }))).toEqual(
      view.litters,
    )
    expect(parsed.litters.map((litter) => litter.id)).toEqual([OFELIA_ID, 'l2'])
    expect(parsed.litters[0]?.title).toBe('Лоток · Офелия')
    expect(parsed.litters[0]?.settings).toEqual(DEFAULT_LITTER_SETTINGS)
    expect(parsed.litters[1]?.settings).toEqual(SWAPPED)
  })
})

describe('cats queries: catDetails', () => {
  it('returns the profile, goals, recent weighings and stools', async () => {
    const { context } = makeQueryContext(SEED)

    const result = await run('catDetails', { catId: OFELIA_ID }, context)
    const parsed = catsActionSchemas.catDetails.result.parse(result)

    const entries = activeStools(STOOLS)
    expect(parsed).toMatchObject({
      id: OFELIA_ID,
      status: 'active',
      archivedAt: null,
      profile: PROFILES[OFELIA_ID],
      today: '2026-06-16',
      goalKcalToday: 220,
      latestWeighing: { at: '2026-06-10', kg: 4.2 },
      weightTrend30dGrams: 200,
      daysSinceWeighing: 6,
    })
    expect(parsed.goals).toEqual([
      { since: '2026-01-01', kcal: 200 },
      { since: '2026-06-01', kcal: 220 },
      { since: '2026-07-01', kcal: 250 },
    ])
    expect(parsed.weighings).toEqual([
      { id: 'w2', at: '2026-06-10', kg: 4.2, by: 'Карина' },
      { id: 'w3', at: '2026-05-20', kg: 4.1, by: null },
    ])
    expect(parsed.stools.map((stool) => stool.id)).toEqual(['s1', 's2'])
    expect(parsed.stools[0]).toEqual({
      id: 's1',
      at: NOW - HOUR,
      score: 2,
      blood: false,
      mucus: false,
      by: KARINA,
    })
    expect(parsed.stoolToday?.id).toBe('s1')
    expect(parsed.stoolWeek).toEqual(stoolDays(entries, TODAY, STOOL_WEEK_DAYS, DUTY_TIME_ZONE))
    expect(parsed.stoolSummary).toEqual(stoolSummary(entries, TODAY, DUTY_TIME_ZONE))
    expect(parsed.stoolAlerts).toEqual(stoolAlerts(entries, NOW, DUTY_TIME_ZONE))
  })

  it('narrows weighings and stools to `days`', async () => {
    const { context } = makeQueryContext(SEED)

    const parsed = catsActionSchemas.catDetails.result.parse(
      await run('catDetails', { catId: OFELIA_ID, days: 1 }, context),
    )

    expect(parsed.weighings).toEqual([])
    expect(parsed.stools.map((stool) => stool.id)).toEqual(['s1'])
  })

  it('describes an archived cat', async () => {
    const { context } = makeQueryContext(SEED)

    const parsed = catsActionSchemas.catDetails.result.parse(
      await run('catDetails', { catId: 'murka' }, context),
    )

    expect(parsed).toMatchObject({ id: 'murka', status: 'archived', archivedAt: 4 })
    expect(parsed.stools).toEqual([])
    expect(parsed.stoolToday).toBeNull()
  })

  it('rejects `days` outside 1..365', () => {
    for (const days of [0, 366, 1.5]) {
      expect(
        catsActionSchemas.catDetails.payload.safeParse({ catId: OFELIA_ID, days }).success,
      ).toBe(false)
    }
  })

  it('answers unknown_cat 404 for an unregistered id', async () => {
    const { context } = makeQueryContext(SEED)

    const result = await run('catDetails', { catId: 'ghost' }, context)

    expect(result).toBeInstanceOf(PublicWidgetError)
    expect(result).toMatchObject({ code: 'unknown_cat', status: 404 })
  })
})

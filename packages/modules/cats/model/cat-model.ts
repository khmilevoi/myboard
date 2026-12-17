import { action, atom, computed, wrap } from '@reatom/core'
import type { Computed } from '@reatom/core'
import { fileUrl, type FileRef } from '@shared/files/contract'
import { StorageError, withStorageKeyReadonly } from 'widget-runtime'
import type { ModuleApiError } from 'widget-runtime'
import { makeClock } from 'widget-sdk/reatom/make-clock'

import {
  CatProfileSchema,
  GoalEntriesSchema,
  WeighingsSchema,
  goalOn,
  latestWeighing,
  type CatProfile,
  type CatProfileFields,
  type GoalEntry,
  type LitterChoice,
  type Weighing,
} from '../domain/cat'
import {
  catAvatarSlotKey,
  catGoalKey,
  catProfileKey,
  catStoolKey,
  catWeightKey,
} from '../domain/keys'
import { DUTY_TIME_ZONE, plainDateIn } from '../domain/roster'
import {
  STOOL_WEEK_DAYS,
  StoolEventsSchema,
  activeStools,
  stoolAlerts,
  stoolDays,
  stoolSummary,
  todayLatestStool,
  type StoolAlert,
  type StoolDay,
  type StoolEntry,
  type StoolSummary,
} from '../domain/stool'
import type { CatsModuleContext } from './litter-model'

/** A raw key value before the key has answered: distinct from an absent key (null). */
export const KEY_LOADING = Symbol('cats.keyLoading')
export type Loadable<T> = typeof KEY_LOADING | T

/** What `logStool` sends: the instant the user picked (epoch ms) and the scored stool. */
export type StoolInput = { at: number; score: number; blood: boolean; mucus: boolean }

/** One cat: its profile, weighings, daily goal and stool log, and the actions that write them. */
export type CatModel = {
  /** null while loading, and when the profile key is absent or does not parse. */
  profile: Computed<CatProfile | null>
  /** null while loading; an absent or unparseable key is an empty list. */
  weighings: Computed<Weighing[] | null>
  latestWeighing: Computed<Weighing | null>
  /** null while loading; an absent or unparseable key is an empty list. */
  goals: Computed<GoalEntry[] | null>
  /** The active stool entries (removals applied), newest first; null while loading. */
  stools: Computed<StoolEntry[] | null>
  latestStool: Computed<StoolEntry | null>
  /**
   * The newest active entry logged today in the duty time zone by server time
   * (`todayLatestStool`); null without one, while loading or before the clock syncs.
   */
  todayStool: Computed<StoolEntry | null>
  /**
   * Server time, ticking at least hourly while something reads it (`makeClock`), so "no stool for
   * 48 h" and the day windows move on while a card stays open. null before the clock syncs.
   */
  nowMs: Computed<number | null>
  /** The server time right now, read once (not reactive): a form's "now" when it opens. */
  readNowMs(): number | null
  /** `stoolDays` of the `STOOL_WEEK_DAYS` days ending today; null while loading or unsynced. */
  stoolWeek: Computed<StoolDay[] | null>
  /** `stoolSummary` of the 14 days ending today; null while loading or unsynced. */
  stoolSummary: Computed<StoolSummary | null>
  /** `stoolAlerts` now; empty while loading or unsynced. */
  stoolAlerts: Computed<StoolAlert[]>
  /**
   * A failed first read of the weighings, the goals or the stool log: they would otherwise stay
   * null (loading) for good, since the subscription reads once and then only waits for a live
   * change. null once all have answered. A failed profile read is not here: the profile then reads
   * as absent.
   */
  loadError: Computed<StorageError | null>
  /** Reads every key whose first read failed again; each answer settles only its own key. */
  retry(): Promise<void>
  /** `goalOn` at the server-time today; null while loading or before the clock syncs. */
  goalToday: Computed<number | null>
  /**
   * The avatar's URL: the file slot's `FileRef` is its only source of truth, so `profile.avatar`
   * is never read or written. null while the slot is empty or loading.
   */
  avatarUrl: Computed<string | null>
  /** Uploads a ready (already cropped) image into the slot, replacing the old blob. */
  uploadAvatar(image: Blob): Promise<StorageError | FileRef>
  removeAvatar(): Promise<StorageError | void>
  saveProfile(profile: CatProfileFields, litter: LitterChoice): Promise<ModuleApiError | void>
  weigh(kg: number, at: Temporal.PlainDate): Promise<ModuleApiError | void>
  setGoal(kcal: number, since: Temporal.PlainDate): Promise<ModuleApiError | void>
  logStool(input: StoolInput): Promise<ModuleApiError | void>
  /** Only the entry's author may remove it; the server answers anyone else with a 403. */
  removeStool(entryId: string): Promise<ModuleApiError | void>
}

/** What `CatsModel` needs beyond the public surface: loading told apart from an absent profile. */
export type CatModelInternals = {
  model: CatModel
  /** `KEY_LOADING` until the profile key answers, then the parsed profile or null. */
  profileState: Computed<Loadable<CatProfile | null>>
}

/**
 * The model of one cat. Build it through `CatsModel.cat(id)`, which memoizes it. Every key is read
 * raw and parsed here, never through the subscription's schema: the keys are writable through the
 * generic storage endpoint, and a value that fails a schema there would become a subscription
 * error that pins the computeds at null instead of reading as absent.
 */
export function makeCatModel(context: CatsModuleContext, catId: string): CatModelInternals {
  const { storage, timer, api, files } = context
  const server = storage.shared.server
  const name = (suffix: string) => `cats.cat.${catId}.${suffix}`

  const rawKey = (key: string, suffix: string) =>
    atom<unknown>(KEY_LOADING, name(suffix)).extend(
      withStorageKeyReadonly({ api: server, key, fallback: null }),
    )
  const rawProfile = rawKey(catProfileKey(catId), 'rawProfile')
  const rawWeighings = rawKey(catWeightKey(catId), 'rawWeighings')
  const rawGoals = rawKey(catGoalKey(catId), 'rawGoals')
  const rawStools = rawKey(catStoolKey(catId), 'rawStools')

  const avatarSlot = files('shared', catAvatarSlotKey(catId))
  const avatarUrl = computed(() => {
    const ref = avatarSlot.ref()
    return ref === null ? null : fileUrl(ref.blobId)
  }, name('avatarUrl'))

  const profileState = computed<Loadable<CatProfile | null>>(() => {
    const raw = rawProfile()
    // A failed read never sets the atom, so it must not read as loading forever: that would hold
    // `cats()`, and with it every cat and litter card, on a skeleton. It reads as absent instead,
    // so the cat is left out, as a profile that does not parse is.
    if (raw === KEY_LOADING) return rawProfile.error() === null ? KEY_LOADING : null
    const parsed = CatProfileSchema.safeParse(raw)
    return parsed.success ? parsed.data : null
  }, name('profileState'))

  const profile = computed(() => {
    const state = profileState()
    return state === KEY_LOADING ? null : state
  }, name('profile'))

  const weighings = computed<Weighing[] | null>(() => {
    const raw = rawWeighings()
    if (raw === KEY_LOADING) return null
    const parsed = WeighingsSchema.safeParse(raw ?? [])
    return parsed.success ? parsed.data : []
  }, name('weighings'))

  const latest = computed(() => {
    const current = weighings()
    return current === null ? null : latestWeighing(current)
  }, name('latestWeighing'))

  const goals = computed<GoalEntry[] | null>(() => {
    const raw = rawGoals()
    if (raw === KEY_LOADING) return null
    const parsed = GoalEntriesSchema.safeParse(raw ?? [])
    return parsed.success ? parsed.data : []
  }, name('goals'))

  const stools = computed<StoolEntry[] | null>(() => {
    const raw = rawStools()
    if (raw === KEY_LOADING) return null
    const parsed = StoolEventsSchema.safeParse(raw ?? [])
    return parsed.success ? activeStools(parsed.data) : []
  }, name('stools'))

  const latestStool = computed(() => stools()?.[0] ?? null, name('latestStool'))

  const clock = makeClock(() => Date.now(), name('clock'))
  const nowMs = computed(() => {
    // The tick only invalidates; the time itself is the server's (the offset atom is read here too,
    // so the first sync recomputes as well).
    clock()
    return timer.nowMs()
  }, name('nowMs'))

  const stoolToday = computed(() => {
    const now = nowMs()
    return now === null ? null : plainDateIn(DUTY_TIME_ZONE, now)
  }, name('stoolToday'))

  const todayStool = computed(() => {
    const entries = stools()
    const today = stoolToday()
    if (entries === null || today === null) return null
    return todayLatestStool(entries, today, DUTY_TIME_ZONE)
  }, name('todayStool'))

  const stoolWeek = computed(() => {
    const entries = stools()
    const today = stoolToday()
    if (entries === null || today === null) return null
    return stoolDays(entries, today, STOOL_WEEK_DAYS, DUTY_TIME_ZONE)
  }, name('stoolWeek'))

  const summary = computed(() => {
    const entries = stools()
    const today = stoolToday()
    if (entries === null || today === null) return null
    return stoolSummary(entries, today, DUTY_TIME_ZONE)
  }, name('stoolSummary'))

  const alerts = computed(() => {
    const entries = stools()
    const now = nowMs()
    if (entries === null || now === null) return []
    return stoolAlerts(entries, now, DUTY_TIME_ZONE)
  }, name('stoolAlerts'))

  const loadError = computed(() => {
    const failed = (raw: typeof rawWeighings) => (raw() === KEY_LOADING ? raw.error() : null)
    return failed(rawWeighings) ?? failed(rawGoals) ?? failed(rawStools)
  }, name('loadError'))

  // Re-runs the one-shot read `withStorageKeyReadonly` made at connect time, for each key whose
  // read failed, with the same `get` the subscription is built on.
  const retry = action(async () => {
    const failed = [
      { raw: rawProfile, key: catProfileKey(catId) },
      { raw: rawWeighings, key: catWeightKey(catId) },
      { raw: rawGoals, key: catGoalKey(catId) },
      { raw: rawStools, key: catStoolKey(catId) },
    ].filter(({ raw }) => raw() === KEY_LOADING && raw.error() !== null)
    const answers = await wrap(Promise.all(failed.map(({ key }) => server.get(key))))
    failed.forEach(({ raw }, index) => {
      const answer = answers[index]
      // Read without a schema, so the value is `unknown`; the only Error `get` returns is a
      // StorageError.
      if (answer instanceof StorageError) {
        raw.error.set(answer)
        return
      }
      raw.error.set(null)
      // A live change may have answered while the read was in flight; it is newer.
      if (raw() === KEY_LOADING) raw.set(answer ?? null)
    })
  }, name('retry'))

  const goalToday = computed(() => {
    const today = timer.today(DUTY_TIME_ZONE)
    const current = goals()
    if (today === null || current === null) return null
    return goalOn(current, today)
  }, name('goalToday'))

  // Pure intent, like the litter's day actions: the server checks the cat exists and stamps the
  // weighing's author. Failures are returned as values; nothing after the await touches an atom.
  const saveProfile = action(
    async (fields: CatProfileFields, litter: LitterChoice): Promise<ModuleApiError | void> => {
      const result = await wrap(api.invoke('saveProfile', { catId, profile: fields, litter }))
      if (result instanceof Error) return result
    },
    name('saveProfile'),
  )

  const weigh = action(
    async (kg: number, at: Temporal.PlainDate): Promise<ModuleApiError | void> => {
      const result = await wrap(api.invoke('weigh', { catId, kg, at: at.toString() }))
      if (result instanceof Error) return result
    },
    name('weigh'),
  )

  const setGoal = action(
    async (kcal: number, since: Temporal.PlainDate): Promise<ModuleApiError | void> => {
      const result = await wrap(api.invoke('setGoal', { catId, kcal, since: since.toString() }))
      if (result instanceof Error) return result
    },
    name('setGoal'),
  )

  const logStool = action(async (input: StoolInput): Promise<ModuleApiError | void> => {
    const result = await wrap(api.invoke('logStool', { catId, ...input }))
    if (result instanceof Error) return result
  }, name('logStool'))

  const removeStool = action(async (entryId: string): Promise<ModuleApiError | void> => {
    const result = await wrap(api.invoke('removeStool', { catId, entryId }))
    if (result instanceof Error) return result
  }, name('removeStool'))

  return {
    model: {
      profile,
      weighings,
      latestWeighing: latest,
      goals,
      stools,
      latestStool,
      todayStool,
      nowMs,
      readNowMs: () => timer.nowMs(),
      stoolWeek,
      stoolSummary: summary,
      stoolAlerts: alerts,
      loadError,
      retry,
      goalToday,
      avatarUrl,
      uploadAvatar: avatarSlot.upload,
      removeAvatar: avatarSlot.remove,
      saveProfile,
      weigh,
      setGoal,
      logStool,
      removeStool,
    },
    profileState,
  }
}

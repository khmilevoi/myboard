import { action, atom, computed, withAsync, wrap } from '@reatom/core'
import type { Action, Atom, Computed } from '@reatom/core'
import { catsModule, type CatsModel } from 'module-cats'
import { makeCatChoice, type CatCardChoice } from 'module-cats/card-choice'
import { resolveEntryAuthor, type EntryAuthor } from 'module-cats/domain/author'
import { DUTY_TIME_ZONE } from 'module-cats/domain/roster'
import {
  STOOL_SUMMARY_DAYS,
  stoolDay,
  stoolStatus,
  stoolsWithin,
  type StoolAlert,
  type StoolEntry,
  type StoolStatus,
} from 'module-cats/domain/stool'
import { makeStoolForm, type StoolForm } from 'module-cats/stool-form'
import {
  formatStoolAverage,
  formatStoolDayHeading,
  formatStoolShare,
  formatStoolTime,
  formatStoolWhen,
  stoolAlertText,
  stoolPillText,
  stoolScaleItem,
  weekdayShort,
} from 'module-cats/stool-format'
import type { ModuleApiError, StorageApi, WidgetIdentity, WidgetModules } from 'widget-runtime'
import { makeWidgetInstanceStore } from 'widget-sdk'
import { reatomModule, type ReatomModule } from 'widget-sdk/modules/reatom-module'

/** What the card shows: the chosen cat's stool log, or why it cannot yet. */
export type StoolCardStatus = 'loading' | 'error' | 'noCat' | 'ready'

/** One entry as every tier draws it. */
export type StoolEntryView = {
  id: string
  score: number
  label: string
  /** The pill's word: "кровь", "слизь" or the score's label. */
  pill: string
  status: StoolStatus
  blood: boolean
  mucus: boolean
  /** "сегодня 08:40". */
  when: string
  /** "08:40". */
  time: string
  author: EntryAuthor
  /** The viewer wrote it, so the viewer may remove it. */
  own: boolean
}

export type StoolWeekDayView = {
  date: string
  /** "ПН". */
  weekday: string
  today: boolean
  /** The day's worst score; null on an empty day. */
  worst: number | null
  /** The worst score's status, blood and mucus included; null on an empty day. */
  status: StoolStatus | null
  count: number
  blood: boolean
}

export type StoolAlertView = { key: string; level: StoolAlert['level']; text: string }

export type StoolSummaryView = {
  /** "2,9"; "—" without entries. */
  average: string
  /** "82%"; "—" without entries. */
  normalShare: string
  bloodDays: number
}

export type StoolChartPoint = {
  id: string
  /** 0 (the first day of the window, 00:00) to 1 (the end of today). */
  x: number
  score: number
  blood: boolean
}

export type StoolHistoryDay = { date: string; heading: string; entries: StoolEntryView[] }

export type StoolCardView = {
  /** The cat's name; null while loading. */
  name: Computed<string | null>
  latest: Computed<StoolEntryView | null>
  /** Seven days ending today, oldest first; null while loading or before the clock syncs. */
  week: Computed<StoolWeekDayView[] | null>
  alerts: Computed<StoolAlertView[]>
  summary: Computed<StoolSummaryView | null>
  chart: Computed<StoolChartPoint[]>
  /** The entries of the last `STOOL_SUMMARY_DAYS` days, by day, newest first. */
  history: Computed<StoolHistoryDay[]>
}

export type StoolCard = {
  handle: ReatomModule<CatsModel>
  choice: CatCardChoice
  status: Computed<StoolCardStatus>
  retry: Action<[], Promise<void>>
  form: StoolForm
  /** The entry whose removal waits for "Удалить" a second time. */
  confirmRemove: Atom<string | null>
  removeFailed: Atom<boolean>
  /** Removes one of the viewer's own entries; `ready()` is false while it runs. */
  remove: ReturnType<typeof makeRemove>
  view: StoolCardView
}

function makeRemove(
  choice: CatCardChoice,
  confirmRemove: Atom<string | null>,
  removeFailed: Atom<boolean>,
  name: string,
) {
  return action(async (entryId: string): Promise<ModuleApiError | void> => {
    const cat = choice.cat()
    if (cat === null) return
    removeFailed.set(false)
    const result = await wrap(cat.removeStool(entryId))
    if (result instanceof Error) {
      removeFailed.set(true)
      return result
    }
    confirmRemove.set(null)
  }, `${name}.remove`).extend(withAsync())
}

export type MakeStoolCardInput = {
  modules: WidgetModules
  /** The widget's instance storage, server side: the card's choice of cat. */
  storage: StorageApi
  /** Resolves an entry's author and tells the viewer's own entries apart. */
  identity: WidgetIdentity
  name?: string
}

/** The model of one "Стул" card: the chosen cat's stool log, its views and the sheet's form. */
export function makeStoolCard({
  modules,
  storage,
  identity,
  name = 'stoolCard',
}: MakeStoolCardInput): StoolCard {
  const handle = reatomModule({ modules, module: catsModule, name: `${name}.module` })
  const choice = makeCatChoice({ model: handle.model, storage, name: `${name}.choice` })
  const form = makeStoolForm(choice.cat, `${name}.form`)
  const confirmRemove = atom<string | null>(null, `${name}.confirmRemove`)
  const removeFailed = atom(false, `${name}.removeFailed`)

  const status = computed((): StoolCardStatus => {
    if (handle.model() === null) return handle.error() === null ? 'loading' : 'error'
    const options = choice.options()
    if (options === null) return 'loading'
    if (options.length === 0) return 'noCat'
    const cat = choice.cat()
    if (cat !== null && cat.loadError() !== null) return 'error'
    if (cat === null || cat.profile() === null || cat.stools() === null) return 'loading'
    return 'ready'
  }, `${name}.status`)

  const retry = action(async () => {
    if (handle.model() === null) return handle.retry()
    const cat = choice.cat()
    if (cat !== null) await wrap(cat.retry())
  }, `${name}.retry`)

  const nowMs = computed(() => choice.cat()?.nowMs() ?? null, `${name}.nowMs`)

  const toView = (entry: StoolEntry, now: number): StoolEntryView => ({
    id: entry.id,
    score: entry.score,
    label: stoolScaleItem(entry.score).label,
    pill: stoolPillText(entry),
    status: stoolStatus(entry),
    blood: entry.blood,
    mucus: entry.mucus,
    when: formatStoolWhen(entry.at, now),
    time: formatStoolTime(entry.at),
    author: resolveEntryAuthor(entry.createdBy, undefined, identity.members()),
    own:
      entry.createdBy !== null &&
      entry.createdBy !== undefined &&
      entry.createdBy.accountId === identity.viewer()?.accountId,
  })

  const catName = computed(() => choice.cat()?.profile()?.name ?? null, `${name}.name`)

  const latest = computed(() => {
    const entry = choice.cat()?.latestStool() ?? null
    const now = nowMs()
    return entry === null || now === null ? null : toView(entry, now)
  }, `${name}.latest`)

  const week = computed((): StoolWeekDayView[] | null => {
    const days = choice.cat()?.stoolWeek() ?? null
    if (days === null) return null
    const last = days.at(-1)?.date
    return days.map((day) => ({
      date: day.date,
      weekday: weekdayShort(Temporal.PlainDate.from(day.date)).toUpperCase(),
      today: day.date === last,
      worst: day.worst,
      status:
        day.worst === null
          ? null
          : stoolStatus({ score: day.worst, blood: day.blood, mucus: day.mucus }),
      count: day.count,
      blood: day.blood,
    }))
  }, `${name}.week`)

  const alerts = computed((): StoolAlertView[] => {
    const now = nowMs()
    if (now === null) return []
    return (choice.cat()?.stoolAlerts() ?? []).map((alert) => ({
      key: alert.kind,
      level: alert.level,
      text: stoolAlertText(alert, now),
    }))
  }, `${name}.alerts`)

  const summary = computed((): StoolSummaryView | null => {
    const value = choice.cat()?.stoolSummary() ?? null
    if (value === null) return null
    return {
      average: value.average === null ? '—' : formatStoolAverage(value.average),
      normalShare: value.normalShare === null ? '—' : formatStoolShare(value.normalShare),
      bloodDays: value.bloodDays,
    }
  }, `${name}.summary`)

  /** The window's entries, newest first, and its bounds; null while loading or unsynced. */
  const windowEntries = computed(() => {
    const entries = choice.cat()?.stools() ?? null
    const now = nowMs()
    if (entries === null || now === null) return null
    const today = stoolDay(now, DUTY_TIME_ZONE)
    return {
      today,
      entries: stoolsWithin(entries, today, STOOL_SUMMARY_DAYS, DUTY_TIME_ZONE),
      start: today.subtract({ days: STOOL_SUMMARY_DAYS - 1 }).toZonedDateTime(DUTY_TIME_ZONE)
        .epochMilliseconds,
      end: today.add({ days: 1 }).toZonedDateTime(DUTY_TIME_ZONE).epochMilliseconds,
    }
  }, `${name}.window`)

  const chart = computed((): StoolChartPoint[] => {
    const window = windowEntries()
    if (window === null) return []
    const span = window.end - window.start
    return window.entries
      .map((entry) => ({
        id: entry.id,
        x: Math.min(1, Math.max(0, (entry.at - window.start) / span)),
        score: entry.score,
        blood: entry.blood,
      }))
      .toReversed()
  }, `${name}.chart`)

  const history = computed((): StoolHistoryDay[] => {
    const window = windowEntries()
    const now = nowMs()
    if (window === null || now === null) return []
    const days: StoolHistoryDay[] = []
    for (const entry of window.entries) {
      const day = stoolDay(entry.at, DUTY_TIME_ZONE)
      const date = day.toString()
      let group = days.at(-1)
      if (group?.date !== date) {
        group = { date, heading: formatStoolDayHeading(day, window.today), entries: [] }
        days.push(group)
      }
      group.entries.push(toView(entry, now))
    }
    return days
  }, `${name}.history`)

  const remove = makeRemove(choice, confirmRemove, removeFailed, name)

  return {
    handle,
    choice,
    status,
    retry,
    form,
    confirmRemove,
    removeFailed,
    remove,
    view: { name: catName, latest, week, alerts, summary, chart, history },
  }
}

/** One card per placed "Стул" widget, shared by its board tile and its fullscreen mount. */
export const stoolCardStore = makeWidgetInstanceStore<StoolCard>({ name: 'stoolCard' })

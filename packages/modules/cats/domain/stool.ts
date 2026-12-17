import { z } from 'zod'

import { CreatedBySchema } from './ledger'
import { tolerantArraySchema } from './registry'

/**
 * A cat's stool log, appended under `catStoolKey`: Nestlé Purina's Fecal Scoring Chart, 1 (hard,
 * dry pellets) to 7 (a watery puddle), 2 being ideal, with separate yes/no flags for blood and
 * mucus. The log is append-only: a removal is an event of its own naming the logged entry, and
 * `activeStools` folds it away.
 */
export const StoolScoreSchema = z.number().int().min(1).max(7)

/** The ideal score. */
export const IDEAL_STOOL_SCORE = 2

/** How far ahead of the server clock a logged instant may be: clock skew, not a future time. */
export const STOOL_CLOCK_SKEW_MS = 5 * 60_000

/** One logged stool. `at` is the instant the user chose (epoch ms), `ts` the server's write time. */
export const StoolEntrySchema = z.object({
  id: z.string(),
  ts: z.number(),
  op: z.literal('log'),
  at: z.number().int().nonnegative(),
  score: StoolScoreSchema,
  blood: z.boolean(),
  mucus: z.boolean(),
  createdBy: CreatedBySchema.nullish(),
})
export type StoolEntry = z.infer<typeof StoolEntrySchema>

/** Removes the logged entry `entryId`; it counts only when its author is that entry's author. */
export const StoolRemovalSchema = z.object({
  id: z.string(),
  ts: z.number(),
  op: z.literal('remove'),
  entryId: z.string(),
  createdBy: CreatedBySchema.nullish(),
})
export type StoolRemoval = z.infer<typeof StoolRemovalSchema>

export const StoolEventSchema = z.discriminatedUnion('op', [StoolEntrySchema, StoolRemovalSchema])
export type StoolEvent = z.infer<typeof StoolEventSchema>
export type StoolEventDraft = Omit<StoolEntry, 'id' | 'ts'> | Omit<StoolRemoval, 'id' | 'ts'>

export const StoolEventsSchema = tolerantArraySchema(StoolEventSchema, 'stool event')

/** Newest first: by `at`, then by write time. */
function newestFirst(a: StoolEntry, b: StoolEntry): number {
  return a.at === b.at ? b.ts - a.ts : b.at - a.at
}

/**
 * The logged entries no valid removal names, newest first. A removal is valid only when it and
 * the entry carry the same account: the server checks that before appending, and the fold checks
 * it again, since the key is also writable through the generic storage route.
 */
export function activeStools(events: readonly StoolEvent[]): StoolEntry[] {
  const entries = events.filter((event): event is StoolEntry => event.op === 'log')
  const authors = new Map(entries.map((entry) => [entry.id, entry.createdBy?.accountId]))
  const removed = new Set(
    events.flatMap((event) => {
      if (event.op !== 'remove') return []
      const author = authors.get(event.entryId)
      if (author === undefined || author !== event.createdBy?.accountId) return []
      return [event.entryId]
    }),
  )
  return entries.filter((entry) => !removed.has(entry.id)).toSorted(newestFirst)
}

/**
 * - `ok` — 2 or 3;
 * - `watch` — 1 or 4, or any score with mucus;
 * - `loose` — 5 to 7 (diarrhoea);
 * - `blood` — blood, whatever the score.
 */
export type StoolStatus = 'ok' | 'watch' | 'loose' | 'blood'

export function stoolScoreStatus(score: number): Exclude<StoolStatus, 'blood'> {
  if (score >= 5) return 'loose'
  if (score === 2 || score === 3) return 'ok'
  return 'watch'
}

export function stoolStatus(entry: Pick<StoolEntry, 'score' | 'blood' | 'mucus'>): StoolStatus {
  if (entry.blood) return 'blood'
  const status = stoolScoreStatus(entry.score)
  return status === 'ok' && entry.mucus ? 'watch' : status
}

/** The worst of `scores`: the furthest from the ideal 2, a tie going to the higher (looser) one. */
export function worstStoolScore(scores: readonly number[]): number | null {
  return scores.reduce<number | null>((worst, score) => {
    if (worst === null) return score
    const distance = Math.abs(score - IDEAL_STOOL_SCORE)
    const worstDistance = Math.abs(worst - IDEAL_STOOL_SCORE)
    if (distance !== worstDistance) return distance > worstDistance ? score : worst
    return Math.max(score, worst)
  }, null)
}

/** The calendar day of an instant in `timeZone`. */
export function stoolDay(at: number, timeZone: string): Temporal.PlainDate {
  return Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(timeZone).toPlainDate()
}

/** The newest of `entries` (greatest `at`, a tie going to the later write `ts`); null for none. */
export function newestStool(entries: readonly StoolEntry[]): StoolEntry | null {
  return entries.reduce<StoolEntry | null>(
    (latest, entry) => (latest === null || newestFirst(entry, latest) < 0 ? entry : latest),
    null,
  )
}

/**
 * The newest of `entries` logged on `today` in `timeZone` (`newestStool`); null when none falls on
 * that day. `entries` need not be sorted.
 */
export function todayLatestStool(
  entries: readonly StoolEntry[],
  today: Temporal.PlainDate,
  timeZone: string,
): StoolEntry | null {
  return newestStool(entries.filter((entry) => stoolDay(entry.at, timeZone).equals(today)))
}

export type StoolDay = {
  /** ISO calendar date. */
  date: string
  /** `worstStoolScore` of the day; null without entries. */
  worst: number | null
  count: number
  blood: boolean
  mucus: boolean
}

/** One row per calendar day of the `days` days ending `today`, oldest first. */
export function stoolDays(
  entries: readonly StoolEntry[],
  today: Temporal.PlainDate,
  days: number,
  timeZone: string,
): StoolDay[] {
  const byDay = new Map<string, StoolEntry[]>()
  for (const entry of entries) {
    const date = stoolDay(entry.at, timeZone).toString()
    byDay.set(date, [...(byDay.get(date) ?? []), entry])
  }
  return Array.from({ length: days }, (_, index) => {
    const date = today.subtract({ days: days - 1 - index }).toString()
    const dayEntries = byDay.get(date) ?? []
    return {
      date,
      worst: worstStoolScore(dayEntries.map((entry) => entry.score)),
      count: dayEntries.length,
      blood: dayEntries.some((entry) => entry.blood),
      mucus: dayEntries.some((entry) => entry.mucus),
    }
  })
}

/** The days the week strip shows, today included. */
export const STOOL_WEEK_DAYS = 7
/** The days the summary and the chart cover, today included. */
export const STOOL_SUMMARY_DAYS = 14

/** The entries of the `days` calendar days ending `today`, newest first. */
export function stoolsWithin(
  entries: readonly StoolEntry[],
  today: Temporal.PlainDate,
  days: number,
  timeZone: string,
): StoolEntry[] {
  const from = today.subtract({ days: days - 1 })
  return entries.filter((entry) => {
    const day = stoolDay(entry.at, timeZone)
    return Temporal.PlainDate.compare(day, from) >= 0 && Temporal.PlainDate.compare(day, today) <= 0
  })
}

export type StoolSummary = {
  count: number
  /** Mean score; null without entries. */
  average: number | null
  /** Share (0–1) of entries scored 2 or 3; null without entries. */
  normalShare: number | null
  /** Calendar days with at least one bloody entry. */
  bloodDays: number
}

/** The summary of the `STOOL_SUMMARY_DAYS` calendar days ending `today`. */
export function stoolSummary(
  entries: readonly StoolEntry[],
  today: Temporal.PlainDate,
  timeZone: string,
): StoolSummary {
  const within = stoolsWithin(entries, today, STOOL_SUMMARY_DAYS, timeZone)
  const count = within.length
  if (count === 0) return { count, average: null, normalShare: null, bloodDays: 0 }
  const total = within.reduce((sum, entry) => sum + entry.score, 0)
  const normal = within.filter((entry) => stoolScoreStatus(entry.score) === 'ok').length
  const bloodDays = new Set(
    within.filter((entry) => entry.blood).map((entry) => stoolDay(entry.at, timeZone).toString()),
  ).size
  return { count, average: total / count, normalShare: normal / count, bloodDays }
}

/** Hours since the latest entry after which the card says there has been no stool. */
export const NO_STOOL_HOURS = 48
/** Consecutive loose entries (5–7) that call for a vet. */
export const LOOSE_STREAK = 3

const HOUR_MS = 3_600_000

/**
 * What the card warns about, most urgent first. `alarm` is red, `warn` the softer note.
 * - `blood` — a bloody entry in the last `STOOL_WEEK_DAYS` calendar days (`at` is the latest one);
 * - `looseStreak` — the latest `LOOSE_STREAK` entries all scored 5–7;
 * - `mucus` — mucus in the last `STOOL_WEEK_DAYS` calendar days (`at` is the latest one);
 * - `noStool` — more than `NO_STOOL_HOURS` since the latest entry (`at`); never without one.
 */
export type StoolAlert =
  | { kind: 'blood'; level: 'alarm'; at: number }
  | { kind: 'looseStreak'; level: 'alarm' }
  | { kind: 'mucus'; level: 'warn'; at: number }
  | { kind: 'noStool'; level: 'warn'; at: number; hours: number }

/** `entries` newest first, as `activeStools` returns them. */
export function stoolAlerts(
  entries: readonly StoolEntry[],
  nowMs: number,
  timeZone: string,
): StoolAlert[] {
  const today = stoolDay(nowMs, timeZone)
  const week = stoolsWithin(entries, today, STOOL_WEEK_DAYS, timeZone)
  const alerts: StoolAlert[] = []

  const blood = week.find((entry) => entry.blood)
  if (blood) alerts.push({ kind: 'blood', level: 'alarm', at: blood.at })

  const latest = entries.slice(0, LOOSE_STREAK)
  if (
    latest.length === LOOSE_STREAK &&
    latest.every((entry) => stoolScoreStatus(entry.score) === 'loose')
  ) {
    alerts.push({ kind: 'looseStreak', level: 'alarm' })
  }

  const mucus = week.find((entry) => entry.mucus)
  if (mucus) alerts.push({ kind: 'mucus', level: 'warn', at: mucus.at })

  const newest = entries[0]
  if (newest && nowMs - newest.at > NO_STOOL_HOURS * HOUR_MS) {
    const hours = Math.floor((nowMs - newest.at) / HOUR_MS)
    alerts.push({ kind: 'noStool', level: 'warn', at: newest.at, hours })
  }

  return alerts
}

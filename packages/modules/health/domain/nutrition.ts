import { z } from 'zod'

/**
 * The owner's week of nutrition, as the v1 import file carries it and as it is stored under the
 * account key `nutrition-v1` (see keys.ts). The shape is a contract with whatever produces the file:
 * unknown fields are rejected, not dropped, so a producer drifting from v1 fails loudly.
 */

export const NUTRITION_TIME_ZONE = 'Europe/Warsaw'
export const NUTRITION_WORKOUT_GOAL = 4
export const NUTRITION_DAYS = 7

/** Generous ceilings that still reject a typo or a unit mix-up (kJ for kcal). */
const MAX_DAY_KCAL = 20_000
const MAX_TARGET_KCAL = NUTRITION_DAYS * MAX_DAY_KCAL
const MAX_WORKOUTS = 50

/** The largest import file the card reads; a v1 week is well under 2 KB. */
export const MAX_NUTRITION_FILE_BYTES = 64 * 1024

/** Days an import may be ahead of the server clock (time-zone and clock slack). */
const FUTURE_SLACK_MS = 86_400_000

const DAY_MS = 86_400_000

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function dateMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`)
}

function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false
  const ms = dateMs(value)
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(value)
}

/** `date` plus `days` calendar days, as YYYY-MM-DD. */
export function addDays(date: string, days: number): string {
  return new Date(dateMs(date) + days * DAY_MS).toISOString().slice(0, 10)
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(date: string): number {
  return (new Date(dateMs(date)).getUTCDay() + 6) % 7
}

const CalendarDateSchema = z.string().refine(isCalendarDate, 'must be a YYYY-MM-DD calendar date')

const KcalSchema = z.number().finite().nonnegative().max(MAX_DAY_KCAL)

export const NutritionDaySchema = z.strictObject({
  date: CalendarDateSchema,
  kcal: KcalSchema.nullable(),
  estimated: z.boolean(),
  complete: z.boolean(),
  expenditureKcal: KcalSchema.nullable(),
})

export const NutritionWeekSchema = z
  .strictObject({
    version: z.literal(1),
    updatedAt: z.iso.datetime({ offset: true }),
    weekStart: CalendarDateSchema.refine(
      (date) => !isCalendarDate(date) || weekdayIndex(date) === 0,
      'weekStart must be a Monday',
    ),
    targetKcal: z.number().finite().positive().max(MAX_TARGET_KCAL).nullable(),
    days: z.array(NutritionDaySchema).length(NUTRITION_DAYS),
    workouts: z.number().int().nonnegative().max(MAX_WORKOUTS).nullable(),
    workoutGoal: z.literal(NUTRITION_WORKOUT_GOAL),
  })
  .superRefine((week, ctx) => {
    if (!isCalendarDate(week.weekStart)) return
    week.days.forEach((day, index) => {
      const expected = addDays(week.weekStart, index)
      if (day.date !== expected) {
        ctx.addIssue({
          code: 'custom',
          path: ['days', index, 'date'],
          message: `days must run Monday to Sunday in order: expected ${expected}`,
        })
      }
    })
  })

export type NutritionDay = z.infer<typeof NutritionDaySchema>
export type NutritionWeek = z.infer<typeof NutritionWeekSchema>

export class NutritionImportError extends Error {
  readonly reason: 'too-large' | 'not-json' | 'invalid'
  constructor(reason: NutritionImportError['reason'], message: string) {
    super(message)
    this.name = 'NutritionImportError'
    this.reason = reason
  }
}

/** Parses the text of an import file. Shape errors name the first offending field. */
export function parseNutritionFile(text: string): NutritionImportError | NutritionWeek {
  if (new TextEncoder().encode(text).length > MAX_NUTRITION_FILE_BYTES) {
    return new NutritionImportError('too-large', 'Файл слишком большой для недели питания')
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return new NutritionImportError('not-json', 'Файл не является JSON')
  }
  const parsed = NutritionWeekSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue?.path.length ? issue.path.join('.') : 'файл'
    return new NutritionImportError('invalid', `Не подходит под формат v1: ${where}`)
  }
  return parsed.data
}

export type NutritionImportDecision =
  | { accept: true }
  | { accept: false; reason: 'older' | 'future' }

/**
 * Whether an import may replace what is stored. Newer weeks always win; within one week the newer
 * `updatedAt` wins, and an equal one is accepted so a retried upload is idempotent. A file stamped
 * well ahead of the server clock is refused, so it cannot pin the card forever.
 */
export function decideNutritionImport(
  incoming: NutritionWeek,
  stored: NutritionWeek | null,
  now: number,
): NutritionImportDecision {
  if (Date.parse(incoming.updatedAt) > now + FUTURE_SLACK_MS) {
    return { accept: false, reason: 'future' }
  }
  if (dateMs(incoming.weekStart) > dateMs(mondayOf(now)) + 7 * DAY_MS) {
    return { accept: false, reason: 'future' }
  }
  if (stored === null) return { accept: true }
  if (incoming.weekStart !== stored.weekStart) {
    return incoming.weekStart > stored.weekStart
      ? { accept: true }
      : { accept: false, reason: 'older' }
  }
  return Date.parse(incoming.updatedAt) >= Date.parse(stored.updatedAt)
    ? { accept: true }
    : { accept: false, reason: 'older' }
}

const warsawDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: NUTRITION_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** The Europe/Warsaw calendar date of an instant, as YYYY-MM-DD. */
export function localDate(at: number): string {
  return warsawDate.format(at)
}

/** The Monday of the Europe/Warsaw week containing `at`. */
export function mondayOf(at: number): string {
  const today = localDate(at)
  return addDays(today, -weekdayIndex(today))
}

/** A day older than this many ms since `updatedAt` makes the card say its numbers are old. */
export const NUTRITION_STALE_MS = 86_400_000

/**
 * - `logged`: food recorded.
 * - `missing`: a day that has started with nothing recorded — a gap, never a zero.
 * - `upcoming`: a day that has not started yet.
 */
export type NutritionDayStatus = 'logged' | 'missing' | 'upcoming'

/** Why a day is or is not part of the balance. */
export type NutritionBalanceReason = 'counted' | 'not-finished' | 'no-food' | 'no-expenditure'

export type NutritionDaySummary = NutritionDay & {
  weekday: number
  status: NutritionDayStatus
  isToday: boolean
  balanceReason: NutritionBalanceReason
  /** kcal − expenditure on a counted day; null otherwise. */
  balanceKcal: number | null
}

export type NutritionSummary = {
  weekStart: string
  weekEnd: string
  updatedAt: number
  /** Sum of the recorded days; null when no day has a record. */
  eatenKcal: number | null
  targetKcal: number | null
  /** target − eaten; null without a target. Negative when over the target. */
  remainingKcal: number | null
  /** eaten / target clamped to [0, 1]; null without a target. */
  progress: number | null
  days: NutritionDaySummary[]
  /** Started days without a record, in order. */
  missingDates: string[]
  incomplete: boolean
  anyEstimated: boolean
  /** Sum of (kcal − expenditure) over the counted days; null when there is none. */
  balanceKcal: number | null
  balanceDays: number
  finishedDays: number
  workouts: number | null
  workoutGoal: number
  /** No update for longer than NUTRITION_STALE_MS. */
  stale: boolean
  /** The stored week is the Europe/Warsaw week of `now`. */
  isCurrentWeek: boolean
}

function balanceReason(day: NutritionDay): NutritionBalanceReason {
  if (!day.complete) return 'not-finished'
  if (day.kcal === null) return 'no-food'
  if (day.expenditureKcal === null) return 'no-expenditure'
  return 'counted'
}

/**
 * Every number the card shows, derived from the stored week alone. Expenditure and workouts never
 * enter the remaining budget: remaining = target − eaten, nothing else.
 */
export function summarizeNutrition(week: NutritionWeek, now: number): NutritionSummary {
  const today = localDate(now)
  const days = week.days.map((day, index): NutritionDaySummary => {
    const status: NutritionDayStatus =
      day.kcal !== null ? 'logged' : day.date > today ? 'upcoming' : 'missing'
    const reason = balanceReason(day)
    return {
      ...day,
      weekday: index,
      status,
      isToday: day.date === today,
      balanceReason: reason,
      balanceKcal: reason === 'counted' ? day.kcal! - day.expenditureKcal! : null,
    }
  })

  const logged = days.filter((day) => day.kcal !== null)
  const eatenKcal = logged.length === 0 ? null : logged.reduce((sum, day) => sum + day.kcal!, 0)
  const eaten = eatenKcal ?? 0
  const counted = days.filter((day) => day.balanceKcal !== null)
  const missingDates = days.filter((day) => day.status === 'missing').map((day) => day.date)
  const updatedAt = Date.parse(week.updatedAt)

  return {
    weekStart: week.weekStart,
    weekEnd: addDays(week.weekStart, NUTRITION_DAYS - 1),
    updatedAt,
    eatenKcal,
    targetKcal: week.targetKcal,
    remainingKcal: week.targetKcal === null ? null : week.targetKcal - eaten,
    progress: week.targetKcal === null ? null : Math.min(1, Math.max(0, eaten / week.targetKcal)),
    days,
    missingDates,
    incomplete: missingDates.length > 0,
    anyEstimated: logged.some((day) => day.estimated),
    balanceKcal:
      counted.length === 0 ? null : counted.reduce((sum, day) => sum + day.balanceKcal!, 0),
    balanceDays: counted.length,
    finishedDays: days.filter((day) => day.complete).length,
    workouts: week.workouts,
    workoutGoal: week.workoutGoal,
    stale: now - updatedAt > NUTRITION_STALE_MS,
    isCurrentWeek: week.weekStart === mondayOf(now),
  }
}

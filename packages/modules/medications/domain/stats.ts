import { doseKey, dosesOn, isScheduledOn } from './course'
import type { IntakeEvent, Medication } from './medication'
import { addDays, datesBetween, monthOf, previousMonth } from './time'

/**
 * One cell of the statistics grid (a scheduled time on one day):
 * - `ok` taken, `no` skipped;
 * - `q` a past day with no mark («?» — can still be marked by picking that day);
 * - `pd` today's or a later dose that is still open (an empty ring);
 * - `none` the med was not scheduled that day (paused, before its start, after its end).
 */
export type StatCell = 'ok' | 'no' | 'q' | 'pd' | 'none'

export type MedStatsRow = { slot: string; cells: { date: string; cell: StatCell }[] }

export type MedStats = {
  med: Medication
  rows: MedStatsRow[]
  /** Doses taken in the window. */
  taken: number
  /** Doses whose outcome is known or overdue: taken, skipped and unmarked past ones. */
  due: number
  /** The start date when the course began inside the window, else null. */
  startedIn: string | null
}

/** The `days` dates ending today, oldest first. */
export function windowDates(today: string, days: number): string[] {
  return datesBetween(addDays(today, -(days - 1)), today)
}

function cellOf(
  med: Medication,
  intake: ReadonlyMap<string, IntakeEvent>,
  date: string,
  slot: string,
  today: string,
): StatCell {
  if (!isScheduledOn(med, date)) return 'none'
  const status = intake.get(doseKey(date, med.id, slot))?.status ?? 'pending'
  if (status === 'taken') return 'ok'
  if (status === 'skipped') return 'no'
  return date < today ? 'q' : 'pd'
}

/** Per med scheduled at least once in `dates`: one row per scheduled time, one cell per date. */
export function medStats(
  meds: readonly Medication[],
  intake: ReadonlyMap<string, IntakeEvent>,
  dates: readonly string[],
  today: string,
): MedStats[] {
  return meds
    .filter((med) => dates.some((date) => isScheduledOn(med, date)))
    .map((med) => {
      const rows = med.times.map((slot) => ({
        slot,
        cells: dates.map((date) => ({ date, cell: cellOf(med, intake, date, slot, today) })),
      }))
      const cells = rows.flatMap((row) => row.cells.map((entry) => entry.cell))
      const first = dates[0]
      return {
        med,
        rows,
        taken: cells.filter((cell) => cell === 'ok').length,
        due: cells.filter((cell) => cell === 'ok' || cell === 'no' || cell === 'q').length,
        startedIn: first !== undefined && med.startDate > first ? med.startDate : null,
      }
    })
}

/**
 * The oldest date the streak looks at: the first day of the previous month. The card subscribes to
 * this month's and last month's logs, and the server reads the same months, so both count the same.
 */
export function streakFloor(today: string): string {
  return `${previousMonth(monthOf(today))}-01`
}

/** Whether every dose of a day is taken; null when nothing was scheduled that day. */
export function dayComplete(
  meds: readonly Medication[],
  intake: ReadonlyMap<string, IntakeEvent>,
  date: string,
): boolean | null {
  const doses = dosesOn(meds, intake, date)
  if (doses.length === 0) return null
  return doses.every((dose) => dose.status === 'taken')
}

/**
 * Consecutive days, ending today, on which every scheduled dose was taken. Today counts once its
 * last dose is taken; until then the run ends yesterday. A day with nothing scheduled neither
 * counts nor breaks the run. The walk stops at `earliest`, the oldest date whose log is loaded.
 */
export function streak(
  meds: readonly Medication[],
  intake: ReadonlyMap<string, IntakeEvent>,
  today: string,
  earliest: string,
): number {
  let count = 0
  let date = today
  if (dayComplete(meds, intake, today) !== true) date = addDays(today, -1)
  for (; date >= earliest; date = addDays(date, -1)) {
    const complete = dayComplete(meds, intake, date)
    if (complete === false) break
    if (complete === true) count += 1
    else if (!meds.some((med) => med.startDate <= date)) break
  }
  return count
}

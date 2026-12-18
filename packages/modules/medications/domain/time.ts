/**
 * Local wall-clock arithmetic for the medication course. Every date is an ISO `YYYY-MM-DD` and
 * every time an `HH:MM` in the owner's `settings.timeZone`. Instants become wall-clock through
 * `Intl.DateTimeFormat#formatToParts`, which exists on the server and in every browser (no
 * Temporal needed) and follows the zone's DST rules. Calendar arithmetic on the dates themselves is
 * done in UTC, where a day is always 24 hours.
 */

/** Local "now" in one time zone. `minutes` is minutes since local midnight (0–1439). */
export type LocalMoment = { date: string; time: string; minutes: number }

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone)
  if (cached) return cached
  const created = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  formatters.set(timeZone, created)
  return created
}

/** Whether `Intl` knows the zone. `Intl` signals an unknown zone only by throwing a RangeError. */
export function isValidTimeZone(timeZone: string): boolean {
  if (timeZone.length === 0 || timeZone.length > 64) return false
  try {
    formatterFor(timeZone)
    return true
  } catch {
    return false
  }
}

/** The wall-clock date and minute of `ms` in `timeZone`. The zone must be valid. */
export function localMoment(ms: number, timeZone: string): LocalMoment {
  const parts: Record<string, string> = {}
  for (const part of formatterFor(timeZone).formatToParts(new Date(ms))) {
    parts[part.type] = part.value
  }
  // Some engines still print midnight as "24" despite h23.
  const hour = parts.hour === '24' ? '00' : (parts.hour ?? '00')
  const minute = parts.minute ?? '00'
  const time = `${hour}:${minute}`
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time,
    minutes: toMinutes(time),
  }
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

/** A real calendar date in `YYYY-MM-DD` form (rejects 2026-02-30). */
export function isIsoDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value)
  if (!match) return false
  const [, y, m, d] = match
  const at = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  return (
    at.getUTCFullYear() === Number(y) &&
    at.getUTCMonth() === Number(m) - 1 &&
    at.getUTCDate() === Number(d)
  )
}

export function isClockTime(value: string): boolean {
  return TIME_PATTERN.test(value)
}

function utcOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

function isoOfUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

const DAY_MS = 86_400_000

export function addDays(date: string, days: number): string {
  return isoOfUtc(utcOf(date) + days * DAY_MS)
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcOf(to) - utcOf(from)) / DAY_MS)
}

/** Every date from `from` to `to`, inclusive; empty when `from` is later. */
export function datesBetween(from: string, to: string): string[] {
  const count = daysBetween(from, to)
  return Array.from({ length: Math.max(0, count + 1) }, (_, index) => addDays(from, index))
}

/** Monday-based weekday: 0 = Monday … 6 = Sunday. */
export function weekdayIndex(date: string): number {
  return (new Date(utcOf(date)).getUTCDay() + 6) % 7
}

/** `YYYY-MM` of a date. */
export function monthOf(date: string): string {
  return date.slice(0, 7)
}

export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** Every `YYYY-MM` touched by `[from, to]`, ascending. */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = []
  let month = monthOf(to)
  const first = monthOf(from)
  while (month >= first) {
    months.unshift(month)
    month = previousMonth(month)
  }
  return months
}

export function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

/** `HH:MM` of minutes since midnight, clamped to the day (00:00–23:59). */
export function fromMinutes(minutes: number): string {
  const clamped = Math.min(23 * 60 + 59, Math.max(0, Math.round(minutes)))
  const h = Math.floor(clamped / 60)
  const m = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** `time` plus `minutes`, clamped to 23:59 so a move never leaves the day. */
export function addMinutesInDay(time: string, minutes: number): string {
  return fromMinutes(toMinutes(time) + minutes)
}

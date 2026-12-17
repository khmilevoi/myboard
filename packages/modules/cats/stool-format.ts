// Russian display text for the stool log. Pure and DOM-free; the module's server bundle never
// imports it (it is not under domain/). Every day and time is in the duty time zone.
import { MONTHS_SHORT, formatDecimalRu, pluralRu } from '@shared/format/ru'

import { DUTY_TIME_ZONE } from './domain/roster'
import { stoolDay, type StoolAlert, type StoolEntry } from './domain/stool'

/** The Purina Fecal Scoring Chart, as the owner approved it. Indexed by `score - 1`. */
export const STOOL_SCALE = [
  {
    score: 1,
    label: 'твёрдый',
    description: 'Очень твёрдый и сухой, отдельные шарики, выходит с усилием',
  },
  {
    score: 2,
    label: 'идеал',
    description: 'Плотный, но не твёрдый, гибкий, сегментированный, почти без следа',
  },
  {
    score: 3,
    label: 'норма',
    description: 'Колбаска без явных сегментов, влажная поверхность, держит форму',
  },
  { score: 4, label: 'мягкий', description: 'Очень влажный, рыхлый, при уборке теряет форму' },
  { score: 5, label: 'кашица', description: 'Очень влажный, кучками вместо колбасок' },
  { score: 6, label: 'жидкий', description: 'Есть текстура, нет формы: кучки или пятна' },
  { score: 7, label: 'вода', description: 'Без текстуры, плоская лужа' },
] as const

export type StoolScaleItem = (typeof STOOL_SCALE)[number]

export function stoolScaleItem(score: number): StoolScaleItem {
  return STOOL_SCALE[Math.min(Math.max(Math.round(score), 1), 7) - 1]
}

/** A status pill's word: blood and mucus outrank the score's own label. */
export function stoolPillText(entry: Pick<StoolEntry, 'score' | 'blood' | 'mucus'>): string {
  if (entry.blood) return 'кровь'
  if (entry.mucus) return 'слизь'
  return stoolScaleItem(entry.score).label
}

/** The litter button's note on today's latest entry: «Сегодня: 3 · норма», then its flags. */
export function stoolTodayText(entry: Pick<StoolEntry, 'score' | 'blood' | 'mucus'>): string {
  const flags = [entry.blood && 'кровь', entry.mucus && 'слизь'].filter(Boolean)
  return [`Сегодня: ${entry.score}`, stoolScaleItem(entry.score).label, ...flags].join(' · ')
}

const WEEKDAYS_SHORT = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'] as const
const WEEKDAYS_ON = [
  'в понедельник',
  'во вторник',
  'в среду',
  'в четверг',
  'в пятницу',
  'в субботу',
  'в воскресенье',
] as const

function zoned(at: number): Temporal.ZonedDateTime {
  return Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(DUTY_TIME_ZONE)
}

/** "08:40". */
export function formatStoolTime(at: number): string {
  const time = zoned(at)
  return `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`
}

/** "пн" … "вс" for a calendar day. */
export function weekdayShort(day: Temporal.PlainDate): string {
  return WEEKDAYS_SHORT[day.dayOfWeek - 1]
}

/** Whole calendar days from `at`'s day back from `nowMs`'s day (0 today, 1 yesterday). */
function daysBack(at: number, nowMs: number): number {
  return stoolDay(at, DUTY_TIME_ZONE).until(stoolDay(nowMs, DUTY_TIME_ZONE), {
    largestUnit: 'days',
  }).days
}

/** "сегодня 08:40", "вчера 21:10", "14 дек 21:10". */
export function formatStoolWhen(at: number, nowMs: number): string {
  const back = daysBack(at, nowMs)
  const time = formatStoolTime(at)
  if (back === 0) return `сегодня ${time}`
  if (back === 1) return `вчера ${time}`
  const day = stoolDay(at, DUTY_TIME_ZONE)
  return `${day.day} ${MONTHS_SHORT[day.month - 1]} ${time}`
}

/** A history day's heading: "Сегодня, чт 17 дек", "Вчера, ср 16 дек", "Пн 14 дек". */
export function formatStoolDayHeading(day: Temporal.PlainDate, today: Temporal.PlainDate): string {
  const back = day.until(today, { largestUnit: 'days' }).days
  const date = `${weekdayShort(day)} ${day.day} ${MONTHS_SHORT[day.month - 1]}`
  if (back === 0) return `Сегодня, ${date}`
  if (back === 1) return `Вчера, ${date}`
  return date.charAt(0).toUpperCase() + date.slice(1)
}

/** "сегодня", "вчера", "в понедельник": a day within the last week. */
function dayPhrase(at: number, nowMs: number): string {
  const back = daysBack(at, nowMs)
  if (back === 0) return 'сегодня'
  if (back === 1) return 'вчера'
  return WEEKDAYS_ON[stoolDay(at, DUTY_TIME_ZONE).dayOfWeek - 1]
}

/** The card's text for one alert. */
export function stoolAlertText(alert: StoolAlert, nowMs: number): string {
  switch (alert.kind) {
    case 'blood':
      return `Кровь ${dayPhrase(alert.at, nowMs)}. Если повторится — к ветеринару.`
    case 'looseStreak':
      return 'Жидкий стул три раза подряд — к ветеринару.'
    case 'mucus':
      return `Слизь ${dayPhrase(alert.at, nowMs)}. Понаблюдайте за следующим стулом.`
    case 'noStool': {
      const days = Math.floor(alert.hours / 24)
      const since = `${weekdayShort(stoolDay(alert.at, DUTY_TIME_ZONE))} ${formatStoolTime(alert.at)}`
      return `Нет стула ${days} ${pluralRu(days, 'день', 'дня', 'дней')} (с ${since})`
    }
  }
}

/** "2,9": the average score, one decimal. */
export function formatStoolAverage(average: number): string {
  return formatDecimalRu(average, 1)
}

/** "82%". */
export function formatStoolShare(share: number): string {
  return `${Math.round(share * 100)}%`
}

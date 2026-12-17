import {
  NUTRITION_TIME_ZONE,
  localDate,
  weekdayIndex,
  type NutritionDaySummary,
  type NutritionSummary,
} from 'module-health/domain/nutrition'

const MINUS = '−'

const kcalFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 })

/** "5 690": whole kilocalories with the Russian thousands separator. */
export function formatKcal(kcal: number): string {
  return kcalFormat.format(Math.round(kcal)).replace('-', MINUS)
}

/** "+50", "−380", "0": a balance always carries its sign and is never coloured. */
export function formatSigned(kcal: number): string {
  const rounded = Math.round(kcal)
  if (rounded === 0) return '0'
  const body = kcalFormat.format(Math.abs(rounded))
  return rounded > 0 ? `+${body}` : `${MINUS}${body}`
}

export const WEEKDAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const

/** "в понедельник", "во вторник"… — the form "во вторник нет записей" needs. */
const WEEKDAYS_ON = [
  'в понедельник',
  'во вторник',
  'в среду',
  'в четверг',
  'в пятницу',
  'в субботу',
  'в воскресенье',
] as const

const MONTHS_SHORT = [
  'янв.',
  'февр.',
  'мар.',
  'апр.',
  'мая',
  'июн.',
  'июл.',
  'авг.',
  'сент.',
  'окт.',
  'нояб.',
  'дек.',
] as const

function parts(date: string): { day: number; month: number } {
  return { day: Number(date.slice(8, 10)), month: Number(date.slice(5, 7)) - 1 }
}

/** "14 дек." */
export function formatDay(date: string): string {
  const { day, month } = parts(date)
  return `${day} ${MONTHS_SHORT[month]}`
}

/** "14–20 дек.", or "28 дек. – 3 янв." across a month boundary. */
export function formatRange(from: string, to: string): string {
  const a = parts(from)
  const b = parts(to)
  if (a.month === b.month) return `${a.day}–${b.day} ${MONTHS_SHORT[b.month]}`
  return `${formatDay(from)} – ${formatDay(to)}`
}

const timeFormat = new Intl.DateTimeFormat('ru-RU', {
  timeZone: NUTRITION_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
})

/** "сегодня, 12:40", "вчера, 09:30", "15 дек., 09:30" — in Europe/Warsaw. */
export function formatUpdated(at: number, now: number): string {
  const time = timeFormat.format(at)
  const date = localDate(at)
  const today = localDate(now)
  if (date === today) return `сегодня, ${time}`
  if (date === localDate(now - 86_400_000)) return `вчера, ${time}`
  return `${formatDay(date)}, ${time}`
}

/** "сегодня, 12:40" for a fresh update, "2 дня назад" once it is a day or more old. */
export function formatFreshness(at: number, now: number): string {
  const days = Math.floor((now - at) / 86_400_000)
  if (days < 1) return formatUpdated(at, now)
  return `${days} ${plural(days, 'день', 'дня', 'дней')} назад`
}

export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

/** "во вторник нет записей", "нет записей: Пн, Ср". */
export function formatMissing(dates: readonly string[]): string {
  if (dates.length === 1) return `${WEEKDAYS_ON[weekdayIndex(dates[0])]} нет записей`
  return `нет записей: ${dates.map((date) => WEEKDAYS_SHORT[weekdayIndex(date)]).join(', ')}`
}

/** The card's gap note; it says which way the gap can move the shown number. */
export function formatIncompleteNote(dates: readonly string[], hasTarget: boolean): string {
  const consequence = hasTarget
    ? 'поэтому остаток может быть меньше'
    : 'сумма недели может быть больше'
  return `Данные неполные: ${formatMissing(dates)}. Пропуск не считается нулём, ${consequence}.`
}

export function formatStaleNote(updatedAt: number, now: number): string {
  return `Нет обновлений с ${formatUpdated(updatedAt, now)}. Сумма и остаток могут быть неверны.`
}

/** The bars' text alternative: every day with its value or the reason it has none. */
export function formatBarsLabel(days: readonly NutritionDaySummary[]): string {
  const items = days.map((day) => {
    const name = WEEKDAYS_SHORT[day.weekday]
    if (day.status === 'upcoming') return `${name} — ещё впереди`
    if (day.status === 'missing') return `${name} — нет записей`
    const approx = day.estimated ? 'примерно ' : ''
    const going = day.isToday ? ', день идёт' : ''
    return `${name} — ${approx}${formatKcal(day.kcal ?? 0)} ккал${going}`
  })
  return `Съедено по дням: ${items.join(', ')}`
}

/** "2 140 − 2 520" on a counted day, or why the day is left out. */
export function formatBalanceDetail(day: NutritionDaySummary): string {
  switch (day.balanceReason) {
    case 'counted':
      return `${formatKcal(day.kcal ?? 0)} ${MINUS} ${formatKcal(day.expenditureKcal ?? 0)}`
    case 'not-finished':
      return 'день не закончен'
    case 'no-food':
      return 'нет записей еды'
    case 'no-expenditure':
      return 'нет данных расхода'
  }
}

/** "2 совпавших полных дня" */
export function formatMatchedDays(n: number): string {
  return `${n} ${plural(n, 'совпавший полный день', 'совпавших полных дня', 'совпавших полных дней')}`
}

/** "из 3 законченных" */
export function formatFinishedDays(n: number): string {
  return `из ${n} ${plural(n, 'законченного', 'законченных', 'законченных')}`
}

/** "осталось 8 310", or "сверх цели 690" once the week has passed its target. */
export function remainingText(summary: NutritionSummary): string | null {
  if (summary.remainingKcal === null) return null
  return summary.remainingKcal >= 0
    ? `осталось ${formatKcal(summary.remainingKcal)}`
    : `сверх цели ${formatKcal(-summary.remainingKcal)}`
}

/** "2 / 4", "2 из 4", or "нет данных" while the count is unknown. */
export function workoutsText(summary: NutritionSummary, joiner: '/' | 'из'): string {
  if (summary.workouts === null) return 'нет данных'
  return `${summary.workouts} ${joiner} ${summary.workoutGoal}`
}

import { summarizeNutrition, type NutritionWeek } from 'module-health/domain/nutrition'
import { describe, expect, it } from 'vitest'

import {
  formatBalanceDetail,
  formatFinishedDays,
  formatFreshness,
  formatIncompleteNote,
  formatKcal,
  formatMatchedDays,
  formatRange,
  formatSigned,
  formatUpdated,
  remainingText,
  workoutsText,
} from './format'

const NBSP = ' '
const NOW = Date.parse('2026-12-17T11:40:00Z') // Thursday 12:40 in Warsaw

const WEEK: NutritionWeek = {
  version: 1,
  updatedAt: '2026-12-17T11:40:00Z',
  weekStart: '2026-12-14',
  targetKcal: 14000,
  days: [2140, null, 2310, 1240, null, null, null].map((kcal, i) => ({
    date: `2026-12-${14 + i}`,
    kcal,
    estimated: false,
    complete: i < 3,
    expenditureKcal: [2520, 2400, 2260, null, null, null, null][i],
  })),
  workouts: 2,
  workoutGoal: 4,
}

describe('nutrition format', () => {
  it('groups kcal and signs balances with a real minus', () => {
    expect(formatKcal(5690)).toBe(`5${NBSP}690`)
    expect(formatSigned(-330)).toBe('−330')
    expect(formatSigned(50)).toBe('+50')
    expect(formatSigned(0)).toBe('0')
  })

  it('formats week ranges inside and across months', () => {
    expect(formatRange('2026-12-14', '2026-12-20')).toBe('14–20 дек.')
    expect(formatRange('2026-12-28', '2027-01-03')).toBe('28 дек. – 3 янв.')
  })

  it('formats update times in Europe/Warsaw', () => {
    expect(formatUpdated(NOW, NOW)).toBe('сегодня, 12:40')
    expect(formatUpdated(Date.parse('2026-12-15T08:30:00Z'), NOW)).toBe('15 дек., 09:30')
    expect(formatFreshness(NOW - 2 * 86_400_000, NOW)).toBe('2 дня назад')
  })

  it('says which way a gap moves the shown number', () => {
    expect(formatIncompleteNote(['2026-12-15'], true)).toBe(
      'Данные неполные: во вторник нет записей. Пропуск не считается нулём, поэтому остаток может быть меньше.',
    )
    expect(formatIncompleteNote(['2026-12-14', '2026-12-16'], false)).toContain(
      'нет записей: Пн, Ср',
    )
  })

  it('phrases the balance pieces as the design does', () => {
    const s = summarizeNutrition(WEEK, NOW)
    expect(formatBalanceDetail(s.days[0])).toBe(`2${NBSP}140 − 2${NBSP}520`)
    expect(formatBalanceDetail(s.days[1])).toBe('нет записей еды')
    expect(formatBalanceDetail(s.days[3])).toBe('день не закончен')
    expect(formatMatchedDays(2)).toBe('2 совпавших полных дня')
    expect(formatMatchedDays(1)).toBe('1 совпавший полный день')
    expect(formatFinishedDays(3)).toBe('из 3 законченных')
    expect(remainingText(s)).toBe(`осталось 8${NBSP}310`)
    expect(workoutsText(s, '/')).toBe('2 / 4')
    expect(remainingText(summarizeNutrition({ ...WEEK, targetKcal: 5000 }, NOW))).toBe(
      'сверх цели 690',
    )
  })
})

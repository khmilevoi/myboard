import { describe, expect, it } from 'vitest'

import {
  NutritionImportError,
  NutritionWeekSchema,
  decideNutritionImport,
  mondayOf,
  parseNutritionFile,
  summarizeNutrition,
  type NutritionWeek,
} from './nutrition'

// Thursday 17 Dec 2026, 12:40 in Warsaw (UTC+1).
const NOW = Date.parse('2026-12-17T11:40:00Z')

function week(overrides: Partial<NutritionWeek> = {}): NutritionWeek {
  return {
    version: 1,
    updatedAt: '2026-12-17T12:40:00+01:00',
    weekStart: '2026-12-14',
    targetKcal: 14000,
    days: [
      { date: '2026-12-14', kcal: 2140, estimated: false, complete: true, expenditureKcal: 2520 },
      { date: '2026-12-15', kcal: null, estimated: false, complete: true, expenditureKcal: 2400 },
      { date: '2026-12-16', kcal: 2310, estimated: true, complete: true, expenditureKcal: 2260 },
      { date: '2026-12-17', kcal: 1240, estimated: false, complete: false, expenditureKcal: null },
      { date: '2026-12-18', kcal: null, estimated: false, complete: false, expenditureKcal: null },
      { date: '2026-12-19', kcal: null, estimated: false, complete: false, expenditureKcal: null },
      { date: '2026-12-20', kcal: null, estimated: false, complete: false, expenditureKcal: null },
    ],
    workouts: 2,
    workoutGoal: 4,
    ...overrides,
  }
}

describe('NutritionWeekSchema', () => {
  it('accepts the v1 example', () => {
    expect(NutritionWeekSchema.safeParse(week()).success).toBe(true)
  })

  it('rejects unknown fields at the top and on a day', () => {
    expect(NutritionWeekSchema.safeParse({ ...week(), name: 'x' }).success).toBe(false)
    const days = week().days.map((d, i) => (i === 0 ? { ...d, protein: 10 } : d))
    expect(NutritionWeekSchema.safeParse({ ...week(), days }).success).toBe(false)
  })

  it('requires a Monday weekStart and seven consecutive dates in order', () => {
    expect(NutritionWeekSchema.safeParse(week({ weekStart: '2026-12-15' })).success).toBe(false)
    const swapped = week().days.slice()
    ;[swapped[1], swapped[2]] = [swapped[2], swapped[1]]
    expect(NutritionWeekSchema.safeParse(week({ days: swapped })).success).toBe(false)
    expect(NutritionWeekSchema.safeParse(week({ days: week().days.slice(0, 6) })).success).toBe(
      false,
    )
  })

  it('rejects a wrong version, goal, negative kcal and a non-ISO timestamp', () => {
    expect(NutritionWeekSchema.safeParse({ ...week(), version: 2 }).success).toBe(false)
    expect(NutritionWeekSchema.safeParse({ ...week(), workoutGoal: 5 }).success).toBe(false)
    const negative = week().days.map((d, i) => (i === 0 ? { ...d, kcal: -1 } : d))
    expect(NutritionWeekSchema.safeParse(week({ days: negative })).success).toBe(false)
    expect(NutritionWeekSchema.safeParse(week({ updatedAt: '17.12.2026' })).success).toBe(false)
    expect(NutritionWeekSchema.safeParse(week({ weekStart: '2026-02-30' })).success).toBe(false)
  })
})

describe('parseNutritionFile', () => {
  it('parses valid JSON text', () => {
    expect(parseNutritionFile(JSON.stringify(week()))).toEqual(week())
  })

  it('returns errors as values', () => {
    const notJson = parseNutritionFile('{')
    expect(notJson).toBeInstanceOf(NutritionImportError)
    expect((notJson as NutritionImportError).reason).toBe('not-json')

    const invalid = parseNutritionFile(JSON.stringify({ ...week(), workoutGoal: 3 }))
    expect((invalid as NutritionImportError).reason).toBe('invalid')
    expect((invalid as NutritionImportError).message).toContain('workoutGoal')

    const huge = parseNutritionFile(' '.repeat(70_000))
    expect((huge as NutritionImportError).reason).toBe('too-large')
  })
})

describe('mondayOf', () => {
  it('uses the Europe/Warsaw calendar', () => {
    expect(mondayOf(NOW)).toBe('2026-12-14')
    // Sunday 23:30 UTC is already Monday 00:30 in Warsaw.
    expect(mondayOf(Date.parse('2026-12-20T23:30:00Z'))).toBe('2026-12-21')
  })
})

describe('summarizeNutrition', () => {
  it('sums only recorded days and keeps gaps as gaps', () => {
    const s = summarizeNutrition(week(), NOW)
    expect(s.eatenKcal).toBe(5690)
    expect(s.remainingKcal).toBe(8310)
    expect(s.missingDates).toEqual(['2026-12-15'])
    expect(s.incomplete).toBe(true)
    expect(s.days.map((d) => d.status)).toEqual([
      'logged',
      'missing',
      'logged',
      'logged',
      'upcoming',
      'upcoming',
      'upcoming',
    ])
    expect(s.days[3].isToday).toBe(true)
    expect(s.anyEstimated).toBe(true)
    expect(s.isCurrentWeek).toBe(true)
    expect(s.stale).toBe(false)
  })

  it('counts the balance over complete days with both food and expenditure only', () => {
    const s = summarizeNutrition(week(), NOW)
    expect(s.balanceKcal).toBe(-380 + 50)
    expect(s.balanceDays).toBe(2)
    expect(s.finishedDays).toBe(3)
    expect(s.days.map((d) => d.balanceReason).slice(0, 4)).toEqual([
      'counted',
      'no-food',
      'counted',
      'not-finished',
    ])
  })

  it('leaves the balance unknown without a matched day', () => {
    const days = week().days.map((d) => ({ ...d, expenditureKcal: null }))
    const s = summarizeNutrition(week({ days }), NOW)
    expect(s.balanceKcal).toBeNull()
    expect(s.balanceDays).toBe(0)
  })

  it('never lets expenditure or workouts change the remaining budget', () => {
    const days = week().days.map((d) => ({ ...d, expenditureKcal: 5000 }))
    const s = summarizeNutrition(week({ days, workouts: 9 }), NOW)
    expect(s.remainingKcal).toBe(8310)
  })

  it('has no remaining or progress without a target, and goes negative past it', () => {
    expect(summarizeNutrition(week({ targetKcal: null }), NOW).remainingKcal).toBeNull()
    expect(summarizeNutrition(week({ targetKcal: null }), NOW).progress).toBeNull()
    const over = summarizeNutrition(week({ targetKcal: 5000 }), NOW)
    expect(over.remainingKcal).toBe(-690)
    expect(over.progress).toBe(1)
  })

  it('reports an empty week as no data, not zero', () => {
    const days = week().days.map((d) => ({ ...d, kcal: null }))
    expect(summarizeNutrition(week({ days }), NOW).eatenKcal).toBeNull()
  })

  it('flags stale updates and past weeks', () => {
    const later = Date.parse('2026-12-22T10:00:00Z')
    const s = summarizeNutrition(week(), later)
    expect(s.stale).toBe(true)
    expect(s.isCurrentWeek).toBe(false)
  })
})

describe('decideNutritionImport', () => {
  it('accepts the first import and newer updates', () => {
    expect(decideNutritionImport(week(), null, NOW)).toEqual({ accept: true })
    const newer = week({ updatedAt: '2026-12-17T13:00:00+01:00' })
    expect(decideNutritionImport(newer, week(), NOW)).toEqual({ accept: true })
    expect(decideNutritionImport(week(), week(), NOW)).toEqual({ accept: true })
  })

  it('refuses an older update of the same week and an older week', () => {
    const older = week({ updatedAt: '2026-12-16T10:00:00+01:00' })
    expect(decideNutritionImport(older, week(), NOW)).toEqual({ accept: false, reason: 'older' })
    const lastWeek = week({
      weekStart: '2026-12-07',
      days: week().days.map((d, i) => ({
        ...d,
        date: `2026-12-${String(7 + i).padStart(2, '0')}`,
      })),
    })
    expect(decideNutritionImport(lastWeek, week(), NOW)).toEqual({
      accept: false,
      reason: 'older',
    })
  })

  it('refuses a file stamped in the future', () => {
    const future = week({ updatedAt: '2027-01-10T10:00:00Z' })
    expect(decideNutritionImport(future, null, NOW)).toEqual({ accept: false, reason: 'future' })
  })
})

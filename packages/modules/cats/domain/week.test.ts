import { describe, expect, it } from 'vitest'

import type { LedgerEntry } from './ledger'
import { DEFAULT_LITTER_SETTINGS, byMember } from './roster'
import { litterWeek } from './week'

const D = (iso: string) => Temporal.PlainDate.from(iso)

// DEFAULT_LITTER_SETTINGS: Леша on 2026-06-16 (a Tuesday), then alternating.
const KARINA_MISSED: LedgerEntry = {
  id: 'e1',
  ts: 1,
  date: '2026-06-17',
  type: 'went_into_debt',
  actor: 'Леша',
  by: 'Леша',
  onBehalfOf: 'Карина',
}

describe('litterWeek', () => {
  it('lays out Monday to Sunday of the week any of its days names', () => {
    const week = litterWeek({
      settings: DEFAULT_LITTER_SETTINGS,
      entries: [],
      today: D('2026-06-16'),
      weekStart: D('2026-06-19'),
    })
    expect(week.days.map((day) => day.date.toString())).toEqual([
      '2026-06-15',
      '2026-06-16',
      '2026-06-17',
      '2026-06-18',
      '2026-06-19',
      '2026-06-20',
      '2026-06-21',
    ])
    expect(week.days.map((day) => day.duty)).toEqual([
      'Карина',
      'Леша',
      'Карина',
      'Леша',
      'Карина',
      'Леша',
      'Карина',
    ])
    expect(week.days.filter((day) => day.isToday).map((day) => day.date.toString())).toEqual([
      '2026-06-16',
    ])
    expect(week.debts).toEqual({ Леша: 0, Карина: 0 })
    expect(week.debtDays).toEqual([])
    expect(week.days.every((day) => day.debtor === null && day.resolution === null)).toBe(true)
  })

  it('shows a missed day, the debt it leaves and the day that repays it', () => {
    const week = litterWeek({
      settings: DEFAULT_LITTER_SETTINGS,
      entries: [KARINA_MISSED],
      today: D('2026-06-17'),
      weekStart: D('2026-06-15'),
    })
    expect(week.debts).toEqual({ Леша: 0, Карина: 1 })
    // Карина's own day is closed, so the repayment lands on Леша's next day.
    expect(week.debtDays.map(({ date, person }) => [date.toString(), person])).toEqual([
      ['2026-06-18', 'Карина'],
    ])
    const byDate = new Map(week.days.map((day) => [day.date.toString(), day]))
    expect(byDate.get('2026-06-17')?.resolution).toEqual({
      status: 'closed',
      type: 'went_into_debt',
      actor: 'Леша',
      onBehalfOf: 'Карина',
    })
    expect(byDate.get('2026-06-18')).toMatchObject({ duty: 'Леша', debtor: 'Карина' })
  })

  it('projects debt days from today even when showing another week', () => {
    const week = litterWeek({
      settings: DEFAULT_LITTER_SETTINGS,
      entries: [KARINA_MISSED],
      today: D('2026-06-17'),
      weekStart: D('2026-06-08'),
    })
    expect(week.debtDays).toHaveLength(1)
    expect(week.days.some((day) => day.debtor !== null || day.isToday)).toBe(false)
  })
})

describe('byMember', () => {
  it('has a value for every member', () => {
    expect(byMember((person) => person.length)).toEqual({ Леша: 4, Карина: 6 })
  })
})

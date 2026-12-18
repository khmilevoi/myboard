import { describe, expect, it } from 'vitest'

import { foldIntake } from './course'
import { dayComplete, medStats, streak, streakFloor, windowDates } from './stats'
import { GARDIMAX, IMURPET, MULTILAC, SAMPLE_COURSE, intake } from './testing'
import { addDays } from './time'

const TODAY = '2026-12-18'

function allTaken(dates: string[], meds = SAMPLE_COURSE) {
  return dates.flatMap((date) =>
    meds.flatMap((med) => med.times.map((slot) => intake(date, med.id, slot, 'taken'))),
  )
}

describe('medStats', () => {
  it('draws the 7-day grid: taken, skipped, unmarked, open and not scheduled', () => {
    const dates = windowDates(TODAY, 7)
    expect(dates[0]).toBe('2026-12-12')
    const map = foldIntake([
      ...allTaken(dates.slice(0, 6), [GARDIMAX]),
      intake('2026-12-14', 'gardimax', '22:00', 'skipped'),
      intake('2026-12-15', 'gardimax', '22:00', 'pending'),
      intake(TODAY, 'gardimax', '10:00', 'taken'),
    ])
    const [gardimax] = medStats([GARDIMAX], map, dates, TODAY)
    expect(gardimax.rows.map((row) => row.cells.map((entry) => entry.cell).join(' '))).toEqual([
      'ok ok ok ok ok ok ok',
      'ok ok ok ok ok ok pd',
      'ok ok no q ok ok pd',
    ])
    expect(gardimax.taken).toBe(17)
    expect(gardimax.due).toBe(19)
    expect(gardimax.startedIn).toBeNull()
  })

  it('marks days outside the course and when it started inside the window', () => {
    const [multilac] = medStats([MULTILAC], new Map(), windowDates(TODAY, 7), TODAY)
    expect(multilac.rows[0].cells[0].cell).toBe('none')
    expect(multilac.rows[0].cells[1].cell).toBe('q')
    expect(multilac.startedIn).toBe('2026-12-13')
  })

  it('leaves out a med paused for the whole window', () => {
    expect(medStats([IMURPET], new Map(), windowDates(TODAY, 7), TODAY)).toEqual([])
  })
})

describe('streak', () => {
  const floor = streakFloor(TODAY)

  it('counts fully taken days up to yesterday while today is open', () => {
    const days = [1, 2, 3].map((n) => addDays(TODAY, -n))
    const map = foldIntake(allTaken(days))
    expect(dayComplete(SAMPLE_COURSE, map, TODAY)).toBe(false)
    expect(streak(SAMPLE_COURSE, map, TODAY, floor)).toBe(3)
  })

  it('counts today once its last dose is taken', () => {
    const map = foldIntake(allTaken([TODAY, addDays(TODAY, -1)]))
    expect(streak(SAMPLE_COURSE, map, TODAY, floor)).toBe(2)
  })

  it('a skipped dose breaks the run', () => {
    const days = [1, 2].map((n) => addDays(TODAY, -n))
    const map = foldIntake([
      ...allTaken(days),
      intake(addDays(TODAY, -1), 'nasonex', '22:00', 'skipped'),
    ])
    expect(streak(SAMPLE_COURSE, map, TODAY, floor)).toBe(0)
  })

  it('stops at the floor and before the course began', () => {
    expect(floor).toBe('2026-11-01')
    const med = { ...GARDIMAX, startDate: '2026-12-16' }
    const map = foldIntake(allTaken(['2026-12-16', '2026-12-17'], [med]))
    expect(streak([med], map, TODAY, floor)).toBe(2)
  })
})

import { describe, expect, it } from 'vitest'

import { dayView, dosesOn, findDose, foldIntake, foldMeds, isScheduledOn, medState } from './course'
import type { MedsEntry } from './medication'
import { GARDIMAX, IMURPET, MULTILAC, NASONEX, SAMPLE_COURSE, SINUPRET, intake } from './testing'

const TODAY = '2026-12-18'
const NOON = { date: TODAY, time: '12:06' }

describe('foldMeds', () => {
  it('applies upserts and removals in order, in the order meds were added', () => {
    const entries: MedsEntry[] = [
      { op: 'upsert', med: NASONEX },
      { op: 'upsert', med: GARDIMAX },
      { op: 'upsert', med: { ...GARDIMAX, dose: 2 } },
      { op: 'upsert', med: SINUPRET },
      { op: 'remove', medId: 'sinupret' },
    ]
    expect(foldMeds(entries)).toEqual([{ ...GARDIMAX, dose: 2 }, NASONEX])
  })
})

describe('schedule', () => {
  it('schedules inside the course and before a pause', () => {
    expect(isScheduledOn(MULTILAC, '2026-12-12')).toBe(false)
    expect(isScheduledOn(MULTILAC, '2026-12-13')).toBe(true)
    expect(isScheduledOn(SINUPRET, '2026-12-31')).toBe(true)
    expect(isScheduledOn(SINUPRET, '2027-01-01')).toBe(false)
    expect(isScheduledOn(IMURPET, '2026-12-09')).toBe(true)
    expect(isScheduledOn(IMURPET, '2026-12-10')).toBe(false)
    expect(medState(IMURPET, TODAY)).toBe('paused')
    expect(medState(SINUPRET, '2027-01-02')).toBe('ended')
    expect(medState(MULTILAC, '2026-12-01')).toBe('upcoming')
    expect(medState(GARDIMAX, TODAY)).toBe('active')
  })

  it('lists the day by time, then by course order, without paused meds', () => {
    const doses = dosesOn(SAMPLE_COURSE, new Map(), TODAY)
    expect(doses.map((dose) => `${dose.time} ${dose.med.name}`)).toEqual([
      '10:00 Gardimax',
      '10:00 Nasonex',
      '10:00 Sinupret',
      '10:00 Multilac',
      '16:00 Gardimax',
      '16:00 Sinupret',
      '22:00 Gardimax',
      '22:00 Nasonex',
      '22:00 Sinupret',
    ])
  })

  it('the last event of a dose wins', () => {
    const map = foldIntake([
      intake(TODAY, 'gardimax', '10:00', 'taken'),
      intake(TODAY, 'gardimax', '10:00', 'pending'),
      intake(TODAY, 'nasonex', '10:00', 'skipped'),
    ])
    expect(findDose(SAMPLE_COURSE, map, TODAY, 'gardimax', '10:00')?.status).toBe('pending')
    expect(findDose(SAMPLE_COURSE, map, TODAY, 'nasonex', '10:00')?.status).toBe('skipped')
    expect(findDose(SAMPLE_COURSE, map, TODAY, 'nasonex', '16:00')).toBeNull()
    expect(findDose(SAMPLE_COURSE, map, TODAY, 'imurpet', '09:00')).toBeNull()
  })
})

describe('dayView', () => {
  it('groups open doses by time and flags the overdue ones (design state C)', () => {
    const map = foldIntake([
      intake(TODAY, 'gardimax', '10:00', 'taken'),
      intake(TODAY, 'nasonex', '10:00', 'taken'),
      intake(TODAY, 'sinupret', '10:00', 'pending', { movedTo: '14:30' }),
    ])
    const view = dayView(SAMPLE_COURSE, map, TODAY, NOON)
    expect(view.total).toBe(9)
    expect(view.done).toBe(2)
    expect(view.pending.map((group) => [group.time, group.overdue, group.doses.length])).toEqual([
      ['10:00', true, 1],
      ['14:30', false, 1],
      ['16:00', false, 2],
      ['22:00', false, 3],
    ])
    const moved = view.pending[1].doses[0]
    expect(moved).toMatchObject({ slot: '10:00', time: '14:30', movedTo: '14:30' })
    expect(view.completed.map((group) => group.time)).toEqual(['10:00'])
  })

  it('a past day is never overdue', () => {
    const view = dayView(SAMPLE_COURSE, new Map(), '2026-12-17', NOON)
    expect(view.pending.every((group) => !group.overdue)).toBe(true)
  })

  it('a taken dose keeps its recorded dose and time', () => {
    const map = foldIntake([
      intake(TODAY, 'sinupret', '10:00', 'taken', { dose: 1, takenAt: '10:05', note: 'после еды' }),
    ])
    const dose = findDose(SAMPLE_COURSE, map, TODAY, 'sinupret', '10:00')
    expect(dose).toMatchObject({ amount: 1, takenAt: '10:05', note: 'после еды', time: '10:00' })
  })
})

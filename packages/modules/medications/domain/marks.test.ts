import { describe, expect, it } from 'vitest'

import { doseKey, findDose } from './course'
import { intakeMark, moveMark } from './marks'
import type { IntakeEvent } from './medication'
import { NASONEX, SAMPLE_TODAY } from './testing'
import type { LocalMoment } from './time'

const NOW: LocalMoment = { date: SAMPLE_TODAY, time: '12:06', minutes: 726 }

function doseOf(date: string, event?: Partial<IntakeEvent>) {
  const intake = new Map<string, IntakeEvent>()
  if (event) {
    const full: IntakeEvent = {
      date,
      medId: NASONEX.id,
      slot: '10:00',
      status: 'pending',
      movedTo: null,
      takenAt: null,
      dose: null,
      note: null,
      ...event,
    }
    intake.set(doseKey(date, NASONEX.id, '10:00'), full)
  }
  const dose = findDose([NASONEX], intake, date, NASONEX.id, '10:00')
  if (dose === null) throw new Error('NASONEX is scheduled at 10:00')
  return dose
}

describe('intakeMark', () => {
  it('takes a dose of today now, at the planned dose', () => {
    expect(intakeMark({ dose: doseOf(SAMPLE_TODAY), status: 'taken', now: NOW })).toEqual({
      status: 'taken',
      movedTo: null,
      takenAt: '12:06',
      dose: 2,
      note: null,
    })
  })

  it('takes a dose of a past day at its slot', () => {
    const mark = intakeMark({ dose: doseOf('2026-12-17'), status: 'taken', now: NOW })
    expect(mark.takenAt).toBe('10:00')
  })

  it('keeps a given time and amount', () => {
    const mark = intakeMark({
      dose: doseOf(SAMPLE_TODAY),
      status: 'taken',
      now: NOW,
      takenAt: '09:40',
      amount: 1.5,
    })
    expect(mark).toMatchObject({ takenAt: '09:40', dose: 1.5 })
  })

  it('records neither time nor amount for a skip or an undo', () => {
    for (const status of ['skipped', 'pending'] as const) {
      const mark = intakeMark({
        dose: doseOf(SAMPLE_TODAY),
        status,
        now: NOW,
        takenAt: '09:40',
        amount: 1.5,
      })
      expect(mark).toEqual({ status, movedTo: null, takenAt: null, dose: null, note: null })
    }
  })

  it('ends a move', () => {
    const moved = doseOf(SAMPLE_TODAY, { movedTo: '13:00' })
    expect(moved.movedTo).toBe('13:00')
    expect(intakeMark({ dose: moved, status: 'taken', now: NOW }).movedTo).toBeNull()
  })

  it('keeps the previous note without one, trims a new one and clears on blank', () => {
    const noted = doseOf(SAMPLE_TODAY, { note: 'после еды' })
    expect(intakeMark({ dose: noted, status: 'taken', now: NOW }).note).toBe('после еды')
    expect(intakeMark({ dose: noted, status: 'taken', now: NOW, note: '  с водой ' }).note).toBe(
      'с водой',
    )
    expect(intakeMark({ dose: noted, status: 'taken', now: NOW, note: '   ' }).note).toBeNull()
  })
})

describe('moveMark', () => {
  it('leaves the dose open at the new time with its note', () => {
    const noted = doseOf(SAMPLE_TODAY, { note: 'после еды' })
    expect(moveMark(noted, '14:30')).toEqual({
      status: 'pending',
      movedTo: '14:30',
      takenAt: null,
      dose: null,
      note: 'после еды',
    })
    expect(moveMark(noted, null).movedTo).toBeNull()
  })
})

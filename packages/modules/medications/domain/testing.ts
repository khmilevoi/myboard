import type { IntakeEvent, Medication } from './medication'

/**
 * The design's sample course (page 14), for domain tests: «сейчас 12:06, пятница 18 декабря».
 * Kept in `domain/` so the server's and the card's tests read the same course.
 */
export const SAMPLE_TODAY = '2026-12-18'

export function sampleMed(
  overrides: Partial<Medication> & Pick<Medication, 'id' | 'name'>,
): Medication {
  return {
    form: 'tablet',
    dose: 1,
    times: ['10:00'],
    startDate: '2026-12-01',
    endDate: null,
    pausedFrom: null,
    createdAt: 1,
    ...overrides,
  }
}

export const GARDIMAX = sampleMed({
  id: 'gardimax',
  name: 'Gardimax',
  form: 'spray',
  dose: 1,
  times: ['10:00', '16:00', '22:00'],
  createdAt: 1,
})
export const NASONEX = sampleMed({
  id: 'nasonex',
  name: 'Nasonex',
  form: 'spray',
  dose: 2,
  times: ['10:00', '22:00'],
  createdAt: 2,
})
export const SINUPRET = sampleMed({
  id: 'sinupret',
  name: 'Sinupret',
  form: 'tablet',
  dose: 2,
  times: ['10:00', '16:00', '22:00'],
  endDate: '2026-12-31',
  createdAt: 3,
})
/** Started on Sunday the 13th. */
export const MULTILAC = sampleMed({
  id: 'multilac',
  name: 'Multilac',
  form: 'capsule',
  dose: 1,
  times: ['10:00'],
  startDate: '2026-12-13',
  createdAt: 4,
})
export const IMURPET = sampleMed({
  id: 'imurpet',
  name: 'Imurpet',
  form: 'capsule',
  times: ['09:00', '15:00', '21:00'],
  pausedFrom: '2026-12-10',
  createdAt: 5,
})

export const SAMPLE_COURSE = [GARDIMAX, NASONEX, SINUPRET, MULTILAC, IMURPET]

export function intake(
  date: string,
  medId: string,
  slot: string,
  status: IntakeEvent['status'],
  extra: Partial<IntakeEvent> = {},
): IntakeEvent {
  return {
    date,
    medId,
    slot,
    status,
    movedTo: null,
    takenAt: status === 'taken' ? slot : null,
    dose: null,
    note: null,
    ...extra,
  }
}

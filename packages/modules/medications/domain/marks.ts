import type { Dose } from './course'
import type { IntakeStatus } from './medication'
import type { LocalMoment } from './time'

/** What one intake event records about a dose, beyond which dose it is. */
export type DoseMark = {
  status: IntakeStatus
  movedTo: string | null
  takenAt: string | null
  dose: number | null
  note: string | null
}

/**
 * The mark that sets `dose` to `status`, as `markIntake` and a reminder's «Принял» record it. A mark
 * always ends a move. A taken dose defaults `takenAt` to now when it is today's (else to its slot)
 * and `amount` to the planned dose; any other status records neither. A `note` is trimmed and an
 * empty one clears the note; without one the previous note stays.
 */
export function intakeMark({
  dose,
  status,
  now,
  takenAt,
  amount,
  note,
}: {
  dose: Dose
  status: IntakeStatus
  now: LocalMoment
  takenAt?: string
  amount?: number
  note?: string
}): DoseMark {
  const taken = status === 'taken'
  return {
    status,
    movedTo: null,
    takenAt: taken ? (takenAt ?? (dose.date === now.date ? now.time : dose.slot)) : null,
    dose: taken ? (amount ?? dose.med.dose) : null,
    note: note === undefined ? dose.note : note.trim() || null,
  }
}

/** The mark that leaves `dose` open at `movedTo` (null: back at its slot), keeping its note. */
export function moveMark(dose: Dose, movedTo: string | null): DoseMark {
  return { status: 'pending', movedTo, takenAt: null, dose: null, note: dose.note }
}

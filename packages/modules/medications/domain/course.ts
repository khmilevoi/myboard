import type { IntakeEvent, IntakeStatus, Medication, MedsEntry } from './medication'

/** The current course: the `meds` log folded in order, in the order the meds were first added. */
export function foldMeds(entries: readonly MedsEntry[]): Medication[] {
  const byId = new Map<string, Medication>()
  for (const entry of entries) {
    if (entry.op === 'upsert') byId.set(entry.med.id, entry.med)
    else byId.delete(entry.medId)
  }
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt)
}

/** A med is scheduled on a date inside its course and before its pause. */
export function isScheduledOn(med: Medication, date: string): boolean {
  if (date < med.startDate) return false
  if (med.endDate !== null && date > med.endDate) return false
  if (med.pausedFrom !== null && date >= med.pausedFrom) return false
  return true
}

export type MedState = 'active' | 'paused' | 'ended' | 'upcoming'

export function medState(med: Medication, today: string): MedState {
  if (med.pausedFrom !== null && today >= med.pausedFrom) return 'paused'
  if (med.endDate !== null && today > med.endDate) return 'ended'
  if (today < med.startDate) return 'upcoming'
  return 'active'
}

export function doseKey(date: string, medId: string, slot: string): string {
  return `${date}|${medId}|${slot}`
}

/** The last event per dose. Events are in append order, so a later one replaces an earlier one. */
export function foldIntake(events: readonly IntakeEvent[]): Map<string, IntakeEvent> {
  const byDose = new Map<string, IntakeEvent>()
  for (const event of events) byDose.set(doseKey(event.date, event.medId, event.slot), event)
  return byDose
}

/** One scheduled dose of a day with its current mark. */
export type Dose = {
  med: Medication
  date: string
  /** The scheduled time; with `date` and the med it names the dose. */
  slot: string
  /** Where the dose sits now: `movedTo` while it is moved and pending, else the slot. */
  time: string
  status: IntakeStatus
  movedTo: string | null
  takenAt: string | null
  /** The recorded dose, else the planned one. */
  amount: number
  note: string | null
}

function toDose(med: Medication, date: string, slot: string, event: IntakeEvent | undefined): Dose {
  const status = event?.status ?? 'pending'
  const movedTo = status === 'pending' ? (event?.movedTo ?? null) : null
  return {
    med,
    date,
    slot,
    time: movedTo ?? slot,
    status,
    movedTo,
    takenAt: event?.takenAt ?? null,
    amount: event?.dose ?? med.dose,
    note: event?.note ?? null,
  }
}

/** Every dose of a day by the current course, ordered by time, then slot, then course order. */
export function dosesOn(
  meds: readonly Medication[],
  intake: ReadonlyMap<string, IntakeEvent>,
  date: string,
): Dose[] {
  const doses: Dose[] = []
  meds.forEach((med) => {
    if (!isScheduledOn(med, date)) return
    for (const slot of med.times) {
      doses.push(toDose(med, date, slot, intake.get(doseKey(date, med.id, slot))))
    }
  })
  const order = new Map(meds.map((med, index) => [med.id, index]))
  return doses.sort(
    (a, b) =>
      a.time.localeCompare(b.time) ||
      a.slot.localeCompare(b.slot) ||
      (order.get(a.med.id) ?? 0) - (order.get(b.med.id) ?? 0),
  )
}

/** One dose of the course on a date, or null when the med is not scheduled then or has no such slot. */
export function findDose(
  meds: readonly Medication[],
  intake: ReadonlyMap<string, IntakeEvent>,
  date: string,
  medId: string,
  slot: string,
): Dose | null {
  const med = meds.find((candidate) => candidate.id === medId)
  if (!med || !isScheduledOn(med, date) || !med.times.includes(slot)) return null
  return toDose(med, date, slot, intake.get(doseKey(date, medId, slot)))
}

export type DoseGroup = { time: string; overdue: boolean; doses: Dose[] }

export type DayView = {
  date: string
  total: number
  /** Marked doses (taken or skipped). */
  done: number
  taken: number
  /** Unmarked doses grouped by where they sit now; `overdue` only today, once the time passed. */
  pending: DoseGroup[]
  /** Marked doses grouped by their scheduled time. */
  completed: DoseGroup[]
}

function groupBy(doses: Dose[], timeOf: (dose: Dose) => string): { time: string; doses: Dose[] }[] {
  const groups: { time: string; doses: Dose[] }[] = []
  for (const dose of doses) {
    const time = timeOf(dose)
    const last = groups.at(-1)
    if (last && last.time === time) last.doses.push(dose)
    else groups.push({ time, doses: [dose] })
  }
  return groups
}

/**
 * A day of the course as the card shows it. `now` is the owner's local moment: a pending dose of
 * today whose time is earlier than now is overdue.
 */
export function dayView(
  meds: readonly Medication[],
  intake: ReadonlyMap<string, IntakeEvent>,
  date: string,
  now: { date: string; time: string },
): DayView {
  const doses = dosesOn(meds, intake, date)
  const open = doses.filter((dose) => dose.status === 'pending')
  const marked = doses
    .filter((dose) => dose.status !== 'pending')
    .sort((a, b) => a.slot.localeCompare(b.slot))
  return {
    date,
    total: doses.length,
    done: marked.length,
    taken: marked.filter((dose) => dose.status === 'taken').length,
    pending: groupBy(open, (dose) => dose.time).map((group) => ({
      ...group,
      overdue: date === now.date && group.time < now.time,
    })),
    completed: groupBy(marked, (dose) => dose.slot).map((group) => ({ ...group, overdue: false })),
  }
}

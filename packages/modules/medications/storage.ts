import type { WidgetServerStorage } from '@shared/widgets/contracts'

import { findDose, type Dose } from './domain/course'
import { MEDS_KEY, stockKey } from './domain/keys'
import type { IntakeEvent, Medication, MedsEntry, Settings } from './domain/medication'
import { readIntake, readMeds, readSettings } from './domain/store'
import { localMoment, monthOf, type LocalMoment } from './domain/time'
import { UnknownDoseError, UnknownMedError } from './errors'

/**
 * The reads and writes the actions and the reminder cron share, on one account's scope
 * (`m:medications:a:<accountId>:`). Only a storage failure or a public error is an Error.
 */

export const OK = { ok: true } as const

/** The meds of the course with the intake marks of some months. */
export type Course = { meds: Medication[]; intake: Map<string, IntakeEvent> }

/**
 * One account's course as a request sees it: the settings and the local "now" in their time zone,
 * read once when the reader opens, then the meds and the intake marks a request asks for.
 */
export class CourseReader {
  private constructor(
    readonly storage: WidgetServerStorage,
    readonly settings: Settings,
    readonly now: LocalMoment,
  ) {}

  static async open(storage: WidgetServerStorage, nowMs: number): Promise<Error | CourseReader> {
    const settings = await readSettings(storage)
    if (settings instanceof Error) return settings
    return new CourseReader(storage, settings, localMoment(nowMs, settings.timeZone))
  }

  /** Today's ISO date in the settings' time zone. */
  get today(): string {
    return this.now.date
  }

  meds(): Promise<Error | Medication[]> {
    return readMeds(this.storage)
  }

  intake(months: readonly string[]): Promise<Error | Map<string, IntakeEvent>> {
    return readIntake(this.storage, months)
  }

  /** The meds and the intake marks of `months`. */
  async course(months: readonly string[]): Promise<Error | Course> {
    const meds = await this.meds()
    if (meds instanceof Error) return meds
    const intake = await this.intake(months)
    if (intake instanceof Error) return intake
    return { meds, intake }
  }

  /** One dose of the course with its current mark, or unknown_dose. */
  async dose(date: string, medId: string, slot: string): Promise<Error | Dose> {
    const course = await this.course([monthOf(date)])
    if (course instanceof Error) return course
    const dose = findDose(course.meds, course.intake, date, medId, slot)
    if (dose === null) return new UnknownDoseError()
    return dose
  }

  /** The still-open doses among `items` on `date`; unknown or already marked ones are left out. */
  async openDoses(date: string, items: { medId: string; slot: string }[]): Promise<Error | Dose[]> {
    const course = await this.course([monthOf(date)])
    if (course instanceof Error) return course
    const doses: Dose[] = []
    for (const item of items) {
      const dose = findDose(course.meds, course.intake, date, item.medId, item.slot)
      if (dose && dose.status === 'pending') doses.push(dose)
    }
    return doses
  }
}

/** The med with `medId`, or unknown_med. */
export async function readMed(
  storage: WidgetServerStorage,
  medId: string,
): Promise<Error | Medication> {
  const meds = await readMeds(storage)
  if (meds instanceof Error) return meds
  const med = meds.find((candidate) => candidate.id === medId)
  if (!med) return new UnknownMedError()
  return med
}

export async function appendMed(
  storage: WidgetServerStorage,
  entry: MedsEntry,
): Promise<Error | void> {
  return storage.append(MEDS_KEY, entry)
}

/** Replaces one med with `change` applied, or answers unknown_med. */
export async function changeMed(
  storage: WidgetServerStorage,
  medId: string,
  change: (med: Medication) => Medication,
): Promise<Error | typeof OK> {
  const med = await readMed(storage, medId)
  if (med instanceof Error) return med
  const appended = await appendMed(storage, { op: 'upsert', med: change(med) })
  if (appended instanceof Error) return appended
  return OK
}

/** Sets a med's tracked stock; null stops tracking it. */
export async function writeStock(
  storage: WidgetServerStorage,
  medId: string,
  amount: number | null,
  nowMs: number,
): Promise<Error | void> {
  if (amount === null) return storage.delete(stockKey(medId))
  return storage.set(stockKey(medId), { amount, updatedAt: nowMs })
}

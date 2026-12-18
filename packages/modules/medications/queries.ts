import type { WidgetServerStorage } from '@shared/widgets/contracts'
import type { z } from 'zod'

import type { DoseView, medicationsActionSchemas } from './domain/actions'
import { dayView, dosesOn, medState, type Dose } from './domain/course'
import { medStats, streak, streakFloor, windowDates } from './domain/stats'
import { stockView } from './domain/stock'
import { readMeds, readStock } from './domain/store'
import { datesBetween, monthOf, monthsBetween, type LocalMoment } from './domain/time'
import { UnknownMedError } from './errors'
import { CourseReader, type Course } from './storage'

/**
 * The medications read queries. Each one reads the same keys and runs the same `domain/`
 * derivations the card's model does, so an agent sees what the card shows. "Today" is the date in
 * the account's `settings.timeZone`.
 */

export type QueryContext = { storage: WidgetServerStorage; nowMs: number }

type Actions = typeof medicationsActionSchemas
type Payload<A extends keyof Actions> = z.output<Actions[A]['payload']>
type Result<A extends keyof Actions> = Promise<Error | z.input<Actions[A]['result']>>

function toDoseView(dose: Dose, now: LocalMoment): DoseView {
  return {
    medId: dose.med.id,
    name: dose.med.name,
    form: dose.med.form,
    slot: dose.slot,
    time: dose.time,
    status: dose.status,
    movedTo: dose.movedTo,
    takenAt: dose.takenAt,
    dose: dose.amount,
    note: dose.note,
    overdue: dose.status === 'pending' && dose.date === now.date && dose.time < now.time,
  }
}

function toDaySchedule({ meds, intake }: Course, date: string, now: LocalMoment) {
  const view = dayView(meds, intake, date, now)
  return {
    date,
    total: view.total,
    done: view.done,
    doses: dosesOn(meds, intake, date).map((dose) => toDoseView(dose, now)),
  }
}

export async function listMeds({ storage, nowMs }: QueryContext): Result<'listMeds'> {
  const reader = await CourseReader.open(storage, nowMs)
  if (reader instanceof Error) return reader
  const meds = await reader.meds()
  if (meds instanceof Error) return meds
  const stocks = await Promise.all(meds.map((med) => readStock(storage, med.id)))
  const views = []
  for (const [index, med] of meds.entries()) {
    const amount = stocks[index]
    if (amount instanceof Error) return amount
    views.push({
      ...med,
      state: medState(med, reader.today),
      stock: amount === null ? null : stockView(amount, med),
    })
  }
  return { timeZone: reader.settings.timeZone, today: reader.today, meds: views }
}

export async function daySchedule(
  { storage, nowMs }: QueryContext,
  { date }: Payload<'daySchedule'>,
): Result<'daySchedule'> {
  const reader = await CourseReader.open(storage, nowMs)
  if (reader instanceof Error) return reader
  const day = date ?? reader.today
  const course = await reader.course([monthOf(day)])
  if (course instanceof Error) return course
  return toDaySchedule(course, day, reader.now)
}

/** The caller has already checked that the range is at most `HISTORY_MAX_DAYS` long. */
export async function history(
  { storage, nowMs }: QueryContext,
  { from, to }: Payload<'history'>,
): Result<'history'> {
  const reader = await CourseReader.open(storage, nowMs)
  if (reader instanceof Error) return reader
  const course = await reader.course(monthsBetween(from, to))
  if (course instanceof Error) return course
  return { days: datesBetween(from, to).map((date) => toDaySchedule(course, date, reader.now)) }
}

export async function stats(
  { storage, nowMs }: QueryContext,
  { days = 7 }: Payload<'stats'>,
): Result<'stats'> {
  const reader = await CourseReader.open(storage, nowMs)
  if (reader instanceof Error) return reader
  const today = reader.today
  const dates = windowDates(today, days)
  const floor = streakFloor(today)
  const earliest = dates[0] < floor ? dates[0] : floor
  const course = await reader.course(monthsBetween(earliest, today))
  if (course instanceof Error) return course
  const { meds, intake } = course
  return {
    from: dates[0],
    to: today,
    streak: streak(meds, intake, today, floor),
    meds: medStats(meds, intake, dates, today).map((entry) => ({
      medId: entry.med.id,
      name: entry.med.name,
      taken: entry.taken,
      due: entry.due,
      adherence: entry.due === 0 ? null : entry.taken / entry.due,
      grid: entry.rows,
    })),
  }
}

export async function stock(
  { storage }: QueryContext,
  { medId }: Payload<'stock'>,
): Result<'stock'> {
  const meds = await readMeds(storage)
  if (meds instanceof Error) return meds
  const chosen = medId === undefined ? meds : meds.filter((med) => med.id === medId)
  if (medId !== undefined && chosen.length === 0) return new UnknownMedError()
  const items = []
  for (const med of chosen) {
    const amount = await readStock(storage, med.id)
    if (amount instanceof Error) return amount
    const view = amount === null ? null : stockView(amount, med)
    items.push({
      medId: med.id,
      name: med.name,
      amount,
      daysLeft: view?.daysLeft ?? null,
      low: view?.low ?? false,
    })
  }
  return { items }
}

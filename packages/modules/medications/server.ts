import type { ModuleCronContext, ModuleServerContext } from '@shared/modules/contracts'
import { defineModuleServer } from '@shared/modules/contracts'
import type { WidgetServerStorage } from '@shared/widgets/contracts'
import { PublicWidgetError } from '@shared/widgets/public-error'

import { HISTORY_MAX_DAYS, type DoseView, type MedInput } from './domain/actions'
import { medicationsContract } from './domain/contract'
import { dayView, dosesOn, findDose, medState, type Dose } from './domain/course'
import { MEDS_KEY, SETTINGS_KEY, pushSentKey, stockKey } from './domain/keys'
import {
  PushSentSchema,
  type IntakeEvent,
  type Medication,
  type MedsEntry,
  type Settings,
} from './domain/medication'
import {
  SNOOZE_MINUTES,
  dueGroups,
  reminderNotification,
  shouldRemind,
  testNotification,
} from './domain/reminders'
import { medStats, streak, streakFloor, windowDates } from './domain/stats'
import { stockView } from './domain/stock'
import { markDose, readIntake, readMeds, readSettings, readStock } from './domain/store'
import {
  addMinutesInDay,
  datesBetween,
  daysBetween,
  localMoment,
  monthOf,
  monthsBetween,
  type LocalMoment,
} from './domain/time'

type Context = ModuleServerContext<'shared' | 'account'>

const OK = { ok: true } as const

/** How long a day's reminder bookkeeping is kept. */
const PUSH_SENT_TTL_MS = 3 * 86_400_000

function publicError(status: number, code: string, publicMessage: string): PublicWidgetError {
  return new PublicWidgetError({ status, code, publicMessage })
}

const unknownMed = () => publicError(404, 'unknown_med', 'No such medication in the course')
const unknownDose = () =>
  publicError(404, 'unknown_dose', 'That medication is not scheduled at that date and time')
const futureDate = () => publicError(422, 'future_date', 'A future day cannot be marked yet')

/** The account's settings and its local "now" in the settings' time zone. */
async function clock(
  storage: WidgetServerStorage,
  nowMs: number,
): Promise<Error | { settings: Settings; now: LocalMoment }> {
  const settings = await readSettings(storage)
  if (settings instanceof Error) return settings
  return { settings, now: localMoment(nowMs, settings.timeZone) }
}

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

function daySchedule(
  meds: Medication[],
  intake: ReadonlyMap<string, IntakeEvent>,
  date: string,
  now: LocalMoment,
) {
  const view = dayView(meds, intake, date, now)
  return {
    date,
    total: view.total,
    done: view.done,
    doses: dosesOn(meds, intake, date).map((dose) => toDoseView(dose, now)),
  }
}

async function appendMed(storage: WidgetServerStorage, entry: MedsEntry): Promise<Error | void> {
  return storage.append(MEDS_KEY, entry)
}

async function writeStock(
  storage: WidgetServerStorage,
  medId: string,
  amount: number | null,
  nowMs: number,
): Promise<Error | void> {
  if (amount === null) return storage.delete(stockKey(medId))
  return storage.set(stockKey(medId), { amount, updatedAt: nowMs })
}

function toMedication(input: MedInput, id: string, createdAt: number): Medication {
  return {
    id,
    name: input.name.trim(),
    form: input.form,
    dose: input.dose,
    times: input.times,
    startDate: input.startDate,
    endDate: input.endDate ?? null,
    pausedFrom: input.pausedFrom ?? null,
    createdAt,
  }
}

/** Replaces one med with `change` applied, or answers unknown_med. */
async function changeMed(
  storage: WidgetServerStorage,
  medId: string,
  change: (med: Medication) => Medication,
): Promise<Error | typeof OK> {
  const meds = await readMeds(storage)
  if (meds instanceof Error) return meds
  const med = meds.find((candidate) => candidate.id === medId)
  if (!med) return unknownMed()
  const appended = await appendMed(storage, { op: 'upsert', med: change(med) })
  if (appended instanceof Error) return appended
  return OK
}

/** The open doses of `items` on `date`, with the course they were found in. */
async function openDoses(
  storage: WidgetServerStorage,
  date: string,
  items: { medId: string; slot: string }[],
): Promise<Error | Dose[]> {
  const meds = await readMeds(storage)
  if (meds instanceof Error) return meds
  const intake = await readIntake(storage, [monthOf(date)])
  if (intake instanceof Error) return intake
  const doses: Dose[] = []
  for (const item of items) {
    const dose = findDose(meds, intake, date, item.medId, item.slot)
    if (dose && dose.status === 'pending') doses.push(dose)
  }
  return doses
}

type Handlers = Parameters<
  typeof defineModuleServer<typeof medicationsContract.actions, 'shared' | 'account'>
>[1]['handlers']

const handlers: Handlers = {
  listMeds: async (_payload, context) => {
    const storage = context.api.storage.account
    const time = await clock(storage, context.now())
    if (time instanceof Error) return time
    const meds = await readMeds(storage)
    if (meds instanceof Error) return meds
    const stocks = await Promise.all(meds.map((med) => readStock(storage, med.id)))
    const views = []
    for (const [index, med] of meds.entries()) {
      const amount = stocks[index]
      if (amount instanceof Error) return amount
      views.push({
        ...med,
        state: medState(med, time.now.date),
        stock: amount === null ? null : stockView(amount, med),
      })
    }
    return { timeZone: time.settings.timeZone, today: time.now.date, meds: views }
  },

  daySchedule: async ({ date }, context) => {
    const storage = context.api.storage.account
    const time = await clock(storage, context.now())
    if (time instanceof Error) return time
    const day = date ?? time.now.date
    const meds = await readMeds(storage)
    if (meds instanceof Error) return meds
    const intake = await readIntake(storage, [monthOf(day)])
    if (intake instanceof Error) return intake
    return daySchedule(meds, intake, day, time.now)
  },

  history: async ({ from, to }, context) => {
    if (daysBetween(from, to) + 1 > HISTORY_MAX_DAYS) {
      return publicError(422, 'range_too_long', `At most ${HISTORY_MAX_DAYS} days at once`)
    }
    const storage = context.api.storage.account
    const time = await clock(storage, context.now())
    if (time instanceof Error) return time
    const meds = await readMeds(storage)
    if (meds instanceof Error) return meds
    const intake = await readIntake(storage, monthsBetween(from, to))
    if (intake instanceof Error) return intake
    return { days: datesBetween(from, to).map((date) => daySchedule(meds, intake, date, time.now)) }
  },

  stats: async ({ days = 7 }, context) => {
    const storage = context.api.storage.account
    const time = await clock(storage, context.now())
    if (time instanceof Error) return time
    const today = time.now.date
    const dates = windowDates(today, days)
    const floor = streakFloor(today)
    const meds = await readMeds(storage)
    if (meds instanceof Error) return meds
    const earliest = dates[0] < floor ? dates[0] : floor
    const intake = await readIntake(storage, monthsBetween(earliest, today))
    if (intake instanceof Error) return intake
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
  },

  stock: async ({ medId }, context) => {
    const storage = context.api.storage.account
    const meds = await readMeds(storage)
    if (meds instanceof Error) return meds
    const chosen = medId === undefined ? meds : meds.filter((med) => med.id === medId)
    if (medId !== undefined && chosen.length === 0) return unknownMed()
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
  },

  getSettings: async (_payload, context) => readSettings(context.api.storage.account),

  upsertMed: async ({ med: input, stock }, context) => {
    const storage = context.api.storage.account
    if (input.endDate != null && input.endDate < input.startDate) {
      return publicError(422, 'invalid_course', 'The course cannot end before it starts')
    }
    let id = input.id
    let createdAt = context.now()
    if (id !== undefined) {
      const meds = await readMeds(storage)
      if (meds instanceof Error) return meds
      const existing = meds.find((candidate) => candidate.id === id)
      if (!existing) return unknownMed()
      createdAt = existing.createdAt
    } else {
      id = crypto.randomUUID()
    }
    const appended = await appendMed(storage, {
      op: 'upsert',
      med: toMedication(input, id, createdAt),
    })
    if (appended instanceof Error) return appended
    if (stock !== undefined) {
      const written = await writeStock(storage, id, stock, context.now())
      if (written instanceof Error) return written
    }
    return { id }
  },

  removeMed: async ({ medId }, context) => {
    const storage = context.api.storage.account
    const meds = await readMeds(storage)
    if (meds instanceof Error) return meds
    if (!meds.some((med) => med.id === medId)) return unknownMed()
    const appended = await appendMed(storage, { op: 'remove', medId })
    if (appended instanceof Error) return appended
    const removed = await storage.delete(stockKey(medId))
    if (removed instanceof Error) return removed
    return OK
  },

  pauseMed: async ({ medId, from }, context) => {
    const storage = context.api.storage.account
    const time = await clock(storage, context.now())
    if (time instanceof Error) return time
    return changeMed(storage, medId, (med) => ({ ...med, pausedFrom: from ?? time.now.date }))
  },

  resumeMed: async ({ medId }, context) =>
    changeMed(context.api.storage.account, medId, (med) => ({ ...med, pausedFrom: null })),

  markIntake: async ({ date, medId, slot, status, takenAt, dose, note }, context) => {
    const storage = context.api.storage.account
    const nowMs = context.now()
    const time = await clock(storage, nowMs)
    if (time instanceof Error) return time
    if (date > time.now.date) return futureDate()
    const meds = await readMeds(storage)
    if (meds instanceof Error) return meds
    const intake = await readIntake(storage, [monthOf(date)])
    if (intake instanceof Error) return intake
    const current = findDose(meds, intake, date, medId, slot)
    if (!current) return unknownDose()
    const taken = status === 'taken'
    const marked = await markDose(
      storage,
      current,
      {
        status,
        movedTo: null,
        takenAt: taken ? (takenAt ?? (date === time.now.date ? time.now.time : slot)) : null,
        dose: taken ? (dose ?? current.med.dose) : null,
        note: note === undefined ? current.note : note.trim() || null,
      },
      nowMs,
    )
    if (marked instanceof Error) return marked
    return { status, stock: marked.stock }
  },

  moveIntake: async ({ date, medId, slot, movedTo }, context) => {
    const storage = context.api.storage.account
    const nowMs = context.now()
    const time = await clock(storage, nowMs)
    if (time instanceof Error) return time
    if (date !== time.now.date) {
      return publicError(422, 'not_today', 'Only a dose of today can be moved')
    }
    const meds = await readMeds(storage)
    if (meds instanceof Error) return meds
    const intake = await readIntake(storage, [monthOf(date)])
    if (intake instanceof Error) return intake
    const current = findDose(meds, intake, date, medId, slot)
    if (!current) return unknownDose()
    const marked = await markDose(
      storage,
      current,
      {
        status: 'pending',
        movedTo: movedTo === slot ? null : movedTo,
        takenAt: null,
        dose: null,
        note: current.note,
      },
      nowMs,
    )
    if (marked instanceof Error) return marked
    return OK
  },

  setStock: async ({ medId, amount }, context) => {
    const storage = context.api.storage.account
    const meds = await readMeds(storage)
    if (meds instanceof Error) return meds
    if (!meds.some((med) => med.id === medId)) return unknownMed()
    const written = await writeStock(storage, medId, amount, context.now())
    if (written instanceof Error) return written
    return OK
  },

  updateSettings: async (change, context) => {
    const storage = context.api.storage.account
    const current = await readSettings(storage)
    if (current instanceof Error) return current
    const next: Settings = {
      reminders: change.reminders ?? current.reminders,
      repeatMinutes: change.repeatMinutes ?? current.repeatMinutes,
      timeZone: change.timeZone ?? current.timeZone,
    }
    const written = await storage.set(SETTINGS_KEY, next)
    if (written instanceof Error) return written
    return next
  },

  pushAction: async ({ date, items, action }, context) => {
    const storage = context.api.storage.account
    const nowMs = context.now()
    const time = await clock(storage, nowMs)
    if (time instanceof Error) return time
    // A snooze after midnight has no day left to move the dose into; a take still records it.
    if (action === 'snooze' && date !== time.now.date) return { updated: 0 }
    if (date > time.now.date) return futureDate()
    const doses = await openDoses(storage, date, items)
    if (doses instanceof Error) return doses
    const movedTo = addMinutesInDay(time.now.time, SNOOZE_MINUTES)
    for (const dose of doses) {
      const marked = await markDose(
        storage,
        dose,
        action === 'take'
          ? {
              status: 'taken',
              movedTo: null,
              takenAt: date === time.now.date ? time.now.time : dose.slot,
              dose: dose.med.dose,
              note: dose.note,
            }
          : { status: 'pending', movedTo, takenAt: null, dose: null, note: dose.note },
        nowMs,
      )
      if (marked instanceof Error) return marked
    }
    return { updated: doses.length }
  },

  testReminder: async (_payload, context) => {
    if (!context.viewer) {
      return publicError(401, 'account_required', 'Sign in to send a test reminder')
    }
    const sent = await context.api.push.notify(context.viewer.accountId, testNotification())
    if (sent instanceof Error) return sent
    return { delivered: sent.delivered }
  },
}

/**
 * One account's reminder pass: every due group of today that was never sent, or was sent at least
 * `repeatMinutes` ago, goes out again until its doses are marked, moved or skipped. The send times
 * live in `push/sent/<date>`, so a catch-up run or a second run in the same minute sends nothing
 * twice; a new day starts with an empty record and yesterday's groups are never sent again.
 */
export async function remindAccount(
  context: ModuleCronContext,
  accountId: string,
  nowMs: number,
): Promise<Error | void> {
  const subscribed = await context.api.push.hasSubscribers(accountId)
  if (subscribed instanceof Error) return subscribed
  if (!subscribed) return
  const storage = context.api.accounts.storage(accountId)
  const time = await clock(storage, nowMs)
  if (time instanceof Error) return time
  if (!time.settings.reminders) return
  const meds = await readMeds(storage)
  if (meds instanceof Error) return meds
  if (meds.length === 0) return
  const intake = await readIntake(storage, [monthOf(time.now.date)])
  if (intake instanceof Error) return intake
  const groups = dueGroups(meds, intake, time.now)
  if (groups.length === 0) return

  const key = pushSentKey(time.now.date)
  const stored = await storage.get(key, PushSentSchema)
  if (stored instanceof Error) return stored
  const sent = { ...stored }
  let changed = false
  let failure: Error | null = null
  for (const group of groups) {
    if (!shouldRemind(sent[group.time], nowMs, time.settings.repeatMinutes)) continue
    const result = await context.api.push.notify(
      accountId,
      reminderNotification(time.now.date, group),
    )
    if (result instanceof Error) {
      failure ??= result
      continue
    }
    sent[group.time] = nowMs
    changed = true
  }
  if (changed) {
    const written = await storage.set(key, sent, { ttlMs: PUSH_SENT_TTL_MS })
    if (written instanceof Error) return written
  }
  if (failure) return failure
}

/** Every account in turn; one account's failure never stops the others. */
export async function runReminders(context: ModuleCronContext): Promise<Error | void> {
  const accounts = await context.api.accounts.list()
  if (accounts instanceof Error) return accounts
  const nowMs = context.now()
  const failures: Error[] = []
  for (const accountId of accounts) {
    const result = await remindAccount(context, accountId, nowMs).catch((cause: unknown) =>
      cause instanceof Error ? cause : new Error(String(cause)),
    )
    if (result instanceof Error) failures.push(result)
  }
  if (failures.length > 0) {
    return new AggregateError(
      failures,
      `Medication reminders failed for ${failures.length} account(s)`,
    )
  }
}

const medicationsServer = defineModuleServer(medicationsContract, {
  handlers,
  crons: {
    remind: { schedule: '* * * * *', timeZone: 'Europe/Warsaw', run: runReminders },
  },
})

export type MedicationsServerContext = Context

export default medicationsServer

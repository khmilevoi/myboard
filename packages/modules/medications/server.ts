import {
  defineModuleServer,
  type ModuleContextOf,
  type ModuleHandlers,
} from '@shared/modules/contracts'

import { HISTORY_MAX_DAYS, type MedInput } from './domain/actions'
import { medicationsContract } from './domain/contract'
import { SETTINGS_KEY, stockKey } from './domain/keys'
import { intakeMark, moveMark } from './domain/marks'
import type { Medication, Settings } from './domain/medication'
import { SNOOZE_MINUTES, testNotification } from './domain/reminders'
import { markDose, readSettings } from './domain/store'
import { addMinutesInDay, daysBetween } from './domain/time'
import {
  FutureDateError,
  InvalidCourseError,
  NotTodayError,
  RangeTooLongError,
  SignInRequiredError,
} from './errors'
import { daySchedule, history, listMeds, stats, stock, type QueryContext } from './queries'
import { runReminders } from './reminder-cron'
import { CourseReader, OK, appendMed, changeMed, readMed, writeStock } from './storage'

export type MedicationsServerContext = ModuleContextOf<typeof medicationsContract>

/** Everything the course holds is the caller's own: every action reads its account scope. */
function queryContext(context: MedicationsServerContext): QueryContext {
  return { storage: context.api.storage.account, nowMs: context.now() }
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

const handlers: ModuleHandlers<typeof medicationsContract> = {
  listMeds: (_payload, context) => listMeds(queryContext(context)),

  daySchedule: (payload, context) => daySchedule(queryContext(context), payload),

  history: (payload, context) => {
    if (daysBetween(payload.from, payload.to) + 1 > HISTORY_MAX_DAYS) {
      return new RangeTooLongError()
    }
    return history(queryContext(context), payload)
  },

  stats: (payload, context) => stats(queryContext(context), payload),

  stock: (payload, context) => stock(queryContext(context), payload),

  getSettings: (_payload, context) => readSettings(context.api.storage.account),

  upsertMed: async ({ med: input, stock: amount }, context) => {
    const storage = context.api.storage.account
    if (input.endDate != null && input.endDate < input.startDate) return new InvalidCourseError()
    const existing = input.id === undefined ? null : await readMed(storage, input.id)
    if (existing instanceof Error) return existing
    const id = existing?.id ?? crypto.randomUUID()
    const createdAt = existing?.createdAt ?? context.now()
    const appended = await appendMed(storage, {
      op: 'upsert',
      med: toMedication(input, id, createdAt),
    })
    if (appended instanceof Error) return appended
    if (amount !== undefined) {
      const written = await writeStock(storage, id, amount, context.now())
      if (written instanceof Error) return written
    }
    return { id }
  },

  removeMed: async ({ medId }, context) => {
    const storage = context.api.storage.account
    const med = await readMed(storage, medId)
    if (med instanceof Error) return med
    const appended = await appendMed(storage, { op: 'remove', medId })
    if (appended instanceof Error) return appended
    const removed = await storage.delete(stockKey(medId))
    if (removed instanceof Error) return removed
    return OK
  },

  pauseMed: async ({ medId, from }, context) => {
    const storage = context.api.storage.account
    const reader = await CourseReader.open(storage, context.now())
    if (reader instanceof Error) return reader
    return changeMed(storage, medId, (med) => ({ ...med, pausedFrom: from ?? reader.today }))
  },

  resumeMed: ({ medId }, context) =>
    changeMed(context.api.storage.account, medId, (med) => ({ ...med, pausedFrom: null })),

  markIntake: async ({ date, medId, slot, status, takenAt, dose: amount, note }, context) => {
    const storage = context.api.storage.account
    const nowMs = context.now()
    const reader = await CourseReader.open(storage, nowMs)
    if (reader instanceof Error) return reader
    if (date > reader.today) return new FutureDateError()
    const dose = await reader.dose(date, medId, slot)
    if (dose instanceof Error) return dose
    const mark = intakeMark({ dose, status, now: reader.now, takenAt, amount, note })
    const marked = await markDose(storage, dose, mark, nowMs)
    if (marked instanceof Error) return marked
    return { status, stock: marked.stock }
  },

  moveIntake: async ({ date, medId, slot, movedTo }, context) => {
    const storage = context.api.storage.account
    const nowMs = context.now()
    const reader = await CourseReader.open(storage, nowMs)
    if (reader instanceof Error) return reader
    if (date !== reader.today) return new NotTodayError()
    const dose = await reader.dose(date, medId, slot)
    if (dose instanceof Error) return dose
    // Moving a dose back to its own slot ends the move.
    const marked = await markDose(
      storage,
      dose,
      moveMark(dose, movedTo === slot ? null : movedTo),
      nowMs,
    )
    if (marked instanceof Error) return marked
    return OK
  },

  setStock: async ({ medId, amount }, context) => {
    const storage = context.api.storage.account
    const med = await readMed(storage, medId)
    if (med instanceof Error) return med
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
    const reader = await CourseReader.open(storage, nowMs)
    if (reader instanceof Error) return reader
    // A snooze after midnight has no day left to move the dose into; a take still records it.
    if (action === 'snooze' && date !== reader.today) return { updated: 0 }
    if (date > reader.today) return new FutureDateError()
    const doses = await reader.openDoses(date, items)
    if (doses instanceof Error) return doses
    const snoozedTo = addMinutesInDay(reader.now.time, SNOOZE_MINUTES)
    for (const dose of doses) {
      const mark =
        action === 'take'
          ? intakeMark({ dose, status: 'taken', now: reader.now })
          : moveMark(dose, snoozedTo)
      const marked = await markDose(storage, dose, mark, nowMs)
      if (marked instanceof Error) return marked
    }
    return { updated: doses.length }
  },

  testReminder: async (_payload, context) => {
    if (!context.viewer) return new SignInRequiredError()
    const sent = await context.api.push.notify(context.viewer.accountId, testNotification())
    if (sent instanceof Error) return sent
    return { delivered: sent.delivered }
  },
}

const medicationsServer = defineModuleServer(medicationsContract, {
  handlers,
  crons: {
    remind: { schedule: '* * * * *', timeZone: 'Europe/Warsaw', run: runReminders },
  },
})

export default medicationsServer

import type { InferWidgetEvents } from '@shared/widgets/contracts'
import { z } from 'zod'

import {
  ClockTimeSchema,
  DoseSchema,
  INTAKE_STATUSES,
  IsoDateSchema,
  MED_FORMS,
  MED_NAME_MAX,
  MedIdSchema,
  NOTE_MAX,
  STOCK_MAX,
  SettingsSchema,
  TimeZoneSchema,
  TimesSchema,
} from './medication'

/** The longest range `history` answers, in days. */
export const HISTORY_MAX_DAYS = 92
/** The longest window `stats` answers, in days. */
export const STATS_MAX_DAYS = 31

/** For the queries whose results carry dates and times; payload fields describe their own. */
const LOCAL_TIME =
  'Dates are ISO `YYYY-MM-DD`; times are local wall-clock `HH:MM` in `settings.timeZone`.'

const MedIdFieldSchema = MedIdSchema.describe('Med id, from `medications.listMeds`.')
const DayFieldSchema = IsoDateSchema.describe('ISO `YYYY-MM-DD` day in `settings.timeZone`.')
const SlotFieldSchema = ClockTimeSchema.describe(
  'The scheduled `HH:MM` that names the dose (its `slot` in `medications.daySchedule`).',
)
const ClockFieldSchema = ClockTimeSchema.describe(
  'Local wall-clock `HH:MM` in `settings.timeZone`.',
)

const OkSchema = z.object({ ok: z.literal(true) })
const MedStateSchema = z.enum(['active', 'paused', 'ended', 'upcoming'])
const StockViewSchema = z.object({
  amount: z.number(),
  daysLeft: z.number().int(),
  low: z.boolean(),
})

const MedViewSchema = z.object({
  id: MedIdSchema,
  name: z.string(),
  form: z.enum(MED_FORMS),
  dose: z.number(),
  times: z.array(z.string()),
  startDate: z.string(),
  endDate: z.string().nullable(),
  pausedFrom: z.string().nullable(),
  createdAt: z.number(),
  state: MedStateSchema,
  /** The tracked stock, or null when none is tracked. */
  stock: StockViewSchema.nullable(),
})

const DoseViewSchema = z.object({
  medId: z.string(),
  name: z.string(),
  form: z.enum(MED_FORMS),
  slot: z.string(),
  time: z.string(),
  status: z.enum(INTAKE_STATUSES),
  movedTo: z.string().nullable(),
  takenAt: z.string().nullable(),
  dose: z.number(),
  note: z.string().nullable(),
  overdue: z.boolean(),
})
export type DoseView = z.infer<typeof DoseViewSchema>

const DayScheduleSchema = z.object({
  date: z.string(),
  total: z.number().int(),
  done: z.number().int(),
  doses: z.array(DoseViewSchema),
})

const StatCellSchema = z.enum(['ok', 'no', 'q', 'pd', 'none'])

/** A med as `upsertMed` takes it: without `id` it is created, with one it replaces that med. */
export const MedInputSchema = z.object({
  id: MedIdFieldSchema.optional(),
  name: z.string().trim().min(1).max(MED_NAME_MAX),
  form: z.enum(MED_FORMS),
  dose: DoseSchema,
  times: TimesSchema,
  startDate: DayFieldSchema,
  endDate: DayFieldSchema.nullable().optional(),
  pausedFrom: DayFieldSchema.nullable().optional(),
})
export type MedInput = z.infer<typeof MedInputSchema>

const StockAmountSchema = z.number().min(0).max(STOCK_MAX)

const DoseRefSchema = z.object({ medId: MedIdFieldSchema, slot: SlotFieldSchema })

export const medicationsActionSchemas = {
  listMeds: {
    kind: 'query',
    description: [
      'The caller’s medication course: every med with its schedule (dose per intake, the daily `times`),',
      'start/end and pause dates, its state today (active, paused, ended, upcoming) and its tracked stock.',
      LOCAL_TIME,
    ].join(' '),
    payload: z.object({}),
    result: z.object({ timeZone: z.string(), today: z.string(), meds: z.array(MedViewSchema) }),
  },
  daySchedule: {
    kind: 'query',
    description: [
      'Every scheduled dose of one day with its mark.',
      '`slot` is the scheduled time that names the dose (with `date` and `medId`);',
      '`time` is where it sits now (`movedTo` while moved);',
      '`status` is taken, skipped or pending;',
      '`overdue` is a pending dose of today whose time has passed.',
      '`date` defaults to today.',
      LOCAL_TIME,
    ].join(' '),
    payload: z.object({ date: DayFieldSchema.optional() }),
    result: DayScheduleSchema,
  },
  history: {
    kind: 'query',
    description: [
      `The day schedules of every date in \`[from, to]\`, inclusive, at most ${HISTORY_MAX_DAYS} days,`,
      'each as `medications.daySchedule` answers it.',
      LOCAL_TIME,
    ].join(' '),
    payload: z
      .object({ from: DayFieldSchema, to: DayFieldSchema })
      .refine((p) => p.from <= p.to, { message: 'from must not be after to', path: ['from'] }),
    result: z.object({ days: z.array(DayScheduleSchema) }),
  },
  stats: {
    kind: 'query',
    description: [
      'Adherence over the last `days` days ending today (default 7).',
      'Per med: the taken and due counts (due = taken + skipped + unmarked past doses) and a grid of',
      'cells per scheduled time and date — ok taken, no skipped, q unmarked past dose, pd open today',
      'or later, none not scheduled. Also the streak of consecutive fully-taken days.',
      LOCAL_TIME,
    ].join(' '),
    payload: z.object({ days: z.number().int().min(1).max(STATS_MAX_DAYS).optional() }),
    result: z.object({
      from: z.string(),
      to: z.string(),
      streak: z.number().int(),
      meds: z.array(
        z.object({
          medId: z.string(),
          name: z.string(),
          taken: z.number().int(),
          due: z.number().int(),
          adherence: z.number().nullable(),
          grid: z.array(
            z.object({
              slot: z.string(),
              cells: z.array(z.object({ date: z.string(), cell: StatCellSchema })),
            }),
          ),
        }),
      ),
    }),
  },
  stock: {
    kind: 'query',
    description: [
      'Tracked stock per med (or of one med): the amount in the med’s units, the whole days it lasts at',
      'the planned dose, and `low` when less than three days are left. `amount` is null when not tracked.',
    ].join(' '),
    payload: z.object({ medId: MedIdFieldSchema.optional() }),
    result: z.object({
      items: z.array(
        z.object({
          medId: z.string(),
          name: z.string(),
          amount: z.number().nullable(),
          daysLeft: z.number().int().nullable(),
          low: z.boolean(),
        }),
      ),
    }),
  },
  getSettings: {
    kind: 'query',
    description: [
      'Reminder settings: `reminders` on/off, `repeatMinutes` (5, 10, 15 or 30) between repeats of an',
      'unconfirmed reminder, and the IANA `timeZone` all local dates and times are in.',
    ].join(' '),
    payload: z.object({}),
    result: SettingsSchema,
  },
  upsertMed: {
    kind: 'command',
    description: [
      'Creates a med (no `med.id`) or replaces the med with that id.',
      '`dose` is units per intake in steps of 0.25; `times` are 1–12 distinct ascending `HH:MM`;',
      '`endDate` and `pausedFrom` default to null.',
      '`stock`, when given, sets the tracked stock (null stops tracking). Answers the id.',
    ].join(' '),
    payload: z.object({ med: MedInputSchema, stock: StockAmountSchema.nullable().optional() }),
    result: z.object({ id: MedIdSchema }),
  },
  removeMed: {
    kind: 'command',
    description: [
      'Removes a med from the course and forgets its stock.',
      'Its past marks stay in the log but are no longer shown.',
    ].join(' '),
    payload: z.object({ medId: MedIdFieldSchema }),
    result: OkSchema,
  },
  pauseMed: {
    kind: 'command',
    description:
      'Pauses a med from `from` (default today) on: it is not scheduled from that date until resumed.',
    payload: z.object({ medId: MedIdFieldSchema, from: DayFieldSchema.optional() }),
    result: OkSchema,
  },
  resumeMed: {
    kind: 'command',
    description: 'Resumes a paused med: it is scheduled again on every date of its course.',
    payload: z.object({ medId: MedIdFieldSchema }),
    result: OkSchema,
  },
  markIntake: {
    kind: 'command',
    description: [
      'Marks one dose as taken, skipped, or pending (= undo).',
      'Taken defaults `takenAt` to now and `dose` to the planned one, and takes the dose out of the',
      'tracked stock; undoing or skipping a taken dose puts it back. Only today and past days.',
      'Answers the stock after the mark (null when not tracked).',
    ].join(' '),
    payload: z.object({
      date: DayFieldSchema,
      medId: MedIdFieldSchema,
      slot: SlotFieldSchema,
      status: z.enum(INTAKE_STATUSES),
      takenAt: ClockFieldSchema.optional(),
      dose: DoseSchema.optional(),
      note: z.string().max(NOTE_MAX).optional(),
    }),
    result: z.object({ status: z.enum(INTAKE_STATUSES), stock: z.number().nullable() }),
  },
  moveIntake: {
    kind: 'command',
    description: [
      'Moves an open dose of today to `movedTo`, a later or earlier time of the same day;',
      'it stays pending and is reminded at the new time. A taken dose is put back into stock.',
    ].join(' '),
    payload: z.object({
      date: DayFieldSchema,
      medId: MedIdFieldSchema,
      slot: SlotFieldSchema,
      movedTo: ClockFieldSchema,
    }),
    result: OkSchema,
  },
  setStock: {
    kind: 'command',
    description:
      'Sets a med’s tracked stock in its own units (tablets, puffs, ml …); null stops tracking it.',
    payload: z.object({ medId: MedIdFieldSchema, amount: StockAmountSchema.nullable() }),
    result: OkSchema,
  },
  updateSettings: {
    kind: 'command',
    description: [
      'Changes reminder settings; omitted fields stay. `repeatMinutes` is 5, 10, 15 or 30;',
      '`timeZone` an IANA zone that every local date and time is read in. Answers the settings now stored.',
    ].join(' '),
    payload: z.object({
      reminders: z.boolean().optional(),
      repeatMinutes: SettingsSchema.shape.repeatMinutes.optional(),
      timeZone: TimeZoneSchema.optional(),
    }),
    result: SettingsSchema,
  },
  pushAction: {
    kind: 'command',
    description: [
      'Called by the reminder notification’s buttons: `take` marks every still-open dose of `items`',
      'taken (as `medications.markIntake` would), `snooze` moves them 30 minutes later today.',
      '`date`, `time` and `items` come from the notification. Answers how many doses changed.',
    ].join(' '),
    payload: z.object({
      date: DayFieldSchema,
      time: ClockFieldSchema,
      items: z.array(DoseRefSchema).min(1).max(48),
      action: z.enum(['take', 'snooze']),
    }),
    result: z.object({ updated: z.number().int() }),
  },
  testReminder: {
    kind: 'command',
    description: [
      'Sends a sample reminder to every device of the caller that has reminders on.',
      'Answers how many devices got it.',
    ].join(' '),
    payload: z.object({}),
    result: z.object({ delivered: z.number().int() }),
  },
} as const

export type MedicationsActions = InferWidgetEvents<typeof medicationsActionSchemas>

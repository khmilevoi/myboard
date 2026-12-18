import { z } from 'zod'

import { isClockTime, isIsoDate, isValidTimeZone } from './time'

export const MED_FORMS = [
  'tablet',
  'capsule',
  'spray',
  'drops',
  'injection',
  'liquid',
  'other',
] as const
export type MedForm = (typeof MED_FORMS)[number]

export const MED_NAME_MAX = 60
export const DOSE_MIN = 0.25
export const DOSE_MAX = 100
export const DOSE_STEP = 0.25
export const TIMES_MAX = 12
export const NOTE_MAX = 200
export const STOCK_MAX = 100_000

export const IsoDateSchema = z.string().refine(isIsoDate, 'expected an ISO date YYYY-MM-DD')
export const ClockTimeSchema = z.string().refine(isClockTime, 'expected a local time HH:MM')
export const MedIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
export const TimeZoneSchema = z.string().refine(isValidTimeZone, 'expected an IANA time zone')

export const DoseSchema = z
  .number()
  .min(DOSE_MIN)
  .max(DOSE_MAX)
  .refine((value) => Number.isInteger(value / DOSE_STEP), `a multiple of ${DOSE_STEP}`)

/** 1–12 distinct `HH:MM` times, ascending. */
export const TimesSchema = z
  .array(ClockTimeSchema)
  .min(1)
  .max(TIMES_MAX)
  .refine(
    (times) => times.every((time, index) => index === 0 || times[index - 1] < time),
    'times must be distinct and ascending',
  )

export const MedicationSchema = z.object({
  id: MedIdSchema,
  name: z.string().trim().min(1).max(MED_NAME_MAX),
  form: z.enum(MED_FORMS),
  /** Units per intake (tablets, puffs, drops, ml …), in steps of 0.25. */
  dose: DoseSchema,
  times: TimesSchema,
  startDate: IsoDateSchema,
  endDate: IsoDateSchema.nullable(),
  /** Not scheduled from this date on, until resumed. */
  pausedFrom: IsoDateSchema.nullable(),
  createdAt: z.number().int().nonnegative(),
})
export type Medication = z.infer<typeof MedicationSchema>

export const MedsEntrySchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('upsert'), med: MedicationSchema }),
  z.object({ op: z.literal('remove'), medId: MedIdSchema }),
])
export type MedsEntry = z.infer<typeof MedsEntrySchema>

export const INTAKE_STATUSES = ['taken', 'skipped', 'pending'] as const
export type IntakeStatus = (typeof INTAKE_STATUSES)[number]

/**
 * One mark on one scheduled dose: the dose is `(date, medId, slot)`, `slot` being the scheduled
 * time. The last event per dose wins; `pending` undoes a mark, and `pending` with `movedTo` moves
 * the dose to another time of the same day.
 */
export const IntakeEventSchema = z.object({
  date: IsoDateSchema,
  medId: MedIdSchema,
  slot: ClockTimeSchema,
  status: z.enum(INTAKE_STATUSES),
  movedTo: ClockTimeSchema.nullable(),
  takenAt: ClockTimeSchema.nullable(),
  dose: DoseSchema.nullable(),
  note: z.string().max(NOTE_MAX).nullable(),
})
export type IntakeEvent = z.infer<typeof IntakeEventSchema>

/**
 * A ledger read keeps every entry that parses and drops the rest, so one malformed entry (written
 * by an older or newer client) never blanks the whole course.
 */
function tolerantLedger<T>(entry: z.ZodType<T>) {
  return z.array(z.unknown()).transform((items) =>
    items.flatMap((item) => {
      const parsed = entry.safeParse(item)
      return parsed.success ? [parsed.data] : []
    }),
  )
}

export const MedsLedgerSchema = tolerantLedger(MedsEntrySchema)
export const IntakeLedgerSchema = tolerantLedger(IntakeEventSchema)

export const StockSchema = z.object({
  amount: z.number().min(0).max(STOCK_MAX),
  updatedAt: z.number().int().nonnegative(),
})
export type Stock = z.infer<typeof StockSchema>

export const REPEAT_MINUTES = [5, 10, 15, 30] as const
export type RepeatMinutes = (typeof REPEAT_MINUTES)[number]

export const SettingsSchema = z.object({
  reminders: z.boolean(),
  repeatMinutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(30)]),
  timeZone: TimeZoneSchema,
})
export type Settings = z.infer<typeof SettingsSchema>

export const DEFAULT_SETTINGS: Settings = {
  reminders: true,
  repeatMinutes: 10,
  timeZone: 'Europe/Warsaw',
}

/** `push/sent/<date>`: the last send per reminder time, in epoch ms. */
export const PushSentSchema = z.record(z.string(), z.number())
export type PushSent = z.infer<typeof PushSentSchema>

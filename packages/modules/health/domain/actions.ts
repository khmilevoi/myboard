import type { InferWidgetEvents } from '@shared/widgets/contracts'
import { z } from 'zod'

import { MAX_RANGE_MONTHS, MAX_TIMESTAMP, monthSpan } from './keys'
import { MeasurementSchema } from './measurement'
import { METRIC_KINDS } from './metrics'
import { NutritionSummarySchema, NutritionWeekSchema } from './nutrition'
import { ProfileSchema } from './profile'

const OkSchema = z.object({ ok: z.literal(true) })
const MetricKindSchema = z.enum(METRIC_KINDS)

const ListMeasurementsPayloadSchema = z
  .object({
    kinds: z
      .array(MetricKindSchema)
      .min(1)
      .optional()
      .describe('Only measurements carrying at least one of these metrics; omit for all.'),
    from: z
      .number()
      .int()
      .nonnegative()
      .max(MAX_TIMESTAMP)
      .describe('Range start, epoch milliseconds, inclusive.'),
    to: z
      .number()
      .int()
      .nonnegative()
      .max(MAX_TIMESTAMP)
      .describe('Range end, epoch milliseconds, inclusive.'),
  })
  .refine((p) => p.from <= p.to, { message: 'from must not be after to', path: ['from'] })
  .refine((p) => p.from > p.to || monthSpan(p.from, p.to) <= MAX_RANGE_MONTHS, {
    message: `range must not span more than ${MAX_RANGE_MONTHS} months`,
    path: ['to'],
  })

export const healthActionSchemas = {
  getProfile: {
    payload: z.object({}),
    result: ProfileSchema.nullable(),
    kind: 'query',
    description:
      "Reads the signed-in account's own health profile (height in cm, ISO YYYY-MM-DD birth date, " +
      'sex), or null when none is set. Private to the account; needs a live session.',
  },
  setProfile: {
    payload: ProfileSchema,
    result: OkSchema,
    kind: 'command',
    description:
      "Overwrites the signed-in account's own health profile: `heightCm` 100-250, `birthDate` ISO " +
      'YYYY-MM-DD in the past, `sex` male|female. Private to the account; needs a live session.',
  },
  listMeasurements: {
    payload: ListMeasurementsPayloadSchema,
    result: z.array(MeasurementSchema),
    kind: 'query',
    description:
      "Lists the signed-in account's body measurements (from its smart scale) taken between `from` " +
      'and `to` (epoch ms, inclusive, at most ' +
      `${MAX_RANGE_MONTHS} months apart), oldest first, ` +
      'optionally only those carrying one of `kinds`. Each has `takenAt` (epoch ms) and `metrics` ' +
      'keyed by kind with value and unit. Private to the account.',
  },
  latestMeasurement: {
    payload: z.object({ kind: MetricKindSchema }),
    result: MeasurementSchema.nullable(),
    kind: 'query',
    description:
      "Reads the signed-in account's most recent measurement carrying metric `kind` (weight, bmi, " +
      'body-fat, body-water, muscle, bone-mass, basal-metabolism), or null when there is none. ' +
      'Private to the account.',
  },
  getNutrition: {
    payload: z.object({}),
    result: NutritionWeekSchema.nullable(),
    kind: 'query',
    description:
      "Reads the signed-in account's stored nutrition week (the latest imported one): `weekStart` " +
      'Monday (ISO YYYY-MM-DD), seven `days` with eaten and expended kcal, the kcal target and ' +
      'workouts; null when nothing was imported. Private to the account.',
  },
  nutritionSummary: {
    payload: z.object({}),
    result: NutritionSummarySchema.nullable(),
    kind: 'query',
    description:
      "Summarizes the signed-in account's stored nutrition week exactly as the card shows it: " +
      'eaten, target and remaining kcal, progress 0-1, per-day status (logged | missing | ' +
      'upcoming) and kcal balance, missing dates (ISO YYYY-MM-DD), workouts against the goal, ' +
      '`stale` (no update for a day) and `isCurrentWeek` (Europe/Warsaw); null when nothing was ' +
      'imported. Private to the account.',
  },
  /**
   * Stores the viewer's own week. `stored: false` means an equal-or-newer week is already there
   * (or the file is stamped in the future) and nothing changed.
   */
  importNutrition: {
    payload: NutritionWeekSchema,
    result: z.object({
      stored: z.boolean(),
      reason: z.enum(['older', 'future']).optional(),
    }),
    kind: 'command',
    description:
      "Replaces the signed-in account's stored nutrition week with this one (the nutrition export " +
      'file format: `version` 1, `updatedAt` ISO datetime, `weekStart` a Monday, exactly 7 `days`). ' +
      'Returns `stored: false` with `reason: "older"` when an equal-or-newer week is already stored, ' +
      'or `reason: "future"` when the file is stamped in the future; nothing changes then.',
  },
} as const

export type HealthActions = InferWidgetEvents<typeof healthActionSchemas>

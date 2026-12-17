import type { InferWidgetEvents } from '@shared/widgets/contracts'
import { z } from 'zod'

import { MAX_RANGE_MONTHS, MAX_TIMESTAMP, monthSpan } from './keys'
import { MeasurementSchema } from './measurement'
import { METRIC_KINDS } from './metrics'
import { NutritionWeekSchema } from './nutrition'
import { ProfileSchema } from './profile'

const OkSchema = z.object({ ok: z.literal(true) })
const MetricKindSchema = z.enum(METRIC_KINDS)

const ListMeasurementsPayloadSchema = z
  .object({
    kinds: z.array(MetricKindSchema).min(1).optional(),
    from: z.number().int().nonnegative().max(MAX_TIMESTAMP),
    to: z.number().int().nonnegative().max(MAX_TIMESTAMP),
  })
  .refine((p) => p.from <= p.to, { message: 'from must not be after to', path: ['from'] })
  .refine((p) => p.from > p.to || monthSpan(p.from, p.to) <= MAX_RANGE_MONTHS, {
    message: `range must not span more than ${MAX_RANGE_MONTHS} months`,
    path: ['to'],
  })

export const healthActionSchemas = {
  getProfile: { payload: z.object({}), result: ProfileSchema.nullable() },
  setProfile: { payload: ProfileSchema, result: OkSchema },
  listMeasurements: {
    payload: ListMeasurementsPayloadSchema,
    result: z.array(MeasurementSchema),
  },
  latestMeasurement: {
    payload: z.object({ kind: MetricKindSchema }),
    result: MeasurementSchema.nullable(),
  },
  getNutrition: { payload: z.object({}), result: NutritionWeekSchema.nullable() },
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
  },
} as const

export type HealthActions = InferWidgetEvents<typeof healthActionSchemas>

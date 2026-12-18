import { defineModuleServer } from '@shared/modules/contracts'

import { healthContract } from './domain/contract'
import { NUTRITION_KEY, PROFILE_KEY, latestKey, monthKeysInRange } from './domain/keys'
import { MeasurementLedgerSchema, MeasurementSchema, type Measurement } from './domain/measurement'
import { NutritionWeekSchema, decideNutritionImport, summarizeNutrition } from './domain/nutrition'
import { ProfileSchema } from './domain/profile'
import { mergeSeries } from './domain/series'

const OK = { ok: true } as const

const healthServer = defineModuleServer(healthContract, {
  handlers: {
    getProfile: async (_payload, context) =>
      context.api.storage.account.get(PROFILE_KEY, ProfileSchema),

    setProfile: async (profile, context) => {
      const written = await context.api.storage.account.set(PROFILE_KEY, profile)
      if (written instanceof Error) return written
      return OK
    },

    listMeasurements: async ({ kinds, from, to }, context) => {
      const results = await Promise.all(
        monthKeysInRange(from, to).map((key) =>
          context.api.storage.account.get(key, MeasurementLedgerSchema),
        ),
      )
      const ledgers: Measurement[][] = []
      for (const ledger of results) {
        if (ledger instanceof Error) return ledger
        ledgers.push(ledger ?? [])
      }
      return mergeSeries(ledgers).filter(
        (m) =>
          m.takenAt >= from &&
          m.takenAt <= to &&
          (kinds === undefined || kinds.some((kind) => m.metrics[kind] !== undefined)),
      )
    },

    latestMeasurement: async ({ kind }, context) =>
      context.api.storage.account.get(latestKey(kind), MeasurementSchema),

    getNutrition: async (_payload, context) =>
      context.api.storage.account.get(NUTRITION_KEY, NutritionWeekSchema),

    nutritionSummary: async (_payload, context) => {
      const stored = await context.api.storage.account.get(NUTRITION_KEY, NutritionWeekSchema)
      if (stored instanceof Error) return stored
      if (stored === null) return null
      return summarizeNutrition(stored, context.now())
    },

    // The account comes from the session (account scope), never from the payload: a file can only
    // ever land in the uploader's own account.
    importNutrition: async (week, context) => {
      const storage = context.api.storage.account
      const stored = await storage.get(NUTRITION_KEY, NutritionWeekSchema)
      if (stored instanceof Error) return stored
      const decision = decideNutritionImport(week, stored, context.now())
      if (!decision.accept) return { stored: false, reason: decision.reason }
      const written = await storage.set(NUTRITION_KEY, week)
      if (written instanceof Error) return written
      return { stored: true }
    },
  },
})

export default healthServer

import { defineWidgetBrowserTasks } from '@shared/widgets/browser-contracts'
import type { InferWidgetEvents } from '@shared/widgets/contracts'
import { z } from 'zod'

export const passportCheckPayloadSchema = z.strictObject({})
export const passportServiceResponseSchema = z.object({
  status: z.number().int(),
  send_status_msg: z.string(),
})

export const passportDocumentSuccessSchema = passportServiceResponseSchema.extend({
  kind: z.literal('success'),
})

export const passportDocumentErrorSchema = z.object({
  kind: z.literal('error'),
  code: z.enum(['upstream_response', 'invalid_checker_response']),
})

export const passportDocumentResultSchema = z.discriminatedUnion('kind', [
  passportDocumentSuccessSchema,
  passportDocumentErrorSchema,
])

export const passportCheckResultSchema = z.object({
  idCard: passportDocumentResultSchema,
  internationalPassport: passportDocumentResultSchema,
})

// Storage keys of the card's last results, relative to the shared scope (`w:t:passport-checker:`).
// A persistence contract: renaming one orphans every stored result (see packages/shared/storage/scope.ts).
export const PASSPORT_LEGACY_LAST_RESULT_KEY = 'lastResult'
export const PASSPORT_ID_CARD_LAST_RESULT_V2_KEY = 'lastResultV2:idCard'
export const PASSPORT_INTERNATIONAL_PASSPORT_LAST_RESULT_V2_KEY =
  'lastResultV2:internationalPassport'

// Each schema belongs to its own persistence key. The legacy ID-only value is
// read as a fallback, while each V2 document success is persisted independently.
export const storedDocumentResultSchema = z.object({
  status: z.number().int(),
  message: z.string(),
  checkedAt: z.number().int(),
})

export const legacyStoredResultSchema = storedDocumentResultSchema

export const passportLastResultsSchema = z.object({
  idCard: storedDocumentResultSchema.nullable(),
  internationalPassport: storedDocumentResultSchema.nullable(),
})

export const passportCheckerBrowserSchemas = {
  check: {
    payload: passportCheckPayloadSchema,
    result: passportServiceResponseSchema,
  },
  checkV2: {
    payload: passportCheckPayloadSchema,
    result: passportCheckResultSchema,
  },
} as const

export const passportCheckerBrowserTasks = defineWidgetBrowserTasks(passportCheckerBrowserSchemas)

export type PassportCheckPayload = z.output<typeof passportCheckPayloadSchema>
export type PassportServiceResponse = z.output<typeof passportServiceResponseSchema>
export type PassportDocumentSuccess = z.output<typeof passportDocumentSuccessSchema>
export type PassportDocumentError = z.output<typeof passportDocumentErrorSchema>
export type PassportDocumentResult = z.output<typeof passportDocumentResultSchema>
export type PassportCheckResult = z.output<typeof passportCheckResultSchema>
export type LegacyStoredResult = z.output<typeof legacyStoredResultSchema>
export type StoredDocumentResult = z.output<typeof storedDocumentResultSchema>
export type PassportLastResults = z.output<typeof passportLastResultsSchema>

export type PassportCheckerEvents = InferWidgetEvents<typeof passportCheckerBrowserSchemas>

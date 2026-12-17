// Hardware assumptions, checked against a real Beurer BF 950 on 2026-12-17; change only here.
// Evidence and the open questions: ./bf950-spike.md.
import { z } from 'zod'

// Not used by the BF 950: it pairs Just Works (LE Legacy, no passkey), so a gateway never reports
// `pin_required` for it. Kept for models that do ask for a passkey.
export const PAIRING_PIN_DIGITS = 6
export const PAIRING_PIN_PATTERN = new RegExp(`^\\d{${PAIRING_PIN_DIGITS}}$`)
export const PairingPinSchema = z.string().regex(PAIRING_PIN_PATTERN)
export type PairingPin = z.infer<typeof PairingPinSchema>

// Confirmed: the UDS consent code. For an existing scale user the scale shows it on its display.
export const CONSENT_CODE_DIGITS = 4
export const ConsentCodeSchema = z.string().regex(new RegExp(`^\\d{${CONSENT_CODE_DIGITS}}$`))
export type ConsentCode = z.infer<typeof ConsentCodeSchema>

// Confirmed for reading (UDS height, date of birth, gender); writing it was not exercised.
export const ScaleProfileSchema = z.object({
  heightCm: z.number(),
  birthDate: z.string(),
  sex: z.enum(['male', 'female']),
})
export type ScaleProfile = z.infer<typeof ScaleProfileSchema>

// Not tested: the spike never filled the scale's user list.
export const SCALE_USER_SLOTS = 8
export const ScaleUserIndexSchema = z.number().int().min(1).max(SCALE_USER_SLOTS)
export type ScaleUserIndex = z.infer<typeof ScaleUserIndexSchema>

/** Initials as the scale displays them (BF 950: up to three ASCII letters, read without Consent). */
export const ScaleUserInitialsSchema = z.string().trim().min(1).max(3)

// `initials` is optional: a gateway that predates it reports bare indexes, and so does a model
// that cannot read them.
export const ScaleUserSummarySchema = z.object({
  index: ScaleUserIndexSchema,
  initials: ScaleUserInitialsSchema.optional(),
})
export type ScaleUserSummary = z.infer<typeof ScaleUserSummarySchema>

// Confirmed with room to spare: the BF 950 advertises all the time, not only when woken.
export const SCAN_DURATION_MS = 30_000

/** How long the scale may take to answer a create/attach; depends on how it is woken. */
export const SCALE_ANSWER_TIMEOUT_MS = 90_000

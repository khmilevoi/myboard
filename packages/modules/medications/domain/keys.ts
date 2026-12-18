/**
 * Storage keys are a persistence contract: module storage prefixes `m:medications:a:<accountId>:`
 * onto what is built here, so every account keeps its own course. Changing any of these shapes
 * (the separators, the month or date format, the prefixes) silently orphans existing data. Module
 * code builds keys only through this file; a med id is a server-made `MedIdSchema` value, never
 * user text.
 */

/** Append log of `MedsEntry` (upsert / remove); folded in order into the current course. */
export const MEDS_KEY = 'meds'

/** `Settings`: reminders on/off, the repeat interval and the owner's time zone. */
export const SETTINGS_KEY = 'settings'

/** Append log of `IntakeEvent` for one local month (`YYYY-MM`); the last event per dose wins. */
export function logKey(month: string): string {
  return `log/${month}`
}

/** `Stock` of one medication; absent while no stock is tracked. */
export function stockKey(medId: string): string {
  return `stock/${medId}`
}

/** Server-only reminder bookkeeping for one local date: `{ [time]: lastSentMs }`. */
export function pushSentKey(date: string): string {
  return `push/sent/${date}`
}

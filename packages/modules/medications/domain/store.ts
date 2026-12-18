import type { WidgetServerStorage } from '@shared/widgets/contracts'

import { foldIntake, foldMeds, type Dose } from './course'
import { MEDS_KEY, SETTINGS_KEY, logKey, stockKey } from './keys'
import {
  DEFAULT_SETTINGS,
  IntakeLedgerSchema,
  MedsLedgerSchema,
  SettingsSchema,
  StockSchema,
  type IntakeEvent,
  type IntakeStatus,
  type Medication,
  type Settings,
} from './medication'
import { applyStockDelta, stockDelta } from './stock'
import { monthOf } from './time'

/**
 * Reads and writes of one account's course, shared by the module actions and the reminder cron.
 * `storage` is the module's account scope (`m:medications:a:<accountId>:`).
 */

export async function readSettings(storage: WidgetServerStorage): Promise<Error | Settings> {
  const stored = await storage.get(SETTINGS_KEY, SettingsSchema)
  if (stored instanceof Error) return stored
  return stored ?? DEFAULT_SETTINGS
}

export async function readMeds(storage: WidgetServerStorage): Promise<Error | Medication[]> {
  const entries = await storage.get(MEDS_KEY, MedsLedgerSchema)
  if (entries instanceof Error) return entries
  return foldMeds(entries ?? [])
}

/** The last event per dose across the given months, oldest month first. */
export async function readIntake(
  storage: WidgetServerStorage,
  months: readonly string[],
): Promise<Error | Map<string, IntakeEvent>> {
  const ledgers = await Promise.all(
    months.map((month) => storage.get(logKey(month), IntakeLedgerSchema)),
  )
  const events: IntakeEvent[] = []
  for (const ledger of ledgers) {
    if (ledger instanceof Error) return ledger
    events.push(...(ledger ?? []))
  }
  return foldIntake(events)
}

export async function readStock(
  storage: WidgetServerStorage,
  medId: string,
): Promise<Error | number | null> {
  const stock = await storage.get(stockKey(medId), StockSchema)
  if (stock instanceof Error) return stock
  return stock?.amount ?? null
}

export type DoseMark = {
  status: IntakeStatus
  movedTo: string | null
  takenAt: string | null
  dose: number | null
  note: string | null
}

/**
 * Appends a mark for `dose` and moves its med's stock by what the mark changes (a new `taken` takes
 * the dose out, undoing a `taken` puts it back). Untracked stock stays untracked. Resolves to the
 * stock after the mark, or null when none is tracked.
 */
export async function markDose(
  storage: WidgetServerStorage,
  dose: Dose,
  mark: DoseMark,
  nowMs: number,
): Promise<Error | { stock: number | null }> {
  const event: IntakeEvent = {
    date: dose.date,
    medId: dose.med.id,
    slot: dose.slot,
    ...mark,
  }
  const appended = await storage.append(logKey(monthOf(dose.date)), event)
  if (appended instanceof Error) return appended

  const amount = await readStock(storage, dose.med.id)
  if (amount instanceof Error) return amount
  if (amount === null) return { stock: null }
  const delta = stockDelta(
    { status: dose.status, amount: dose.amount },
    { status: mark.status, amount: mark.dose ?? dose.med.dose },
  )
  if (delta === 0) return { stock: amount }
  const next = applyStockDelta(amount, delta)
  const written = await storage.set(stockKey(dose.med.id), { amount: next, updatedAt: nowMs })
  if (written instanceof Error) return written
  return { stock: next }
}

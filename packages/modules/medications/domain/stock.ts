import { daysText, doseText, formatAmount } from './format'
import type { IntakeStatus, Medication } from './medication'

/** Units the course uses per scheduled day. */
export function dailyNeed(med: Medication): number {
  return med.dose * med.times.length
}

/** Whole days the stock lasts at the planned dose. */
export function daysLeft(amount: number, med: Medication): number {
  return Math.floor(amount / dailyNeed(med))
}

/** «Мало»: less than three days of the course left. */
export function isLowStock(amount: number, med: Medication): boolean {
  return amount < dailyNeed(med) * 3
}

/**
 * How a mark changes the stock: a dose that was taken comes back, a dose that is taken now goes
 * out. Undo (`pending`) therefore returns exactly what the earlier `taken` took.
 */
export function stockDelta(
  previous: { status: IntakeStatus; amount: number } | null,
  next: { status: IntakeStatus; amount: number },
): number {
  const returned = previous?.status === 'taken' ? previous.amount : 0
  const taken = next.status === 'taken' ? next.amount : 0
  return returned - taken
}

/** The stock after a delta, never below zero, to the hundredth. */
export function applyStockDelta(amount: number, delta: number): number {
  return Math.max(0, Math.round((amount + delta) * 100) / 100)
}

export type StockView = { amount: number; daysLeft: number; low: boolean }

export function stockView(amount: number, med: Medication): StockView {
  return { amount, daysLeft: daysLeft(amount, med), low: isLowStock(amount, med) }
}

/** The tag under a med in «Лечение»: «запас 104 пшика», «осталось 8 · на 1 день», «запас не задан». */
export function stockTagText(med: Medication, amount: number | null): string {
  if (amount === null) return 'запас не задан'
  if (!isLowStock(amount, med)) return `запас ${doseText(med.form, amount)}`
  return `осталось ${formatAmount(amount)} · на ${daysText(daysLeft(amount, med))}`
}

/** «8 таблеток · на 1 день». */
export function stockLineText(med: Medication, amount: number): string {
  return `${doseText(med.form, amount)} · на ${daysText(daysLeft(amount, med))}`
}

import { foldDebt, getDebtDays, type DebtDay } from './debt'
import { resolveDays, type DayResolution, type LedgerEntry } from './ledger'
import { byMember, dutyByDate, getStartOfWeek, type LitterSettings, type Person } from './roster'

/** One day of a litter's duty week, as the duty card draws it. */
export type LitterWeekDay = {
  date: Temporal.PlainDate
  isToday: boolean
  /** Who the rotation puts on duty. */
  duty: Person
  /** Who repays a debt on this day instead, or null. */
  debtor: Person | null
  /** The day's recorded outcome, or null when nothing was recorded. */
  resolution: DayResolution | null
}

export type LitterWeek = {
  /** Days each member owes the other, normalized so the smaller balance is 0. */
  debts: Record<Person, number>
  /** The upcoming repayment days from today on, in repayment order. */
  debtDays: DebtDay[]
  /** Monday to Sunday of the week. */
  days: LitterWeekDay[]
}

/**
 * One litter's duty state for the week `weekStart` falls in: the debt balance, the upcoming debt
 * days and the seven days with who is on duty, who repays a debt and what was recorded. The duty
 * card and the `cats.litterStatus` query both derive their week here, so an agent sees exactly
 * what the card shows.
 */
export function litterWeek({
  settings,
  entries,
  today,
  weekStart,
}: {
  settings: LitterSettings
  entries: LedgerEntry[]
  today: Temporal.PlainDate
  weekStart: Temporal.PlainDate
}): LitterWeek {
  const debts = foldDebt(settings, entries)
  const resolution = resolveDays(entries)
  const debtDays = getDebtDays(settings, debts, today, resolution)
  const debtors = new Map(debtDays.map(({ date, person }) => [date.toString(), person]))

  const monday = getStartOfWeek(weekStart)
  const days = Array.from({ length: 7 }, (_, offset): LitterWeekDay => {
    const date = monday.add({ days: offset })
    const iso = date.toString()
    return {
      date,
      isToday: date.equals(today),
      duty: dutyByDate(settings, date),
      debtor: debtors.get(iso) ?? null,
      resolution: resolution.get(iso) ?? null,
    }
  })

  return { debts: byMember((person) => debts[person] ?? 0), debtDays, days }
}

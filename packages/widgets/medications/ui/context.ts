import type { Dose } from 'module-medications/domain/course'
import type { Medication } from 'module-medications/domain/medication'
import { createContext, useContext } from 'react'
import type { WidgetChrome } from 'widget-sdk/ui/WidgetControls'

import type { MedicationsCardModel } from '../model/card'

export type MedicationsCard = MedicationsCardModel

/** What this mount opens: each mount owns its sheets, so the tile and the overlay never both do. */
export type MedicationsMount = {
  card: MedicationsCard
  chrome: WidgetChrome
  openIntake(date: string, time: string, doses: readonly Dose[]): void
  openMed(med: Medication | null): void
}

export const mountContext = createContext<MedicationsMount | null>(null)

export function useMount(): MedicationsMount {
  const value = useContext(mountContext)
  if (!value) throw new Error('mountContext is not available')
  return value
}

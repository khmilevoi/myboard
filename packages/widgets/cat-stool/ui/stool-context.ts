import type { CatSwitcherManage } from 'module-cats/ui/CatSwitcher'
import { createContext, useContext } from 'react'

import type { StoolCard } from '../model/stool-card'

/** This card's model, and what its cat switcher offers below the cats. */
export type StoolContextValue = {
  card: StoolCard
  manage: CatSwitcherManage
}

export const stoolContext = createContext<StoolContextValue | null>(null)

/** The card of the `CatStool` component above; a tier rendered outside it is a programming error. */
export function useStool(): StoolContextValue {
  const value = useContext(stoolContext)
  if (!value) throw new Error('stoolContext is not available')
  return value
}

import { wrap } from '@reatom/core'
import { useState } from 'react'

import type { StoolCard } from '@/model/stool-card'

/**
 * The sheet's open state, per mount: the board tile and the fullscreen mount must not both open
 * it. Opening starts a fresh entry at the server's current minute.
 */
export function useLogSheet(card: StoolCard) {
  const [open, setOpen] = useState(false)
  const onLog = wrap(() => {
    card.form.open()
    setOpen(true)
  })
  return { open, setOpen, onLog }
}

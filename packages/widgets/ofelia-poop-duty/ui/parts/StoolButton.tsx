import { wrap } from '@reatom/core'
import { StoolQuickLog } from 'module-cats/ui/StoolQuickLog'
import { StoolSprite } from 'module-cats/ui/StoolSprite'
import { useState } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { Popover, PopoverContent, PopoverTrigger } from 'widget-sdk/ui/popover'

import { useOfelia } from '../ofelia-context'

import styles from './StoolButton.module.css'

/**
 * «Стул» beside the litter's actions: a popover to log the litter cat's stool in one tap (the
 * cats module's quick entry). The card itself shows no stool data. Where the action row is narrow
 * the label drops to the sprite alone (`LabeledButtons.module.css`).
 */
export const StoolButton = reatomMemo(() => {
  const { card } = useOfelia()
  const stool = card.stool
  // Per mount, so the board tile and the fullscreen view do not both open it.
  const [open, setOpen] = useState(false)
  if (!stool.available()) return null

  const onOpenChange = wrap((next: boolean) => {
    if (next) stool.open()
    setOpen(next)
  })

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={styles.button}
          aria-label="Записать стул"
          data-slot="stool"
        >
          <StoolSprite score={2} className={styles.sprite} />
          <span className={styles.label} data-slot="stool-label" aria-hidden>
            Стул
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        className={styles.popover}
        align="end"
        collisionPadding={12}
        aria-label="Записать стул"
      >
        <StoolQuickLog stool={stool} onSaved={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}, 'OfeliaStoolButton')

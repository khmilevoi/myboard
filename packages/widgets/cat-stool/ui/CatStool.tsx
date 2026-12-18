import { wrap } from '@reatom/core'
import { useManageCats } from 'module-cats/ui/use-manage-cats'
import { useMemo, type ReactNode } from 'react'
import { type WidgetTier, useWidgetContext } from 'widget-runtime'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { useAtomValue } from 'widget-sdk/reatom/use-atom-value'
import {
  WidgetControls,
  notReadyChrome,
  useWidgetChrome,
  type WidgetChrome,
} from 'widget-sdk/ui/WidgetControls'

import { makeStoolCard, stoolCardStore } from '../model/stool-card'
import { stoolContext, type StoolContextValue } from './stool-context'
import { CompactTier } from './tiers/CompactTier'
import { FullscreenTier } from './tiers/FullscreenTier'
import { StandardTier } from './tiers/StandardTier'
import { TinyTier } from './tiers/TinyTier'

import styles from './cat-stool.module.css'

/** The card's text while no cat exists anywhere on the board. */
export const NO_CAT_TEXT = 'Записи появятся, когда в виджете «Кошки» будет кошка'

// A state that is not ready has no header row: the controls float in the corner.
const NotReadyFrame = reatomMemo<{ tier: WidgetTier; chrome: WidgetChrome; children: ReactNode }>(
  ({ tier, chrome, children }) => (
    <div className={styles.widget} data-tier={tier}>
      <WidgetControls placement="overlay" {...notReadyChrome(chrome)} />
      <div className={styles.center}>{children}</div>
    </div>
  ),
  'CatStoolNotReadyFrame',
)

/** The «Стул» widget: one cat's stool log, the cat chosen per card. */
export const CatStool = reatomMemo(() => {
  const { tier, instanceId, modules, storage, identity } = useWidgetContext()
  // Up here, before any early return: the loading, error and empty states draw the controls too.
  const { onExpand, onDelete, onClose, onOpenApp, onOpenBoard } = useWidgetChrome()
  const chrome = useMemo<WidgetChrome>(
    () => ({ onExpand, onDelete, onClose, onOpenApp, onOpenBoard }),
    [onExpand, onDelete, onClose, onOpenApp, onOpenBoard],
  )
  const manage = useManageCats()
  // One card per instance, shared with the other mount of it (board tile and fullscreen).
  const card = stoolCardStore(instanceId, () =>
    makeStoolCard({
      modules,
      storage: storage.instance.server,
      identity,
      name: `stoolCard#${instanceId}`,
    }),
  )()
  const value = useMemo<StoolContextValue>(() => ({ card, manage }), [card, manage])

  // Read race-free and unconditionally, so the hook set stays fixed whichever branch returns.
  const status = useAtomValue(card.status)

  if (status === 'loading') {
    return (
      <NotReadyFrame tier={tier} chrome={chrome}>
        <p className={styles.note} role="status">
          Загрузка…
        </p>
      </NotReadyFrame>
    )
  }

  if (status === 'error') {
    return (
      <NotReadyFrame tier={tier} chrome={chrome}>
        <div className={styles.error} role="alert">
          <p className={styles.note}>Не удалось загрузить записи</p>
          <button type="button" className={styles.secondary} onClick={wrap(() => card.retry())}>
            Повторить
          </button>
        </div>
      </NotReadyFrame>
    )
  }

  if (status === 'noCat') {
    return (
      <NotReadyFrame tier={tier} chrome={chrome}>
        <p className={styles.note} role="status">
          {NO_CAT_TEXT}
        </p>
      </NotReadyFrame>
    )
  }

  const content =
    tier === 'tiny' ? (
      <TinyTier chrome={chrome} />
    ) : tier === 'compact' ? (
      <CompactTier chrome={chrome} />
    ) : tier === 'standard' ? (
      <StandardTier chrome={chrome} />
    ) : (
      <FullscreenTier chrome={chrome} />
    )

  return (
    <div className={styles.widget} data-tier={tier}>
      <stoolContext.Provider value={value}>{content}</stoolContext.Provider>
    </div>
  )
}, 'CatStool')

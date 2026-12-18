import { AppWindow, LayoutGrid, Maximize2, Trash2, X } from 'lucide-react'
import { useWidgetContext } from 'widget-runtime'

import { cn } from '../lib/utils'
import { reatomMemo } from '../reatom/reatom-memo'

import styles from './WidgetControls.module.css'

export type WidgetChrome = {
  onExpand?: () => void
  onDelete?: () => void
  onClose?: () => void
  /** Prototype: open the widget as an app of its own. */
  onOpenApp?: () => void
  /** Prototype: inside a widget app, go to the board. */
  onOpenBoard?: () => void
}

export type WidgetControlsProps = WidgetChrome & {
  /** `overlay` pins the controls to the card corner; `inline` leaves them in the flow. */
  placement?: 'overlay' | 'inline'
  className?: string
}

/**
 * The card-management chrome a widget draws for itself — expand, delete,
 * close. One implementation for the whole repository; see
 * docs/superpowers/specs/2026-07-27-widget-controls-design.md.
 *
 * Button order is fixed here rather than following prop order, so a given
 * button always occupies the same position across widgets.
 *
 * Visibility is inverted on purpose: see WidgetControls.module.css.
 */
export const WidgetControls = reatomMemo<WidgetControlsProps>(
  ({ onExpand, onDelete, onClose, onOpenApp, onOpenBoard, placement = 'overlay', className }) => {
    if (!onExpand && !onDelete && !onClose && !onOpenApp && !onOpenBoard) return null

    return (
      <div className={cn(styles.root, className)} data-placement={placement}>
        {onExpand && (
          <button
            type="button"
            className={styles.button}
            aria-label="Развернуть"
            onClick={onExpand}
          >
            <Maximize2 aria-hidden />
          </button>
        )}
        {onDelete && (
          <button
            type="button"
            className={cn(styles.button, styles.destructive)}
            aria-label="Удалить"
            onClick={onDelete}
          >
            <Trash2 aria-hidden />
          </button>
        )}
        {onOpenApp && (
          <button
            type="button"
            className={styles.button}
            aria-label="Открыть как приложение"
            title="Открыть как приложение"
            onClick={onOpenApp}
          >
            <AppWindow aria-hidden />
          </button>
        )}
        {onOpenBoard && (
          <button
            type="button"
            className={styles.button}
            aria-label="На доску"
            title="На доску"
            onClick={onOpenBoard}
          >
            <LayoutGrid aria-hidden />
          </button>
        )}
        {onClose && (
          <button type="button" className={styles.button} aria-label="Закрыть" onClick={onClose}>
            <X aria-hidden />
          </button>
        )}
      </div>
    )
  },
  'WidgetControls',
)

/**
 * The board-card policy behind those callbacks, stated once.
 *
 * `mode === 'small'` is the board card, where expanding makes sense and
 * closing does not; every other mode falls through to close-only, which is
 * the safe default for `mode === 'large'` (the fullscreen mount — see
 * FullscreenOverlay in the client host — where expanding is meaningless and
 * deleting the card you are looking at is a trap).
 *
 * Stated as "allow on `small`, else deny" rather than "deny on `large`, else
 * allow" on purpose: `WidgetMode` is `'small' | 'large'` today, so the two
 * are equivalent, but if a third mode is ever added (preview, catalog,
 * embed) it must default to no card-management chrome at all, not to full
 * expand+delete — a permissive branch should never be the wide one.
 *
 * This returns the callbacks rather than the rendered buttons because *which*
 * buttons a widget offers stays the widget's decision — passport-checker, for
 * one, deliberately offers no expand affordance at all.
 *
 * The callbacks are already stable and Reatom-bound: the host builds them with
 * `wrap(...)` and hands them through `useEvent(...)` (WidgetFrame.tsx), so
 * neither this hook nor the component re-wraps them.
 */
export const useWidgetChrome = (): WidgetChrome => {
  const { mode, requestFullscreen, requestDelete, requestClose, requestOpenApp, requestOpenBoard } =
    useWidgetContext()

  if (mode === 'small') return { onExpand: requestFullscreen, onDelete: requestDelete }
  // Prototype: a widget app has no board to close back to, only a way out to it.
  if (requestOpenBoard) return { onOpenBoard: requestOpenBoard }
  return { onClose: requestClose, onOpenApp: requestOpenApp }
}

/**
 * The card-management chrome of a state that is not ready (loading, failed, empty): never
 * "Развернуть" (there is nothing to expand yet), but always "Удалить" on the board and "Закрыть" in
 * fullscreen, so a card stuck loading or failing can still be removed or left.
 */
export function notReadyChrome(chrome: WidgetChrome): WidgetChrome {
  return { onDelete: chrome.onDelete, onClose: chrome.onClose, onOpenBoard: chrome.onOpenBoard }
}

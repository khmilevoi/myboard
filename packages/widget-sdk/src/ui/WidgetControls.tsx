import { Ellipsis, LayoutGrid, Maximize2, SquareArrowOutUpRight, Trash2, X } from 'lucide-react'
import { DropdownMenu as Menu } from 'radix-ui'
import { useState } from 'react'
import { useWidgetContext } from 'widget-runtime'

import { cn } from '../lib/utils'
import { reatomMemo } from '../reatom/reatom-memo'

import styles from './WidgetControls.module.css'

export type WidgetChrome = {
  onExpand?: () => void
  onDelete?: () => void
  onClose?: () => void
  /** Open the widget as an app of its own, outside the board. */
  onOpenApp?: () => void
  /** Inside a widget app: leave it for the board. */
  onOpenBoard?: () => void
}

export type WidgetControlsProps = WidgetChrome & {
  /** `overlay` pins the controls to the card corner; `inline` leaves them in the flow. */
  placement?: 'overlay' | 'inline'
  className?: string
}

/**
 * The card-management chrome a widget draws for itself. One implementation for
 * the whole repository; the design is section 07б of the design system page.
 *
 * - Board card: «Развернуть» and a «Ещё» (⋯) menu holding «Открыть как
 *   приложение» and «Удалить с доски».
 * - Fullscreen on the board: the ⋯ menu and «Закрыть».
 * - A widget app: a labelled «Доска» button in the place of «Закрыть».
 *
 * Deleting is two steps inside the menu, so a stray tap never removes a card.
 * The menu is a dropdown with a mouse and a bottom sheet on touch; that switch
 * is pure CSS (`pointer: coarse`), see WidgetControls.module.css.
 *
 * Button order is fixed here rather than following prop order, so a given
 * button always occupies the same position across widgets. The exit — close or
 * board — is always the rightmost.
 */
export const WidgetControls = reatomMemo<WidgetControlsProps>(
  ({ onExpand, onDelete, onClose, onOpenApp, onOpenBoard, placement = 'overlay', className }) => {
    const hasMenu = Boolean(onOpenApp || onDelete)
    if (!onExpand && !hasMenu && !onClose && !onOpenBoard) return null

    return (
      <div
        className={cn(styles.root, className)}
        data-placement={placement}
        data-context={onClose || onOpenBoard ? 'fullscreen' : 'card'}
      >
        {onExpand && (
          <button
            type="button"
            className={styles.button}
            data-control="expand"
            aria-label="Развернуть"
            title="Развернуть"
            onClick={onExpand}
          >
            <Maximize2 aria-hidden />
          </button>
        )}
        {hasMenu && <WidgetMenu onOpenApp={onOpenApp} onDelete={onDelete} />}
        {onClose && (
          <button
            type="button"
            className={styles.button}
            data-control="close"
            aria-label="Закрыть"
            title="Закрыть"
            onClick={onClose}
          >
            <X aria-hidden />
          </button>
        )}
        {onOpenBoard && (
          <button
            type="button"
            className={styles.boardButton}
            data-control="board"
            title="На доску"
            onClick={onOpenBoard}
          >
            <LayoutGrid aria-hidden />
            Доска
          </button>
        )}
      </div>
    )
  },
  'WidgetControls',
)

type WidgetMenuProps = Pick<WidgetChrome, 'onOpenApp' | 'onDelete'>

const WidgetMenu = reatomMemo<WidgetMenuProps>(({ onOpenApp, onDelete }) => {
  // Tiny view glue: which step of the menu is on screen. It resets whenever the
  // menu closes, so reopening always starts at the first step.
  const [confirming, setConfirming] = useState(false)

  return (
    <Menu.Root
      onOpenChange={(open) => {
        if (!open) setConfirming(false)
      }}
    >
      <Menu.Trigger asChild>
        <button
          type="button"
          className={styles.button}
          data-control="menu"
          aria-label="Ещё"
          title="Ещё"
        >
          <Ellipsis aria-hidden />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className={styles.menu} align="end" sideOffset={4} collisionPadding={8}>
          <div className={styles.grab} aria-hidden />
          {onOpenApp && (
            <Menu.Item className={styles.item} onSelect={onOpenApp}>
              <SquareArrowOutUpRight aria-hidden />
              Открыть как приложение
            </Menu.Item>
          )}
          {onOpenApp && onDelete && <Menu.Separator className={styles.separator} />}
          {onDelete && !confirming && (
            <Menu.Item
              className={cn(styles.item, styles.destructive)}
              onSelect={(event) => {
                // Stay open: the second step replaces this item.
                event.preventDefault()
                setConfirming(true)
              }}
            >
              <Trash2 aria-hidden />
              Удалить с доски
            </Menu.Item>
          )}
          {onDelete && confirming && (
            <Menu.Group className={styles.confirm} aria-label="Подтверждение удаления">
              <p className={styles.confirmText}>Убрать с доски? Данные останутся.</p>
              <div className={styles.confirmActions}>
                <Menu.Item className={styles.confirmButton}>Нет</Menu.Item>
                <Menu.Item
                  className={cn(styles.confirmButton, styles.confirmDelete)}
                  onSelect={onDelete}
                >
                  Удалить
                </Menu.Item>
              </div>
            </Menu.Group>
          )}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}, 'WidgetMenu')

/**
 * The board-card policy behind those callbacks, stated once.
 *
 * `mode === 'small'` is the board card: expand, the app, delete. Every other
 * mode is a fullscreen mount — on the board (close, the app) or inside a widget
 * app (the board only). Deleting from fullscreen is deliberately not offered:
 * removing the card you are looking at is a trap.
 *
 * Stated as "allow on `small`, else fullscreen" on purpose: if a third mode is
 * ever added (preview, catalog, embed) it must default to the narrow set, never
 * to full card management.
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

  if (mode === 'small') {
    return { onExpand: requestFullscreen, onDelete: requestDelete, onOpenApp: requestOpenApp }
  }
  // A widget app has no board to close back to, only a way out to it.
  if (requestOpenBoard) return { onOpenBoard: requestOpenBoard }
  return { onClose: requestClose, onOpenApp: requestOpenApp }
}

/**
 * The card-management chrome of a state that is not ready (loading, failed, empty): never
 * «Развернуть» or «Открыть как приложение» (there is nothing to show yet), but always «Удалить» on
 * the board, «Закрыть» in fullscreen and «Доска» in a widget app, so a card stuck loading or
 * failing can still be removed or left.
 */
export function notReadyChrome(chrome: WidgetChrome): WidgetChrome {
  return { onDelete: chrome.onDelete, onClose: chrome.onClose, onOpenBoard: chrome.onOpenBoard }
}

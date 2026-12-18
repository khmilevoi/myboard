import { atom, wrap } from '@reatom/core'
import { pluralRu } from '@shared/format/ru'
import { CircleAlert, Monitor, Plus, Smartphone, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { cn } from 'widget-sdk/lib/utils'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { Dialog, DialogClose, DialogContent, DialogTitle } from 'widget-sdk/ui/dialog'

import { http } from '@/runtime'

import { type AccountModel, createAccountModel } from '../model/account-model'
import { createAddDeviceModel } from '../model/add-device-model'
import { AddDeviceModal } from './AddDeviceModal'

import styles from './MyDevicesDialog.module.css'

export type MyDevicesDialogProps = {
  /**
   * Injectable for tests/standalone use; defaults to a fresh
   * `createAccountModel()` instance -- mirrors AccountMenu.tsx's own
   * `modelOverride ?? createAccountModel()` convention. In the real app,
   * AccountMenu.tsx always passes its own already-refreshing `model`
   * instance explicitly, so this default never actually runs there: this
   * dialog must never own a second, independently-fetching `AccountModel`
   * alongside AccountMenu's.
   */
  model?: AccountModel
  open: boolean
  onOpenChange: (open: boolean) => void
}

const DAY_MS = 24 * 60 * 60 * 1000
const MOBILE_LABEL_PATTERN = /iphone|ipad|ipod|ios|android/i

function daysBetween(from: number, to: number): number {
  return Math.floor((to - from) / DAY_MS)
}

// "Добавлено ..." label for a device row, mirroring the design's three
// example strings ("сегодня" / "N дня/дней назад" / "N недели/недель назад").
// Clamped at 0 so a `createdAt` slightly ahead of `now` (clock skew) still
// reads as "today" instead of a negative count.
function formatAddedAt(createdAt: number, now: number): string {
  const days = Math.max(0, daysBetween(createdAt, now))
  if (days === 0) return 'Добавлено сегодня'
  if (days < 7) return `Добавлено ${days} ${pluralRu(days, 'день', 'дня', 'дней')} назад`
  const weeks = Math.floor(days / 7)
  return `Добавлено ${weeks} ${pluralRu(weeks, 'неделя', 'недели', 'недель')} назад`
}

// "хочет присоединиться · ..." label for a pending row. The design only
// shows "только что"; the minute/hour tiers below are a reasonable extension
// for requests left pending longer, falling back to formatAddedAt's day/week
// wording (stripped of its "Добавлено " prefix) for anything a day or older.
export function formatPendingAge(createdAt: number, now: number): string {
  const elapsedMs = Math.max(0, now - createdAt)
  if (elapsedMs < 60_000) return 'только что'
  const minutes = Math.floor(elapsedMs / 60_000)
  if (minutes < 60) return `${minutes} ${pluralRu(minutes, 'минуту', 'минуты', 'минут')} назад`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} ${pluralRu(hours, 'час', 'часа', 'часов')} назад`
  return formatAddedAt(createdAt, now).replace('Добавлено ', '')
}

// Exported for reuse by AddDeviceModal.tsx (Task B6), whose approval-flip
// card (design state (c)) reuses the same device-icon convention.
export const DeviceIcon = reatomMemo<{ label: string; className?: string }>(
  ({ label, className }) => {
    const Icon = MOBILE_LABEL_PATTERN.test(label) ? Smartphone : Monitor
    return <Icon size={17} strokeWidth={1.8} className={className} aria-hidden />
  },
  'DeviceIcon',
)

export const MyDevicesDialog = reatomMemo<MyDevicesDialogProps>(
  ({ model: modelOverride, open, onOpenChange }) => {
    const [model] = useState(() => modelOverride ?? createAccountModel({ http }))
    // Component-scoped confirm state for the two-click revoke flow (design
    // state (d)) -- same lazy-`useState(() => atom(...))` idiom AccountMenu.tsx
    // uses for its own local, ephemeral UI atoms.
    const [confirmingId] = useState(() =>
      atom<string | null>(null, 'myDevicesDialog.confirmingRevokeId'),
    )
    // Open-state atom for AddDeviceModal, flipped by the "Добавить
    // устройство" button below. Same "one level down" open-state pattern
    // AccountMenu.tsx (Task B4) used for `myDevicesOpen` -> this dialog.
    const [addDeviceOpen] = useState(() => atom(false, 'myDevicesDialog.addDeviceOpen'))
    // Shares the SAME `model` (`AccountModel`) instance as this dialog and
    // AccountMenu.tsx -- add-device-model.ts's own `AddDeviceAccountModel`
    // contract (pending/error/approve/deny) is satisfied structurally by the
    // real `AccountModel`, and its `pending`/`approve`/`deny` must be the
    // live, already-SSE-connected instance for the add-device flow's
    // "flip to approval on a device-pending event" to work (a second,
    // independent AccountModel here would never see that event).
    const [addDeviceModel] = useState(() => createAddDeviceModel({ http, accountModel: model }))
    // Plain ref (not reactive state) backing the onPointerDownOutside/
    // onInteractOutside guards below -- see the comment on those props for
    // why a reactive `addDeviceOpen()` read can't do this job.
    const addDeviceWasOpenRef = useRef(false)

    const account = model.account()
    const devices = model.devices()
    const pending = model.pending()
    const thisCredentialId = model.thisCredentialId()
    const confirming = confirmingId()
    const addDeviceIsOpen = addDeviceOpen()

    const activeDevices = devices.filter((device) => device.status === 'active')
    const limitReached = account != null && activeDevices.length >= account.deviceLimit
    const currentDevice =
      activeDevices.find((device) => device.credentialId === thisCredentialId) ?? null
    const otherDevices = activeDevices.filter((device) => device !== currentDevice)
    const now = Date.now()

    return (
      <>
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogContent
            className={styles.content}
            overlayClassName={styles.overlay}
            data-testid="my-devices-dialog"
            // Radix's DismissableLayer stack has a known race for sibling
            // (not DOM-nested) modals: AddDeviceModal's own X button closes
            // it *synchronously* (via DialogClose's onClick), but *this*
            // dialog's own "was that click outside me?" check is deferred a
            // tick (`deferPointerDownOutside` -> `setTimeout(0)`). By the
            // time that deferred check runs, AddDeviceModal has already
            // unregistered itself from Radix's shared "topmost modal" stack,
            // so this dialog wrongly concludes *it* is now topmost and
            // dismisses itself too -- closing both modals from one click.
            // Guarding on a *reactive* `addDeviceOpen()` read doesn't work
            // here: that atom has *already* flipped to `false` (same click,
            // synchronously) by the time this deferred check reads it. So
            // this needs a plain ref that's cleared one tick *later* than
            // Radix's own deferred check -- see the AddDeviceModal
            // onOpenChange below for how `addDeviceWasOpenRef` is kept true
            // through that exact window.
            onPointerDownOutside={(event) => {
              if (addDeviceWasOpenRef.current) event.preventDefault()
            }}
            onInteractOutside={(event) => {
              if (addDeviceWasOpenRef.current) event.preventDefault()
            }}
          >
            <div className={styles.header}>
              <div className={styles.headerText}>
                <DialogTitle className={styles.title}>Мои устройства</DialogTitle>
                <div className={styles.subtitle}>{account?.name}</div>
              </div>
              <DialogClose asChild>
                <button type="button" aria-label="Закрыть" className={styles.close}>
                  <X size={16} strokeWidth={2} aria-hidden />
                </button>
              </DialogClose>
            </div>

            {pending.length > 0 ? (
              <>
                <div className={styles.sectionLabel}>Ожидают подтверждения</div>
                <div className={styles.pendingList}>
                  {pending.map((device) => (
                    <div key={device.credentialId} className={styles.pendingRow}>
                      <div className={styles.rowHead}>
                        <div className={styles.accentIcon}>
                          <DeviceIcon label={device.label} />
                        </div>
                        <div className={styles.rowBody}>
                          <div className={styles.rowLabel}>{device.label}</div>
                          <div className={styles.rowSub}>
                            хочет присоединиться · {formatPendingAge(device.createdAt, now)}
                          </div>
                        </div>
                      </div>
                      <div className={styles.splitActions}>
                        <button
                          type="button"
                          className={styles.denyButton}
                          onClick={wrap(() => {
                            void model.deny(device.credentialId)
                          })}
                        >
                          Отклонить
                        </button>
                        <button
                          type="button"
                          className={styles.approveButton}
                          onClick={wrap(() => {
                            void model.approve(device.credentialId)
                          })}
                        >
                          Подтвердить
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : null}

            {currentDevice != null ? (
              <>
                <div
                  className={cn(
                    styles.sectionLabel,
                    pending.length > 0 && styles.sectionLabelTight,
                  )}
                >
                  Ваше устройство
                </div>
                {/* The design gives this device no revoke button: revoking the
                  session you are using is done from another device. */}
                <div
                  className={styles.currentCard}
                  data-testid={`device-row-${currentDevice.credentialId}`}
                >
                  <div className={styles.accentIcon}>
                    <DeviceIcon label={currentDevice.label} />
                  </div>
                  <div className={styles.rowBody}>
                    <div className={styles.rowLabel}>{currentDevice.label}</div>
                    <div className={styles.rowSub}>
                      {formatAddedAt(currentDevice.createdAt, now)}
                    </div>
                  </div>
                </div>
              </>
            ) : null}

            {otherDevices.length > 0 ? (
              <div
                className={cn(
                  styles.sectionLabel,
                  (pending.length > 0 || currentDevice != null) && styles.sectionLabelTight,
                )}
              >
                {currentDevice != null ? 'Другие устройства' : 'Ваши устройства'}
              </div>
            ) : null}
            <div>
              {otherDevices.map((device, index) => {
                const isLast = index === otherDevices.length - 1

                if (confirming === device.credentialId) {
                  return (
                    <div
                      key={device.credentialId}
                      className={styles.confirmRow}
                      data-testid={`device-row-${device.credentialId}`}
                    >
                      <div className={styles.rowHead}>
                        <div className={cn(styles.icon, styles.confirmIcon)}>
                          <DeviceIcon label={device.label} />
                        </div>
                        <div className={styles.rowBody}>
                          <div className={styles.rowLabel}>{device.label}</div>
                          <div className={styles.rowSub}>
                            {formatAddedAt(device.createdAt, now)}
                          </div>
                        </div>
                      </div>
                      <div className={styles.confirmText}>
                        Отозвать это устройство? Оно потеряет доступ.
                      </div>
                      <div className={styles.splitActions}>
                        <button
                          type="button"
                          className={styles.cancelButton}
                          onClick={wrap(() => confirmingId.set(null))}
                        >
                          Отмена
                        </button>
                        <button
                          type="button"
                          className={styles.confirmRevokeButton}
                          onClick={wrap(() => {
                            void model.revoke(device.credentialId)
                            confirmingId.set(null)
                          })}
                        >
                          Отозвать
                        </button>
                      </div>
                    </div>
                  )
                }

                return (
                  <div
                    key={device.credentialId}
                    className={cn(styles.row, !isLast && styles.rowBordered)}
                    data-testid={`device-row-${device.credentialId}`}
                  >
                    <div className={styles.icon}>
                      <DeviceIcon label={device.label} />
                    </div>
                    <div className={styles.rowBody}>
                      <div className={styles.rowLabel}>{device.label}</div>
                      <div className={styles.rowSub}>{formatAddedAt(device.createdAt, now)}</div>
                    </div>
                    {/* With no known current device the list may hold the sole
                      active device; the server's LastActiveDeviceError guard
                      rejects revoking it, so the button is hidden then. */}
                    {activeDevices.length <= 1 ? null : (
                      <button
                        type="button"
                        className={styles.revokeButton}
                        onClick={wrap(() => confirmingId.set(device.credentialId))}
                      >
                        Отозвать
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

            {limitReached ? (
              <div className={styles.limitNote}>
                <CircleAlert size={15} strokeWidth={2.1} className={styles.limitIcon} aria-hidden />
                <span>Достигнут лимит устройств</span>
              </div>
            ) : null}

            <button
              type="button"
              disabled={limitReached}
              className={cn(
                styles.addButton,
                limitReached && styles.addButtonDisabled,
                !limitReached && confirming != null && styles.addButtonDimmed,
              )}
              onClick={wrap(() => {
                addDeviceWasOpenRef.current = true
                addDeviceOpen.set(true)
              })}
            >
              <Plus size={17} strokeWidth={2.3} aria-hidden />
              Добавить устройство
            </button>
          </DialogContent>
        </Dialog>

        <AddDeviceModal
          model={addDeviceModel}
          open={addDeviceIsOpen}
          onOpenChange={wrap((next: boolean) => {
            if (next) {
              addDeviceWasOpenRef.current = true
            } else {
              // Cleared one tick after `addDeviceOpen.set(false)` below, not
              // synchronously with it -- but the reason has changed. Since
              // the overlay-history work, this `onOpenChange(false)` no
              // longer runs inside the click at all: it arrives from the
              // `popstate` handler that `dismissOverlay` schedules (see
              // overlay-history.ts), tens of milliseconds after the click
              // that started it. By then, this dialog's own deferred
              // outside-dismiss check (the onPointerDownOutside comment
              // above) has long since run and read the ref -- so the ref is
              // certainly still `true` when it matters, an even stronger
              // guarantee than the same-tick race this comment used to
              // describe. The `setTimeout` below is now belt-and-braces
              // rather than a race this code needs to win.
              setTimeout(() => {
                addDeviceWasOpenRef.current = false
              }, 0)
            }
            addDeviceOpen.set(next)
            // Reset on CLOSE, not on open: `addDeviceModel` is created once
            // (above) and outlives every open/close cycle of this dialog, so
            // without this a successful approval's `justApproved` state
            // (design state (e), which the design gives no button at all)
            // would permanently dead-end every future "Добавить устройство"
            // click. Resetting here (every path -- X button, Escape,
            // outside click -- routes through this same onOpenChange) means
            // the model is already back at idle by the time it's reopened,
            // rather than flashing idle mid-close.
            if (!next) addDeviceModel.reset()
          })}
        />
      </>
    )
  },
  'MyDevicesDialog',
)

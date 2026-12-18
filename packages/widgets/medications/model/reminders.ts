import { action, atom, computed, withAsync, withConnectHook, wrap } from '@reatom/core'
import type { RepeatMinutes } from 'module-medications/domain/medication'
import type { WidgetPushAccess, WidgetPushStatus } from 'widget-runtime'

import type { MedicationsView } from './medications-view'

export type TestOutcome = 'sent' | 'none' | 'error'

export type RemindersModel = ReturnType<typeof makeReminders>

/**
 * «Напоминания»: this device's Web Push state, switching it on and off, the repeat interval and a
 * test notification. Without the host's push access (a harness) the device is `unsupported`.
 */
export function makeReminders(
  view: MedicationsView,
  push: WidgetPushAccess | undefined,
  name = 'reminders',
) {
  /** null until the device answered. */
  const status = atom<WidgetPushStatus | null>(null, `${name}.status`)
  const failed = atom(false, `${name}.failed`)
  const test = atom<TestOutcome | null>(null, `${name}.test`)

  const refresh = action(async () => {
    if (!push) {
      status.set('unsupported')
      return
    }
    status.set(await wrap(push.status()))
  }, `${name}.refresh`)

  status.extend(
    withConnectHook(() => {
      void refresh()
    }),
  )

  /** Call from a click: the browser asks for permission only inside a user gesture. */
  const enable = action(async () => {
    if (!push) return
    failed.set(false)
    const result = await wrap(push.enable())
    if (result instanceof Error) {
      failed.set(true)
      return
    }
    status.set(result)
    if (result === 'on' && !view.settings().reminders) {
      view.settle(await wrap(view.model()?.updateSettings({ reminders: true })))
    }
  }, `${name}.enable`).extend(withAsync())

  const disable = action(async () => {
    if (!push) return
    failed.set(false)
    const result = await wrap(push.disable())
    if (result instanceof Error) {
      failed.set(true)
      return
    }
    status.set(result)
  }, `${name}.disable`).extend(withAsync())

  const setRepeat = action(async (minutes: RepeatMinutes) => {
    view.settle(await wrap(view.model()?.updateSettings({ repeatMinutes: minutes })))
  }, `${name}.setRepeat`)

  const sendTest = action(async () => {
    const model = view.model()
    if (!model) return
    test.set(null)
    const result = await wrap(model.testReminder())
    if (result instanceof Error) test.set('error')
    else test.set(result.delivered > 0 ? 'sent' : 'none')
  }, `${name}.sendTest`).extend(withAsync())

  /** Reminders are on for this device and the account. */
  const active = computed(() => status() === 'on' && view.settings().reminders, `${name}.active`)

  /** The card's «без напоминаний» tag: once the device answered, reminders are not reaching it. */
  const off = computed(() => status() !== null && !active(), `${name}.off`)

  const busy = computed(() => enable.pending() > 0 || disable.pending() > 0, `${name}.busy`)

  return { status, failed, test, refresh, enable, disable, setRepeat, sendTest, active, off, busy }
}

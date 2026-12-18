import type { WidgetModules, WidgetPushAccess } from 'widget-runtime'
import { makeWidgetInstanceStore } from 'widget-sdk'

import { makeIntakeForm, type IntakeForm } from './intake-form'
import { makeMedForm, type MedFormModel } from './med-form'
import { makeMedicationsView, type MedicationsView } from './medications-view'
import { makeReminders, type RemindersModel } from './reminders'

export type MedicationsCardModel = {
  view: MedicationsView
  intake: IntakeForm
  medForm: MedFormModel
  reminders: RemindersModel
}

export type MakeMedicationsCardOptions = {
  modules: WidgetModules
  push: WidgetPushAccess | undefined
  now: () => number
  deviceTimeZone: string | null
  name: string
}

/** Everything one card needs: its view of the module, its two sheets and its reminders. */
export function makeMedicationsCard({
  modules,
  push,
  now,
  deviceTimeZone,
  name,
}: MakeMedicationsCardOptions): MedicationsCardModel {
  const view = makeMedicationsView({ modules, now, deviceTimeZone, name })
  return {
    view,
    intake: makeIntakeForm(view, `${name}.intake`),
    medForm: makeMedForm(view, `${name}.medForm`),
    reminders: makeReminders(view, push, `${name}.reminders`),
  }
}

/** One card per widget instance, shared by its board tile and its fullscreen mount. */
export const medicationsCardStore = makeWidgetInstanceStore<MedicationsCardModel>({
  name: 'medicationsCard',
})

/** The device's IANA zone, or null where `Intl` cannot tell. */
export function deviceTimeZone(): string | null {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return typeof zone === 'string' && zone.length > 0 ? zone : null
}

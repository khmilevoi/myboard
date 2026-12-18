import { action, atom, computed, withAsync, wrap } from '@reatom/core'
import {
  MED_NAME_MAX,
  STOCK_MAX,
  TIMES_MAX,
  type MedForm as MedFormKind,
  type Medication,
} from 'module-medications/domain/medication'
import { addMinutesInDay, isClockTime, isIsoDate } from 'module-medications/domain/time'

import { stepDose } from './dose-step'
import type { MedicationsView } from './medications-view'

export const NAME_ERROR = 'Введите название'
export const TIMES_ERROR = 'Добавьте время приёма'
export const TIMES_DUPLICATE_ERROR = 'Время приёма повторяется'
export const DATES_ERROR = 'Окончание раньше начала'
export const STOCK_ERROR = `Запас — число от 0 до ${STOCK_MAX}`

export type MedFormErrors = {
  name: string | null
  times: string | null
  dates: string | null
  stock: string | null
}

export type MedFormModel = ReturnType<typeof makeMedForm>

/**
 * «Форма лекарства»: adding a med and changing one — name, form, dose, the day's times, the course
 * dates and the optional stock. Errors show once a save was tried. One per card.
 */
export function makeMedForm(view: MedicationsView, name = 'medForm') {
  const editing = atom<Medication | null>(null, `${name}.editing`)
  const title = atom('', `${name}.title`)
  const form = atom<MedFormKind>('tablet', `${name}.form`)
  const dose = atom(1, `${name}.dose`)
  const times = atom<readonly string[]>(['09:00'], `${name}.times`)
  const startDate = atom('', `${name}.startDate`)
  const endDate = atom('', `${name}.endDate`)
  const stockText = atom('', `${name}.stockText`)
  const tried = atom(false, `${name}.tried`)

  const errors = computed<MedFormErrors>(() => {
    const list = times()
    const stock = stockText().trim().replace(',', '.')
    const stockValue = Number(stock)
    return {
      name: title().trim() === '' ? NAME_ERROR : null,
      times:
        list.length === 0 || list.some((time) => !isClockTime(time))
          ? TIMES_ERROR
          : new Set(list).size !== list.length
            ? TIMES_DUPLICATE_ERROR
            : null,
      dates:
        endDate() !== '' && isIsoDate(endDate()) && endDate() < startDate() ? DATES_ERROR : null,
      stock:
        stock !== '' && (!Number.isFinite(stockValue) || stockValue < 0 || stockValue > STOCK_MAX)
          ? STOCK_ERROR
          : null,
    }
  }, `${name}.errors`)

  const valid = computed(
    () => Object.values(errors()).every((error) => error === null) && isIsoDate(startDate()),
    `${name}.valid`,
  )

  /** Shown only after a save was tried, so a fresh form is not red. */
  const visibleErrors = computed<MedFormErrors>(
    () => (tried() ? errors() : { name: null, times: null, dates: null, stock: null }),
    `${name}.visibleErrors`,
  )

  const open = action((med: Medication | null) => {
    editing.set(med)
    title.set(med?.name ?? '')
    form.set(med?.form ?? 'tablet')
    dose.set(med?.dose ?? 1)
    times.set(med?.times ?? ['09:00'])
    startDate.set(med?.startDate ?? view.today())
    endDate.set(med?.endDate ?? '')
    const amount = med ? (view.model()?.stock(med.id)()?.amount ?? null) : null
    stockText.set(amount === null ? '' : String(amount).replace('.', ','))
    tried.set(false)
  }, `${name}.open`)

  const stepAmount = action(
    (direction: 1 | -1) => dose.set(stepDose(dose(), direction)),
    `${name}.stepAmount`,
  )

  const addTime = action(() => {
    const list = times()
    if (list.length >= TIMES_MAX) return
    const last = [...list].sort().at(-1)
    const next = last === undefined ? '09:00' : addMinutesInDay(last, 6 * 60)
    times.set([...list, list.includes(next) ? '12:00' : next])
  }, `${name}.addTime`)

  const setTime = action((index: number, value: string) => {
    times.set(times().map((time, at) => (at === index ? value : time)))
  }, `${name}.setTime`)

  const removeTime = action((index: number) => {
    times.set(times().filter((_, at) => at !== index))
  }, `${name}.removeTime`)

  /** Saves; resolves true once the server stored the med. */
  const save = action(async () => {
    tried.set(true)
    const model = view.model()
    if (!model || !valid()) return false
    const med = editing()
    const stock = stockText().trim().replace(',', '.')
    const result = await wrap(
      model.upsertMed(
        {
          ...(med ? { id: med.id } : {}),
          name: title().trim().slice(0, MED_NAME_MAX),
          form: form(),
          dose: dose(),
          times: [...times()].sort(),
          startDate: startDate(),
          endDate: endDate() === '' ? null : endDate(),
          pausedFrom: med?.pausedFrom ?? null,
        },
        stock === '' ? null : Number(stock),
      ),
    )
    view.settle(result)
    return !(result instanceof Error)
  }, `${name}.save`).extend(withAsync())

  /** «Приостановить» from today, or «Возобновить». Resolves true once stored. */
  const togglePause = action(async () => {
    const model = view.model()
    const med = editing()
    if (!model || !med) return false
    const result = await wrap(
      med.pausedFrom === null ? model.pauseMed(med.id, view.today()) : model.resumeMed(med.id),
    )
    view.settle(result)
    return !(result instanceof Error)
  }, `${name}.togglePause`).extend(withAsync())

  /** «Удалить» after the confirmation. Resolves true once removed. */
  const remove = action(async () => {
    const model = view.model()
    const med = editing()
    if (!model || !med) return false
    const result = await wrap(model.removeMed(med.id))
    view.settle(result)
    return !(result instanceof Error)
  }, `${name}.remove`).extend(withAsync())

  const busy = computed(
    () => save.pending() > 0 || togglePause.pending() > 0 || remove.pending() > 0,
    `${name}.busy`,
  )

  return {
    editing,
    title,
    form,
    dose,
    times,
    startDate,
    endDate,
    stockText,
    errors,
    visibleErrors,
    valid,
    open,
    stepAmount,
    addTime,
    setTime,
    removeTime,
    save,
    togglePause,
    remove,
    busy,
  }
}

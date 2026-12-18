import { action, atom, computed, withAsync, wrap } from '@reatom/core'
import { dosesOn, type Dose } from 'module-medications/domain/course'
import { weekdayName } from 'module-medications/domain/format'
import { NOTE_MAX } from 'module-medications/domain/medication'
import { addMinutesInDay, isClockTime } from 'module-medications/domain/time'

import { stepDose } from './dose-step'
import type { MedicationsView } from './medications-view'

/** The «Перенести на…» presets, in minutes. */
export const MOVE_PRESETS = [
  { minutes: 15, label: '+15 мин' },
  { minutes: 30, label: '+30 мин' },
  { minutes: 60, label: '+1 час' },
  { minutes: 120, label: '+2 часа' },
] as const

export const doseRef = (dose: Pick<Dose, 'slot'> & { med: { id: string } }) =>
  `${dose.med.id}|${dose.slot}`

type Target = { date: string; time: string; refs: string[] }

export type IntakeForm = ReturnType<typeof makeIntakeForm>

/**
 * The intake sheet (design «приём»): every dose of one time with a checkbox, its dose and a note,
 * the time it was taken, and «Пропустить», «Перенести» and «Подтвердить» for the checked ones.
 * «Перенести» is a second step of the same sheet. One per card; `open` starts it afresh.
 */
export function makeIntakeForm(view: MedicationsView, name = 'intakeForm') {
  const target = atom<Target | null>(null, `${name}.target`)
  const unchecked = atom<ReadonlySet<string>>(new Set<string>(), `${name}.unchecked`)
  const amounts = atom<Readonly<Record<string, number>>>({}, `${name}.amounts`)
  const notes = atom<Readonly<Record<string, string>>>({}, `${name}.notes`)
  const noteOpen = atom<ReadonlySet<string>>(new Set<string>(), `${name}.noteOpen`)
  const doseOpen = atom<string | null>(null, `${name}.doseOpen`)
  const takenAt = atom('', `${name}.takenAt`)
  const step = atom<'main' | 'move'>('main', `${name}.step`)
  const moveTo = atom('', `${name}.moveTo`)
  const preset = atom<number | null>(30, `${name}.preset`)

  /** The sheet's doses as the course has them now (a mark elsewhere shows here too). */
  const doses = computed<Dose[]>(() => {
    const current = target()
    const meds = view.meds()
    const intake = view.intake()
    if (!current || !meds || !intake) return []
    const refs = new Set(current.refs)
    return dosesOn(meds, intake, current.date).filter((dose) => refs.has(doseRef(dose)))
  }, `${name}.doses`)

  const chosen = computed(
    () => doses().filter((dose) => !unchecked().has(doseRef(dose))),
    `${name}.chosen`,
  )

  const title = computed(() => {
    const current = target()
    return current ? `${current.time} · ${weekdayName(current.date)}` : ''
  }, `${name}.title`)

  const isToday = computed(() => target()?.date === view.today(), `${name}.isToday`)

  const amountOf = (dose: Dose) => amounts()[doseRef(dose)] ?? dose.amount

  /** The move's base: the group's time, or now when that has already passed. */
  const moveBase = () => {
    const time = target()?.time ?? '00:00'
    const now = view.moment().time
    return isToday() && now > time ? now : time
  }

  const open = action((date: string, time: string, list: readonly Dose[]) => {
    target.set({ date, time, refs: list.map(doseRef) })
    unchecked.set(new Set<string>())
    amounts.set({})
    notes.set(Object.fromEntries(list.map((dose) => [doseRef(dose), dose.note ?? ''])))
    noteOpen.set(new Set(list.filter((dose) => dose.note).map(doseRef)))
    doseOpen.set(null)
    const taken = list.find((dose) => dose.takenAt !== null)?.takenAt
    // The planned time, as the design's sheet shows it; a marked dose keeps the time it was taken.
    takenAt.set(taken ?? time)
    step.set('main')
    preset.set(30)
    moveTo.set(addMinutesInDay(moveBase(), 30))
  }, `${name}.open`)

  const toggleChecked = action((dose: Dose) => {
    const next = new Set(unchecked())
    const ref = doseRef(dose)
    if (next.has(ref)) next.delete(ref)
    else next.add(ref)
    unchecked.set(next)
  }, `${name}.toggleChecked`)

  const stepAmount = action((dose: Dose, direction: 1 | -1) => {
    amounts.set({ ...amounts(), [doseRef(dose)]: stepDose(amountOf(dose), direction) })
  }, `${name}.stepAmount`)

  const setNote = action((dose: Dose, text: string) => {
    notes.set({ ...notes(), [doseRef(dose)]: text.slice(0, NOTE_MAX) })
  }, `${name}.setNote`)

  const showNote = action((dose: Dose) => {
    noteOpen.set(new Set([...noteOpen(), doseRef(dose)]))
  }, `${name}.showNote`)

  const pickPreset = action((minutes: number) => {
    preset.set(minutes)
    moveTo.set(addMinutesInDay(moveBase(), minutes))
  }, `${name}.pickPreset`)

  const setMoveTo = action((value: string) => {
    preset.set(null)
    moveTo.set(value)
  }, `${name}.setMoveTo`)

  const noteFor = (dose: Dose) => {
    const text = (notes()[doseRef(dose)] ?? '').trim()
    return text === '' ? null : text
  }

  const write = async (status: 'taken' | 'skipped') => {
    const model = view.model()
    const current = target()
    if (!model || !current) return
    const time = isClockTime(takenAt()) ? takenAt() : current.time
    const result = await wrap(
      model.mark(
        chosen().map((dose) => ({
          date: dose.date,
          medId: dose.med.id,
          slot: dose.slot,
          status,
          takenAt: status === 'taken' ? time : null,
          dose: status === 'taken' ? amountOf(dose) : null,
          note: noteFor(dose),
        })),
      ),
    )
    return view.settle(result)
  }

  /** «Подтвердить (n)»: the checked doses taken at the sheet's time, dose and notes. */
  const confirm = action(async () => wrap(write('taken')), `${name}.confirm`).extend(withAsync())

  /** «Пропустить (n)». */
  const skip = action(async () => wrap(write('skipped')), `${name}.skip`).extend(withAsync())

  /** «Перенести»: the checked doses move to `moveTo` today and stay open. */
  const move = action(async () => {
    const model = view.model()
    const current = target()
    if (!model || !current || !isClockTime(moveTo())) return
    const result = await wrap(
      model.move(
        current.date,
        chosen().map((dose) => ({ medId: dose.med.id, slot: dose.slot, note: noteFor(dose) })),
        moveTo(),
      ),
    )
    return view.settle(result)
  }, `${name}.move`).extend(withAsync())

  const busy = computed(
    () => confirm.pending() > 0 || skip.pending() > 0 || move.pending() > 0,
    `${name}.busy`,
  )

  return {
    target,
    doses,
    chosen,
    title,
    isToday,
    unchecked,
    amounts,
    amountOf,
    notes,
    noteOpen,
    doseOpen,
    takenAt,
    step,
    moveTo,
    preset,
    open,
    toggleChecked,
    stepAmount,
    setNote,
    showNote,
    pickPreset,
    setMoveTo,
    confirm,
    skip,
    move,
    busy,
  }
}

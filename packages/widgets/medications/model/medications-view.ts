import { action, atom, computed, effect, sleep, withConnectHook, wrap } from '@reatom/core'
import type { Atom } from '@reatom/core'
import { medicationsModule } from 'module-medications'
import type { MedicationsModel } from 'module-medications'
import {
  dayView,
  dosesOn,
  foldIntake,
  type DayView,
  type Dose,
  type DoseGroup,
} from 'module-medications/domain/course'
import { weekdayShort } from 'module-medications/domain/format'
import {
  DEFAULT_SETTINGS,
  type IntakeEvent,
  type Medication,
  type Settings,
} from 'module-medications/domain/medication'
import {
  dayComplete,
  medStats,
  streak,
  streakFloor,
  windowDates,
  type MedStats,
} from 'module-medications/domain/stats'
import { stockView, type StockView } from 'module-medications/domain/stock'
import {
  addDays,
  isValidTimeZone,
  localMoment,
  monthOf,
  previousMonth,
  type LocalMoment,
} from 'module-medications/domain/time'
import type { ModuleApiError, WidgetModules } from 'widget-runtime'
import { reatomModule } from 'widget-sdk/modules/reatom-module'

/**
 * - `loading`: the module, the course, the settings or the month logs have not arrived;
 * - `error`: one of those reads failed (the card offers a retry);
 * - `empty`: the course has no medication;
 * - `ready`: everything is here.
 */
export type MedicationsStatus = 'loading' | 'error' | 'empty' | 'ready'

export type MedicationsTab = 'today' | 'stats' | 'course'

export type StripDay = {
  date: string
  weekday: string
  day: number
  /** Every scheduled dose of the day was taken. */
  done: boolean
  isToday: boolean
}

/** The next open time of today: overdue first, then the earliest upcoming. */
export type NextGroup = DoseGroup

export type CourseItem = { med: Medication; stock: StockView | null }

/** The words a failed write leaves under the list until the next write succeeds. */
export const SAVE_FAILED_TEXT = 'Не удалось сохранить. Попробуйте ещё раз.'

const MINUTE_MS = 60_000

/** "Now" that ticks on every minute boundary while something is connected to it. */
function makeMinuteClock(now: () => number, name: string): Atom<number> {
  const clock = atom(now(), name)
  clock.extend(
    withConnectHook(() => {
      const step = () => {
        const at = now()
        clock.set(at)
        wrap(sleep(MINUTE_MS - (at % MINUTE_MS) + 50)).then(step, () => {})
      }
      step()
    }),
  )
  return clock
}

export type MakeMedicationsViewOptions = {
  modules: WidgetModules
  now: () => number
  /** This device's IANA zone; the course follows it when the stored one differs. */
  deviceTimeZone: string | null
  name: string
}

/**
 * The «Лекарства» card's view over the medications module: the day, the statistics, the course
 * and every write the card makes. One per widget instance, shared by its board tile and its
 * fullscreen mount.
 */
export function makeMedicationsView({
  modules,
  now,
  deviceTimeZone,
  name,
}: MakeMedicationsViewOptions) {
  const handle = reatomModule({ modules, module: medicationsModule, name: `${name}.module` })
  const model = computed<MedicationsModel | null>(() => handle.model(), `${name}.model`)

  const clock = makeMinuteClock(now, `${name}.clock`)

  const settings = computed<Settings>(
    () => model()?.settings() ?? DEFAULT_SETTINGS,
    `${name}.settings`,
  )
  const moment = computed<LocalMoment>(
    () => localMoment(clock(), settings().timeZone),
    `${name}.moment`,
  )
  const today = computed(() => moment().date, `${name}.today`)

  /** This month's log and last month's: the 7-day window and the streak read only these. */
  const monthKeys = computed(() => {
    const current = monthOf(today())
    return [previousMonth(current), current]
  }, `${name}.months`)

  const meds = computed<Medication[] | null>(() => model()?.meds() ?? null, `${name}.meds`)

  const intake = computed<Map<string, IntakeEvent> | null>(() => {
    const current = model()
    if (!current) return null
    // Read every month before deciding, so all of them connect and load together.
    const logs = monthKeys().map((month) => current.month(month)())
    if (logs.some((log) => log === null)) return null
    return foldIntake(logs.flatMap((log) => log ?? []))
  }, `${name}.intake`)

  const status = computed<MedicationsStatus>(() => {
    if (handle.error()) return 'error'
    const current = model()
    if (!current) return 'loading'
    if (current.error()) return 'error'
    if (monthKeys().some((month) => current.month(month).error() !== null)) return 'error'
    const list = meds()
    const loaded = intake() !== null && !current.storedSettings.isLoading()
    if (list === null || !loaded) return 'loading'
    return list.length === 0 ? 'empty' : 'ready'
  }, `${name}.status`)

  const retry = action(async () => {
    if (handle.error()) {
      await wrap(handle.retry())
      return
    }
    await wrap(model()?.retry())
  }, `${name}.retry`)

  // The course follows the device's zone: a phone that travels moves the day boundaries with it.
  status.extend(
    withConnectHook(() => {
      effect(() => {
        if (status() !== 'ready' || deviceTimeZone === null) return
        if (!isValidTimeZone(deviceTimeZone)) return
        if (settings().timeZone === deviceTimeZone) return
        void model()?.updateSettings({ timeZone: deviceTimeZone })
      }, `${name}.followTimeZone`)
    }),
  )

  const tab = atom<MedicationsTab>('today', `${name}.tab`)
  const selected = atom<string | null>(null, `${name}.selected`)
  /** «Выполнено · N» folded open. */
  const doneOpen = atom(false, `${name}.doneOpen`)

  /** The day «Сегодня» shows: the picked one while it is inside the strip, else today. */
  const viewDate = computed(() => {
    const picked = selected()
    const current = today()
    if (picked === null || picked > current || picked < addDays(current, -6)) return current
    return picked
  }, `${name}.viewDate`)

  const viewOf = (date: string): DayView | null => {
    const list = meds()
    const map = intake()
    if (list === null || map === null) return null
    return dayView(list, map, date, moment())
  }

  const todayView = computed(() => viewOf(today()), `${name}.todayView`)
  const selectedView = computed(() => viewOf(viewDate()), `${name}.selectedView`)

  const strip = computed<StripDay[]>(() => {
    const list = meds() ?? []
    const map = intake() ?? new Map()
    const current = today()
    return windowDates(current, 7).map((date) => ({
      date,
      weekday: weekdayShort(date),
      day: Number(date.slice(8)),
      done: dayComplete(list, map, date) === true,
      isToday: date === current,
    }))
  }, `${name}.strip`)

  const stats = computed<MedStats[]>(() => {
    const list = meds()
    const map = intake()
    if (list === null || map === null) return []
    return medStats(list, map, windowDates(today(), 7), today())
  }, `${name}.stats`)

  const streakDays = computed(() => {
    const list = meds()
    const map = intake()
    if (list === null || map === null) return 0
    return streak(list, map, today(), streakFloor(today()))
  }, `${name}.streak`)

  const next = computed<NextGroup | null>(() => todayView()?.pending[0] ?? null, `${name}.next`)

  const course = computed<CourseItem[]>(() => {
    const current = model()
    return (meds() ?? []).map((med) => {
      const amount = current?.stock(med.id)()?.amount ?? null
      return { med, stock: amount === null ? null : stockView(amount, med) }
    })
  }, `${name}.course`)

  /** Meds of today's course whose stock lasts less than three days. */
  const lowStocks = computed(() => {
    const scheduled = new Set(
      dosesOn(meds() ?? [], intake() ?? new Map(), today()).map((d) => d.med.id),
    )
    return course().filter((item) => item.stock?.low && scheduled.has(item.med.id))
  }, `${name}.lowStocks`)

  const failure = atom<string | null>(null, `${name}.failure`)

  /** Runs a write, remembering a failure for the message under the list. */
  const settle = (result: ModuleApiError | void | object): ModuleApiError | void => {
    if (result instanceof Error) {
      failure.set(SAVE_FAILED_TEXT)
      return result
    }
    failure.set(null)
  }

  /** The circle and «Принять все» record the planned dose at the planned time (design flow notes);
   * the intake sheet is where another time is set. A moved dose's plan is its new time. */
  const takenAtFor = (dose: Dose) => dose.time

  /** The circle: an open dose becomes taken, a marked one goes back to open. */
  const toggle = action(async (dose: Dose) => {
    const current = model()
    if (!current) return
    const taken = dose.status === 'pending'
    const result = await wrap(
      current.mark([
        {
          date: dose.date,
          medId: dose.med.id,
          slot: dose.slot,
          status: taken ? 'taken' : 'pending',
          takenAt: taken ? takenAtFor(dose) : null,
          dose: taken ? dose.med.dose : null,
          note: dose.note,
        },
      ]),
    )
    return settle(result)
  }, `${name}.toggle`)

  /** «Принять все»: every open dose of a group, at the planned dose. */
  const takeAll = action(async (doses: readonly Dose[]) => {
    const current = model()
    const open = doses.filter((dose) => dose.status === 'pending')
    if (!current || open.length === 0) return
    const result = await wrap(
      current.mark(
        open.map((dose) => ({
          date: dose.date,
          medId: dose.med.id,
          slot: dose.slot,
          status: 'taken' as const,
          takenAt: takenAtFor(dose),
          dose: dose.med.dose,
          note: dose.note,
        })),
      ),
    )
    return settle(result)
  }, `${name}.takeAll`)

  return {
    handle,
    model,
    clock,
    settings,
    moment,
    today,
    meds,
    intake,
    status,
    retry,
    tab,
    selected,
    doneOpen,
    viewDate,
    todayView,
    selectedView,
    strip,
    stats,
    streakDays,
    next,
    course,
    lowStocks,
    failure,
    settle,
    toggle,
    takeAll,
  }
}

export type MedicationsView = ReturnType<typeof makeMedicationsView>

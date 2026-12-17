import { action, atom, computed, wrap } from '@reatom/core'
import { healthModule } from 'module-health'
import {
  addDays,
  localDate,
  mondayOf,
  parseNutritionFile,
  summarizeNutrition,
  type NutritionDaySummary,
  type NutritionSummary,
  type NutritionWeek,
} from 'module-health/domain/nutrition'
import type {
  ModuleAccessError,
  ModuleLoadError,
  StorageError,
  WidgetModules,
} from 'widget-runtime'
import { reatomModule } from 'widget-sdk/modules/reatom-module'
import { makeClock } from 'widget-sdk/reatom/make-clock'

/**
 * - `loading`: the module or the stored week has not arrived yet.
 * - `error`: the module or the read failed; the card offers a retry.
 * - `empty`: nothing was ever imported.
 * - `outdated`: the stored week is an earlier one; this week has no data yet.
 * - `ready`: the stored week is this week (possibly stale — see `summary.stale`).
 */
export type NutritionState = 'loading' | 'error' | 'empty' | 'outdated' | 'ready'

export type NutritionLoadError = ModuleAccessError | ModuleLoadError | StorageError

export type ImportStatus =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'done'; message: string }
  | { kind: 'error'; message: string }

/** The current Europe/Warsaw week, for the empty card's header and day labels. */
export type WeekFrame = { weekStart: string; weekEnd: string; today: string }

const IDLE: ImportStatus = { kind: 'idle' }

/**
 * The nutrition card's view over the health module. Everything the card shows is derived here
 * from the stored week and the ticking clock; the UI only renders it and hands a picked file to
 * `importFile`.
 */
export function makeNutritionView(modules: WidgetModules, now: () => number) {
  const handle = reatomModule({ modules, module: healthModule, name: 'nutrition.module' })

  // Ticks at local midnight and hourly while the card is mounted, so "today", staleness and the
  // week rollover move on while the card stays open.
  const clock = makeClock(now, 'nutrition.clock')

  const source = computed(() => handle.model()?.nutrition ?? null, 'nutrition.source')

  const week = computed<NutritionWeek | null>(() => source()?.() ?? null, 'nutrition.week')

  const frame = computed<WeekFrame>(() => {
    const at = clock()
    const weekStart = mondayOf(at)
    return { weekStart, weekEnd: addDays(weekStart, 6), today: localDate(at) }
  }, 'nutrition.frame')

  // The current week with no data: started days are gaps, the rest are ahead.
  const emptyDays = computed<NutritionDaySummary[]>(() => {
    const { weekStart, today } = frame()
    return Array.from({ length: 7 }, (_, index): NutritionDaySummary => {
      const date = addDays(weekStart, index)
      return {
        date,
        kcal: null,
        estimated: false,
        complete: false,
        expenditureKcal: null,
        weekday: index,
        status: date > today ? 'upcoming' : 'missing',
        isToday: date === today,
        balanceReason: 'not-finished',
        balanceKcal: null,
      }
    })
  }, 'nutrition.emptyDays')

  const summary = computed<NutritionSummary | null>(() => {
    const stored = week()
    if (!stored) return null
    return summarizeNutrition(stored, clock())
  }, 'nutrition.summary')

  const error = computed<NutritionLoadError | null>(() => {
    const moduleError = handle.error()
    if (moduleError) return moduleError
    const target = source()
    if (!target || target() !== null || target.isLoading()) return null
    return target.error()
  }, 'nutrition.error')

  const state = computed<NutritionState>(() => {
    if (error()) return 'error'
    const target = source()
    if (!target || target.isLoading()) return 'loading'
    const current = summary()
    if (!current) return 'empty'
    // A week ahead of the clock (a skewed producer) is shown as is rather than hidden.
    if (current.weekStart < frame().weekStart) return 'outdated'
    return 'ready'
  }, 'nutrition.state')

  const importStatus = atom<ImportStatus>(IDLE, 'nutrition.importStatus')

  const resetImport = action(() => {
    importStatus.set(IDLE)
  }, 'nutrition.resetImport')

  /**
   * Reads a picked file, checks it against the v1 contract and sends it to the server, which
   * stores it in the session's own account. Every outcome lands in `importStatus`.
   */
  const importFile = action(async (file: Blob) => {
    importStatus.set({ kind: 'busy' })
    const text = await wrap(file.text().catch((cause: unknown) => new Error(String(cause))))
    if (text instanceof Error) {
      importStatus.set({ kind: 'error', message: 'Не удалось прочитать файл' })
      return
    }
    const parsed = parseNutritionFile(text)
    if (parsed instanceof Error) {
      importStatus.set({ kind: 'error', message: parsed.message })
      return
    }
    const model = handle.model()
    if (!model) {
      importStatus.set({ kind: 'error', message: 'Модуль здоровья ещё не загружен' })
      return
    }
    const result = await wrap(model.importNutrition(parsed))
    if (result instanceof Error) {
      importStatus.set({ kind: 'error', message: 'Сервер не принял файл' })
      return
    }
    if (!result.stored) {
      importStatus.set({
        kind: 'error',
        message:
          result.reason === 'future'
            ? 'Дата в файле из будущего — проверьте часы'
            : 'Уже есть более новые данные',
      })
      return
    }
    importStatus.set({ kind: 'done', message: 'Данные недели обновлены' })
  }, 'nutrition.importFile')

  const retry = action(async () => {
    if (handle.error()) {
      await wrap(handle.retry())
      return
    }
    const model = handle.model()
    if (!model) return
    await wrap(model.retry())
  }, 'nutrition.retry')

  return {
    state,
    error,
    summary,
    frame,
    emptyDays,
    importStatus,
    importFile,
    resetImport,
    retry,
    /** The ticking clock; read it instead of calling the injected `now`. */
    now: clock,
  }
}

export type NutritionView = ReturnType<typeof makeNutritionView>

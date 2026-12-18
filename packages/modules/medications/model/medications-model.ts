import { action, atom, computed, withAsync, wrap } from '@reatom/core'
import type { Action, Atom, Computed } from '@reatom/core'
import { withStorageKeyReadonly } from 'widget-runtime'
import type { ModuleApiError, StorageError, StorageKeyReadonlyExt } from 'widget-runtime'
import type { ModuleContext } from 'widget-runtime/define-module'
import type { z } from 'zod'

import type { MedInput, medicationsActionSchemas } from '../domain/actions'
import { foldMeds } from '../domain/course'
import { MEDS_KEY, SETTINGS_KEY, logKey, stockKey } from '../domain/keys'
import {
  DEFAULT_SETTINGS,
  IntakeLedgerSchema,
  MedsLedgerSchema,
  SettingsSchema,
  StockSchema,
  type IntakeEvent,
  type Medication,
  type MedsEntry,
  type Settings,
  type Stock,
} from '../domain/medication'
import { monthOf } from '../domain/time'

export type MedicationsModuleContext = ModuleContext<
  typeof medicationsActionSchemas,
  'shared' | 'account'
>

type KeyAtom<T> = Atom<T> & StorageKeyReadonlyExt

export type IntakeMark = {
  date: string
  medId: string
  slot: string
  status: IntakeEvent['status']
  takenAt: string | null
  dose: number | null
  note: string | null
}

export type MedicationsModel = {
  /** The raw `meds` log; null until loaded. */
  entries: KeyAtom<MedsEntry[] | null>
  /** The current course; null until loaded. */
  meds: Computed<Medication[] | null>
  /** The stored settings; null while none are stored (see `settings`) or not loaded yet. */
  storedSettings: KeyAtom<Settings | null>
  /** The settings in force: the stored ones, else the defaults. */
  settings: Computed<Settings>
  /** The intake log of one local month (`YYYY-MM`); null until loaded. One atom per month. */
  month(month: string): KeyAtom<IntakeEvent[] | null>
  /** A med's tracked stock; null while untracked or not loaded yet. One atom per med. */
  stock(medId: string): KeyAtom<Stock | null>
  /** The first failed read among the course and the settings. */
  error: Computed<StorageError | null>
  /** Re-reads every key whose read failed. */
  retry: Action<[], Promise<void>>
  /** Marks doses, shown at once; a failed write takes the marks back and answers the error. */
  mark: Action<[marks: IntakeMark[]], Promise<ModuleApiError | void>>
  /** Moves open doses of today to `movedTo`, shown at once like `mark`. */
  move: Action<
    [date: string, doses: { medId: string; slot: string; note: string | null }[], movedTo: string],
    Promise<ModuleApiError | void>
  >
  upsertMed(med: MedInput, stock?: number | null): Promise<ModuleApiError | { id: string }>
  removeMed(medId: string): Promise<ModuleApiError | void>
  pauseMed(medId: string, from: string): Promise<ModuleApiError | void>
  resumeMed(medId: string): Promise<ModuleApiError | void>
  /** Changes settings, shown at once; a failed write puts the earlier ones back. */
  updateSettings: Action<[change: Partial<Settings>], Promise<ModuleApiError | void>>
  testReminder(): Promise<ModuleApiError | { delivered: number }>
}

/**
 * The medication course of the signed-in account. Reads follow the account's keys live; every
 * write is a module action, so the course has one write path (the server stamps, validates and
 * moves the stock). Marks and settings show at once and are taken back if the action fails.
 */
export function makeMedicationsModel(context: MedicationsModuleContext): MedicationsModel {
  const { api } = context
  const server = context.storage.account.server

  const retryers: { failed: () => boolean; run: () => Promise<void> }[] = []
  function keyAtom<T>(
    key: string,
    schema: z.ZodType<T>,
    fallback: T,
    name: string,
  ): KeyAtom<T | null> {
    const target = atom<T | null>(null, name).extend(
      withStorageKeyReadonly<Atom<T | null>>({ api: server, key, schema, fallback }),
    )
    retryers.push({
      failed: () => target.error() !== null,
      run: async () => {
        target.isLoading.set(true)
        const result = await wrap(server.get(key, schema))
        target.isLoading.set(false)
        if (result instanceof Error) {
          target.error.set(result)
          return
        }
        target.error.set(null)
        target.set(result ?? fallback)
      },
    })
    return target
  }

  const entries = keyAtom<MedsEntry[]>(MEDS_KEY, MedsLedgerSchema, [], 'medications.entries')
  const meds = computed(() => {
    const list = entries()
    return list === null ? null : foldMeds(list)
  }, 'medications.meds')

  const storedSettings = keyAtom<Settings | null>(
    SETTINGS_KEY,
    SettingsSchema.nullable(),
    null,
    'medications.settings',
  ) as KeyAtom<Settings | null>
  const settings = computed(
    () => storedSettings() ?? DEFAULT_SETTINGS,
    'medications.settingsInForce',
  )

  const months = new Map<string, KeyAtom<IntakeEvent[] | null>>()
  const month = (value: string) => {
    const cached = months.get(value)
    if (cached) return cached
    const created = keyAtom<IntakeEvent[]>(
      logKey(value),
      IntakeLedgerSchema,
      [],
      `medications.log.${value}`,
    )
    months.set(value, created)
    return created
  }

  const stocks = new Map<string, KeyAtom<Stock | null>>()
  const stock = (medId: string) => {
    const cached = stocks.get(medId)
    if (cached) return cached
    const created = keyAtom<Stock | null>(
      stockKey(medId),
      StockSchema.nullable(),
      null,
      `medications.stock.${medId}`,
    ) as KeyAtom<Stock | null>
    stocks.set(medId, created)
    return created
  }

  const error = computed(() => entries.error() ?? storedSettings.error(), 'medications.error')

  const retry = action(async () => {
    for (const entry of retryers.filter((candidate) => candidate.failed())) {
      await wrap(entry.run())
    }
  }, 'medications.retry')

  /** Shows events at once in their month logs; the returned function takes them back. */
  const showEvents = (events: IntakeEvent[]) => {
    for (const event of events) {
      const target = month(monthOf(event.date))
      target.set([...(target() ?? []), event])
    }
    return () => {
      for (const event of events) {
        const target = month(monthOf(event.date))
        const current = target()
        if (current) target.set(current.filter((candidate) => candidate !== event))
      }
    }
  }

  const mark = action(async (marks: IntakeMark[]) => {
    const takeBack = showEvents(marks.map((entry) => ({ ...entry, movedTo: null })))
    const results = await wrap(
      Promise.all(
        marks.map((entry) =>
          api.invoke('markIntake', {
            date: entry.date,
            medId: entry.medId,
            slot: entry.slot,
            status: entry.status,
            ...(entry.takenAt === null ? {} : { takenAt: entry.takenAt }),
            ...(entry.dose === null ? {} : { dose: entry.dose }),
            note: entry.note ?? '',
          }),
        ),
      ),
    )
    const failure = results.find((result) => result instanceof Error)
    if (failure instanceof Error) {
      takeBack()
      return failure
    }
  }, 'medications.mark').extend(withAsync())

  const move = action(
    async (
      date: string,
      doses: { medId: string; slot: string; note: string | null }[],
      movedTo: string,
    ) => {
      const takeBack = showEvents(
        doses.map((dose) => ({
          date,
          medId: dose.medId,
          slot: dose.slot,
          status: 'pending' as const,
          movedTo: movedTo === dose.slot ? null : movedTo,
          takenAt: null,
          dose: null,
          note: dose.note,
        })),
      )
      const results = await wrap(
        Promise.all(
          doses.map((dose) =>
            api.invoke('moveIntake', { date, medId: dose.medId, slot: dose.slot, movedTo }),
          ),
        ),
      )
      const failure = results.find((result) => result instanceof Error)
      if (failure instanceof Error) {
        takeBack()
        return failure
      }
    },
    'medications.move',
  ).extend(withAsync())

  const updateSettings = action(async (change: Partial<Settings>) => {
    const before = storedSettings()
    storedSettings.set({ ...settings(), ...change })
    const result = await wrap(api.invoke('updateSettings', change))
    if (result instanceof Error) {
      storedSettings.set(before)
      return result
    }
  }, 'medications.updateSettings').extend(withAsync())

  const ok = (result: ModuleApiError | { ok: true }): ModuleApiError | void =>
    result instanceof Error ? result : undefined

  return {
    entries,
    meds,
    storedSettings,
    settings,
    month,
    stock,
    error,
    retry,
    mark,
    move,
    updateSettings,
    upsertMed: (med, stockAmount) =>
      wrap(
        api.invoke('upsertMed', stockAmount === undefined ? { med } : { med, stock: stockAmount }),
      ),
    removeMed: async (medId) => ok(await wrap(api.invoke('removeMed', { medId }))),
    pauseMed: async (medId, from) => ok(await wrap(api.invoke('pauseMed', { medId, from }))),
    resumeMed: async (medId) => ok(await wrap(api.invoke('resumeMed', { medId }))),
    testReminder: () => wrap(api.invoke('testReminder', {})),
  }
}

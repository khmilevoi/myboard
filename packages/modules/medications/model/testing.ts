import type { ModuleServerContext } from '@shared/modules/contracts'
import type { WidgetServerPushApi, WidgetServerStorage } from '@shared/widgets/contracts'
import { PublicWidgetError } from '@shared/widgets/public-error'
import { ModuleApiError, makeStaticWidgetIdentity, type StorageApi } from 'widget-runtime'
import { createFakeStorage, makeFakeFileSlots } from 'widget-runtime/storage/test/fakes'
import { createFakeTimer } from 'widget-runtime/timer/fakes'

import { MEDS_KEY, SETTINGS_KEY, logKey, stockKey } from '../domain/keys'
import type { IntakeEvent, Medication, Settings } from '../domain/medication'
import { monthOf } from '../domain/time'
import medicationsServer from '../server'
import {
  makeMedicationsModel,
  type MedicationsModel,
  type MedicationsModuleContext,
} from './medications-model'

export type Seed = {
  meds?: Medication[]
  events?: IntakeEvent[]
  /** Tracked stock per med id. */
  stocks?: Record<string, number>
  settings?: Settings
}

/**
 * A server-side view of a client `StorageApi` that appends the way the server does: a fresh array
 * with `id`, `ts` and the empty `ip` stamped onto the entry, so a subscriber sees a new value.
 * Appends run one at a time, as the server's per-key lock runs them, so «Принять все» marking
 * several doses at once loses none of them.
 */
export function makeStampingStorage(storage: StorageApi, now: () => number): WidgetServerStorage {
  let sequence = 0
  let queue: Promise<unknown> = Promise.resolve()
  const appendNow = async (
    key: string,
    entry: object,
    options?: { cap?: number },
  ): Promise<Error | void> => {
    const current = await storage.get<unknown[]>(key)
    if (current instanceof Error) return current
    sequence += 1
    const stamped = { id: `e${sequence}`, ts: now(), ip: '', ...entry }
    const next = [...(Array.isArray(current) ? current : []), stamped]
    const capped = options?.cap != null ? next.slice(-options.cap) : next
    return storage.set(key, capped)
  }
  return {
    get: (key, schema) => storage.get(key, schema),
    set: (key, value, options) => storage.set(key, value, options),
    delete: (key) => storage.delete(key),
    has: (key) => storage.has(key),
    keys: (prefix) => storage.keys(prefix),
    append: (key, entry, options) => {
      const run = queue.then(() => appendNow(key, entry, options))
      queue = run.catch(() => undefined)
      return run
    },
  }
}

/** Writes a course into account storage in its stored shape, as the server would have. */
export async function seedCourse(storage: StorageApi, seed: Seed): Promise<Error | void> {
  if (seed.settings) {
    const written = await storage.set(SETTINGS_KEY, seed.settings)
    if (written instanceof Error) return written
  }
  if (seed.meds) {
    const entries = seed.meds.map((med, index) => ({
      id: `m${index}`,
      ts: med.createdAt,
      ip: '',
      op: 'upsert',
      med,
    }))
    const written = await storage.set(MEDS_KEY, entries)
    if (written instanceof Error) return written
  }
  const byMonth = new Map<string, IntakeEvent[]>()
  for (const event of seed.events ?? []) {
    const month = monthOf(event.date)
    byMonth.set(month, [...(byMonth.get(month) ?? []), event])
  }
  for (const [month, events] of byMonth) {
    const written = await storage.set(logKey(month), events)
    if (written instanceof Error) return written
  }
  for (const [medId, amount] of Object.entries(seed.stocks ?? {})) {
    const written = await storage.set(stockKey(medId), { amount, updatedAt: 0 })
    if (written instanceof Error) return written
  }
}

export type InProcessApiOptions = {
  storage: StorageApi
  now: () => number
  push?: WidgetServerPushApi
  viewer?: { accountId: string; name: string } | null
}

/**
 * The module's API answered by its real server handlers, in process, over `storage` as the
 * viewer's account scope: payloads are parsed by the contract's schemas exactly as the dispatch
 * route parses them. For tests and the widget's standalone harness.
 */
export function makeInProcessApi({
  storage,
  now,
  push = { notify: async () => ({ delivered: 1 }), hasSubscribers: async () => true },
  viewer = { accountId: 'me', name: 'Я' },
}: InProcessApiOptions): MedicationsModuleContext['api'] {
  const account = makeStampingStorage(storage, now)
  const context: ModuleServerContext<'shared' | 'account'> = {
    moduleId: 'medications',
    viewer,
    now,
    api: { storage: { shared: makeStampingStorage(createFakeStorage(), now), account }, push },
  }
  const actions = medicationsServer.contract.actions
  const handlers = medicationsServer.handlers as Record<
    string,
    (payload: unknown, context: ModuleServerContext<'shared' | 'account'>) => Promise<unknown>
  >
  return {
    invoke: async (action: string, payload: unknown) => {
      const schema = actions[action as keyof typeof actions]
      const parsed = schema.payload.safeParse(payload)
      if (!parsed.success) {
        return new ModuleApiError({ reason: 'invalid payload', code: 'invalid_payload' })
      }
      const result = await handlers[action](parsed.data, context)
      if (result instanceof PublicWidgetError) {
        return new ModuleApiError({ reason: result.publicMessage, code: result.code })
      }
      if (result instanceof Error) {
        return new ModuleApiError({ reason: result.message, code: 'internal_error', cause: result })
      }
      return result
    },
  } as MedicationsModuleContext['api']
}

export type TestMedicationsModel = {
  model: MedicationsModel
  storage: StorageApi
  /** Resolves once the seed is written. */
  ready: Promise<Error | void>
}

/** A model over in-memory account storage whose actions run the real server handlers. */
export function makeTestMedicationsModel(
  options: { seed?: Seed; storage?: StorageApi; now?: () => number } & Partial<
    Pick<InProcessApiOptions, 'push' | 'viewer'>
  > = {},
): TestMedicationsModel {
  const storage = options.storage ?? createFakeStorage()
  const now = options.now ?? Date.now
  const ready = seedCourse(storage, options.seed ?? {})
  const model = makeMedicationsModel({
    moduleId: 'medications',
    storage: {
      shared: { client: createFakeStorage(), server: createFakeStorage() },
      account: { client: storage, server: storage },
    },
    files: makeFakeFileSlots(),
    api: makeInProcessApi({ storage, now, push: options.push, viewer: options.viewer }),
    timer: createFakeTimer({ nowMs: now() }),
    identity: makeStaticWidgetIdentity(),
  })
  return { model, storage, ready }
}

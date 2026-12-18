// @vitest-environment node

import type { ModuleCronContext } from '@shared/modules/contracts'
import type { PushNotification } from '@shared/push/contract'
import type { WidgetServerPushApi } from '@shared/widgets/contracts'
import { describe, expect, it } from 'vitest'
import { ModuleApiError, type StorageApi } from 'widget-runtime'
import { createFakeStorage } from 'widget-runtime/storage/test/fakes'

import { MEDS_KEY, logKey, pushSentKey, stockKey } from './domain/keys'
import { GARDIMAX, NASONEX, SAMPLE_COURSE, SINUPRET, intake } from './domain/testing'
import { makeInProcessApi, makeStampingStorage, seedCourse, type Seed } from './model/testing'
import { remindAccount, runReminders } from './reminder-cron'

/** Friday 2026-12-18, `HH:MM` in Warsaw (CET, UTC+1). */
const warsaw = (time: string, date = '2026-12-18') => Date.parse(`${date}T${time}:00+01:00`)

async function setup(seed: Seed = { meds: SAMPLE_COURSE }, options: { now?: number } = {}) {
  const storage = createFakeStorage()
  await seedCourse(storage, seed)
  let now = options.now ?? warsaw('12:06')
  const api = makeInProcessApi({ storage, now: () => now })
  return {
    storage,
    api,
    setNow: (value: number) => {
      now = value
    },
    invoke: (action: string, payload: unknown) =>
      (api.invoke as (a: string, p: unknown) => Promise<unknown>)(action, payload),
  }
}

describe('medications actions', () => {
  it('daySchedule lists today with overdue flags in the owner’s zone', async () => {
    const { invoke } = await setup({
      meds: SAMPLE_COURSE,
      events: [intake('2026-12-18', 'gardimax', '10:00', 'taken', { takenAt: '10:05' })],
    })
    const day = (await invoke('daySchedule', {})) as {
      date: string
      total: number
      done: number
      doses: { medId: string; slot: string; status: string; overdue: boolean }[]
    }
    expect(day).toMatchObject({ date: '2026-12-18', total: 9, done: 1 })
    expect(day.doses.filter((dose) => dose.overdue).map((dose) => dose.medId)).toEqual([
      'nasonex',
      'sinupret',
      'multilac',
    ])
  })

  it('markIntake takes the dose out of stock, undo puts it back', async () => {
    const { invoke, storage } = await setup({ meds: SAMPLE_COURSE, stocks: { sinupret: 8 } })
    const taken = await invoke('markIntake', {
      date: '2026-12-18',
      medId: 'sinupret',
      slot: '10:00',
      status: 'taken',
    })
    expect(taken).toEqual({ status: 'taken', stock: 6 })
    const log = (await storage.get(logKey('2026-12'))) as Record<string, unknown>[]
    expect(log.at(-1)).toMatchObject({
      date: '2026-12-18',
      medId: 'sinupret',
      slot: '10:00',
      status: 'taken',
      takenAt: '12:06',
      dose: 2,
    })
    expect(log.at(-1)).toHaveProperty('ts')

    expect(
      await invoke('markIntake', {
        date: '2026-12-18',
        medId: 'sinupret',
        slot: '10:00',
        status: 'pending',
      }),
    ).toEqual({ status: 'pending', stock: 8 })
    expect(await storage.get(stockKey('sinupret'))).toMatchObject({ amount: 8 })
  })

  it('markIntake refuses the future and doses that are not scheduled', async () => {
    const { invoke } = await setup()
    const future = await invoke('markIntake', {
      date: '2026-12-19',
      medId: 'gardimax',
      slot: '10:00',
      status: 'taken',
    })
    expect(future).toBeInstanceOf(ModuleApiError)
    expect((future as ModuleApiError).code).toBe('future_date')
    const paused = await invoke('markIntake', {
      date: '2026-12-18',
      medId: 'imurpet',
      slot: '09:00',
      status: 'taken',
    })
    expect((paused as ModuleApiError).code).toBe('unknown_dose')
  })

  it('a past day can be marked retroactively at its scheduled time', async () => {
    const { invoke, storage } = await setup()
    await invoke('markIntake', {
      date: '2026-12-15',
      medId: 'gardimax',
      slot: '22:00',
      status: 'taken',
    })
    const log = (await storage.get(logKey('2026-12'))) as Record<string, unknown>[]
    expect(log.at(-1)).toMatchObject({ date: '2026-12-15', takenAt: '22:00' })
  })

  it('moveIntake keeps the dose open at its new time, only today', async () => {
    const { invoke } = await setup()
    expect(
      await invoke('moveIntake', {
        date: '2026-12-18',
        medId: 'sinupret',
        slot: '10:00',
        movedTo: '14:30',
      }),
    ).toEqual({ ok: true })
    const day = (await invoke('daySchedule', {})) as {
      doses: { medId: string; slot: string; time: string; movedTo: string | null }[]
    }
    expect(
      day.doses.find((dose) => dose.medId === 'sinupret' && dose.slot === '10:00'),
    ).toMatchObject({ time: '14:30', movedTo: '14:30' })
    const yesterday = await invoke('moveIntake', {
      date: '2026-12-17',
      medId: 'sinupret',
      slot: '10:00',
      movedTo: '14:30',
    })
    expect((yesterday as ModuleApiError).code).toBe('not_today')
  })

  it('upsertMed creates with a server id, edits, pauses, resumes and removes', async () => {
    const { invoke, storage } = await setup({})
    const created = (await invoke('upsertMed', {
      med: {
        name: '  Sinupret ',
        form: 'tablet',
        dose: 2,
        times: ['10:00', '16:00'],
        startDate: '2026-12-18',
      },
      stock: 20,
    })) as { id: string }
    expect(created.id).toMatch(/^[A-Za-z0-9_-]+$/)
    const list = async () =>
      (await invoke('listMeds', {})) as {
        meds: { id: string; name: string; state: string; stock: unknown; endDate: unknown }[]
      }
    expect((await list()).meds).toMatchObject([
      {
        id: created.id,
        name: 'Sinupret',
        state: 'active',
        endDate: null,
        stock: { amount: 20, daysLeft: 5, low: false },
      },
    ])

    expect(await invoke('pauseMed', { medId: created.id })).toEqual({ ok: true })
    expect((await list()).meds[0].state).toBe('paused')
    expect(await invoke('resumeMed', { medId: created.id })).toEqual({ ok: true })
    expect((await list()).meds[0].state).toBe('active')

    const bad = await invoke('upsertMed', {
      med: { name: 'X', form: 'tablet', dose: 0.3, times: ['10:00'], startDate: '2026-12-18' },
    })
    expect((bad as ModuleApiError).code).toBe('invalid_payload')
    const backwards = await invoke('upsertMed', {
      med: {
        name: 'X',
        form: 'tablet',
        dose: 1,
        times: ['10:00'],
        startDate: '2026-12-18',
        endDate: '2026-12-01',
      },
    })
    expect((backwards as ModuleApiError).code).toBe('invalid_course')

    expect(await invoke('removeMed', { medId: created.id })).toEqual({ ok: true })
    expect((await list()).meds).toEqual([])
    expect(await storage.get(stockKey(created.id))).toBeNull()
    expect(((await storage.get(MEDS_KEY)) as unknown[]).length).toBe(4)
  })

  it('stats answers the grid, adherence and streak', async () => {
    const { invoke } = await setup({
      meds: [GARDIMAX],
      events: ['2026-12-16', '2026-12-17'].flatMap((date) =>
        GARDIMAX.times.map((slot) => intake(date, 'gardimax', slot, 'taken')),
      ),
    })
    const stats = (await invoke('stats', {})) as {
      from: string
      streak: number
      meds: { taken: number; due: number; adherence: number }[]
    }
    expect(stats.from).toBe('2026-12-12')
    expect(stats.streak).toBe(2)
    expect(stats.meds[0]).toMatchObject({ taken: 6, due: 18 })
  })

  it('updateSettings merges and validates the zone', async () => {
    const { invoke } = await setup()
    expect(await invoke('getSettings', {})).toEqual({
      reminders: true,
      repeatMinutes: 10,
      timeZone: 'Europe/Warsaw',
    })
    expect(await invoke('updateSettings', { repeatMinutes: 15 })).toMatchObject({
      repeatMinutes: 15,
      reminders: true,
    })
    expect(
      (await invoke('updateSettings', { timeZone: 'Nowhere/City' })) as ModuleApiError,
    ).toBeInstanceOf(ModuleApiError)
  })

  it('pushAction take marks the still-open doses and skips the marked ones', async () => {
    const { invoke, storage } = await setup({
      meds: SAMPLE_COURSE,
      events: [intake('2026-12-18', 'gardimax', '16:00', 'skipped')],
      stocks: { sinupret: 8 },
    })
    const result = await invoke('pushAction', {
      date: '2026-12-18',
      time: '16:00',
      items: [
        { medId: 'gardimax', slot: '16:00' },
        { medId: 'sinupret', slot: '16:00' },
      ],
      action: 'take',
    })
    expect(result).toEqual({ updated: 1 })
    expect(await storage.get(stockKey('sinupret'))).toMatchObject({ amount: 6 })
  })

  it('pushAction snooze moves the doses 30 minutes on, never past the day', async () => {
    const { invoke, setNow } = await setup()
    setNow(warsaw('16:02'))
    const items = [{ medId: 'gardimax', slot: '16:00' }]
    expect(
      await invoke('pushAction', { date: '2026-12-18', time: '16:00', items, action: 'snooze' }),
    ).toEqual({ updated: 1 })
    const day = (await invoke('daySchedule', {})) as {
      doses: { medId: string; slot: string; time: string }[]
    }
    expect(day.doses.find((dose) => dose.medId === 'gardimax' && dose.slot === '16:00')?.time).toBe(
      '16:32',
    )
    setNow(warsaw('23:50'))
    await invoke('pushAction', {
      date: '2026-12-18',
      time: '22:00',
      items: [{ medId: 'nasonex', slot: '22:00' }],
      action: 'snooze',
    })
    const late = (await invoke('daySchedule', {})) as { doses: { medId: string; time: string }[] }
    expect(late.doses.find((dose) => dose.medId === 'nasonex' && dose.time !== '10:00')?.time).toBe(
      '23:59',
    )
    // After midnight a snooze has nowhere to go.
    setNow(warsaw('00:10', '2026-12-19'))
    expect(
      await invoke('pushAction', { date: '2026-12-18', time: '16:00', items, action: 'snooze' }),
    ).toEqual({ updated: 0 })
  })

  it('testReminder sends to the viewer and needs one', async () => {
    const storage = createFakeStorage()
    const sent: { accountId: string; notification: PushNotification }[] = []
    const push: WidgetServerPushApi = {
      notify: async (accountId, notification) => {
        sent.push({ accountId, notification })
        return { delivered: 2 }
      },
      hasSubscribers: async () => true,
    }
    const api = makeInProcessApi({ storage, now: Date.now, push })
    expect(await api.invoke('testReminder', {})).toEqual({ delivered: 2 })
    expect(sent[0].accountId).toBe('me')
    const anonymous = makeInProcessApi({ storage, now: Date.now, push, viewer: null })
    expect(((await anonymous.invoke('testReminder', {})) as ModuleApiError).code).toBe(
      'account_required',
    )
  })
})

type Sent = { accountId: string; notification: PushNotification }

function makeCron(
  accounts: Record<string, StorageApi>,
  options: {
    now: () => number
    subscribed?: (accountId: string) => boolean | Error
    notify?: (accountId: string) => Error | null
  },
) {
  const sent: Sent[] = []
  const context: ModuleCronContext = {
    moduleId: 'medications',
    now: options.now,
    scheduledFor: options.now(),
    api: {
      storage: { shared: makeStampingStorage(createFakeStorage(), options.now) },
      accounts: {
        list: async () => Object.keys(accounts),
        storage: (accountId) => makeStampingStorage(accounts[accountId], options.now),
      },
      push: {
        notify: async (accountId, notification) => {
          const failure = options.notify?.(accountId) ?? null
          if (failure) return failure
          sent.push({ accountId, notification })
          return { delivered: 1 }
        },
        hasSubscribers: async (accountId) => options.subscribed?.(accountId) ?? true,
      },
    },
  }
  return { context, sent }
}

async function account(seed: Seed): Promise<StorageApi> {
  const storage = createFakeStorage()
  await seedCourse(storage, seed)
  return storage
}

describe('remind cron', () => {
  it('sends one notification per due time and repeats only after the interval', async () => {
    let now = warsaw('16:00')
    const me = await account({
      meds: [GARDIMAX, NASONEX, SINUPRET],
      events: [
        intake('2026-12-18', 'gardimax', '10:00', 'taken'),
        intake('2026-12-18', 'nasonex', '10:00', 'taken'),
        intake('2026-12-18', 'sinupret', '10:00', 'taken'),
      ],
    })
    const { context, sent } = makeCron({ me }, { now: () => now })

    expect(await runReminders(context)).toBeUndefined()
    expect(sent.map((entry) => entry.notification.title)).toEqual([
      'Пора принять лекарства · 16:00',
    ])
    expect(sent[0].notification.body).toBe('Gardimax — 1 пшик, Sinupret — 2 таблетки')

    // A catch-up run in the same minute sends nothing again.
    await runReminders(context)
    expect(sent).toHaveLength(1)
    now = warsaw('16:05')
    await runReminders(context)
    expect(sent).toHaveLength(1)
    now = warsaw('16:10')
    await runReminders(context)
    expect(sent).toHaveLength(2)
    expect(await me.get(pushSentKey('2026-12-18'))).toEqual({ '16:00': warsaw('16:10') })
  })

  it('stops once the doses are marked, and stays quiet at midnight', async () => {
    let now = warsaw('16:00')
    const me = await account({
      meds: [SINUPRET],
      events: ['10:00', '16:00'].map((slot) => intake('2026-12-18', 'sinupret', slot, 'taken')),
    })
    const { context, sent } = makeCron({ me }, { now: () => now })
    await runReminders(context)
    expect(sent).toEqual([])
    now = warsaw('22:00')
    await runReminders(context)
    expect(sent.map((entry) => entry.notification.tag)).toEqual(['medications:2026-12-18:22:00'])
    now = warsaw('00:05', '2026-12-19')
    await runReminders(context)
    expect(sent).toHaveLength(1)
  })

  it('skips accounts without devices or with reminders off', async () => {
    const quiet = await account({
      meds: [GARDIMAX],
      settings: { reminders: false, repeatMinutes: 10, timeZone: 'Europe/Warsaw' },
    })
    const unsubscribed = await account({ meds: [GARDIMAX] })
    const { context, sent } = makeCron(
      { quiet, unsubscribed },
      { now: () => warsaw('10:00'), subscribed: (id) => id !== 'unsubscribed' },
    )
    await runReminders(context)
    expect(sent).toEqual([])
  })

  it('one account’s failure does not stop the others, and is reported', async () => {
    const broken = await account({ meds: [GARDIMAX] })
    const fine = await account({ meds: [GARDIMAX] })
    const { context, sent } = makeCron(
      { broken, fine },
      {
        now: () => warsaw('10:00'),
        notify: (id) => (id === 'broken' ? new Error('push down') : null),
      },
    )
    const result = await runReminders(context)
    expect(result).toBeInstanceOf(AggregateError)
    expect(sent.map((entry) => entry.accountId)).toEqual(['fine'])
    // The failed send is not recorded, so the next run tries it again.
    expect(await broken.get(pushSentKey('2026-12-18'))).toBeNull()
  })

  it('reads the owner’s own time zone', async () => {
    const me = await account({
      meds: [GARDIMAX],
      settings: { reminders: true, repeatMinutes: 10, timeZone: 'America/New_York' },
    })
    // 16:00 in Warsaw is 10:00 in New York.
    const { context, sent } = makeCron({ me }, { now: () => warsaw('16:00') })
    expect(await remindAccount(context, 'me', warsaw('16:00'))).toBeUndefined()
    expect(sent.map((entry) => entry.notification.tag)).toEqual(['medications:2026-12-18:10:00'])
  })
})

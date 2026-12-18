// @vitest-environment jsdom
import { context } from '@reatom/core'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { logKey, MEDS_KEY, stockKey } from 'module-medications/domain/keys'
import type { IntakeEvent } from 'module-medications/domain/medication'
import {
  GARDIMAX,
  IMURPET,
  intake,
  MULTILAC,
  NASONEX,
  SINUPRET,
} from 'module-medications/domain/testing'
import { makeTestMedicationsModel, type Seed } from 'module-medications/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  makeStaticWidgetIdentity,
  WidgetRuntimeContext,
  type StorageApi,
  type WidgetModules,
  type WidgetPushAccess,
  type WidgetPushStatus,
  type WidgetRuntimeProps,
  type WidgetTier,
} from 'widget-runtime'
import { createFakeStorage, makeFakeFileSlots } from 'widget-runtime/storage/test/fakes'

import { makeMedicationsCard, medicationsCardStore } from '../model/card'
import { Medications } from './Medications'

// Friday 2026-12-18, 12:06 in Warsaw — the design's «сейчас».
const NOW = Date.parse('2026-12-18T12:06:00+01:00')
const TODAY = '2026-12-18'

// The design's morning: the 10:00 doses taken at 10:05, Multilac skipped.
const MORNING: IntakeEvent[] = [
  intake(TODAY, 'gardimax', '10:00', 'taken', { takenAt: '10:05' }),
  intake(TODAY, 'nasonex', '10:00', 'taken', { takenAt: '10:05', dose: 2 }),
  intake(TODAY, 'sinupret', '10:00', 'taken', { takenAt: '10:05', dose: 2 }),
  intake(TODAY, 'multilac', '10:00', 'skipped'),
]

const COURSE: Seed = {
  meds: [GARDIMAX, NASONEX, SINUPRET, MULTILAC, IMURPET],
  events: MORNING,
  stocks: { sinupret: 8 },
}

function makePush(initial: WidgetPushStatus): WidgetPushAccess & { state: () => WidgetPushStatus } {
  let state = initial
  return {
    state: () => state,
    status: async () => state,
    enable: vi.fn(async (): Promise<WidgetPushStatus> => (state = 'on')),
    disable: vi.fn(async (): Promise<WidgetPushStatus> => (state = 'off')),
  }
}

let nextInstance = 1

function setup({
  seed = COURSE,
  tier = 'standard',
  push = makePush('on'),
  modules,
}: {
  seed?: Seed
  tier?: WidgetTier
  push?: WidgetPushAccess
  modules?: WidgetModules
} = {}): { props: WidgetRuntimeProps; storage: StorageApi } {
  const storage = createFakeStorage()
  const { model } = makeTestMedicationsModel({ seed, storage, now: () => NOW })
  const instanceId = `medications-${nextInstance++}`
  const resolved = modules ?? ({ get: async () => model } as unknown as WidgetModules)
  // The card with a fixed clock and no device zone to follow, registered before the mount reads it.
  medicationsCardStore(instanceId, () =>
    makeMedicationsCard({
      modules: resolved,
      push,
      now: () => NOW,
      deviceTimeZone: null,
      name: `test#${instanceId}`,
    }),
  )
  const instance = createFakeStorage()
  const props: WidgetRuntimeProps = {
    instanceId,
    typeId: 'medications',
    mode: tier === 'fullscreen' ? 'large' : 'small',
    tier,
    theme: 'light',
    requestFullscreen: vi.fn(),
    requestClose: vi.fn(),
    requestDelete: vi.fn(),
    reportError: vi.fn(),
    storage: {
      instance: { client: instance, server: instance },
      shared: { client: instance, server: instance },
      account: { client: storage, server: storage, files: makeFakeFileSlots() },
    },
    api: { invoke: vi.fn() },
    identity: makeStaticWidgetIdentity(),
    modules: resolved,
    push,
  }
  return { props, storage }
}

function renderCard(props: WidgetRuntimeProps) {
  return render(
    <WidgetRuntimeContext.Provider value={props}>
      <Medications />
    </WidgetRuntimeContext.Provider>,
  )
}

async function logOf(storage: StorageApi): Promise<IntakeEvent[]> {
  const log = await storage.get<IntakeEvent[]>(logKey('2026-12'))
  return Array.isArray(log) ? log : []
}

const lastMark = (log: IntakeEvent[], medId: string, slot: string) =>
  log.filter((event) => event.medId === medId && event.slot === slot).at(-1)

afterEach(() => {
  cleanup()
  context.reset()
})

describe('Medications — states', () => {
  it('standard: today’s open doses by time, the count and the folded done list', async () => {
    renderCard(setup().props)

    const evening = await screen.findByRole('region', { name: '22:00' })
    expect(screen.getByText('4 из 9')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Лекарства · сегодня' })).toBeInTheDocument()
    const afternoon = screen.getByRole('region', { name: '16:00' })
    expect(within(afternoon).getAllByTestId('dose-row')).toHaveLength(2)
    expect(within(evening).getAllByTestId('dose-row')).toHaveLength(3)
    expect(within(afternoon).getByText('1 пшик')).toBeInTheDocument()
    expect(within(afternoon).getByText('2 таблетки')).toBeInTheDocument()
    // Imurpet is paused, Multilac only runs at 10:00: neither shows after the morning.
    expect(screen.queryByText('Imurpet')).not.toBeInTheDocument()

    const done = screen.getByRole('button', { name: /Выполнено · 4/ })
    expect(done).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('пропущено')).not.toBeInTheDocument()
    fireEvent.click(done)
    expect(await screen.findByText('пропущено')).toBeInTheDocument()
    expect(screen.getAllByText('1 пшик · в 10:05')).toHaveLength(1)
  })

  it('marks an overdue time and a dose moved into another', async () => {
    const seed: Seed = {
      meds: [GARDIMAX, SINUPRET, MULTILAC],
      events: [
        intake(TODAY, 'gardimax', '10:00', 'taken'),
        intake(TODAY, 'sinupret', '10:00', 'pending', { movedTo: '14:30' }),
      ],
    }
    renderCard(setup({ seed }).props)

    const morning = await screen.findByRole('region', { name: '10:00' })
    expect(within(morning).getByText('просрочено')).toBeInTheDocument()
    const moved = screen.getByRole('region', { name: '14:30' })
    expect(within(moved).getByText('2 таблетки · перенесено с 10:00')).toBeInTheDocument()
    expect(
      within(moved).getByRole('button', { name: 'Sinupret перенесён, принять' }),
    ).toBeInTheDocument()
  })

  it('all marked: the check, the words and the streak', async () => {
    const seed: Seed = {
      meds: [{ ...GARDIMAX, times: ['10:00'] }],
      events: [
        intake('2026-12-16', 'gardimax', '10:00', 'taken'),
        intake('2026-12-17', 'gardimax', '10:00', 'taken'),
        intake(TODAY, 'gardimax', '10:00', 'taken'),
      ],
    }
    renderCard(setup({ seed }).props)

    expect(await screen.findByText('Все приёмы на сегодня отмечены')).toBeInTheDocument()
    expect(screen.getByText(/3 дня подряд без пропусков/)).toBeInTheDocument()
  })

  it('empty: the invitation opens the form', async () => {
    renderCard(setup({ seed: {} }).props)

    expect(await screen.findByText('Курс лечения пуст')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Добавить лекарство' }))
    expect(await screen.findByRole('dialog', { name: 'Новое лекарство' })).toBeInTheDocument()
  })

  it('error: the module does not load, «Повторить» loads it again', async () => {
    const { model } = makeTestMedicationsModel({ seed: COURSE, now: () => NOW })
    const get = vi.fn().mockResolvedValueOnce(new Error('offline')).mockResolvedValue(model)
    renderCard(setup({ modules: { get } as unknown as WidgetModules }).props)

    expect(await screen.findByText('Не удалось загрузить лекарства')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))
    expect(await screen.findByRole('region', { name: '22:00' })).toBeInTheDocument()
  })

  it('compact: the next time and «Принять все (n)»', async () => {
    const { props, storage } = setup({ tier: 'compact' })
    renderCard(props)

    expect(await screen.findByText('Gardimax · Sinupret')).toBeInTheDocument()
    expect(screen.getByText('16:00')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Принять все (2)' }))
    await waitFor(async () => {
      const log = await logOf(storage)
      expect(lastMark(log, 'gardimax', '16:00')?.status).toBe('taken')
      expect(lastMark(log, 'sinupret', '16:00')?.status).toBe('taken')
    })
    expect(await screen.findByText('22:00')).toBeInTheDocument()
  })

  it('tiny: the next time and how many meds', async () => {
    renderCard(setup({ tier: 'tiny' }).props)

    expect(await screen.findByText('16:00')).toBeInTheDocument()
    expect(screen.getByText('2 лекарства')).toBeInTheDocument()
  })
})

describe('Medications — marking', () => {
  it('the circle takes a dose at the planned time and dose, and takes it back', async () => {
    const { props, storage } = setup()
    renderCard(props)

    fireEvent.click(await screen.findByRole('button', { name: 'Принять Nasonex' }))
    await waitFor(async () =>
      expect(lastMark(await logOf(storage), 'nasonex', '22:00')).toMatchObject({
        status: 'taken',
        takenAt: '22:00',
        dose: 2,
      }),
    )
    expect(await screen.findByText('5 из 9')).toBeInTheDocument()

    // A marked dose leaves the open list for «Выполнено», where its circle takes the mark back.
    fireEvent.click(screen.getByRole('button', { name: /Выполнено · 5/ }))
    // The morning's Nasonex is taken too: the evening one is the second.
    const undo = await screen.findAllByRole('button', { name: 'Nasonex принят, отменить' })
    expect(undo).toHaveLength(2)
    fireEvent.click(undo[1]!)
    await waitFor(async () =>
      expect(lastMark(await logOf(storage), 'nasonex', '22:00')?.status).toBe('pending'),
    )
    expect(await screen.findByText('4 из 9')).toBeInTheDocument()
  })

  it('a taken dose counts down a tracked stock', async () => {
    const { props, storage } = setup()
    renderCard(props)

    const afternoon = await screen.findByRole('region', { name: '16:00' })
    fireEvent.click(within(afternoon).getByRole('button', { name: 'Принять Sinupret' }))
    await waitFor(async () =>
      expect(await storage.get(stockKey('sinupret'))).toMatchObject({ amount: 6 }),
    )
  })

  it('«Принять все» takes every open dose of the time', async () => {
    const { props, storage } = setup()
    renderCard(props)

    fireEvent.click(await screen.findByRole('button', { name: 'Принять все в 22:00' }))
    await waitFor(async () => {
      const log = await logOf(storage)
      for (const medId of ['gardimax', 'nasonex', 'sinupret']) {
        expect(lastMark(log, medId, '22:00')?.status).toBe('taken')
      }
    })
    await waitFor(() => expect(screen.queryByRole('region', { name: '22:00' })).toBeNull())
  })
})

describe('Medications — the intake sheet', () => {
  async function openEvening() {
    const evening = await screen.findByRole('region', { name: '22:00' })
    fireEvent.click(within(evening).getByRole('button', { name: 'Gardimax, 22:00: открыть приём' }))
    return screen.findByRole('dialog', { name: '22:00 · пятница' })
  }

  it('confirms the checked doses at the chosen time, dose and note', async () => {
    const { props, storage } = setup()
    renderCard(props)
    const sheet = await openEvening()

    fireEvent.click(within(sheet).getByRole('checkbox', { name: /Sinupret/ }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Nasonex: доза 2 пшика, изменить' }))
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Nasonex: больше' }))
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Заметка' })[0]!)
    fireEvent.change(await within(sheet).findByLabelText('Заметка к Gardimax'), {
      target: { value: 'после душа' },
    })
    const time = within(sheet).getByLabelText('Время приёма')
    expect(time).toHaveValue('22:00')
    fireEvent.change(time, { target: { value: '21:40' } })
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Подтвердить (2)' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const log = await logOf(storage)
    expect(lastMark(log, 'gardimax', '22:00')).toMatchObject({
      status: 'taken',
      takenAt: '21:40',
      dose: 1,
      note: 'после душа',
    })
    expect(lastMark(log, 'nasonex', '22:00')).toMatchObject({ status: 'taken', dose: 3 })
    expect(lastMark(log, 'sinupret', '22:00')).toBeUndefined()
  })

  it('skips the checked doses', async () => {
    const { props, storage } = setup()
    renderCard(props)
    const sheet = await openEvening()

    fireEvent.click(within(sheet).getByRole('button', { name: 'Пропустить (3)' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const log = await logOf(storage)
    expect(lastMark(log, 'nasonex', '22:00')?.status).toBe('skipped')
  })

  it('moves the checked doses within the day', async () => {
    const { props, storage } = setup()
    renderCard(props)
    const sheet = await openEvening()

    fireEvent.click(within(sheet).getByRole('checkbox', { name: /Sinupret/ }))
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Перенести (2)' }))
    const step = await screen.findByRole('dialog', { name: 'Перенести на…' })
    expect(within(step).getByText('Gardimax, Nasonex — сегодня')).toBeInTheDocument()
    expect(within(step).getByRole('button', { name: '+30 мин' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(step).getByLabelText('Новое время')).toHaveValue('22:30')
    fireEvent.click(within(step).getByRole('button', { name: '+1 час' }))
    await waitFor(() => expect(within(step).getByLabelText('Новое время')).toHaveValue('23:00'))
    fireEvent.click(within(step).getByRole('button', { name: 'Перенести' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const log = await logOf(storage)
    expect(lastMark(log, 'gardimax', '22:00')).toMatchObject({
      status: 'pending',
      movedTo: '23:00',
    })
    expect(await screen.findByRole('region', { name: '23:00' })).toBeInTheDocument()
  })
})

describe('Medications — the course', () => {
  async function openCourse(push?: WidgetPushAccess) {
    const setupResult = setup({ tier: 'fullscreen', push })
    renderCard(setupResult.props)
    fireEvent.click(await screen.findByRole('button', { name: 'Лечение' }))
    return setupResult
  }

  it('lists the course with its tags', async () => {
    await openCourse()

    const sinupret = await screen.findByRole('button', { name: /Sinupret/ })
    expect(within(sinupret).getByText('осталось 8 · на 1 день')).toBeInTheDocument()
    expect(
      within(sinupret).getByText('3 раза в день · 10:00, 16:00, 22:00 · до 31 дек.'),
    ).toBeInTheDocument()
    const imurpet = screen.getByRole('button', { name: /Imurpet/ })
    expect(within(imurpet).getByText('приостановлено')).toBeInTheDocument()
  })

  it('the form refuses an empty name, no time and an end before the start', async () => {
    const { storage } = await openCourse()
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить лекарство' }))
    const form = await screen.findByRole('dialog', { name: 'Новое лекарство' })

    fireEvent.click(within(form).getByRole('button', { name: 'Убрать 09:00' }))
    await waitFor(() =>
      expect(within(form).queryByRole('button', { name: 'Убрать 09:00' })).toBeNull(),
    )
    fireEvent.change(within(form).getByLabelText('Окончание'), { target: { value: '2026-12-01' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Сохранить' }))

    expect(await within(form).findByText('Введите название')).toBeInTheDocument()
    expect(within(form).getByText('Добавьте время приёма')).toBeInTheDocument()
    expect(within(form).getByText('Окончание раньше начала')).toBeInTheDocument()

    fireEvent.change(within(form).getByLabelText('Название'), { target: { value: 'Aqualor' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Время' }))
    fireEvent.change(within(form).getByLabelText('Окончание'), { target: { value: '' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Спрей' }))
    fireEvent.click(within(form).getByRole('button', { name: 'Больше' }))
    fireEvent.change(await within(form).findByLabelText('Запас, пшиков'), {
      target: { value: '120' },
    })
    await waitFor(() => expect(within(form).getByText('2')).toBeInTheDocument())
    fireEvent.click(within(form).getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const entries = (await storage.get<{ op: string; med: { name: string } }[]>(MEDS_KEY)) ?? []
    const added = Array.isArray(entries) ? entries.at(-1) : undefined
    expect(added).toMatchObject({
      op: 'upsert',
      med: { name: 'Aqualor', form: 'spray', dose: 2, times: ['09:00'], endDate: null },
    })
    expect(await screen.findByText('запас 120 пшиков')).toBeInTheDocument()
  })

  it('deletes a med only after the confirmation', async () => {
    const { storage } = await openCourse()
    fireEvent.click(await screen.findByRole('button', { name: /Sinupret/ }))
    const form = await screen.findByRole('dialog', { name: 'Sinupret' })

    fireEvent.click(within(form).getByRole('button', { name: 'Удалить' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Удалить Sinupret?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Отмена' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()

    fireEvent.click(within(form).getByRole('button', { name: 'Удалить' }))
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Удалить' }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('button', { name: /Sinupret/ })).toBeNull()
    const entries = await storage.get<{ op: string }[]>(MEDS_KEY)
    expect(Array.isArray(entries) ? entries.at(-1) : null).toMatchObject({
      op: 'remove',
      medId: 'sinupret',
    })
  })

  it('pauses a med from today', async () => {
    const { storage } = await openCourse()
    fireEvent.click(await screen.findByRole('button', { name: /Nasonex/ }))
    const form = await screen.findByRole('dialog', { name: 'Nasonex' })
    fireEvent.click(within(form).getByRole('button', { name: 'Приостановить' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const entries = await storage.get<{ med?: { pausedFrom: string | null } }[]>(MEDS_KEY)
    expect(Array.isArray(entries) ? entries.at(-1)?.med?.pausedFrom : null).toBe(TODAY)
  })
})

describe('Medications — reminders', () => {
  it('on: the repeat interval and the test notification', async () => {
    const push = makePush('on')
    renderCard(setup({ tier: 'fullscreen', push }).props)
    fireEvent.click(await screen.findByRole('button', { name: 'Лечение' }))

    const card = await screen.findByTestId('reminders')
    expect(within(card).getByText('Напоминания включены')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '10 мин' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(within(card).getByRole('button', { name: '15 мин' }))
    await waitFor(() =>
      expect(within(card).getByRole('button', { name: '15 мин' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    )
    fireEvent.click(within(card).getByRole('button', { name: 'Прислать проверочное' }))
    expect(await within(card).findByText('Отправлено — проверьте телефон')).toBeInTheDocument()

    fireEvent.click(within(card).getByRole('button', { name: 'Выключить' }))
    await waitFor(() => expect(push.state()).toBe('off'))
    expect(await within(card).findByRole('button', { name: 'Включить' })).toBeInTheDocument()
  })

  it('off: «Включить» switches this phone on, and the card header says so until then', async () => {
    const push = makePush('off')
    const { props } = setup({ push })
    renderCard(props)
    expect(await screen.findByTestId('no-reminders')).toHaveTextContent('без напоминаний')
    cleanup()

    renderCard(setup({ tier: 'fullscreen', push }).props)
    fireEvent.click(await screen.findByRole('button', { name: 'Лечение' }))
    const card = await screen.findByTestId('reminders')
    fireEvent.click(within(card).getByRole('button', { name: 'Включить' }))
    expect(await within(card).findByText('Напоминания включены')).toBeInTheDocument()
    expect(push.enable).toHaveBeenCalledTimes(1)
  })

  it('off: the day count shows once, on the card and in the fullscreen «Сегодня»', async () => {
    const push = makePush('off')
    renderCard(setup({ push }).props)
    await screen.findByTestId('no-reminders')
    expect(screen.getAllByText(/^\d+ из \d+$/)).toHaveLength(1)
    cleanup()

    renderCard(setup({ tier: 'fullscreen', push }).props)
    await screen.findByRole('progressbar', { name: 'Отмечено за день' })
    expect(screen.getAllByText(/^\d+ из \d+$/)).toHaveLength(1)
  })

  it.each([
    ['denied', 'Уведомления запрещены'],
    ['unsupported', 'Нужна установленная борда'],
    ['unconfigured', 'Пуш не настроен на сервере'],
  ] as const)('%s: the reason in place of the button', async (status, title) => {
    renderCard(setup({ tier: 'fullscreen', push: makePush(status) }).props)
    fireEvent.click(await screen.findByRole('button', { name: 'Лечение' }))

    const card = await screen.findByTestId('reminders')
    expect(within(card).getByText(title)).toBeInTheDocument()
    expect(within(card).queryByRole('button')).toBeNull()
  })
})

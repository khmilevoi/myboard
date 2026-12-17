// @vitest-environment jsdom
import { context } from '@reatom/core'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { defaultCatProfile } from 'module-cats/domain/cat'
import { catStoolKey } from 'module-cats/domain/keys'
import type { CatRegistryEvent } from 'module-cats/domain/registry'
import type { StoolEvent } from 'module-cats/domain/stool'
import {
  makeKeysDownStorage,
  makeTestCatsModel,
  type MakeTestCatsModelOptions,
  type TestModelCalls,
} from 'module-cats/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  makeStaticWidgetIdentity,
  StorageError,
  WidgetRuntimeContext,
  type StorageApi,
  type WidgetModules,
  type WidgetRuntimeProps,
  type WidgetTier,
} from 'widget-runtime'
import { createFakeStorage, makeFakeFileSlots } from 'widget-runtime/storage/test/fakes'

import { CatStool, NO_CAT_TEXT } from './CatStool'

const at = (iso: string) =>
  Temporal.PlainDateTime.from(iso).toZonedDateTime('Europe/Warsaw').epochMilliseconds
// Thursday 2026-12-17, 12:00 in Warsaw.
const NOW = at('2026-12-17T12:00')

const KARINA = { accountId: 'karina', name: 'Карина' }
const LESHA = { accountId: 'lesha', name: 'Леша' }

const catEvent = (catId: string, ts: number): CatRegistryEvent => ({
  id: `c${ts}`,
  ts,
  catId,
  op: 'add',
})

const ONE_CAT: MakeTestCatsModelOptions = {
  catRegistry: [catEvent('ofelia', 1)],
  profiles: { ofelia: defaultCatProfile('Офелия', 'ofelia') },
}

let seq = 0
function log(iso: string, score: number, extra: Partial<StoolEvent> = {}): StoolEvent {
  seq += 1
  return {
    id: `s${seq}`,
    ts: seq,
    op: 'log',
    at: at(iso),
    score,
    blood: false,
    mucus: false,
    createdBy: KARINA,
    ...extra,
  } as StoolEvent
}

const WEEK: StoolEvent[] = [
  log('2026-12-14T21:10', 5, { blood: true, createdBy: LESHA }),
  log('2026-12-16T07:15', 2),
  log('2026-12-16T19:02', 3, { createdBy: LESHA }),
  log('2026-12-17T08:40', 2),
]

let nextInstance = 1

function setup({
  events = WEEK,
  options = ONE_CAT,
  tier = 'standard',
  shared = createFakeStorage(),
}: {
  events?: StoolEvent[] | null
  options?: MakeTestCatsModelOptions
  tier?: WidgetTier
  shared?: StorageApi
} = {}): { props: WidgetRuntimeProps; calls: TestModelCalls } {
  if (events !== null) void shared.set(catStoolKey('ofelia'), events)
  const { model, calls } = makeTestCatsModel({ nowMs: NOW, storage: shared, ...options })
  const instance = createFakeStorage()
  const props: WidgetRuntimeProps = {
    instanceId: `stool-${nextInstance++}`,
    typeId: 'cat-stool',
    mode: tier === 'fullscreen' ? 'large' : 'small',
    tier,
    theme: 'light',
    requestFullscreen: vi.fn(),
    requestClose: vi.fn(),
    requestDelete: vi.fn(),
    reportError: vi.fn(),
    storage: {
      instance: { client: instance, server: instance },
      shared: { client: shared, server: shared },
      account: { client: shared, server: shared, files: makeFakeFileSlots() },
    },
    api: { invoke: vi.fn() },
    identity: makeStaticWidgetIdentity({
      members: [KARINA, LESHA],
      viewerAccountId: KARINA.accountId,
    }),
    modules: { get: async () => model } as unknown as WidgetModules,
  }
  return { props, calls }
}

function renderStool(props: WidgetRuntimeProps) {
  return render(
    <WidgetRuntimeContext.Provider value={props}>
      <CatStool />
    </WidgetRuntimeContext.Provider>,
  )
}

afterEach(() => {
  cleanup()
  context.reset()
})

describe('CatStool — tiers', () => {
  it('standard: the latest entry, the week, the blood alert and the button', async () => {
    renderStool(setup().props)

    const latest = await screen.findByTestId('stool-latest')
    expect(within(latest).getByText('идеал')).toBeInTheDocument()
    expect(within(latest).getByText('сегодня 08:40')).toBeInTheDocument()
    expect(within(latest).getByText('Карина')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Стул · Офелия' })).toBeInTheDocument()

    const week = screen.getByRole('list', { name: 'Последние 7 дней' })
    expect(within(week).getAllByRole('listitem')).toHaveLength(7)
    expect(within(week).getByLabelText('ПН: 5, кровь')).toBeInTheDocument()
    expect(within(week).getByLabelText('СР: 3, записей 2')).toBeInTheDocument()
    expect(within(week).getByLabelText('ВТ: нет записей')).toBeInTheDocument()

    expect(
      screen.getByText('Кровь в понедельник. Если повторится — к ветеринару.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Записать' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Удалить' })).toBeInTheDocument()
  })

  it('compact: the latest entry and the button', async () => {
    renderStool(setup({ tier: 'compact' }).props)

    expect(await screen.findByTestId('stool-latest')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Записать' })).toBeInTheDocument()
  })

  it('empty: says how to start, and still offers the button and the controls', async () => {
    renderStool(setup({ events: null }).props)

    expect(await screen.findByTestId('stool-empty')).toHaveTextContent(
      'Пока нет записей. Отметьте после уборки лотка.',
    )
    expect(screen.getByRole('button', { name: 'Записать' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Удалить' })).toBeInTheDocument()
  })

  it('warns when there has been no stool for more than two days', async () => {
    renderStool(setup({ events: [log('2026-12-15T08:40', 3)] }).props)

    expect(await screen.findByText('Нет стула 2 дня (с вт 08:40)')).toBeInTheDocument()
  })

  it('without any cat: says where cats come from, with the controls', async () => {
    renderStool(setup({ options: { catRegistry: [] } }).props)

    expect(await screen.findByText(NO_CAT_TEXT)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Удалить' })).toBeInTheDocument()
  })

  it('a failed stool read offers a retry that loads the card', async () => {
    const base = createFakeStorage()
    void base.set(catStoolKey('ofelia'), WEEK)
    const failure = new StorageError({ reason: 'boom' })
    const { storage, recover } = makeKeysDownStorage(base, [catStoolKey('ofelia')], failure)
    renderStool(setup({ events: null, shared: storage }).props)

    expect(await screen.findByText('Не удалось загрузить записи')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Удалить' })).toBeInTheDocument()
    recover()
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))
    expect(await screen.findByTestId('stool-latest')).toBeInTheDocument()
  })

  it('fullscreen: the summary, the history by day, and removal of the own entries only', async () => {
    const { props, calls } = setup({ tier: 'fullscreen' })
    renderStool(props)

    expect(await screen.findByTestId('stool-average')).toHaveTextContent('3')
    expect(screen.getByTestId('stool-normal')).toHaveTextContent('75%')
    expect(screen.getByTestId('stool-blood-days')).toHaveTextContent('1')
    expect(screen.getByRole('heading', { name: 'Сегодня, чт 17 дек' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Пн 14 дек' })).toBeInTheDocument()
    expect(screen.getAllByTestId('stool-history-row')).toHaveLength(4)

    // Карина wrote the 08:40 and the 07:15 entries; Леша's two have no delete button.
    expect(screen.getByRole('button', { name: 'Удалить запись 08:40' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Удалить запись 07:15' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Удалить запись 19:02' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Удалить запись 21:10' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Удалить запись 08:40' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить' }))
    await waitFor(() =>
      expect(calls).toEqual([
        { action: 'removeStool', payload: { catId: 'ofelia', entryId: 's4' } },
      ]),
    )
  })
})

describe('CatStool — sheet', () => {
  it('logs a score with blood and mucus at the chosen time, and closes', async () => {
    const { props, calls } = setup()
    renderStool(props)

    fireEvent.click(await screen.findByRole('button', { name: 'Записать' }))
    const dialog = await screen.findByRole('dialog', { name: 'Стул · Офелия' })
    const save = within(dialog).getByRole('button', { name: 'Сохранить' })
    expect(save).toBeDisabled()

    fireEvent.click(within(dialog).getByRole('radio', { name: '5 · кашица' }))
    expect(
      await within(dialog).findByText(/Очень влажный, кучками вместо колбасок/),
    ).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Есть кровь' }))
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Есть слизь' }))

    const when = within(dialog).getByLabelText('Когда')
    expect(when).toHaveValue('2026-12-17T12:00')
    fireEvent.change(when, { target: { value: '2026-12-16T21:10' } })
    fireEvent.click(save)

    await waitFor(() =>
      expect(calls).toEqual([
        {
          action: 'logStool',
          payload: {
            catId: 'ofelia',
            at: at('2026-12-16T21:10'),
            score: 5,
            blood: true,
            mucus: true,
          },
        },
      ]),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('refuses a time after now', async () => {
    renderStool(setup().props)

    fireEvent.click(await screen.findByRole('button', { name: 'Записать' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: '2 · идеал' }))
    fireEvent.change(within(dialog).getByLabelText('Когда'), {
      target: { value: '2026-12-17T13:00' },
    })

    expect(await within(dialog).findByText('Это время ещё не наступило')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Сохранить' })).toBeDisabled()
  })
})

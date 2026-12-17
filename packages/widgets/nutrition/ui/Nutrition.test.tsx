// @vitest-environment jsdom
import { context } from '@reatom/core'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NUTRITION_KEY } from 'module-health/domain/keys'
import { addDays, mondayOf, type NutritionWeek } from 'module-health/domain/nutrition'
import { makeTestHealthModel } from 'module-health/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  makeStaticWidgetIdentity,
  ModuleLoadError,
  WidgetRuntimeContext,
  type WidgetModules,
  type WidgetRuntimeProps,
  type WidgetTier,
} from 'widget-runtime'
import { createFakeStorage, makeFakeFileSlots } from 'widget-runtime/storage/test/fakes'

import { Nutrition } from './Nutrition'

// Thursday 17 Dec 2026, 12:40 in Warsaw.
const NOW = Date.parse('2026-12-17T11:40:00Z')

function week(overrides: Partial<NutritionWeek> = {}): NutritionWeek {
  const weekStart = overrides.weekStart ?? mondayOf(NOW)
  return {
    version: 1,
    updatedAt: new Date(NOW - 60_000).toISOString(),
    weekStart,
    targetKcal: 14000,
    days: [2140, null, 2310, 1240, null, null, null].map((kcal, index) => ({
      date: addDays(weekStart, index),
      kcal,
      estimated: false,
      complete: index < 3,
      expenditureKcal: [2520, 2400, 2260, null, null, null, null][index],
    })),
    workouts: 2,
    workoutGoal: 4,
    ...overrides,
  }
}

function props(modules: WidgetModules, tier: WidgetTier): WidgetRuntimeProps {
  const storage = createFakeStorage()
  return {
    instanceId: 'nutrition-1',
    typeId: 'nutrition',
    mode: tier === 'fullscreen' ? 'large' : 'small',
    tier,
    theme: 'light',
    requestFullscreen: vi.fn(),
    requestClose: vi.fn(),
    requestDelete: vi.fn(),
    reportError: vi.fn(),
    storage: {
      instance: { client: storage, server: storage },
      shared: { client: storage, server: storage },
      account: { client: storage, server: storage, files: makeFakeFileSlots() },
    },
    api: { invoke: vi.fn() },
    identity: makeStaticWidgetIdentity(),
    modules,
  }
}

async function renderNutrition(
  nutrition: NutritionWeek | undefined,
  tier: WidgetTier = 'standard',
  invoke?: (action: string, payload: unknown) => Promise<unknown>,
) {
  const test = makeTestHealthModel({ nutrition, invoke })
  expect(await test.ready).toBeUndefined()
  const modules = { get: async () => test.model } as unknown as WidgetModules
  const view = render(
    <WidgetRuntimeContext.Provider value={props(modules, tier)}>
      <Nutrition />
    </WidgetRuntimeContext.Provider>,
  )
  return { ...view, ...test }
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  context.reset()
})

describe('Nutrition card', () => {
  it('leads with the week total and the remaining budget', async () => {
    await renderNutrition(week())
    expect(await screen.findByTestId('nutrition-eaten')).toHaveTextContent(`5 690`)
    expect(screen.getByTestId('nutrition-remaining')).toHaveTextContent(`осталось 8 310`)
    expect(screen.getByRole('note')).toHaveTextContent('во вторник нет записей')
    expect(screen.getByTestId('nutrition-workouts')).toHaveTextContent('2 / 4')
    expect(screen.getAllByTestId('nutrition-bar')).toHaveLength(7)
    expect(screen.getByRole('img', { name: /Вт — нет записей/ })).toBeInTheDocument()
  })

  it('shows no remaining number without a target', async () => {
    await renderNutrition(week({ targetKcal: null }))
    expect(await screen.findByTestId('nutrition-remaining')).toHaveTextContent('цель не задана')
    expect(screen.getByRole('note')).toHaveTextContent('сумма недели может быть больше')
  })

  it('says since when the data is old once a day passes without updates', async () => {
    await renderNutrition(week({ updatedAt: new Date(NOW - 2 * 86_400_000).toISOString() }))
    expect(await screen.findByRole('note')).toHaveTextContent('Нет обновлений с 15 дек.')
  })

  it('shows the balance only over matched complete days in fullscreen', async () => {
    await renderNutrition(week(), 'fullscreen')
    expect(await screen.findByTestId('nutrition-balance')).toHaveTextContent('−330')
    expect(screen.getByText('2 совпавших полных дня')).toBeInTheDocument()
    expect(screen.getAllByTestId('nutrition-balance-day')).toHaveLength(4)
    expect(screen.getByTestId('nutrition-remaining')).toHaveTextContent(`осталось 8 310`)
  })

  it('says the balance is unknown without a matched day', async () => {
    const days = week().days.map((day) => ({ ...day, expenditureKcal: null }))
    await renderNutrition(week({ days }), 'fullscreen')
    expect(await screen.findByText('Пока нет совпавших полных дней')).toBeInTheDocument()
  })

  it('renders the empty week when nothing was imported', async () => {
    await renderNutrition(undefined)
    expect(await screen.findByTestId('nutrition-empty')).toHaveTextContent(
      'На этой неделе пока нет записей',
    )
    expect(screen.queryByTestId('nutrition-eaten')).toBeNull()
  })

  it('treats a stored earlier week as no data for this week', async () => {
    const lastMonday = addDays(mondayOf(NOW), -7)
    await renderNutrition(
      week({ weekStart: lastMonday, updatedAt: new Date(NOW - 5 * 86_400_000).toISOString() }),
    )
    expect(await screen.findByTestId('nutrition-empty')).toHaveTextContent(
      'Последние данные — за 7–13 дек.',
    )
  })

  it('shows the tiny tier as the total and an incomplete flag', async () => {
    await renderNutrition(week(), 'tiny')
    expect(await screen.findByTestId('nutrition-eaten')).toHaveTextContent(`5 690`)
    expect(screen.getByText('НЕПОЛНЫЕ')).toBeInTheDocument()
  })

  it('offers a retry when the module fails to load', async () => {
    const modules = {
      get: async () => new ModuleLoadError({ moduleId: 'health', cause: new Error('x') }),
    } as unknown as WidgetModules
    render(
      <WidgetRuntimeContext.Provider value={props(modules, 'standard')}>
        <Nutrition />
      </WidgetRuntimeContext.Provider>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить питание')
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument()
  })

  it('imports a picked v1 file through the module action', async () => {
    const payloads: unknown[] = []
    const { storage } = await renderNutrition(undefined, 'standard', async (action, payload) => {
      payloads.push({ action, payload })
      // Stand in for the server: store it under the real key so the card follows.
      await storage.set(NUTRITION_KEY, payload)
      return { stored: true }
    })
    const input = (await screen.findByTestId('nutrition-import-input')) as HTMLInputElement
    const file = new File([JSON.stringify(week())], 'week.json', { type: 'application/json' })
    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => expect(payloads).toEqual([{ action: 'importNutrition', payload: week() }]))
    expect(await screen.findByTestId('nutrition-eaten')).toHaveTextContent(`5 690`)
  })

  it('refuses a file that breaks the contract without calling the server', async () => {
    const invoke = vi.fn(async () => ({ stored: true }))
    await renderNutrition(undefined, 'standard', invoke)
    const input = (await screen.findByTestId('nutrition-import-input')) as HTMLInputElement
    const bad = { ...week(), accountId: 'someone-else' }
    fireEvent.change(input, {
      target: { files: [new File([JSON.stringify(bad)], 'week.json')] },
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Не подходит под формат v1')
    expect(invoke).not.toHaveBeenCalled()
  })
})

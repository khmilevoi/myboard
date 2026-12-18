// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { deleteWidgetViaMenu } from 'widget-sdk/test/widget-controls'

import { ofeliaContext } from '../ofelia-context'
import type { OfeliaContextValue } from '../ofelia-context'
import { makeOfeliaValue, makeOfeliaView } from '../ofelia.fixture'
import { StandardTier } from './StandardTier'

function withOfelia(value: OfeliaContextValue, node: ReactNode) {
  return render(<ofeliaContext.Provider value={value}>{node}</ofeliaContext.Provider>)
}

describe('StandardTier', () => {
  it('state A — open debt day shows the confirm button and the debt subtitle', () => {
    withOfelia(makeOfeliaValue(), <StandardTier chrome={{}} />)
    expect(screen.getByRole('heading', { name: 'Лоток · Офелия' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Какашки убраны' })).toBeInTheDocument()
    expect(screen.getByText('гасит долг · 2 дня')).toBeInTheDocument()
  })

  it('shows hint text with other person name', () => {
    withOfelia(makeOfeliaValue(), <StandardTier chrome={{}} />)
    // Default fixture has Карина as selected person → other is Леша
    expect(screen.getByText(/Не успеваешь\? Уберёт Леша/)).toBeInTheDocument()
  })

  it('state B — closed day shows plaque, undo, and disabled secondary', () => {
    const view = makeOfeliaView({
      selected: {
        iso: '2026-06-16',
        person: 'Карина',
        isDebtDay: true,
        status: 'closed',
        canUndo: true,
        debtRemaining: 1,
        isFuture: false,
      },
    })
    withOfelia(makeOfeliaValue({ view }), <StandardTier chrome={{}} />)

    expect(screen.getByText('Уборка подтверждена')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Откатить' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'В долг' })).toBeDisabled()
  })

  it('state C — no debt shows Простить disabled', () => {
    const view = makeOfeliaView({
      selected: {
        iso: '2026-06-16',
        person: 'Леша',
        isDebtDay: false,
        status: 'pending',
        canUndo: false,
        debtRemaining: 0,
        isFuture: false,
      },
      balance: [
        { person: 'Леша', debt: 0, over: false },
        { person: 'Карина', debt: 0, over: false },
      ],
    })
    withOfelia(makeOfeliaValue({ view }), <StandardTier chrome={{}} />)

    expect(screen.getByText('по очереди · долгов нет')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Простить' })).toBeDisabled()
  })

  it('state D — future day shows disabled buttons instead of hiding them', () => {
    const view = makeOfeliaView({
      selected: {
        iso: '2026-06-18',
        person: 'Леша',
        isDebtDay: false,
        status: 'pending',
        canUndo: false,
        debtRemaining: 0,
        isFuture: true,
      },
    })
    withOfelia(makeOfeliaValue({ view }), <StandardTier chrome={{}} />)

    expect(screen.getByRole('button', { name: 'Какашки убраны' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'В долг' })).toBeDisabled()
  })

  // F6a: a failed day action (confirm/debt/forgive/undo) used to fail
  // floating — nothing disabled the buttons and nothing showed the error.
  it('disables the day buttons while an action is pending and shows the last error', () => {
    const view = makeOfeliaView({
      actionPending: true,
      actionErrorMessage: 'Нет соединения с сервером',
    })
    withOfelia(makeOfeliaValue({ view }), <StandardTier chrome={{}} />)

    expect(screen.getByRole('button', { name: 'Какашки убраны' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'В долг' })).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('Нет соединения с сервером')
  })

  it('draws its expand/delete controls when wired', async () => {
    const onExpand = vi.fn()
    const onDelete = vi.fn()
    withOfelia(makeOfeliaValue(), <StandardTier chrome={{ onExpand, onDelete }} />)

    fireEvent.click(screen.getByRole('button', { name: 'Развернуть' }))
    expect(onExpand).toHaveBeenCalledOnce()

    await deleteWidgetViaMenu()
    expect(onDelete).toHaveBeenCalledOnce()
  })
})

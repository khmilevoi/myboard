// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { deleteWidgetViaMenu } from 'widget-sdk/test/widget-controls'

import { ofeliaContext } from '../ofelia-context'
import type { OfeliaContextValue } from '../ofelia-context'
import { makeOfeliaValue, makeOfeliaView } from '../ofelia.fixture'
import { RichLayout } from './RichLayout'

import styles from './RichLayout.module.css'

function renderRich(value: OfeliaContextValue, node: ReactNode) {
  return render(<ofeliaContext.Provider value={value}>{node}</ofeliaContext.Provider>)
}

function activateTab(name: 'История' | 'Комментарии') {
  fireEvent.mouseDown(screen.getByRole('tab', { name }))
}

describe('RichLayout', () => {
  it('renders the header, week range, calendar, and empty history/comments', () => {
    renderRich(makeOfeliaValue(), <RichLayout chrome={{}} />)

    expect(screen.getByRole('heading', { name: 'Лоток · Офелия' })).toBeInTheDocument()
    expect(screen.getByText('Кто убирает · Леша и Карина по очереди')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Выбрать лоток/ })).not.toBeInTheDocument()
    expect(screen.getByText('15–21 июня')).toBeInTheDocument()
    expect(screen.getByText('ПН')).toBeInTheDocument()
    expect(screen.getByText('Пока нет событий')).toBeInTheDocument()
    expect(screen.getByText('Пока нет комментариев')).toBeInTheDocument()
  })

  it('wires week navigation and day selection from context', () => {
    const onPrevWeek = vi.fn()
    const onSelectDay = vi.fn()
    const value = makeOfeliaValue()
    value.nav.onPrevWeek = onPrevWeek
    value.actions.onSelectDay = onSelectDay

    renderRich(value, <RichLayout chrome={{}} />)

    fireEvent.click(screen.getByRole('button', { name: 'Прошлая неделя' }))
    expect(onPrevWeek).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByTestId('week-day-2026-06-19'))
    expect(onSelectDay).toHaveBeenCalledWith('2026-06-19')
  })

  it('shows the close affordance only when onClose is provided', () => {
    const onClose = vi.fn()
    const { rerender } = renderRich(makeOfeliaValue(), <RichLayout chrome={{ onClose }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }))
    expect(onClose).toHaveBeenCalledOnce()

    rerender(
      <ofeliaContext.Provider value={makeOfeliaValue()}>
        <RichLayout chrome={{}} />
      </ofeliaContext.Provider>,
    )
    expect(screen.queryByRole('button', { name: 'Закрыть' })).not.toBeInTheDocument()
  })

  it('shows expand/delete affordances only when those callbacks are provided', async () => {
    const onExpand = vi.fn()
    const onDelete = vi.fn()
    renderRich(makeOfeliaValue(), <RichLayout chrome={{ onExpand, onDelete }} />)

    fireEvent.click(screen.getByRole('button', { name: 'Развернуть' }))
    expect(onExpand).toHaveBeenCalledOnce()

    await deleteWidgetViaMenu()
    expect(onDelete).toHaveBeenCalledOnce()
  })

  it('uses the rich action copy, real mobile tabs, and 62px badged main avatar', () => {
    const { container } = renderRich(makeOfeliaValue(), <RichLayout chrome={{}} />)
    const split = container.querySelector('[data-tab]')
    const mobileTabs = container.querySelector(`.${styles.mobileTabsVisible}`)

    expect(screen.getByRole('button', { name: 'Подтвердить уборку' })).toBeInTheDocument()
    expect(split).toHaveAttribute('data-tab', 'history')
    expect(mobileTabs).toBeInTheDocument()

    expect(screen.getByRole('tablist', { hidden: true })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'История' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Комментарии' })).toHaveAttribute(
      'aria-selected',
      'false',
    )

    activateTab('Комментарии')

    expect(screen.getByRole('tab', { name: 'История' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tab', { name: 'Комментарии' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(split).toHaveAttribute('data-tab', 'comments')

    const mainAvatar = container.querySelector<HTMLElement>(
      '[style*="width: 62px"][style*="height: 62px"]',
    )
    expect(mainAvatar).toBeInTheDocument()
    expect(mainAvatar).toHaveTextContent('К')
    expect(container.querySelector(`.${styles.todayAvatarLarge}`)).toContainElement(mainAvatar)
  })

  it('reuses the calendar debt badge in the selected-day avatar', () => {
    const view = makeOfeliaView({
      days: [
        {
          iso: '2026-06-19',
          weekday: 'ПТ',
          dayOfMonth: 19,
          person: 'Леша',
          debtOwner: 'Карина',
          isToday: true,
          isDebtDay: true,
          isClosed: false,
          isSelected: true,
        },
      ],
      selected: {
        iso: '2026-06-19',
        person: 'Леша',
        isDebtDay: true,
        status: 'pending',
        canUndo: false,
        debtRemaining: 1,
        isFuture: false,
      },
    })
    const { container } = renderRich(makeOfeliaValue({ view }), <RichLayout chrome={{}} />)

    const selectedAvatar = container.querySelector(`.${styles.todayAvatarLarge}`)
    expect(selectedAvatar).toHaveTextContent('ЛК')
    expect(selectedAvatar?.querySelector('[style*="width: 62px"]')).toBeInTheDocument()
    expect(selectedAvatar?.querySelector('[data-testid="week-day-small-badge"]')).toHaveTextContent(
      'К',
    )
  })

  it('disables future-day action controls instead of hiding them', () => {
    const view = makeOfeliaView({
      selected: {
        iso: '2026-06-19',
        person: 'Карина',
        isDebtDay: false,
        status: 'pending',
        canUndo: false,
        debtRemaining: 0,
        isFuture: true,
      },
    })
    renderRich(makeOfeliaValue({ view }), <RichLayout chrome={{}} />)

    for (const button of screen.getAllByRole('button', { name: 'Подтвердить уборку' })) {
      expect(button).toBeDisabled()
    }
    for (const button of screen.getAllByRole('button', { name: 'В долг' })) {
      expect(button).toBeDisabled()
    }
    for (const button of screen.getAllByRole('button', { name: 'Простить' })) {
      expect(button).toBeDisabled()
    }
  })

  // F6a: a failed day action used to fail floating, with nothing disabling
  // the buttons and nothing showing the error.
  it('disables the day actions while pending and shows the last action error', () => {
    const view = makeOfeliaView({
      actionPending: true,
      actionErrorMessage: 'Нет соединения с сервером',
    })
    renderRich(makeOfeliaValue({ view }), <RichLayout chrome={{}} />)

    expect(screen.getByRole('button', { name: 'Подтвердить уборку' })).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('Нет соединения с сервером')
  })

  // F14: `comments` may still hold a previous week's rows when the current
  // week's read has failed — the failed flag must win over rendering them.
  it('shows a comments failure state instead of a possibly stale thread', () => {
    renderRich(
      makeOfeliaValue({
        comments: [
          {
            id: 'c1',
            text: 'старая неделя',
            author: { kind: 'account', accountId: 'a1', name: 'Карина' },
            createdAt: 1,
            isViewerComment: false,
          },
        ],
        commentsFailed: true,
      }),
      <RichLayout chrome={{}} />,
    )

    expect(screen.getByText('Не удалось загрузить комментарии')).toBeInTheDocument()
    expect(screen.queryByText('старая неделя')).not.toBeInTheDocument()
  })

  // MEDIUM (F14 follow-up): a transient failure on the currently viewed
  // week's already-loaded thread must keep showing its rows, with only a
  // non-destructive banner marking the failure.
  it('keeps an already-loaded comments thread visible behind a warning banner', () => {
    renderRich(
      makeOfeliaValue({
        comments: [
          {
            id: 'c1',
            text: 'текущая неделя',
            author: { kind: 'account', accountId: 'a1', name: 'Карина' },
            createdAt: 1,
            isViewerComment: false,
          },
        ],
        commentsWarning: true,
      }),
      <RichLayout chrome={{}} />,
    )

    expect(screen.getByText('Не удалось обновить комментарии')).toBeInTheDocument()
    expect(screen.getByText('текущая неделя')).toBeInTheDocument()
  })

  it('keeps the parent-owned tab state bridge on the split container', () => {
    const { container } = renderRich(makeOfeliaValue(), <RichLayout chrome={{}} />)
    const split = container.querySelector('[data-tab]')

    expect(split).toHaveAttribute('data-tab', 'history')

    activateTab('Комментарии')
    expect(split).toHaveAttribute('data-tab', 'comments')

    activateTab('История')
    expect(split).toHaveAttribute('data-tab', 'history')
  })
})

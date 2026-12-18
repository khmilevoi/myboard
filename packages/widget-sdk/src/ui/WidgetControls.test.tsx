// @vitest-environment jsdom
import { fireEvent, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { WidgetRuntimeContext, type WidgetRuntimeProps } from 'widget-runtime'

import { notReadyChrome, useWidgetChrome, WidgetControls } from './WidgetControls'

const labels = () =>
  screen
    .getAllByRole('button')
    .map((button) => button.textContent || button.getAttribute('aria-label'))

// Radix opens a menu on pointerdown, not click.
const openMenu = async () => {
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Ещё' }), { button: 0, ctrlKey: false })
  return screen.findByRole('menu')
}

describe('WidgetControls', () => {
  it('renders nothing when no callback is provided', () => {
    const { container } = render(<WidgetControls />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders only the expand button when the others are omitted', () => {
    render(<WidgetControls onExpand={vi.fn()} />)
    expect(labels()).toEqual(['Развернуть'])
  })

  it('draws a board card as expand plus the ⋯ menu', () => {
    render(<WidgetControls onExpand={vi.fn()} onDelete={vi.fn()} onOpenApp={vi.fn()} />)
    expect(labels()).toEqual(['Развернуть', 'Ещё'])
    expect(screen.queryByRole('button', { name: 'Удалить' })).not.toBeInTheDocument()
  })

  // The point of one component is that a given button always sits in the same
  // place, whatever order a widget happens to spell its props in; the exit is
  // always the rightmost.
  it('renders the buttons in a fixed order regardless of prop order', () => {
    render(<WidgetControls onClose={vi.fn()} onOpenApp={vi.fn()} onExpand={vi.fn()} />)
    expect(labels()).toEqual(['Развернуть', 'Ещё', 'Закрыть'])
  })

  it('offers a labelled «Доска» inside a widget app', () => {
    const onOpenBoard = vi.fn()
    render(<WidgetControls onOpenBoard={onOpenBoard} />)
    fireEvent.click(screen.getByRole('button', { name: 'Доска' }))
    expect(onOpenBoard).toHaveBeenCalledOnce()
  })

  it('calls expand and close from their own buttons', () => {
    const onExpand = vi.fn()
    const onClose = vi.fn()
    render(<WidgetControls onExpand={onExpand} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: 'Развернуть' }))
    expect(onExpand).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('opens the widget as an app from the menu', async () => {
    const onOpenApp = vi.fn()
    render(<WidgetControls onOpenApp={onOpenApp} onDelete={vi.fn()} />)

    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Открыть как приложение' }))
    expect(onOpenApp).toHaveBeenCalledOnce()
  })

  it('deletes only after the second step', async () => {
    const onDelete = vi.fn()
    render(<WidgetControls onDelete={onDelete} />)

    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Удалить с доски' }))
    expect(onDelete).not.toHaveBeenCalled()
    expect(screen.getByText('Убрать с доски? Данные останутся.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('menuitem', { name: 'Удалить' }))
    expect(onDelete).toHaveBeenCalledOnce()
  })

  it('«Нет» cancels, and reopening starts at the first step', async () => {
    const onDelete = vi.fn()
    render(<WidgetControls onDelete={onDelete} />)

    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Удалить с доски' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Нет' }))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    await openMenu()
    expect(screen.getByRole('menuitem', { name: 'Удалить с доски' })).toBeInTheDocument()
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('marks the context: card without an exit, fullscreen with one', () => {
    const { container, rerender } = render(<WidgetControls onDelete={vi.fn()} />)
    expect(container.firstElementChild).toHaveAttribute('data-context', 'card')
    rerender(<WidgetControls onClose={vi.fn()} />)
    expect(container.firstElementChild).toHaveAttribute('data-context', 'fullscreen')
  })

  it('defaults to the overlay placement', () => {
    const { container } = render(<WidgetControls onDelete={vi.fn()} />)
    expect(container.firstElementChild).toHaveAttribute('data-placement', 'overlay')
  })

  it('marks the inline placement and appends the caller className', () => {
    const { container } = render(
      <WidgetControls onDelete={vi.fn()} placement="inline" className="header-slot" />,
    )
    const root = container.firstElementChild
    expect(root).toHaveAttribute('data-placement', 'inline')
    expect(root).toHaveClass('header-slot')
  })
})

describe('notReadyChrome', () => {
  it('keeps only the ways to remove or leave a card', () => {
    const chrome = {
      onExpand: vi.fn(),
      onDelete: vi.fn(),
      onClose: vi.fn(),
      onOpenApp: vi.fn(),
      onOpenBoard: vi.fn(),
    }
    expect(notReadyChrome(chrome)).toEqual({
      onDelete: chrome.onDelete,
      onClose: chrome.onClose,
      onOpenBoard: chrome.onOpenBoard,
    })
  })
})

// useWidgetChrome reads a handful of fields off the runtime context, so a
// partial value is cast rather than standing up a whole host runtime.
const chromeContext = (mode: WidgetRuntimeProps['mode'], extra: Partial<WidgetRuntimeProps> = {}) =>
  ({
    mode,
    requestFullscreen: vi.fn(),
    requestDelete: vi.fn(),
    requestClose: vi.fn(),
    requestOpenApp: vi.fn(),
    ...extra,
  }) as unknown as WidgetRuntimeProps

const renderChrome = (context: WidgetRuntimeProps) =>
  renderHook(() => useWidgetChrome(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <WidgetRuntimeContext.Provider value={context}>{children}</WidgetRuntimeContext.Provider>
    ),
  })

describe('useWidgetChrome', () => {
  it('offers expand, the app and delete on a board card', () => {
    const context = chromeContext('small')
    const { result } = renderChrome(context)

    expect(result.current.onClose).toBeUndefined()
    expect(result.current.onExpand).toBe(context.requestFullscreen)
    expect(result.current.onDelete).toBe(context.requestDelete)
    expect(result.current.onOpenApp).toBe(context.requestOpenApp)
  })

  it('offers close and the app, never delete, on the fullscreen mount', () => {
    const context = chromeContext('large')
    const { result } = renderChrome(context)

    expect(result.current.onExpand).toBeUndefined()
    expect(result.current.onDelete).toBeUndefined()
    expect(result.current.onClose).toBe(context.requestClose)
    expect(result.current.onOpenApp).toBe(context.requestOpenApp)
  })

  it('offers only the board inside a widget app', () => {
    const requestOpenBoard = vi.fn()
    const { result } = renderChrome(chromeContext('large', { requestOpenBoard }))
    expect(result.current).toEqual({ onOpenBoard: requestOpenBoard })
  })
})

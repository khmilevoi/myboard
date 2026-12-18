// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { deleteWidgetViaMenu } from 'widget-sdk/test/widget-controls'

import { ofeliaContext } from '../ofelia-context'
import { makeOfeliaValue } from '../ofelia.fixture'
import { FullscreenTier } from './FullscreenTier'
import { LargeTier } from './LargeTier'

function withOfelia(node: ReactNode) {
  return render(<ofeliaContext.Provider value={makeOfeliaValue()}>{node}</ofeliaContext.Provider>)
}

describe('LargeTier', () => {
  it('renders the rich layout without a close button', () => {
    withOfelia(<LargeTier chrome={{}} />)
    expect(screen.getByRole('heading', { name: 'Лоток · Офелия' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Закрыть' })).not.toBeInTheDocument()
  })

  it('forwards onExpand/onDelete to the rich layout header', async () => {
    const onExpand = vi.fn()
    const onDelete = vi.fn()
    withOfelia(<LargeTier chrome={{ onExpand, onDelete }} />)

    fireEvent.click(screen.getByRole('button', { name: 'Развернуть' }))
    expect(onExpand).toHaveBeenCalledOnce()

    await deleteWidgetViaMenu()
    expect(onDelete).toHaveBeenCalledOnce()
  })
})

describe('FullscreenTier', () => {
  it('renders the rich layout with a wired close button and the ⋯ menu', () => {
    const onClose = vi.fn()
    withOfelia(<FullscreenTier chrome={{ onClose, onOpenApp: vi.fn() }} />)

    expect(screen.getByRole('button', { name: 'Ещё' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('shows «Доска» instead of close inside a widget app', () => {
    const onOpenBoard = vi.fn()
    withOfelia(<FullscreenTier chrome={{ onOpenBoard }} />)

    expect(screen.queryByRole('button', { name: 'Закрыть' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Доска' }))
    expect(onOpenBoard).toHaveBeenCalledOnce()
  })
})

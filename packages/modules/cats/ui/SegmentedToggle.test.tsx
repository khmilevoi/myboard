// @vitest-environment jsdom
import { context } from '@reatom/core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SegmentedToggle } from './SegmentedToggle'

afterEach(() => {
  cleanup()
  context.reset()
})

const OPTIONS = [
  { value: 'no', label: 'Крови нет' },
  { value: 'yes', label: 'Есть кровь', tone: 'alarm' as const },
]

describe('SegmentedToggle', () => {
  it('marks the chosen option and reports another one', () => {
    const onChange = vi.fn()
    render(<SegmentedToggle label="Кровь" options={OPTIONS} value="no" onChange={onChange} />)

    expect(screen.getByRole('radiogroup', { name: 'Кровь' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Крови нет' })).toHaveAttribute('data-state', 'on')
    fireEvent.click(screen.getByRole('radio', { name: 'Есть кровь' }))
    expect(onChange).toHaveBeenCalledWith('yes')
  })

  it('keeps the chosen option when it is pressed again', () => {
    const onChange = vi.fn()
    render(<SegmentedToggle label="Кровь" options={OPTIONS} value="no" onChange={onChange} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Крови нет' }))
    expect(onChange).not.toHaveBeenCalled()
  })
})

// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { StoolEvent } from 'module-cats/domain/stool'
import { describe, expect, it } from 'vitest'

import { ofeliaContext } from '../ofelia-context'
import {
  FIXTURE_NOW_MS,
  SHARED_LITTER,
  makeOfeliaCard,
  makeOfeliaValue,
  makeOfeliaView,
} from '../ofelia.fixture'
import { StandardTier } from '../tiers/StandardTier'

type Call = { action: string; payload: unknown }

const HOUR = 3_600_000
const log = (
  id: string,
  at: number,
  score: number,
  flags: { blood?: boolean; mucus?: boolean } = {},
): StoolEvent => ({
  id,
  ts: at,
  op: 'log',
  at,
  score,
  blood: flags.blood ?? false,
  mucus: flags.mucus ?? false,
  createdBy: { accountId: 'a1', name: 'Карина' },
})

function renderCard(
  options: { shared?: boolean; closed?: boolean; stools?: Record<string, StoolEvent[]> } = {},
) {
  const calls: Call[] = []
  const card = makeOfeliaCard({
    options: options.shared ? [SHARED_LITTER] : undefined,
    stools: options.stools,
    invoke: async (action, payload) => {
      calls.push({ action, payload })
      return { ok: true }
    },
  })
  const view = options.closed
    ? makeOfeliaView({
        selected: {
          iso: '2026-06-16',
          person: 'Карина',
          isDebtDay: false,
          status: 'closed',
          canUndo: true,
          debtRemaining: 0,
          isFuture: false,
        },
      })
    : undefined
  render(
    <ofeliaContext.Provider value={makeOfeliaValue({ card, view })}>
      <StandardTier chrome={{}} />
    </ofeliaContext.Provider>,
  )
  return { calls }
}

function openPopover() {
  fireEvent.click(screen.getByRole('button', { name: 'Записать стул' }))
  return screen.getByTestId('stool-quick-log')
}

describe('StoolButton', () => {
  it('sits beside the day actions and stays usable on a confirmed day', () => {
    renderCard({ closed: true })
    expect(screen.getByRole('button', { name: 'В долг' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Записать стул' })).toBeEnabled()
  })

  it('saves the only cat’s stool now with the flags and closes', async () => {
    const { calls } = renderCard()
    const popover = openPopover()
    expect(within(popover).queryByRole('radiogroup', { name: 'Кошка' })).toBeNull()

    fireEvent.click(within(popover).getByRole('button', { name: 'кровь' }))
    fireEvent.click(within(popover).getByRole('button', { name: /^2 ·/ }))

    await waitFor(() => expect(screen.queryByTestId('stool-quick-log')).toBeNull())
    expect(calls).toEqual([
      {
        action: 'logStool',
        payload: { catId: 'ofelia', at: FIXTURE_NOW_MS, score: 2, blood: true, mucus: false },
      },
    ])
  })

  it('asks which cat in a shared litter before a score can be picked', async () => {
    const { calls } = renderCard({ shared: true })
    const popover = openPopover()
    const cats = within(popover).getByRole('radiogroup', { name: 'Кошка' })
    expect(
      within(cats)
        .getAllByRole('radio')
        .every((cat) => cat.getAttribute('aria-checked') === 'false'),
    ).toBe(true)
    expect(within(popover).getByRole('button', { name: /^5 ·/ })).toBeDisabled()

    fireEvent.click(within(cats).getByRole('radio', { name: 'Буся' }))
    const five = within(popover).getByRole('button', { name: /^5 ·/ })
    await waitFor(() => expect(five).toBeEnabled())
    fireEvent.click(five)

    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].payload).toMatchObject({ catId: 'busya', score: 5 })
  })

  it('shows a faded ideal sprite and selects nothing with nothing logged today', async () => {
    renderCard({ stools: { ofelia: [log('y', FIXTURE_NOW_MS - 30 * HOUR, 6, { blood: true })] } })
    const button = screen.getByRole('button', { name: 'Записать стул' })
    expect(button).toHaveAttribute('data-today', 'none')
    expect(button).not.toHaveAttribute('title')

    const popover = openPopover()
    const scores = within(popover).getAllByRole('button', { name: /^\d ·/ })
    expect(scores.every((score) => score.getAttribute('aria-pressed') === 'false')).toBe(true)
    expect(within(popover).getByRole('button', { name: 'кровь' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    // Not the «1» score: the popover itself.
    await waitFor(() => expect(document.activeElement).toBe(popover.closest('[role="dialog"]')))
  })

  it('shows today’s latest score on the button and selected in the popover, chips prefilled', async () => {
    const { calls } = renderCard({
      stools: {
        ofelia: [
          log('early', FIXTURE_NOW_MS - 5 * HOUR, 6),
          log('latest', FIXTURE_NOW_MS - HOUR, 3, { blood: true }),
        ],
      },
    })
    const button = screen.getByRole('button', { name: 'Записать стул' })
    await waitFor(() => expect(button).toHaveAttribute('data-today', '3'))
    expect(button).toHaveAttribute('title', 'Сегодня: 3 · норма · кровь')

    const popover = openPopover()
    const three = within(popover).getByRole('button', { name: /^3 ·/ })
    expect(three).toHaveAttribute('aria-pressed', 'true')
    expect(within(popover).getByRole('button', { name: /^6 ·/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(within(popover).getByRole('button', { name: 'кровь' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(popover).getByRole('button', { name: 'слизь' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await waitFor(() => expect(document.activeElement).toBe(three))

    // A chip alone writes nothing; a score appends a new entry with the chips as they stand.
    fireEvent.click(within(popover).getByRole('button', { name: 'слизь' }))
    expect(calls).toEqual([])
    fireEvent.click(within(popover).getByRole('button', { name: /^4 ·/ }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].payload).toMatchObject({ score: 4, blood: true, mucus: true })
  })

  it('shows the newest of the litter’s cats today on a shared litter’s button', async () => {
    renderCard({
      shared: true,
      stools: {
        ofelia: [log('o', FIXTURE_NOW_MS - 3 * HOUR, 2)],
        busya: [log('b', FIXTURE_NOW_MS - HOUR, 5)],
      },
    })
    const button = screen.getByRole('button', { name: 'Записать стул' })
    await waitFor(() => expect(button).toHaveAttribute('data-today', '5'))
    expect(button).toHaveAttribute('title', 'Сегодня: 5 · кашица')

    const popover = openPopover()
    fireEvent.click(within(popover).getByRole('radio', { name: 'Офелия' }))
    await waitFor(() =>
      expect(within(popover).getByRole('button', { name: /^2 ·/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    )
  })
})

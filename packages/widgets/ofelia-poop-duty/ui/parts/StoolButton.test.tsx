// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

function renderCard(options: { shared?: boolean; closed?: boolean } = {}) {
  const calls: Call[] = []
  const card = makeOfeliaCard({
    options: options.shared ? [SHARED_LITTER] : undefined,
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
})

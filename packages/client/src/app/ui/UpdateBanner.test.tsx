// @vitest-environment jsdom
import { context } from '@reatom/core'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { markUpdateReady, setUpdateServiceWorker, updateReady } from '../model/pwa-update'
import { UpdateBanner } from './UpdateBanner'

beforeEach(() => {
  context.reset()
  setUpdateServiceWorker(undefined)
  document.body.style.pointerEvents = ''
})

describe('UpdateBanner', () => {
  it('stays hidden while no release is waiting', () => {
    render(<UpdateBanner />)

    expect(screen.queryByTestId('update-toast')).toBeNull()
  })

  it('announces a waiting release and applies it on «Обновить»', async () => {
    const update = vi.fn(async () => undefined)
    setUpdateServiceWorker(update)
    markUpdateReady()
    render(<UpdateBanner />)

    expect(screen.getByText('Вышла новая версия')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }))

    expect(update).toHaveBeenCalledWith(true)
    expect(await screen.findByRole('button', { name: 'Обновляем…' })).toHaveProperty(
      'disabled',
      true,
    )
  })

  it('waits while a modal dialog is open and comes back when it closes', async () => {
    markUpdateReady()
    // What Radix does to <body> while a modal dialog, fullscreen view or sheet is open.
    document.body.style.pointerEvents = 'none'
    render(<UpdateBanner />)

    await waitFor(() => expect(screen.queryByTestId('update-toast')).toBeNull())

    document.body.style.pointerEvents = ''
    expect(await screen.findByTestId('update-toast')).toBeTruthy()

    document.body.style.pointerEvents = 'none'
    await waitFor(() => expect(screen.queryByTestId('update-toast')).toBeNull())
    expect(updateReady()).toBe(true)
  })

  it('hides on «Позже» without forgetting the release', async () => {
    markUpdateReady()
    render(<UpdateBanner />)

    fireEvent.click(screen.getByRole('button', { name: 'Позже' }))

    await waitFor(() => expect(screen.queryByTestId('update-toast')).toBeNull())
    expect(updateReady()).toBe(true)
  })
})

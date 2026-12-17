// @vitest-environment jsdom
import { context } from '@reatom/core'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { markUpdateReady, setUpdateServiceWorker, updateReady } from '../model/pwa-update'
import { UpdateBanner } from './UpdateBanner'

beforeEach(() => {
  context.reset()
  setUpdateServiceWorker(undefined)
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

  it('hides on «Позже» without forgetting the release', async () => {
    markUpdateReady()
    render(<UpdateBanner />)

    fireEvent.click(screen.getByRole('button', { name: 'Позже' }))

    await waitFor(() => expect(screen.queryByTestId('update-toast')).toBeNull())
    expect(updateReady()).toBe(true)
  })
})

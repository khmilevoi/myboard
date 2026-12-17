// @vitest-environment jsdom
import { context } from '@reatom/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  applyUpdate,
  dismissUpdateToast,
  markUpdateReady,
  setUpdateServiceWorker,
  startUpdateChecks,
  updateApplying,
  updateReady,
  updateToastVisible,
} from './pwa-update'

beforeEach(() => {
  context.reset()
  setUpdateServiceWorker(undefined)
})

describe('update state', () => {
  it('shows the toast once a release is waiting and hides it on «Позже»', () => {
    expect(updateToastVisible()).toBe(false)

    markUpdateReady()
    expect(updateToastVisible()).toBe(true)

    dismissUpdateToast()
    expect(updateToastVisible()).toBe(false)
    // The release is still waiting: the account menu keeps offering it.
    expect(updateReady()).toBe(true)
  })

  it('hands the update to registerSW exactly once', () => {
    const update = vi.fn(async () => undefined)
    setUpdateServiceWorker(update)

    applyUpdate()
    applyUpdate()

    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith(true)
    expect(updateApplying()).toBe(true)
  })
})

describe('startUpdateChecks', () => {
  let now = 0
  let stop: (() => void) | undefined

  beforeEach(() => {
    vi.useFakeTimers()
    now = 0
  })
  afterEach(() => {
    stop?.()
    stop = undefined
    vi.useRealTimers()
  })

  function start() {
    const update = vi.fn(async () => undefined)
    stop = startUpdateChecks({ update }, { intervalMs: 1000, minGapMs: 100, now: () => now })
    return update
  }

  function setVisibility(state: DocumentVisibilityState) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
    document.dispatchEvent(new Event('visibilitychange'))
  }

  it('checks on the interval', () => {
    const update = start()

    now = 1000
    vi.advanceTimersByTime(1000)

    expect(update).toHaveBeenCalledTimes(1)
  })

  it('checks when the app comes back to the foreground, at most once per gap', () => {
    const update = start()

    now = 50
    setVisibility('visible')
    expect(update).not.toHaveBeenCalled()

    now = 200
    setVisibility('visible')
    window.dispatchEvent(new Event('focus'))
    expect(update).toHaveBeenCalledTimes(1)

    now = 400
    setVisibility('hidden')
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('stops checking once a release is already waiting', () => {
    const update = start()
    markUpdateReady()

    now = 500
    window.dispatchEvent(new Event('focus'))

    expect(update).not.toHaveBeenCalled()
  })

  it('survives a failed check', async () => {
    const update = vi.fn(async () => {
      throw new Error('offline')
    })
    stop = startUpdateChecks({ update }, { intervalMs: 1000, minGapMs: 0, now: () => now })

    now = 10
    window.dispatchEvent(new Event('focus'))
    await Promise.resolve()
    now = 20
    window.dispatchEvent(new Event('focus'))

    expect(update).toHaveBeenCalledTimes(2)
  })
})

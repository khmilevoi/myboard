import { context, wrap } from '@reatom/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ScaleRefreshOutcome, WidgetHardwareAccess } from 'widget-runtime'

import { describeRefreshOutcome, makeScaleRefresh, REFRESH_RESULT_MS } from './scale-refresh'

afterEach(() => {
  vi.useRealTimers()
  context.reset()
})

function controlled() {
  let resolve: (outcome: ScaleRefreshOutcome) => void = () => undefined
  const refreshScale = vi.fn(
    () =>
      new Promise<ScaleRefreshOutcome>((done) => {
        resolve = done
      }),
  )
  const hardware: WidgetHardwareAccess = { refreshScale }
  return { hardware, refreshScale, finish: (outcome: ScaleRefreshOutcome) => resolve(outcome) }
}

describe('makeScaleRefresh', () => {
  it('is unavailable without host hardware and then does nothing', async () => {
    const model = makeScaleRefresh(undefined)
    expect(model.available).toBe(false)
    await wrap(model.refresh())
    expect(model.note()).toBeNull()
  })

  it('shows progress, then the outcome, then clears it', async () => {
    vi.useFakeTimers()
    const host = controlled()
    const model = makeScaleRefresh(host.hardware)
    const off = model.note.subscribe(() => undefined)
    const done = wrap(model.refresh())
    expect(model.running()).toBe(true)
    expect(model.note()).toEqual({ text: 'Проверяю весы…', tone: 'neutral' })

    // A second press while one runs asks the host nothing.
    void wrap(model.refresh())
    expect(host.refreshScale).toHaveBeenCalledTimes(1)

    host.finish({ kind: 'finished', newReadings: 0 })
    await vi.advanceTimersByTimeAsync(0)
    expect(model.running()).toBe(false)
    expect(model.note()).toEqual({ text: 'Новых взвешиваний нет', tone: 'neutral' })

    await vi.advanceTimersByTimeAsync(REFRESH_RESULT_MS)
    await done
    expect(model.note()).toBeNull()
    off()
  })
})

describe('describeRefreshOutcome', () => {
  it('words every outcome', () => {
    expect(describeRefreshOutcome({ kind: 'finished', newReadings: 2 })).toEqual({
      text: 'Новое взвешивание',
      tone: 'ok',
    })
    expect(describeRefreshOutcome({ kind: 'failed', reason: 'gateway_offline' }).text).toBe(
      'Шлюз не в сети',
    )
    expect(describeRefreshOutcome({ kind: 'failed', reason: 'no_hardware' }).tone).toBe('problem')
    expect(describeRefreshOutcome({ kind: 'failed', reason: 'rate_limited' }).tone).toBe('neutral')
  })
})

import { describe, expect, it } from 'vitest'

import { makeBackoff, sleep } from './time'

describe('backoff', () => {
  it('backoff doubles from 1s to the 60s cap and reset starts over', () => {
    const b = makeBackoff({ random: () => 0.5 })
    const seen = Array.from({ length: 8 }, () => b.next())
    expect(seen).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000])
    b.reset()
    expect(b.next()).toBe(1000)
  })

  it('jitter stays within ±20%', () => {
    expect(makeBackoff({ random: () => 0 }).next()).toBe(800)
    expect(makeBackoff({ random: () => 1 }).next()).toBe(1200)
  })

  it('sleep resolves early when aborted', async () => {
    const ctl = new AbortController()
    const p = sleep(60_000, ctl.signal)
    ctl.abort()
    await p
    const already = new AbortController()
    already.abort()
    await sleep(60_000, already.signal)
  })
})

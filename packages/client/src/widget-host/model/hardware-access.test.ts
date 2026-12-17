import type { ScaleRefreshStatus } from '@shared/hardware/board-api'
import { type HardwareClientError, HardwareRequestError } from '@shared/hardware/board-client'
import { HttpTransportError } from '@shared/http/client'
import { describe, expect, it, vi } from 'vitest'

import { makeHardwareAccess, SCALE_REFRESH_POLL_MS } from './hardware-access'

function setup(
  accepted: { refreshId: string } | HardwareRequestError,
  statuses: Array<ScaleRefreshStatus | HardwareClientError>,
) {
  const clock = { now: 0 }
  const requestScaleRefresh = vi.fn(async () => accepted)
  const scaleRefreshStatus = vi.fn(
    async (): Promise<ScaleRefreshStatus | HardwareClientError> =>
      statuses.shift() ?? { status: 'pending' },
  )
  const access = makeHardwareAccess({
    client: { requestScaleRefresh, scaleRefreshStatus },
    sleep: async (ms) => {
      clock.now += ms
    },
    now: () => clock.now,
  })
  return { access, scaleRefreshStatus, clock }
}

const refused = (code: string, status = 409) => new HardwareRequestError({ status, code })

describe('makeHardwareAccess', () => {
  it('polls until the session finished and reports the new readings', async () => {
    const t = setup({ refreshId: 'r1' }, [
      { status: 'pending' },
      new HttpTransportError({ reason: 'network request failed' }),
      { status: 'finished', newReadings: 1 },
    ])
    expect(await t.access.refreshScale()).toEqual({ kind: 'finished', newReadings: 1 })
    expect(t.scaleRefreshStatus).toHaveBeenCalledTimes(3)
    expect(t.scaleRefreshStatus).toHaveBeenCalledWith('r1')
    expect(t.clock.now).toBe(3 * SCALE_REFRESH_POLL_MS)
  })

  it.each([
    ['no_hardware_bound', 'no_hardware'],
    ['gateway_offline', 'gateway_offline'],
    ['refresh_rate_limited', 'rate_limited'],
    ['internal_error', 'error'],
  ])('maps a refused request %s to %s', async (code, reason) => {
    const t = setup(refused(code), [])
    expect(await t.access.refreshScale()).toEqual({ kind: 'failed', reason })
    expect(t.scaleRefreshStatus).not.toHaveBeenCalled()
  })

  it.each([
    ['scale_unreachable', 'scale_unreachable'],
    ['timeout', 'timeout'],
    ['invalid_command', 'gateway_outdated'],
    ['bond_failed', 'error'],
  ])('maps a failed session %s to %s', async (gatewayReason, reason) => {
    const t = setup({ refreshId: 'r1' }, [{ status: 'failed', reason: gatewayReason }])
    expect(await t.access.refreshScale()).toEqual({ kind: 'failed', reason })
  })

  it('gives up after the deadline when the server never settles', async () => {
    const t = setup({ refreshId: 'r1' }, [])
    expect(await t.access.refreshScale()).toEqual({ kind: 'failed', reason: 'timeout' })
  })
})

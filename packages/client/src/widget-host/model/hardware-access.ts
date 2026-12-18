import { SCALE_REFRESH_TIMEOUT_MS } from '@shared/hardware/board-api'
import {
  type HardwareBoardClient,
  HardwareRequestError,
  isHardwareError,
} from '@shared/hardware/board-client'
import type { ScaleRefreshFailure, WidgetHardwareAccess } from 'widget-runtime'

/** How often the host asks whether the scale session ended. */
export const SCALE_REFRESH_POLL_MS = 2_000
// The server reports `timeout` itself after SCALE_REFRESH_TIMEOUT_MS; this margin only covers a
// server that stopped answering.
const CLIENT_DEADLINE_MS = SCALE_REFRESH_TIMEOUT_MS + 15_000

type RefreshClient = Pick<HardwareBoardClient, 'requestScaleRefresh' | 'scaleRefreshStatus'>

/** A gateway failure reason, as the widget words it. */
function failureOf(reason: string): ScaleRefreshFailure {
  switch (reason) {
    case 'scale_unreachable':
    case 'timeout':
    case 'gateway_offline':
      return reason
    // A gateway older than `session.request` refuses it as an invalid command.
    case 'invalid_command':
      return 'gateway_outdated'
    default:
      return 'error'
  }
}

export function makeHardwareAccess(deps: {
  client: RefreshClient
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}): WidgetHardwareAccess {
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const now = deps.now ?? Date.now

  return {
    async refreshScale() {
      const accepted = await deps.client.requestScaleRefresh()
      if (accepted instanceof Error) {
        if (isHardwareError(accepted, 'no_hardware_bound')) {
          return { kind: 'failed', reason: 'no_hardware' }
        }
        if (isHardwareError(accepted, 'gateway_offline')) {
          return { kind: 'failed', reason: 'gateway_offline' }
        }
        if (isHardwareError(accepted, 'refresh_rate_limited')) {
          return { kind: 'failed', reason: 'rate_limited' }
        }
        return { kind: 'failed', reason: 'error' }
      }

      const deadline = now() + CLIENT_DEADLINE_MS
      while (now() < deadline) {
        await sleep(SCALE_REFRESH_POLL_MS)
        const status = await deps.client.scaleRefreshStatus(accepted.refreshId)
        // A dropped connection is worth another poll; an answered error is not.
        if (status instanceof HardwareRequestError) return { kind: 'failed', reason: 'error' }
        if (status instanceof Error || status.status === 'pending') continue
        if (status.status === 'finished') {
          return { kind: 'finished', newReadings: status.newReadings }
        }
        return { kind: 'failed', reason: failureOf(status.reason) }
      }
      return { kind: 'failed', reason: 'timeout' }
    },
  }
}

import os from 'node:os'

import { GatewayConfigError } from './errors'

export type GatewayConfig = {
  serverUrl: string
  stateDir: string
  label: string
  registrationCode: string | null
  sessionIntervalMs: number
}

export const DEFAULT_SESSION_INTERVAL_MS = 300_000
export const MIN_SESSION_INTERVAL_MS = 60_000
// setTimeout stores its delay in a signed 32-bit int; above this it fires after 1 ms.
export const MAX_SESSION_INTERVAL_MS = 2_147_483_647

export function parseGatewayConfig(
  env: Record<string, string | undefined>,
): GatewayConfig | GatewayConfigError {
  const rawUrl = env.HARDWARE_GATEWAY_SERVER_URL?.trim()
  if (!rawUrl) return new GatewayConfigError({ reason: 'HARDWARE_GATEWAY_SERVER_URL is required' })
  const url = URL.canParse(rawUrl) ? new URL(rawUrl) : null
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    return new GatewayConfigError({ reason: 'HARDWARE_GATEWAY_SERVER_URL must be an http(s) URL' })
  }

  const stateDir = env.HARDWARE_GATEWAY_STATE_DIR?.trim()
  if (!stateDir) return new GatewayConfigError({ reason: 'HARDWARE_GATEWAY_STATE_DIR is required' })

  const label = (env.HARDWARE_GATEWAY_LABEL ?? os.hostname()).trim()
  if (label.length < 1 || label.length > 60) {
    return new GatewayConfigError({ reason: 'HARDWARE_GATEWAY_LABEL must be 1-60 characters' })
  }

  const rawInterval = env.HARDWARE_GATEWAY_SESSION_INTERVAL_MS?.trim()
  const sessionIntervalMs = rawInterval ? Number(rawInterval) : DEFAULT_SESSION_INTERVAL_MS
  const valid = /^\d+$/.test(rawInterval || '0')
  if (
    !valid ||
    sessionIntervalMs < MIN_SESSION_INTERVAL_MS ||
    sessionIntervalMs > MAX_SESSION_INTERVAL_MS
  ) {
    return new GatewayConfigError({
      reason: `HARDWARE_GATEWAY_SESSION_INTERVAL_MS must be an integer between ${MIN_SESSION_INTERVAL_MS} and ${MAX_SESSION_INTERVAL_MS}`,
    })
  }

  const code = env.HARDWARE_GATEWAY_CODE?.trim()
  return {
    serverUrl: rawUrl.replace(/\/+$/, ''),
    stateDir,
    label,
    registrationCode: code ? code : null,
    sessionIntervalMs,
  }
}

export type BluezConfig = {
  /** BlueZ adapter name, `hci0` by default. */
  adapter: string
  /** Path of the MGMT connection-parameter helper (native/mgmt-conn-params.c). */
  mgmtHelper: string
}

export const DEFAULT_ADAPTER = 'hci0'
export const DEFAULT_MGMT_HELPER = '/usr/local/bin/mgmt-conn-params'

export function parseBluezConfig(
  env: Record<string, string | undefined>,
): BluezConfig | GatewayConfigError {
  const adapter = env.HARDWARE_GATEWAY_ADAPTER?.trim() || DEFAULT_ADAPTER
  if (!/^hci\d{1,2}$/.test(adapter)) {
    return new GatewayConfigError({ reason: 'HARDWARE_GATEWAY_ADAPTER must look like hci0' })
  }
  const mgmtHelper = env.HARDWARE_GATEWAY_MGMT_HELPER?.trim() || DEFAULT_MGMT_HELPER
  return { adapter, mgmtHelper }
}

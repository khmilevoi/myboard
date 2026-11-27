import os from 'node:os'

import { GatewayConfigError } from './errors'

export type GatewayConfig = {
  serverUrl: string
  stateDir: string
  label: string
  registrationCode: string | null
}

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

  const code = env.HARDWARE_GATEWAY_CODE?.trim()
  return {
    serverUrl: rawUrl.replace(/\/+$/, ''),
    stateDir,
    label,
    registrationCode: code ? code : null,
  }
}

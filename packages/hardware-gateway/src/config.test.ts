import { describe, expect, it } from 'vitest'

import { parseBluezConfig, parseGatewayConfig } from './config'
import { GatewayConfigError } from './errors'

const base = {
  HARDWARE_GATEWAY_SERVER_URL: 'https://board.example',
  HARDWARE_GATEWAY_STATE_DIR: '/s',
}

describe('parseGatewayConfig', () => {
  it('missing server URL is an error', () => {
    expect(parseGatewayConfig({ HARDWARE_GATEWAY_STATE_DIR: '/s' })).toBeInstanceOf(
      GatewayConfigError,
    )
  })
  it('strips the trailing slash', () => {
    const c = parseGatewayConfig({ ...base, HARDWARE_GATEWAY_SERVER_URL: 'https://board.example/' })
    expect(c).toMatchObject({ serverUrl: 'https://board.example', stateDir: '/s' })
  })
  it('blank code becomes null', () => {
    expect(parseGatewayConfig({ ...base, HARDWARE_GATEWAY_CODE: '  ' })).toMatchObject({
      registrationCode: null,
    })
  })
  it('label longer than 60 is an error', () => {
    expect(parseGatewayConfig({ ...base, HARDWARE_GATEWAY_LABEL: 'x'.repeat(61) })).toBeInstanceOf(
      GatewayConfigError,
    )
  })
  it('rejects non-http urls and missing state dir', () => {
    expect(parseGatewayConfig({ ...base, HARDWARE_GATEWAY_SERVER_URL: 'ftp://x' })).toBeInstanceOf(
      GatewayConfigError,
    )
    expect(parseGatewayConfig({ HARDWARE_GATEWAY_SERVER_URL: 'https://a' })).toBeInstanceOf(
      GatewayConfigError,
    )
  })
  it('defaults sessionIntervalMs to 5 minutes', () => {
    expect(parseGatewayConfig(base)).toMatchObject({ sessionIntervalMs: 300_000 })
    expect(
      parseGatewayConfig({ ...base, HARDWARE_GATEWAY_SESSION_INTERVAL_MS: '120000' }),
    ).toMatchObject({ sessionIntervalMs: 120_000 })
  })
  it('treats an empty or blank interval as unset', () => {
    for (const blank of ['', '  ']) {
      expect(
        parseGatewayConfig({ ...base, HARDWARE_GATEWAY_SESSION_INTERVAL_MS: blank }),
      ).toMatchObject({ sessionIntervalMs: 300_000 })
    }
  })
  it('rejects an interval above the setTimeout limit', () => {
    expect(
      parseGatewayConfig({ ...base, HARDWARE_GATEWAY_SESSION_INTERVAL_MS: '2147483648' }),
    ).toBeInstanceOf(GatewayConfigError)
    expect(
      parseGatewayConfig({ ...base, HARDWARE_GATEWAY_SESSION_INTERVAL_MS: '2147483647' }),
    ).toMatchObject({ sessionIntervalMs: 2_147_483_647 })
  })
  it('rejects an interval under 60 s', () => {
    for (const bad of ['59999', '0', '-1', 'abc', '1.5e5', '90000.5']) {
      expect(
        parseGatewayConfig({ ...base, HARDWARE_GATEWAY_SESSION_INTERVAL_MS: bad }),
      ).toBeInstanceOf(GatewayConfigError)
    }
  })
})

describe('parseBluezConfig', () => {
  it('defaults to hci0 and the image helper', () => {
    expect(parseBluezConfig({})).toEqual({
      adapter: 'hci0',
      mgmtHelper: '/usr/local/bin/mgmt-conn-params',
    })
  })

  it('takes an adapter and a helper path', () => {
    expect(
      parseBluezConfig({ HARDWARE_GATEWAY_ADAPTER: 'hci1', HARDWARE_GATEWAY_MGMT_HELPER: '/x/h' }),
    ).toEqual({ adapter: 'hci1', mgmtHelper: '/x/h' })
  })

  it('rejects an adapter that is not hciN', () => {
    expect(parseBluezConfig({ HARDWARE_GATEWAY_ADAPTER: 'eth0' })).toBeInstanceOf(
      GatewayConfigError,
    )
  })
})

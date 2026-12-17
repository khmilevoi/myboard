// Hardware check: one real BF 950 reading session through the gateway's own session code, without a
// board. Read-only on the scale: it pairs, writes the clock and sends Consent, nothing else.
//
//   HARDWARE_GATEWAY_PROBE_ADDRESS=<scale> HARDWARE_GATEWAY_PROBE_CONSENT=<index>:<code> \
//     node_modules/.bin/tsx src/tools/bf950-session.ts [--fresh]
//
// --fresh removes the bond first, so the run exercises discovery and Just Works pairing.
import type { BleAddress } from '@shared/hardware/models'
import type { ConsentCode, ScaleUserIndex } from '@shared/hardware/spike-assumptions'

import { makeBluezPairingAgentRegistrar } from '../ble/bluez-pairing-agent'
import { makeBluezTransport } from '../ble/bluez-transport'
import { makeMgmtHelperPinner } from '../ble/conn-params-pinner'
import { makeSystemDbusPort } from '../ble/dbus-next'
import { parseBluezConfig } from '../config'
import { makeBeurerBf950Driver } from '../drivers/beurer-bf950'
import { makeBleQueue } from '../gateway/hardware-state'
import { COMMAND_CONNECT_WAIT_MS, runSession } from '../gateway/session'
import { makeConsoleLogger } from '../log'

const log = makeConsoleLogger()
const address = process.env.HARDWARE_GATEWAY_PROBE_ADDRESS?.toUpperCase() as BleAddress | undefined
const [indexRaw, code] = (process.env.HARDWARE_GATEWAY_PROBE_CONSENT ?? '').split(':')
const bluez = parseBluezConfig(process.env)
if (!address || !indexRaw || !code || bluez instanceof Error) {
  log.error('set HARDWARE_GATEWAY_PROBE_ADDRESS and HARDWARE_GATEWAY_PROBE_CONSENT=<index>:<code>')
  process.exit(2)
}

const port = makeSystemDbusPort({ onClosed: (reason) => log.error('bus closed', { reason }) })
const transport = makeBluezTransport({
  port,
  adapter: bluez.adapter,
  pinner: makeMgmtHelperPinner(bluez.mgmtHelper),
})
const unregister = await makeBluezPairingAgentRegistrar(port)({
  requestPasskey: async () => {
    log.error('the scale asked for a passkey; BF 950 should pair Just Works')
    return '000000'
  },
})
if (unregister instanceof Error) log.warn('agent not registered', { reason: unregister.message })

const started = Date.now()
const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)}s`

if (process.argv.includes('--fresh')) {
  const removed = await transport.removeBond(address)
  log.info('bond removed', { ok: !(removed instanceof Error), at: elapsed() })
}
log.info('bonded before session', { bonded: await transport.isBonded(address) })

const result = await runSession(
  {
    transport,
    queue: makeBleQueue(),
    agent: { requestPasskey: async () => '000000' },
    log,
    now: () => new Date(),
  },
  { address, driver: makeBeurerBf950Driver() },
  { connectWaitMs: COMMAND_CONNECT_WAIT_MS },
  async (session) => {
    log.info('session open', { at: elapsed() })
    const battery = await session.readBattery()
    log.info('battery', { battery: battery instanceof Error ? battery.message : battery })
    const consent = await session.consent({
      index: Number(indexRaw) as ScaleUserIndex,
      consentCode: code as ConsentCode,
    })
    log.info('consent', {
      ok: !(consent instanceof Error),
      reason: consent?.message,
      at: elapsed(),
    })
    const users = await session.listUsers()
    log.info('users', { users: users instanceof Error ? users.message : users.map((u) => u.index) })
    const readings = await session.collect({
      quietMs: 5_000,
      maxMs: 30_000,
      signal: new AbortController().signal,
    })
    if (readings instanceof Error) return readings
    for (const r of readings)
      log.info('reading', {
        index: r.index,
        takenAt: new Date(r.takenAt).toISOString(),
        ...r.metrics,
      })
    return readings.length
  },
)
log.info('session done', {
  result: result instanceof Error ? `${result.name}: ${result.message}` : result,
  bonded: await transport.isBonded(address),
  at: elapsed(),
})
if (!(unregister instanceof Error)) await unregister()
port.close()
process.exit(result instanceof Error ? 1 : 0)

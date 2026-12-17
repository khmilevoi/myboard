import { registerBluezPairingAgent } from './ble/bluez-pairing-agent'
import { makeBluezTransport } from './ble/bluez-transport'
import { parseGatewayConfig } from './config'
import { makeBeurerBf950Driver } from './drivers/beurer-bf950'
import { GatewayRevokedError } from './errors'
import { makeConsoleLogger } from './log'
import { startGatewayService, type GatewayService } from './service'

const log = makeConsoleLogger()

async function run(): Promise<number> {
  const config = parseGatewayConfig(process.env)
  if (config instanceof Error) {
    log.error('invalid configuration', { reason: config.message })
    return 1
  }

  const transport = makeBluezTransport()
  const launch = () =>
    startGatewayService({
      config,
      transport,
      registerAgent: registerBluezPairingAgent,
      drivers: [makeBeurerBf950Driver()],
      log,
    })

  let current: GatewayService | null = null
  let shuttingDown = false
  const onSignal = () => {
    shuttingDown = true
    void (current?.stop() ?? Promise.resolve()).then(() => process.exit(0))
  }
  process.once('SIGTERM', onSignal)
  process.once('SIGINT', onSignal)

  // A revoked token with a configured code is re-registered once; otherwise exit non-zero.
  for (let attempt = 0; attempt < 2; attempt++) {
    const service = await launch()
    if (service instanceof Error) {
      log.error('gateway failed to start', { reason: service.message })
      return 1
    }
    current = service
    const outcome = await service.stopped
    if (shuttingDown) return 0
    if (!(outcome instanceof GatewayRevokedError)) return 0
    if (config.registrationCode === null || attempt > 0) {
      log.error('gateway token was revoked; set HARDWARE_GATEWAY_CODE to register again')
      return 1
    }
    log.warn('gateway token was revoked, registering again with the configured code')
  }
  return 1
}

process.exitCode = await run()

import { makeBluezPairingAgentRegistrar } from './ble/bluez-pairing-agent'
import { makeBluezTransport } from './ble/bluez-transport'
import { makeMgmtHelperPinner } from './ble/conn-params-pinner'
import { makeSystemDbusPort } from './ble/dbus-next'
import { parseBluezConfig, parseGatewayConfig } from './config'
import { makeBeurerBf950Driver } from './drivers/beurer-bf950'
import { GatewayRevokedError } from './errors'
import { makeConsoleLogger } from './log'
import { startGatewayService, type GatewayService } from './service'

const log = makeConsoleLogger()
const STOP_CAP_MS = 10_000

async function run(): Promise<number> {
  const config = parseGatewayConfig(process.env)
  if (config instanceof Error) {
    log.error('invalid configuration', { reason: config.message })
    return 1
  }

  const bluez = parseBluezConfig(process.env)
  if (bluez instanceof Error) {
    log.error('invalid configuration', { reason: bluez.message })
    return 1
  }

  // One system-bus connection for the transport and the agent: BlueZ asks the agent registered by
  // the client that called Pair. A lost bus is fatal; the container supervisor restarts the gateway.
  const port = makeSystemDbusPort({
    onClosed: (reason) => {
      log.error('system D-Bus connection lost, exiting', { reason })
      process.exit(1)
    },
  })
  const transport = makeBluezTransport({
    port,
    adapter: bluez.adapter,
    pinner: makeMgmtHelperPinner(bluez.mgmtHelper),
  })
  const launch = () =>
    startGatewayService({
      config,
      transport,
      registerAgent: makeBluezPairingAgentRegistrar(port),
      drivers: [makeBeurerBf950Driver()],
      log,
    })

  let current: GatewayService | null = null
  let startup: ReturnType<typeof launch> | null = null
  let signalled = false
  const onSignal = () => {
    if (signalled) return
    signalled = true
    void (async () => {
      await startup?.catch(() => undefined)
      const stopping = current?.stop() ?? Promise.resolve()
      const capped = await Promise.race([
        stopping.then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), STOP_CAP_MS)),
      ])
      if (!capped) log.warn('gateway did not stop in time, exiting anyway')
      process.exit(0)
    })()
  }
  process.once('SIGTERM', onSignal)
  process.once('SIGINT', onSignal)

  startup = launch()
  const service = await startup
  if (service instanceof Error) {
    log.error('gateway failed to start', { reason: service.message })
    return 1
  }
  current = service
  if (signalled) return await new Promise<number>(() => undefined) // onSignal exits the process
  const outcome = await service.stopped
  if (outcome instanceof GatewayRevokedError) {
    log.error(
      'gateway token revoked: mint a new code on the board, set HARDWARE_GATEWAY_CODE and restart',
    )
    return 1
  }
  return 0
}

const code = await run().catch((error: unknown) => {
  log.error('unexpected gateway failure', {
    reason: error instanceof Error ? error.message : String(error),
  })
  return 1
})
process.exit(code)

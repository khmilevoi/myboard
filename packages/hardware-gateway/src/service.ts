import type { BleAddress } from '@shared/hardware/models'

import { makePinBroker, type PairingAgent } from './ble/pairing-agent'
import type { BleTransport } from './ble/transport'
import type { GatewayConfig } from './config'
import type { HardwareDriver } from './drivers/driver'
import { makeDriverRegistry } from './drivers/registry'
import { GatewayRevokedError } from './errors'
import { makeCommandHandler } from './gateway/command-handler'
import { makeBleQueue, makeHardwareState } from './gateway/hardware-state'
import { makeReadingLoop } from './gateway/reading-loop'
import type { Logger } from './log'
import { runCommandStream } from './server/command-stream'
import { makeEventOutbox } from './server/event-outbox'
import { makeReadingBuffer } from './server/reading-buffer'
import { makeReadingUploader } from './server/reading-uploader'
import { ensureRegistered, forgetRevokedToken } from './server/registration'
import { makeServerClient, type FetchLike } from './server/server-client'
import { makeTokenStore } from './state/token-store'
import type { Backoff } from './time'

export const HEARTBEAT_EVERY_MS = 60_000

export type GatewayService = {
  stopped: Promise<GatewayRevokedError | void>
  stop(): Promise<void>
}

export async function startGatewayService(deps: {
  config: GatewayConfig
  transport: BleTransport
  registerAgent: (agent: PairingAgent) => Promise<(() => Promise<void>) | Error>
  drivers: HardwareDriver[]
  log: Logger
  fetch?: FetchLike
  /** Test seam: a fresh retry schedule for each upload/stream component. */
  backoff?: () => Backoff
}): Promise<GatewayService | Error> {
  const { config, transport, log } = deps
  const registry = makeDriverRegistry(deps.drivers)
  const store = makeTokenStore(config.stateDir)
  let token: string | null = null
  const client = makeServerClient({
    baseUrl: config.serverUrl,
    getToken: () => token,
    fetch: deps.fetch,
  })

  const registered = await ensureRegistered({ config, store, client, log })
  if (registered instanceof Error) return registered
  token = registered.token

  const buffer = await makeReadingBuffer(config.stateDir, log)
  if (buffer instanceof Error) return buffer

  const streamStopper = new AbortController()
  let resolveStopped: (outcome: GatewayRevokedError | void) => void = () => undefined
  const stopped = new Promise<GatewayRevokedError | void>((resolve) => {
    resolveStopped = resolve
  })

  // Declared up front: components report revocation before everything is wired.
  const parts: {
    stopSync: Array<() => void>
    handler: { stop(): Promise<void> } | null
    loop: { stop(): Promise<void> } | null
    uploader: { stop(): Promise<void> } | null
    unregister: (() => Promise<void>) | null
    stream: Promise<unknown>
    heartbeat: ReturnType<typeof setInterval> | null
  } = {
    stopSync: [],
    handler: null,
    loop: null,
    uploader: null,
    unregister: null,
    stream: Promise.resolve(),
    heartbeat: null,
  }

  let shutdown: Promise<void> | null = null
  const shutDown = () => {
    shutdown ??= (async () => {
      streamStopper.abort()
      if (parts.heartbeat) clearInterval(parts.heartbeat)
      for (const stop of parts.stopSync) stop()
      await parts.handler?.stop()
      await parts.loop?.stop()
      await parts.uploader?.stop()
      await parts.stream
      if (parts.unregister) {
        const unregister = parts.unregister
        await unregister().catch((e: unknown) =>
          log.warn('pairing agent unregister failed', { reason: String(e) }),
        )
      }
    })()
    return shutdown
  }

  let revoked: Promise<void> | null = null
  const onRevoked = (error: GatewayRevokedError) => {
    revoked ??= (async () => {
      await shutDown()
      const forgotten = await forgetRevokedToken(store, log)
      if (forgotten instanceof Error)
        log.error('could not delete the revoked token', { reason: forgotten.message })
      resolveStopped(error)
    })()
  }

  const makeBackoff = deps.backoff
  const outbox = makeEventOutbox({ client, log, backoff: makeBackoff?.(), onRevoked })
  const uploader = makeReadingUploader({
    buffer,
    client,
    log,
    backoff: makeBackoff?.(),
    onRevoked,
  })
  parts.stopSync.push(() => outbox.stop())
  parts.uploader = uploader
  const emit = outbox.send

  const broker = makePinBroker({
    onPinRequired: (pairingId) =>
      emit({ type: 'pairing.progress', pairingId, stage: 'pin_required' }),
  })

  const agentHandle = await deps.registerAgent(broker.agent)
  if (agentHandle instanceof Error)
    log.warn('pairing agent not registered; passkey pairing is unavailable', {
      reason: agentHandle.message,
    })
  else parts.unregister = agentHandle

  const state = makeHardwareState()
  const queue = makeBleQueue()
  const loop = makeReadingLoop({
    transport,
    registry,
    state,
    queue,
    agent: broker.agent,
    buffer,
    uploader,
    emit,
    log,
    sessionIntervalMs: config.sessionIntervalMs,
  })
  const handler = makeCommandHandler({
    transport,
    registry,
    state,
    broker,
    queue,
    emit,
    log,
    requestSession: loop.requestSession,
  })
  parts.loop = loop
  parts.handler = handler

  const heartbeat = async () => {
    const adapter = await transport.adapterState()
    emit({
      type: 'heartbeat',
      adapter: { powered: adapter instanceof Error ? false : adapter.powered },
    })
    return adapter
  }

  const announce = async () => {
    const adapter = await heartbeat()
    if (adapter instanceof Error) {
      log.warn('adapter unavailable, bonded list skipped', { reason: adapter.message })
      return
    }
    const bonded = await transport.listBonded()
    if (bonded instanceof Error) {
      log.warn('could not list bonded hardware', { reason: bonded.message })
      return
    }
    const known: { address: BleAddress; model: string }[] = []
    for (const info of bonded) {
      const model = registry.recognize(info)
      if (model !== null) known.push({ address: info.address, model })
    }
    emit({ type: 'bonded', hardware: known })
  }

  let loopStarted = false
  parts.stream = runCommandStream({
    client,
    log,
    signal: streamStopper.signal,
    ...(makeBackoff ? { backoff: makeBackoff() } : {}),
    onReady: () => {
      void announce()
        .catch((e: unknown) => log.error('announce failed', { reason: String(e) }))
        .finally(() => uploader.kick())
    },
    onCommand: (command) => {
      handler.handle(command)
      if (command.type === 'bindings.sync' && !loopStarted) {
        loopStarted = true
        loop.start()
      }
    },
    onInvalidCommand: (commandId) => {
      if (commandId !== null) emit({ type: 'command.failed', commandId, reason: 'invalid_command' })
    },
  }).then((result) => {
    if (result instanceof GatewayRevokedError) onRevoked(result)
  })

  parts.heartbeat = setInterval(() => {
    void heartbeat().catch((e: unknown) => log.error('heartbeat failed', { reason: String(e) }))
  }, HEARTBEAT_EVERY_MS)

  uploader.kick()

  return {
    stopped,
    async stop() {
      await shutDown()
      await revoked
      resolveStopped()
    },
  }
}

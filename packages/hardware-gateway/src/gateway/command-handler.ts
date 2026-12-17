import type { GatewayCommand, GatewayEvent } from '@shared/hardware/gateway-protocol'
import type { BleAddress, HardwareModel } from '@shared/hardware/models'

import type { PinBroker } from '../ble/pairing-agent'
import type { BleTransport } from '../ble/transport'
import type { HardwareDriver } from '../drivers/driver'
import type { DriverRegistry } from '../drivers/registry'
import {
  PairingAuthFailedError,
  PairingTimeoutError,
  UnknownHardwareError,
  failureReason,
} from '../errors'
import type { Logger } from '../log'
import type { BleQueue, HardwareState } from './hardware-state'
import type { SessionDone } from './reading-loop'
import { COMMAND_CONNECT_WAIT_MS, runSession } from './session'

export const PAIRING_TOTAL_MS = 180_000
export const PAIR_MAX_ATTEMPTS = 3

export type CommandHandlerDeps = {
  transport: BleTransport
  registry: DriverRegistry
  state: HardwareState
  broker: PinBroker
  queue: BleQueue
  emit: (e: GatewayEvent) => void
  log: Logger
  requestSession: (hardwareId: string, onDone?: SessionDone) => void
  now?: () => Date
}

export type CommandHandler = { handle(command: GatewayCommand): void; stop(): Promise<void> }

export function makeCommandHandler(deps: CommandHandlerDeps): CommandHandler {
  const { transport, registry, state, broker, queue, emit, log } = deps
  const now = deps.now ?? (() => new Date())
  const stopper = new AbortController()
  const pending = new Set<Promise<void>>()
  const sessionDeps = { transport, queue, agent: broker.agent, log, now }

  const track = (work: Promise<void>, onCrash: (e: unknown) => void) => {
    const tracked: Promise<void> = work.catch(onCrash).finally(() => pending.delete(tracked))
    pending.add(tracked)
  }

  const findDriver = async (info: {
    hardwareId?: string
    address: BleAddress
    model?: HardwareModel
  }): Promise<HardwareDriver | null> => {
    const known = info.hardwareId ? state.hardwareById(info.hardwareId)?.model : undefined
    const model = known ?? info.model
    if (model) {
      const driver = registry.get(model)
      if (driver) return driver
    }
    const bonded = await transport.listBonded()
    if (bonded instanceof Error) {
      log.warn('listing bonded hardware failed', { reason: bonded.message })
      return null
    }
    const entry = bonded.find((b) => b.address === info.address)
    if (!entry) return null
    const recognized = registry.recognize(entry)
    return recognized ? registry.get(recognized) : null
  }

  const fail = (commandId: string, error: Error) => {
    log.warn('command failed', { commandId, reason: failureReason(error), message: error.message })
    emit({ type: 'command.failed', commandId, reason: failureReason(error) })
  }

  // ---- scan: discovery runs only inside windows; operations are serialized ----
  let scanOps: Promise<void> = Promise.resolve()
  let stopDiscovery: (() => Promise<void>) | null = null
  let windowOpen = false
  let windowTimer: ReturnType<typeof setTimeout> | null = null
  let reported = new Set<string>()
  // Bumped on every (re)start so a close queued by an older window's timer cannot end a newer one.
  let windowGeneration = 0
  let stopped = false

  const scanOp = (op: () => Promise<void>) => {
    scanOps = scanOps
      .then(op)
      .catch((e) => log.error('scan operation crashed', { reason: String(e) }))
    track(scanOps, () => undefined)
  }

  const closeWindow = async (opts: { announce: boolean; generation?: number }) => {
    if (opts.generation !== undefined && opts.generation !== windowGeneration) return
    if (windowTimer) clearTimeout(windowTimer)
    windowTimer = null
    const wasOpen = windowOpen
    windowOpen = false
    const stop = stopDiscovery
    stopDiscovery = null
    if (stop)
      await stop().catch((e) => log.warn('stopping discovery failed', { reason: String(e) }))
    if (wasOpen && opts.announce) emit({ type: 'scan.finished' })
  }

  const startScan = async (durationMs: number) => {
    if (windowTimer) clearTimeout(windowTimer)
    windowGeneration += 1
    const generation = windowGeneration
    reported = new Set()
    if (!stopDiscovery) {
      const stop = await transport.startDiscovery((ad) => {
        if (!windowOpen || reported.has(ad.address)) return
        const model = registry.recognize(ad)
        if (model === null) return
        reported.add(ad.address)
        emit({
          type: 'scan.result',
          address: ad.address,
          name: ad.name ?? '',
          rssi: ad.rssi,
          model,
        })
      })
      if (stop instanceof Error) {
        log.warn('discovery failed', { reason: stop.message })
        windowOpen = false
        emit({ type: 'scan.finished' })
        return
      }
      stopDiscovery = stop
    }
    windowOpen = true
    windowTimer = setTimeout(
      () => scanOp(() => closeWindow({ announce: true, generation })),
      durationMs,
    )
  }

  // ---- pairing ----
  const pair = async (command: Extract<GatewayCommand, { type: 'pair' }>) => {
    const { pairingId, address } = command
    const progress = (
      stage: 'pin_required' | 'pin_rejected' | 'bonded' | 'failed',
      reason?: string,
    ) =>
      emit(
        reason === undefined
          ? { type: 'pairing.progress', pairingId, stage }
          : { type: 'pairing.progress', pairingId, stage, reason },
      )
    const driver = registry.get(command.model)
    if (!driver) return progress('failed', failureReason(new UnknownHardwareError()))

    const total = new AbortController()
    let totalExpired = false
    const timer = setTimeout(() => {
      totalExpired = true
      total.abort()
    }, PAIRING_TOTAL_MS)
    const onStop = () => total.abort()
    stopper.signal.addEventListener('abort', onStop, { once: true })
    broker.begin(pairingId, address)
    try {
      for (let attempt = 1; attempt <= PAIR_MAX_ATTEMPTS; attempt++) {
        const result = await queue.run(async () => {
          if (driver.connectionParams) {
            const pinned = await transport.pinConnectionParams(address, driver.connectionParams)
            if (pinned instanceof Error)
              log.error('pinning connection parameters failed', { address, reason: pinned.message })
          }
          return transport.pair(address, broker.agent, total.signal)
        })
        if (!(result instanceof Error)) return progress('bonded')
        if (result instanceof PairingAuthFailedError && attempt < PAIR_MAX_ATTEMPTS) {
          progress('pin_rejected')
          continue
        }
        const error = totalExpired ? new PairingTimeoutError({ cause: result }) : result
        log.warn('pairing failed', { pairingId, reason: failureReason(error) })
        return progress('failed', failureReason(error))
      }
    } finally {
      clearTimeout(timer)
      stopper.signal.removeEventListener('abort', onStop)
      broker.end(pairingId)
    }
  }

  // ---- scale user commands ----
  const createUser = async (command: Extract<GatewayCommand, { type: 'scaleUser.create' }>) => {
    const driver = await findDriver(command)
    if (!driver) return fail(command.id, new UnknownHardwareError())
    const result = await runSession(
      sessionDeps,
      { address: command.address, driver },
      { connectWaitMs: COMMAND_CONNECT_WAIT_MS, signal: stopper.signal },
      async (session) => {
        const index = await session.createUser({
          consentCode: command.consentCode,
          profile: command.profile,
        })
        if (index instanceof Error) return index
        const users = await session.listUsers()
        if (users instanceof Error)
          log.warn('listing scale users failed', { reason: users.message })
        return { index, users: users instanceof Error ? null : users }
      },
    )
    if (result instanceof Error) return fail(command.id, result)
    emit({ type: 'scaleUser.created', commandId: command.id, index: result.index })
    if (result.users) {
      emit({
        type: 'scaleUsers',
        hardwareId: command.hardwareId,
        users: result.users,
      })
    }
  }

  const attachUser = async (command: Extract<GatewayCommand, { type: 'scaleUser.attach' }>) => {
    const driver = await findDriver(command)
    if (!driver) return fail(command.id, new UnknownHardwareError())
    const result = await runSession(
      sessionDeps,
      { address: command.address, driver },
      { connectWaitMs: COMMAND_CONNECT_WAIT_MS, signal: stopper.signal },
      (session) => session.consent({ index: command.index, consentCode: command.consentCode }),
    )
    if (result instanceof Error) return fail(command.id, result)
    emit({ type: 'scaleUser.attached', commandId: command.id })
  }

  const unpair = async (command: Extract<GatewayCommand, { type: 'unpair' }>) => {
    const removed = await transport.removeBond(command.address)
    if (removed instanceof Error) fail(command.id, removed)
  }

  const dispatch = (command: GatewayCommand) => {
    const crashed = (e: unknown) => {
      log.error('command crashed', { commandId: command.id, type: command.type, reason: String(e) })
      if (command.type === 'pair')
        emit({
          type: 'pairing.progress',
          pairingId: command.pairingId,
          stage: 'failed',
          reason: 'internal_error',
        })
      else if (command.type !== 'pairing.pin')
        emit({ type: 'command.failed', commandId: command.id, reason: 'internal_error' })
    }
    switch (command.type) {
      case 'scan.start': {
        const { durationMs } = command
        return scanOp(() => startScan(durationMs))
      }
      case 'scan.stop':
        return scanOp(() => closeWindow({ announce: true }))
      case 'pair':
        return track(pair(command), crashed)
      case 'pairing.pin':
        if (!broker.supplyPin(command.pairingId, command.pin))
          log.warn('pin for an unknown pairing', { pairingId: command.pairingId })
        return
      case 'scaleUser.create':
        return track(createUser(command), crashed)
      case 'scaleUser.attach':
        return track(attachUser(command), crashed)
      case 'scaleUser.update':
        state.queueUpdate(command)
        return deps.requestSession(command.hardwareId)
      case 'unpair':
        return track(unpair(command), crashed)
      case 'session.request': {
        const { id: commandId, hardwareId } = command
        if (state.hardwareById(hardwareId) === null) {
          return emit({
            type: 'session.finished',
            commandId,
            hardwareId,
            ok: false,
            reason: failureReason(new UnknownHardwareError()),
            readingIndexes: [],
          })
        }
        return deps.requestSession(hardwareId, (outcome) =>
          emit(
            outcome.ok
              ? {
                  type: 'session.finished',
                  commandId,
                  hardwareId,
                  ok: true,
                  readingIndexes: outcome.readingIndexes,
                }
              : {
                  type: 'session.finished',
                  commandId,
                  hardwareId,
                  ok: false,
                  reason: outcome.reason,
                  readingIndexes: [],
                },
          ),
        )
      }
      case 'bindings.sync': {
        const { newlyBound, newlyAttached } = state.applySync(command)
        // A newly attached scale gets a session for its user list, which the board needs before
        // anyone can attach an existing profile.
        for (const hardwareId of new Set([...newlyBound, ...newlyAttached]))
          deps.requestSession(hardwareId)
        return
      }
    }
  }

  return {
    handle(command) {
      if (stopped) {
        log.warn('command ignored, handler stopped', { commandId: command.id, type: command.type })
        return
      }
      try {
        dispatch(command)
      } catch (e) {
        log.error('command handling crashed', { commandId: command.id, reason: String(e) })
      }
    },
    async stop() {
      stopped = true
      stopper.abort()
      scanOp(() => closeWindow({ announce: false }))
      while (pending.size > 0) await Promise.all(pending)
    },
  }
}

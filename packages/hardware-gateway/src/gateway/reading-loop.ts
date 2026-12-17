import type { GatewayEvent, GatewayReading } from '@shared/hardware/gateway-protocol'

import type { PairingAgent } from '../ble/pairing-agent'
import type { BleTransport } from '../ble/transport'
import type { DriverSession } from '../drivers/driver'
import type { DriverRegistry } from '../drivers/registry'
import { BleOperationError, ConsentRejectedError, ScaleUnreachableError } from '../errors'
import type { Logger } from '../log'
import { toGatewayReading, type ReadingBuffer } from '../server/reading-buffer'
import type { BleQueue, HardwareState, ScaleUserUpdateCommand } from './hardware-state'
import { PERIODIC_CONNECT_WAIT_MS, runSession } from './session'

export const COLLECT_QUIET_MS = 5_000
export const COLLECT_MAX_MS = 30_000

export type ReadingLoopDeps = {
  transport: BleTransport
  registry: DriverRegistry
  state: HardwareState
  queue: BleQueue
  agent: PairingAgent
  buffer: ReadingBuffer
  uploader: { kick(): void }
  emit: (e: GatewayEvent) => void
  log: Logger
  sessionIntervalMs: number
  now?: () => Date
}

export type ReadingLoop = {
  start(): void
  requestSession(hardwareId: string): void
  stop(): Promise<void>
}

type Slot = { timer: ReturnType<typeof setTimeout> | null; active: boolean; again: boolean }

export function makeReadingLoop(deps: ReadingLoopDeps): ReadingLoop {
  const { transport, registry, state, queue, agent, buffer, uploader, emit, log } = deps
  const now = deps.now ?? (() => new Date())
  const sessionDeps = { transport, queue, agent, log, now }
  const stopper = new AbortController()
  const slots = new Map<string, Slot>()
  const running = new Set<Promise<void>>()
  const loggedNoDriver = new Set<string>()
  // Hardware whose user list this process has reported. The list needs no Consent, and the board
  // offers "attach an existing profile" only for indexes it has seen, so a scale nobody is bound to
  // yet still gets sessions until its list is in.
  const listed = new Set<string>()

  const slotOf = (hardwareId: string): Slot => {
    const existing = slots.get(hardwareId)
    if (existing) return existing
    const fresh: Slot = { timer: null, active: false, again: false }
    slots.set(hardwareId, fresh)
    return fresh
  }

  const clearTimer = (slot: Slot) => {
    if (slot.timer) clearTimeout(slot.timer)
    slot.timer = null
  }

  // Without a binding the scale reveals nothing per user (Consent), so once its user list is known
  // there is nothing to read.
  const eligible = (hardwareId: string) =>
    state.bindingsFor(hardwareId).length > 0 ||
    state.hasUpdates(hardwareId) ||
    (state.hardwareById(hardwareId) !== null && !listed.has(hardwareId))

  const sessionBody = async (hardwareId: string, session: DriverSession) => {
    const bindings = state.bindingsFor(hardwareId)
    const consented = new Set<number>()
    let gone = false
    // A BLE-level failure means the link is unusable; protocol-level ones leave it open.
    const failed = (what: string, error: Error) => {
      log.warn(`${what} failed`, { hardwareId, reason: error.message })
      if (error instanceof BleOperationError) gone = true
    }

    const stopped = () => stopper.signal.aborted

    const battery = await session.readBattery()
    if (battery instanceof Error) failed('reading the battery', battery)
    else emit({ type: 'battery', hardwareId, percent: battery })

    for (const binding of bindings) {
      if (gone || stopped()) break
      const consent = await session.consent(binding)
      if (consent instanceof ConsentRejectedError) {
        // Never log the consent code.
        log.warn('consent rejected by the scale', { hardwareId, index: binding.index })
      } else if (consent instanceof Error) failed('consent', consent)
      else consented.add(binding.index)
    }

    if (!gone && !stopped()) {
      const users = await session.listUsers()
      if (users instanceof Error) failed('listing scale users', users)
      else {
        listed.add(hardwareId)
        emit({ type: 'scaleUsers', hardwareId, users })
      }
    }

    const updates = state.takeUpdates(hardwareId)
    // requeueUpdate refuses an index that is no longer bound; the server resends on stream open.
    const requeue = (cmd: ScaleUserUpdateCommand) => {
      state.requeueUpdate(cmd)
      if (!state.bindingsFor(hardwareId).some((b) => b.index === cmd.index)) {
        log.warn('dropping a profile update without a binding', { hardwareId, index: cmd.index })
      }
    }
    for (const cmd of updates) {
      if (gone || stopped()) {
        requeue(cmd)
        continue
      }
      if (!consented.has(cmd.index)) {
        // The update carries its own code, so an unbound index can still be written.
        const consent = await session.consent({ index: cmd.index, consentCode: cmd.consentCode })
        if (consent instanceof ConsentRejectedError) {
          log.warn('consent rejected by the scale', { hardwareId, index: cmd.index })
          requeue(cmd)
          continue
        }
        if (consent instanceof Error) {
          failed('consent', consent)
          requeue(cmd)
          continue
        }
        consented.add(cmd.index)
      }
      const updated = await session.updateUser(
        { index: cmd.index, consentCode: cmd.consentCode },
        cmd.profile,
      )
      if (updated instanceof Error) {
        failed('updating a scale user', updated)
        requeue(cmd)
        continue
      }
      emit({ type: 'scaleUser.updated', hardwareId, index: cmd.index, revision: cmd.revision })
    }
    // Readings of unbound users are dropped below, so an unbound scale has nothing to collect.
    if (gone || stopped() || bindings.length === 0) return

    const measurements = await session.collect({
      quietMs: COLLECT_QUIET_MS,
      maxMs: COLLECT_MAX_MS,
      signal: stopper.signal,
    })
    if (measurements instanceof Error) return failed('collecting measurements', measurements)

    const bound = new Set(bindings.map((b) => b.index))
    const readings: GatewayReading[] = []
    for (const m of measurements) {
      if (!bound.has(m.index)) continue
      const reading = toGatewayReading(hardwareId, m.index, m, log)
      if (reading) readings.push(reading)
    }
    if (readings.length === 0) return
    const added = await buffer.add(readings)
    if (added instanceof Error)
      return log.error('buffering readings failed', { hardwareId, reason: added.message })
    uploader.kick()
  }

  const runOnce = async (hardwareId: string) => {
    const hardware = state.hardwareById(hardwareId)
    if (!hardware || !eligible(hardwareId)) return
    const driver = registry.get(hardware.model)
    if (!driver) {
      if (!loggedNoDriver.has(hardware.model)) {
        loggedNoDriver.add(hardware.model)
        log.warn('no driver for hardware model', { model: hardware.model })
      }
      return
    }
    const result = await runSession(
      sessionDeps,
      { address: hardware.address, driver },
      { connectWaitMs: PERIODIC_CONNECT_WAIT_MS, signal: stopper.signal },
      (session) => sessionBody(hardwareId, session),
    )
    if (result instanceof ScaleUnreachableError) {
      return log.info('scale unreachable, retrying at the next interval', { hardwareId })
    }
    if (result instanceof Error)
      log.warn('reading session failed', { hardwareId, reason: result.message })
  }

  const run = (hardwareId: string) => {
    const slot = slotOf(hardwareId)
    clearTimer(slot)
    slot.active = true
    const task: Promise<void> = (async () => {
      await runOnce(hardwareId).catch((e: unknown) =>
        log.error('reading session crashed', { hardwareId, reason: String(e) }),
      )
      slot.active = false
      if (stopper.signal.aborted) return
      if (slot.again) {
        slot.again = false
        return run(hardwareId)
      }
      if (!eligible(hardwareId)) return
      slot.timer = setTimeout(() => {
        slot.timer = null
        run(hardwareId)
      }, deps.sessionIntervalMs)
    })().finally(() => running.delete(task))
    running.add(task)
  }

  const request = (hardwareId: string) => {
    if (stopper.signal.aborted) return
    const slot = slotOf(hardwareId)
    if (slot.active) {
      slot.again = true
      return
    }
    run(hardwareId)
  }

  return {
    start() {
      for (const hardware of state.attached()) {
        const slot = slotOf(hardware.hardwareId)
        if (slot.active || slot.timer || !eligible(hardware.hardwareId)) continue
        request(hardware.hardwareId)
      }
    },
    requestSession: request,
    async stop() {
      stopper.abort()
      for (const slot of slots.values()) clearTimer(slot)
      while (running.size > 0) await Promise.all(running)
      for (const slot of slots.values()) clearTimer(slot)
    },
  }
}

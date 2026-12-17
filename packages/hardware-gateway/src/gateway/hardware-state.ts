import type { GatewayCommand } from '@shared/hardware/gateway-protocol'
import type { BleAddress, HardwareModel } from '@shared/hardware/models'

import type { ScaleUserAuth } from '../drivers/driver'

export type BindingsSyncCommand = Extract<GatewayCommand, { type: 'bindings.sync' }>
export type ScaleUserUpdateCommand = Extract<GatewayCommand, { type: 'scaleUser.update' }>
export type AttachedHardware = { hardwareId: string; address: BleAddress; model: HardwareModel }

export type HardwareState = {
  applySync(cmd: BindingsSyncCommand): { newlyBound: string[]; newlyAttached: string[] }
  hardwareByAddress(address: BleAddress): AttachedHardware | null
  hardwareById(hardwareId: string): AttachedHardware | null
  attached(): AttachedHardware[]
  bindingsFor(hardwareId: string): ScaleUserAuth[]
  queueUpdate(cmd: ScaleUserUpdateCommand): void
  hasUpdates(hardwareId: string): boolean
  takeUpdates(hardwareId: string): ScaleUserUpdateCommand[]
  requeueUpdate(cmd: ScaleUserUpdateCommand): void
}

const profileKey = (hardwareId: string, index: number) => `${hardwareId}#${index}`

export function makeHardwareState(): HardwareState {
  let hardware: AttachedHardware[] = []
  let bindings: BindingsSyncCommand['bindings'] = []
  const updates = new Map<string, ScaleUserUpdateCommand>()

  const putHighest = (cmd: ScaleUserUpdateCommand) => {
    const key = profileKey(cmd.hardwareId, cmd.index)
    const existing = updates.get(key)
    if (existing && existing.revision >= cmd.revision) return
    updates.set(key, cmd)
  }

  return {
    applySync(cmd) {
      const before = new Set(bindings.map((b) => profileKey(b.hardwareId, b.index)))
      const newlyBound = new Set<string>()
      const attachedBefore = new Set(hardware.map((h) => h.hardwareId))
      const newlyAttached = cmd.hardware
        .map((h) => h.hardwareId)
        .filter((id) => !attachedBefore.has(id))
      for (const b of cmd.bindings) {
        if (!before.has(profileKey(b.hardwareId, b.index))) newlyBound.add(b.hardwareId)
      }
      hardware = cmd.hardware.map((h) => ({
        hardwareId: h.hardwareId,
        address: h.address,
        model: h.model,
      }))
      bindings = cmd.bindings.map((b) => ({ ...b }))
      const stillBound = new Set(bindings.map((b) => profileKey(b.hardwareId, b.index)))
      for (const key of updates.keys()) {
        if (!stillBound.has(key)) updates.delete(key)
      }
      return { newlyBound: [...newlyBound], newlyAttached }
    },
    hardwareByAddress: (address) => hardware.find((h) => h.address === address) ?? null,
    hardwareById: (hardwareId) => hardware.find((h) => h.hardwareId === hardwareId) ?? null,
    attached: () => hardware.map((h) => ({ ...h })),
    bindingsFor: (hardwareId) =>
      bindings
        .filter((b) => b.hardwareId === hardwareId)
        .map((b) => ({ index: b.index, consentCode: b.consentCode })),
    queueUpdate: putHighest,
    hasUpdates: (hardwareId) => [...updates.values()].some((u) => u.hardwareId === hardwareId),
    takeUpdates(hardwareId) {
      const taken = [...updates.values()].filter((u) => u.hardwareId === hardwareId)
      for (const u of taken) updates.delete(profileKey(u.hardwareId, u.index))
      return taken
    },
    requeueUpdate(cmd) {
      const stillBound = bindings.some(
        (b) => b.hardwareId === cmd.hardwareId && b.index === cmd.index,
      )
      if (stillBound) putHighest(cmd)
    },
  }
}

export type BleQueue = { run<T>(task: () => Promise<T>): Promise<T> }

export function makeBleQueue(): BleQueue {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const result = tail.then(task)
      tail = result.then(
        () => undefined,
        () => undefined,
      )
      return result
    },
  }
}

import type { BleAddress } from '@shared/hardware/models'

import type { PairingAgent } from '../ble/pairing-agent'
import type {
  Advertisement,
  BleConnection,
  BleTransport,
  ConnectionParams,
  GattRef,
  HardwareInfo,
} from '../ble/transport'
import {
  BleOperationError,
  BondRejectedError,
  PairingAuthFailedError,
  ScaleUnreachableError,
} from '../errors'

export type FakeGattPeer = {
  /** A returned value is delivered as a notification on the same ref. */
  onWrite(ref: GattRef, handler: (value: Uint8Array) => Uint8Array | void): void
  onRead(ref: GattRef, handler: () => Uint8Array): void
  notify(ref: GattRef, value: Uint8Array): void
}

export type FakePairing = { kind: 'just-works' } | { kind: 'passkey'; passkey: string }

export type FakeTransport = BleTransport & {
  addHardware(
    info: HardwareInfo,
    opts?: { bonded?: boolean; pairing?: FakePairing; gatt?: (peer: FakeGattPeer) => void },
  ): void
  advertise(address: BleAddress, rssi?: number): void
  setReachable(address: BleAddress, reachable: boolean): void
  failNextConnects(address: BleAddress, n: number): void
  rejectBond(address: BleAddress): void
  /** Peer-side drop: resolves `disconnected` of the address's open connections. */
  dropConnection(address: BleAddress): void
  bonded(): BleAddress[]
  pinned(address: BleAddress): ConnectionParams | null
  connections: number
  pairCalls: number
  passkeyRequests: number
  discoveryActive: boolean
}

type FakeHardware = {
  info: HardwareInfo
  bonded: boolean
  pairing: FakePairing
  reachable: boolean
  failConnects: number
  bondRejected: boolean
  pinned: ConnectionParams | null
  open: Set<() => void>
  writeHandlers: Map<string, (value: Uint8Array) => Uint8Array | void>
  readHandlers: Map<string, () => Uint8Array>
  subscribers: Map<string, Set<(value: Uint8Array) => void>>
}

const refKey = (ref: GattRef) => `${ref.service}/${ref.characteristic}`

export function makeFakeTransport(opts: { powered?: boolean } = {}): FakeTransport {
  const hardware = new Map<string, FakeHardware>()
  const listeners = new Set<(ad: Advertisement) => void>()

  const notify = (hw: FakeHardware, ref: GattRef, value: Uint8Array) => {
    for (const cb of hw.subscribers.get(refKey(ref)) ?? []) cb(value)
  }

  const makeConnection = (hw: FakeHardware): BleConnection => {
    let resolveDisconnected: () => void = () => undefined
    const disconnected = new Promise<void>((resolve) => {
      resolveDisconnected = resolve
    })
    const mine: Array<{ key: string; cb: (value: Uint8Array) => void }> = []
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      hw.open.delete(close)
      for (const { key, cb } of mine) hw.subscribers.get(key)?.delete(cb)
      resolveDisconnected()
    }
    hw.open.add(close)
    const gone = (operation: string) => new BleOperationError({ operation })
    return {
      address: hw.info.address,
      disconnected,
      async read(ref) {
        if (closed) return gone(`read ${refKey(ref)}`)
        const handler = hw.readHandlers.get(refKey(ref))
        if (!handler) return new BleOperationError({ operation: `read ${refKey(ref)}` })
        return handler()
      },
      async write(ref, value) {
        if (closed) return gone(`write ${refKey(ref)}`)
        const handler = hw.writeHandlers.get(refKey(ref))
        if (!handler) return new BleOperationError({ operation: `write ${refKey(ref)}` })
        const answer = handler(value)
        if (answer) notify(hw, ref, answer)
      },
      async subscribe(ref, onValue) {
        if (closed) return gone(`subscribe ${refKey(ref)}`)
        const key = refKey(ref)
        const set = hw.subscribers.get(key) ?? new Set()
        set.add(onValue)
        hw.subscribers.set(key, set)
        mine.push({ key, cb: onValue })
        return async () => {
          set.delete(onValue)
        }
      },
      async disconnect() {
        close()
      },
    }
  }

  const transport: FakeTransport = {
    connections: 0,
    pairCalls: 0,
    passkeyRequests: 0,
    discoveryActive: false,

    addHardware(info, hwOpts = {}) {
      const hw: FakeHardware = {
        info,
        bonded: hwOpts.bonded ?? false,
        pairing: hwOpts.pairing ?? { kind: 'just-works' },
        reachable: true,
        failConnects: 0,
        bondRejected: false,
        pinned: null,
        open: new Set(),
        writeHandlers: new Map(),
        readHandlers: new Map(),
        subscribers: new Map(),
      }
      hardware.set(info.address, hw)
      hwOpts.gatt?.({
        onWrite: (ref, handler) => hw.writeHandlers.set(refKey(ref), handler),
        onRead: (ref, handler) => hw.readHandlers.set(refKey(ref), handler),
        notify: (ref, value) => notify(hw, ref, value),
      })
    },
    advertise(address, rssi = -60) {
      const hw = hardware.get(address)
      if (!hw) return
      for (const listener of listeners) listener({ ...hw.info, rssi })
    },
    setReachable(address, reachable) {
      const hw = hardware.get(address)
      if (hw) hw.reachable = reachable
    },
    failNextConnects(address, n) {
      const hw = hardware.get(address)
      if (hw) hw.failConnects = n
    },
    rejectBond(address) {
      const hw = hardware.get(address)
      if (hw) hw.bondRejected = true
    },
    dropConnection(address) {
      for (const close of hardware.get(address)?.open ?? []) close()
    },
    bonded: () => [...hardware.values()].filter((hw) => hw.bonded).map((hw) => hw.info.address),
    pinned: (address) => hardware.get(address)?.pinned ?? null,

    async adapterState() {
      return { powered: opts.powered ?? true }
    },
    async startDiscovery(onAdvertisement) {
      listeners.add(onAdvertisement)
      transport.discoveryActive = true
      return async () => {
        listeners.delete(onAdvertisement)
        transport.discoveryActive = listeners.size > 0
      }
    },
    async listBonded() {
      return [...hardware.values()].filter((hw) => hw.bonded).map((hw) => hw.info)
    },
    async isBonded(address) {
      return hardware.get(address)?.bonded ?? false
    },
    async pinConnectionParams(address, params) {
      const hw = hardware.get(address)
      if (!hw) return new BleOperationError({ operation: 'pinConnectionParams' })
      hw.pinned = params
    },
    async pair(address, agent: PairingAgent, signal) {
      transport.pairCalls += 1
      const hw = hardware.get(address)
      if (!hw || !hw.reachable || signal.aborted)
        return new BleOperationError({ operation: 'pair' })
      // Like BlueZ AlreadyExists: pairing over an existing bond changes nothing.
      if (hw.bonded) return new BleOperationError({ operation: 'pair (already bonded)' })
      if (hw.pairing.kind === 'passkey') {
        transport.passkeyRequests += 1
        const passkey = await agent.requestPasskey(address, signal)
        if (passkey instanceof Error) return passkey
        if (passkey !== hw.pairing.passkey) return new PairingAuthFailedError()
      }
      hw.bonded = true
    },
    async removeBond(address) {
      const hw = hardware.get(address)
      if (!hw) return
      hw.bonded = false
      hw.bondRejected = false
    },
    async connect(address, signal) {
      const hw = hardware.get(address)
      if (!hw || !hw.reachable || signal.aborted) return new ScaleUnreachableError()
      if (hw.failConnects > 0) {
        hw.failConnects -= 1
        return new ScaleUnreachableError()
      }
      if (hw.bonded && hw.bondRejected) return new BondRejectedError()
      transport.connections += 1
      return makeConnection(hw)
    },
  }
  return transport
}

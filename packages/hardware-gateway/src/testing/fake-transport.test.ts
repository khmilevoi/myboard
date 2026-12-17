import type { BleAddress } from '@shared/hardware/models'
import { describe, expect, it } from 'vitest'

import type { PairingAgent } from '../ble/pairing-agent'
import type { Advertisement, GattRef, HardwareInfo } from '../ble/transport'
import {
  BleOperationError,
  BondRejectedError,
  PairingAuthFailedError,
  PairingCancelledError,
  ScaleUnreachableError,
} from '../errors'
import { makeFakeTransport } from './fake-transport'

const address = 'AA:BB:CC:DD:EE:01' as BleAddress
const info: HardwareInfo = {
  address,
  name: 'BF950',
  serviceUuids: [],
  manufacturerData: {},
}
const signal = new AbortController().signal
const noAgent: PairingAgent = {
  requestPasskey: async () => new PairingCancelledError(),
}
const ref: GattRef = { service: 's', characteristic: 'c' }

describe('fake transport', () => {
  it('delivers advertisements to the discovery listener until stopped', async () => {
    const t = makeFakeTransport()
    t.addHardware(info)
    const seen: Advertisement[] = []
    const stop = await t.startDiscovery((ad) => seen.push(ad))
    if (stop instanceof Error) throw stop
    expect(t.discoveryActive).toBe(true)
    t.advertise(address, -60)
    await stop()
    t.advertise(address, -50)
    expect(t.discoveryActive).toBe(false)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ address, rssi: -60 })
  })

  it('a just-works pair bonds without asking the agent', async () => {
    const t = makeFakeTransport()
    t.addHardware(info)
    const r = await t.pair(address, noAgent, signal)
    expect(r).toBeUndefined()
    expect(t.bonded()).toEqual([address])
    expect(t.pairCalls).toBe(1)
    expect(t.passkeyRequests).toBe(0)
  })

  it('a passkey pair bonds with the right passkey and listBonded reports it', async () => {
    const t = makeFakeTransport()
    t.addHardware(info, { pairing: { kind: 'passkey', passkey: '123456' } })
    const r = await t.pair(address, { requestPasskey: async () => '123456' }, signal)
    expect(r).toBeUndefined()
    expect(t.passkeyRequests).toBe(1)
    expect(await t.isBonded(address)).toBe(true)
    expect(await t.listBonded()).toEqual([info])
  })

  it('a wrong passkey returns PairingAuthFailedError and does not bond', async () => {
    const t = makeFakeTransport()
    t.addHardware(info, { pairing: { kind: 'passkey', passkey: '123456' } })
    const r = await t.pair(address, { requestPasskey: async () => '000000' }, signal)
    expect(r).toBeInstanceOf(PairingAuthFailedError)
    expect(t.bonded()).toEqual([])
  })

  it('connect to an unreachable address returns ScaleUnreachableError', async () => {
    const t = makeFakeTransport()
    t.addHardware(info)
    t.setReachable(address, false)
    expect(await t.connect(address, signal)).toBeInstanceOf(ScaleUnreachableError)
    expect(await t.connect('00:00:00:00:00:99' as BleAddress, signal)).toBeInstanceOf(
      ScaleUnreachableError,
    )
  })

  it('failNextConnects fails exactly n connects', async () => {
    const t = makeFakeTransport()
    t.addHardware(info)
    t.failNextConnects(address, 2)
    expect(await t.connect(address, signal)).toBeInstanceOf(ScaleUnreachableError)
    expect(await t.connect(address, signal)).toBeInstanceOf(ScaleUnreachableError)
    const c = await t.connect(address, signal)
    expect(c).not.toBeInstanceOf(Error)
    expect(t.connections).toBe(1)
  })

  it('a rejected bond fails connect with BondRejectedError until removeBond + pair', async () => {
    const t = makeFakeTransport()
    t.addHardware(info, { bonded: true })
    t.rejectBond(address)
    expect(await t.connect(address, signal)).toBeInstanceOf(BondRejectedError)
    expect(await t.removeBond(address)).toBeUndefined()
    expect(await t.pair(address, noAgent, signal)).toBeUndefined()
    expect(await t.connect(address, signal)).not.toBeInstanceOf(Error)
  })

  it('pair over an existing bond fails and does not clear a rejected bond', async () => {
    const t = makeFakeTransport()
    t.addHardware(info, { bonded: true })
    t.rejectBond(address)
    expect(await t.pair(address, noAgent, signal)).toBeInstanceOf(BleOperationError)
    expect(await t.connect(address, signal)).toBeInstanceOf(BondRejectedError)
  })

  it('pair fails when the hardware is unreachable or the signal is aborted', async () => {
    const t = makeFakeTransport()
    t.addHardware(info)
    const aborted = new AbortController()
    aborted.abort()
    expect(await t.pair(address, noAgent, aborted.signal)).toBeInstanceOf(BleOperationError)
    t.setReachable(address, false)
    expect(await t.pair(address, noAgent, signal)).toBeInstanceOf(BleOperationError)
    expect(t.bonded()).toEqual([])
  })

  it('dropConnection resolves disconnected and closed connections reject operations', async () => {
    const t = makeFakeTransport()
    t.addHardware(info, { gatt: (peer) => peer.onRead(ref, () => Uint8Array.from([1])) })
    const c = await t.connect(address, signal)
    if (c instanceof Error) throw c
    t.dropConnection(address)
    await c.disconnected
    expect(await c.read(ref)).toBeInstanceOf(BleOperationError)
    expect(await c.write(ref, Uint8Array.from([1]))).toBeInstanceOf(BleOperationError)
    expect(await c.subscribe(ref, () => undefined)).toBeInstanceOf(BleOperationError)
    const c2 = await t.connect(address, signal)
    if (c2 instanceof Error) throw c2
    await c2.disconnect()
    expect(await c2.read(ref)).toBeInstanceOf(BleOperationError)
  })

  it('pinConnectionParams is recorded per address', async () => {
    const t = makeFakeTransport()
    t.addHardware(info)
    const params = { minInterval: 6, maxInterval: 12, latency: 0, supervisionTimeout: 500 }
    expect(t.pinned(address)).toBeNull()
    expect(await t.pinConnectionParams(address, params)).toBeUndefined()
    expect(t.pinned(address)).toEqual(params)
  })

  it('gatt write handler answers through a subscription', async () => {
    const t = makeFakeTransport()
    t.addHardware(info, {
      gatt: (peer) => {
        peer.onWrite(ref, (value) => Uint8Array.from([...value, 0xff]))
        peer.onRead(ref, () => Uint8Array.from([7]))
      },
    })
    const c = await t.connect(address, signal)
    if (c instanceof Error) throw c
    const got: Uint8Array[] = []
    const unsub = await c.subscribe(ref, (v) => got.push(v))
    if (unsub instanceof Error) throw unsub
    expect(await c.write(ref, Uint8Array.from([1, 2]))).toBeUndefined()
    expect(got).toEqual([Uint8Array.from([1, 2, 0xff])])
    expect(await c.read(ref)).toEqual(Uint8Array.from([7]))
    await unsub()
    await c.write(ref, Uint8Array.from([3]))
    expect(got).toHaveLength(1)
    await c.disconnect()
    await c.disconnected
  })
})

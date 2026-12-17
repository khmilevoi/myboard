import { describe, expect, it, vi } from 'vitest'

import {
  BleOperationError,
  BondRejectedError,
  PairingAuthFailedError,
  PairingCancelledError,
  TransportUnavailableError,
} from '../errors'
import { makeFakeBluez, type FakeChar } from '../testing/fake-bluez'
import { makeBluezTransport } from './bluez-transport'
import type { ConnParamsPinner } from './conn-params-pinner'
import type { PairingAgent } from './pairing-agent'
import { uuid16, type BleConnection } from './transport'

const SCALE = 'AA:BB:CC:DD:EE:01'
const BATTERY: FakeChar = { service: 0x180f, characteristic: 0x2a19 }
const UCP: FakeChar = { service: 0x181c, characteristic: 0x2a9f }
const gatt = (c: FakeChar) => ({
  service: uuid16(c.service),
  characteristic: uuid16(c.characteristic),
})
const agent: PairingAgent = { requestPasskey: async () => '000000' }
const live = () => new AbortController().signal

function setup(opts: { bonded?: boolean; known?: boolean } = {}) {
  const bus = makeFakeBluez()
  bus.addDevice({
    address: SCALE,
    name: 'BF950',
    bonded: opts.bonded ?? true,
    known: opts.known,
    chars: [BATTERY, UCP],
    onRead: () => Uint8Array.of(87),
    onWrite: (c, value) => (c === UCP ? [Uint8Array.of(0x20, value[0]!, 0x01)] : undefined),
  })
  const pinner = vi.fn<ConnParamsPinner>(async () => undefined)
  const transport = makeBluezTransport({ port: bus, adapter: 'hci0', pinner })
  return { bus, transport, pinner }
}

describe('BlueZ transport', () => {
  it('reports the adapter power state', async () => {
    const { transport, bus } = setup()
    expect(await transport.adapterState()).toEqual({ powered: true })
    bus.unavailable = true
    expect(await transport.adapterState()).toBeInstanceOf(TransportUnavailableError)
  })

  it('connects a bonded device and reads, writes and subscribes over GATT', async () => {
    const { transport, bus } = setup()
    const conn = (await transport.connect(SCALE, live())) as BleConnection
    expect(conn).not.toBeInstanceOf(Error)
    expect(await conn.read(gatt(BATTERY))).toEqual(Uint8Array.of(87))

    const seen: number[][] = []
    const unsub = await conn.subscribe(gatt(UCP), (v) => seen.push([...v]))
    expect(unsub).toBeTypeOf('function')
    expect(await conn.write(gatt(UCP), Uint8Array.of(0x02, 1, 0xd2, 0x04))).toBeUndefined()
    await vi.waitFor(() => expect(seen).toEqual([[0x20, 0x02, 0x01]]))
    const write = bus.callsTo('WriteValue')[0]!
    expect(write.signature).toBe('aya{sv}')
    expect((write.body![1] as { type: { value: string } }).type.value).toBe('request')

    expect(
      await conn.read({ service: uuid16(0x1234), characteristic: uuid16(0x5678) }),
    ).toBeInstanceOf(BleOperationError)
    await conn.disconnect()
    await conn.disconnected
    expect(bus.device(SCALE)?.Connected).toBe(false)
    expect(await conn.read(gatt(BATTERY))).toBeInstanceOf(BleOperationError)
  })

  it('resolves disconnected when the peer drops the link', async () => {
    const { transport, bus } = setup()
    const conn = (await transport.connect(SCALE, live())) as BleConnection
    bus.drop(SCALE)
    await conn.disconnected
  })

  it('maps a locally aborted bonded connect to BondRejectedError', async () => {
    const { transport, bus } = setup()
    bus.failConnects(SCALE, [
      { name: 'org.bluez.Error.Failed', text: 'le-connection-abort-by-local' },
    ])
    expect(await transport.connect(SCALE, live())).toBeInstanceOf(BondRejectedError)
  })

  it('keeps an unbonded aborted connect a plain BLE failure', async () => {
    const { transport, bus } = setup({ bonded: false })
    bus.failConnects(SCALE, [
      { name: 'org.bluez.Error.Failed', text: 'le-connection-abort-by-local' },
    ])
    const result = await transport.connect(SCALE, live())
    expect(result).toBeInstanceOf(BleOperationError)
    expect(result).not.toBeInstanceOf(BondRejectedError)
  })

  it('treats a bonded link that drops before services resolve as a rejected bond', async () => {
    const { transport, bus } = setup()
    bus.dropBeforeResolve(SCALE)
    expect(await transport.connect(SCALE, live())).toBeInstanceOf(BondRejectedError)
  })

  it('discovers a device BlueZ does not know before connecting, then stops discovery', async () => {
    const { transport, bus } = setup({ known: false, bonded: false })
    const conn = await transport.connect(SCALE, live())
    expect(conn).not.toBeInstanceOf(Error)
    expect(bus.callsTo('StartDiscovery')).toHaveLength(1)
    expect(bus.callsTo('StopDiscovery')).toHaveLength(1)
    expect(bus.matches).toEqual(["type='signal',sender='org.bluez'"])
  })

  it('gives up waiting for an unknown device on abort', async () => {
    const bus = makeFakeBluez()
    const transport = makeBluezTransport({
      port: bus,
      adapter: 'hci0',
      pinner: async () => undefined,
    })
    const controller = new AbortController()
    const pending = transport.connect('AA:BB:CC:DD:EE:99', controller.signal)
    controller.abort()
    expect(await pending).toBeInstanceOf(Error)
    expect(bus.discovering).toBe(false)
  })

  it('pairs Just Works without the agent, trusts the device and closes the link it opened', async () => {
    const { transport, bus } = setup({ bonded: false })
    const requestPasskey = vi.fn(agent.requestPasskey)
    expect(await transport.pair(SCALE, { requestPasskey }, live())).toBeUndefined()
    expect(requestPasskey).not.toHaveBeenCalled()
    expect(await transport.isBonded(SCALE)).toBe(true)
    expect(bus.device(SCALE)).toMatchObject({ Trusted: true, Connected: false })
  })

  it('keeps the session link open when pairing on an open connection', async () => {
    const { transport, bus } = setup({ bonded: false })
    await transport.connect(SCALE, live())
    expect(await transport.pair(SCALE, agent, live())).toBeUndefined()
    expect(bus.device(SCALE)?.Connected).toBe(true)
  })

  it('maps pairing failures and cancels a pairing on abort', async () => {
    const { transport, bus } = setup({ bonded: false })
    bus.failPair(SCALE, {
      name: 'org.bluez.Error.AuthenticationFailed',
      text: 'Authentication Failed',
    })
    expect(await transport.pair(SCALE, agent, live())).toBeInstanceOf(PairingAuthFailedError)

    const other = setup({ bonded: false })
    other.bus.hangPair(SCALE)
    const controller = new AbortController()
    const pending = other.transport.pair(SCALE, agent, controller.signal)
    await vi.waitFor(() => expect(other.bus.callsTo('Pair')).toHaveLength(1))
    controller.abort()
    expect(await pending).toBeInstanceOf(PairingCancelledError)
    expect(other.bus.callsTo('CancelPairing')).toHaveLength(1)
  })

  it('removes a bond, and treats an unknown device as already removed', async () => {
    const { transport, bus } = setup()
    expect(await transport.removeBond(SCALE)).toBeUndefined()
    expect(bus.device(SCALE)).toBeNull()
    expect(await transport.removeBond(SCALE)).toBeUndefined()
    expect(await transport.isBonded(SCALE)).toBe(false)
  })

  it('lists bonded devices only', async () => {
    const { transport, bus } = setup()
    bus.addDevice({ address: 'AA:BB:CC:DD:EE:02', name: 'Other', bonded: false })
    const bonded = await transport.listBonded()
    expect(bonded).toEqual([
      { address: SCALE, name: 'BF950', serviceUuids: [uuid16(0x181d)], manufacturerData: {} },
    ])
  })

  it('reports advertisements with RSSI and shares discovery with connects', async () => {
    const { transport, bus } = setup()
    const ads: Array<{ address: string; rssi: number; name: string | null }> = []
    const stop = await transport.startDiscovery((ad) => ads.push(ad))
    if (stop instanceof Error) throw stop
    bus.advertise(SCALE, -60)
    expect(ads).toMatchObject([{ address: SCALE, rssi: -60, name: 'BF950' }])

    // A connect to an unknown device while the scan window is open must not stop the scan.
    bus.addDevice({ address: 'AA:BB:CC:DD:EE:03', name: 'Late', known: false })
    await transport.connect('AA:BB:CC:DD:EE:03', live())
    expect(bus.discovering).toBe(true)
    await stop()
    expect(bus.discovering).toBe(false)
  })

  it('pins connection parameters with the device address type and adapter index', async () => {
    const { transport, pinner } = setup()
    const params = { minInterval: 24, maxInterval: 40, latency: 0, supervisionTimeout: 42 }
    expect(await transport.pinConnectionParams(SCALE, params)).toBeUndefined()
    expect(pinner).toHaveBeenCalledWith({
      adapterIndex: 0,
      address: SCALE,
      addressType: 'public',
      params,
    })
  })
})

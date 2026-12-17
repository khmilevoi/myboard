import {
  DbusCallError,
  isVariant,
  type DbusCall,
  type DbusMethodHandler,
  type DbusPort,
  type DbusSignal,
} from '../ble/dbus'
// A fake system bus with just enough of BlueZ (ObjectManager, Properties, Adapter1, Device1,
// GattCharacteristic1, AgentManager1) to drive bluez-transport.ts and bluez-pairing-agent.ts.
import { uuid16 } from '../ble/transport'

type Props = Record<string, unknown>
type Objects = Map<string, Map<string, Props>>

export type FakeChar = { service: number; characteristic: number }
export type FakeDevice = {
  address: string
  name: string
  bonded?: boolean
  addressType?: 'public' | 'random'
  /** Present before discovery runs (BlueZ already knows it). Default true. */
  known?: boolean
  chars?: FakeChar[]
  /** Called for WriteValue; a returned value is sent as a notification on the same characteristic. */
  onWrite?: (char: FakeChar, value: Uint8Array) => Uint8Array[] | void
  onRead?: (char: FakeChar) => Uint8Array
}

export type FakeBluez = DbusPort & {
  calls: DbusCall[]
  callsTo(member: string): DbusCall[]
  addDevice(device: FakeDevice): void
  /** Next Connect calls on the address fail with these errors, in order. */
  failConnects(address: string, errors: Array<{ name: string; text: string }>): void
  /** The next connect drops the link before ServicesResolved. */
  dropBeforeResolve(address: string): void
  failPair(address: string, error: { name: string; text: string }): void
  /** Pair never answers until CancelPairing. */
  hangPair(address: string): void
  /** Peer-side drop of an open link. */
  drop(address: string): void
  advertise(address: string, rssi: number): void
  notify(address: string, char: FakeChar, value: Uint8Array): void
  device(address: string): Props | null
  discovering: boolean
  matches: string[]
  /** Calls a method on an exported object, as BlueZ would call the agent. */
  invoke(
    path: string,
    iface: string,
    member: string,
    body: unknown[],
  ): ReturnType<DbusMethodHandler>
  unavailable: boolean
}

const ADAPTER = '/org/bluez/hci0'
const devPath = (address: string) => `${ADAPTER}/dev_${address.replace(/:/g, '_')}`
const charPath = (address: string, c: FakeChar) =>
  `${devPath(address)}/service${c.service.toString(16)}/char${c.characteristic.toString(16)}`
const svcPath = (address: string, c: FakeChar) =>
  `${devPath(address)}/service${c.service.toString(16)}`

const plain = (value: unknown): unknown => {
  if (isVariant(value)) return plain(value.value)
  if (value instanceof Uint8Array) return value
  if (Array.isArray(value)) return value.map(plain)
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]))
  return value
}

export function makeFakeBluez(): FakeBluez {
  const objects: Objects = new Map([
    [ADAPTER, new Map([['org.bluez.Adapter1', { Powered: true }]])],
  ])
  const devices = new Map<string, FakeDevice>()
  const listeners = new Set<(s: DbusSignal) => void>()
  const exported = new Map<string, DbusMethodHandler>()
  const connectFailures = new Map<string, Array<{ name: string; text: string }>>()
  const dropOnConnect = new Set<string>()
  const pairFailures = new Map<string, { name: string; text: string }>()
  const hungPairs = new Map<string, () => void>()
  const calls: DbusCall[] = []

  const emit = (s: DbusSignal) => {
    for (const l of Array.from(listeners)) l(s)
  }
  const setProps = (path: string, iface: string, changed: Props) => {
    const props = objects.get(path)?.get(iface)
    if (!props) return
    Object.assign(props, changed)
    emit({
      path,
      interface: 'org.freedesktop.DBus.Properties',
      member: 'PropertiesChanged',
      body: [iface, changed, []],
    })
  }
  const addObject = (path: string, ifaces: Record<string, Props>) => {
    objects.set(path, new Map(Object.entries(ifaces)))
    emit({
      path: '/',
      interface: 'org.freedesktop.DBus.ObjectManager',
      member: 'InterfacesAdded',
      body: [path, ifaces],
    })
  }
  const err = (name: string, text = name) => new DbusCallError({ errorName: name, text })
  const deviceByPath = (path: string) =>
    [...devices.values()].find((d) => devPath(d.address) === path) ?? null

  const deviceProps = (d: FakeDevice): Props => ({
    Address: d.address,
    AddressType: d.addressType ?? 'public',
    Name: d.name,
    UUIDs: [uuid16(0x181d)],
    Paired: d.bonded ?? false,
    Bonded: d.bonded ?? false,
    Connected: false,
    ServicesResolved: false,
    Trusted: false,
  })
  const ensureObject = (d: FakeDevice) => {
    if (!objects.has(devPath(d.address)))
      addObject(devPath(d.address), { 'org.bluez.Device1': deviceProps(d) })
  }

  const linkUp = (d: FakeDevice) => {
    const path = devPath(d.address)
    setProps(path, 'org.bluez.Device1', { Connected: true })
    if (dropOnConnect.delete(d.address)) {
      setProps(path, 'org.bluez.Device1', { Connected: false })
      return
    }
    for (const c of d.chars ?? []) {
      if (!objects.has(svcPath(d.address, c)))
        objects.set(
          svcPath(d.address, c),
          new Map([['org.bluez.GattService1', { UUID: uuid16(c.service) }]]),
        )
      objects.set(
        charPath(d.address, c),
        new Map([
          [
            'org.bluez.GattCharacteristic1',
            { UUID: uuid16(c.characteristic), Service: svcPath(d.address, c) },
          ],
        ]),
      )
    }
    setProps(path, 'org.bluez.Device1', { ServicesResolved: true })
  }
  const linkDown = (d: FakeDevice) => {
    const path = devPath(d.address)
    setProps(path, 'org.bluez.Device1', { ServicesResolved: false, Connected: false })
  }

  const fake: FakeBluez = {
    calls,
    callsTo: (member) => calls.filter((c) => c.member === member),
    discovering: false,
    matches: [],
    unavailable: false,

    async call(call) {
      calls.push(call)
      if (fake.unavailable) return err('org.freedesktop.DBus.Error.ServiceUnknown')
      const body = (call.body ?? []).map(plain)
      const { path, member } = call
      switch (`${call.interface}.${member}`) {
        case 'org.freedesktop.DBus.ObjectManager.GetManagedObjects': {
          const out: Record<string, Record<string, Props>> = {}
          for (const [p, ifaces] of objects)
            out[p] = Object.fromEntries([...ifaces].map(([i, v]) => [i, { ...v }]))
          return [out]
        }
        case 'org.freedesktop.DBus.Properties.GetAll': {
          const props = objects.get(path)?.get(String(body[0]))
          if (!props) return err('org.freedesktop.DBus.Error.UnknownObject')
          return [{ ...props }]
        }
        case 'org.freedesktop.DBus.Properties.Get': {
          const props = objects.get(path)?.get(String(body[0]))
          if (!props) return err('org.freedesktop.DBus.Error.UnknownObject')
          return [props[String(body[1])]]
        }
        case 'org.freedesktop.DBus.Properties.Set':
          setProps(path, String(body[0]), { [String(body[1])]: body[2] })
          return []
        case 'org.bluez.Adapter1.SetDiscoveryFilter':
          return []
        case 'org.bluez.Adapter1.StartDiscovery':
          fake.discovering = true
          for (const d of devices.values()) ensureObject(d)
          return []
        case 'org.bluez.Adapter1.StopDiscovery':
          fake.discovering = false
          return []
        case 'org.bluez.Adapter1.RemoveDevice': {
          const p = String(body[0])
          if (!objects.has(p)) return err('org.bluez.Error.DoesNotExist', 'Does Not Exist')
          for (const key of Array.from(objects.keys()))
            if (key === p || key.startsWith(`${p}/`)) objects.delete(key)
          const d = deviceByPath(p)
          if (d) d.bonded = false
          return []
        }
        case 'org.bluez.Device1.Connect': {
          const d = deviceByPath(path)
          if (!d || !objects.has(path)) return err('org.freedesktop.DBus.Error.UnknownObject')
          const failure = connectFailures.get(d.address)?.shift()
          if (failure) return err(failure.name, failure.text)
          linkUp(d)
          return []
        }
        case 'org.bluez.Device1.Disconnect': {
          const d = deviceByPath(path)
          if (d) linkDown(d)
          return []
        }
        case 'org.bluez.Device1.Pair': {
          const d = deviceByPath(path)
          if (!d) return err('org.freedesktop.DBus.Error.UnknownObject')
          const hung = hungPairs.has(d.address)
          if (hung) {
            await new Promise<void>((resolve) => hungPairs.set(d.address, resolve))
            hungPairs.delete(d.address)
            return err('org.bluez.Error.AuthenticationCanceled', 'Authentication Canceled')
          }
          const failure = pairFailures.get(d.address)
          if (failure) return err(failure.name, failure.text)
          if (objects.get(path)?.get('org.bluez.Device1')?.Connected !== true) linkUp(d)
          d.bonded = true
          setProps(path, 'org.bluez.Device1', { Paired: true, Bonded: true })
          return []
        }
        case 'org.bluez.Device1.CancelPairing': {
          const d = deviceByPath(path)
          if (d) hungPairs.get(d.address)?.()
          return []
        }
        case 'org.bluez.GattCharacteristic1.ReadValue':
        case 'org.bluez.GattCharacteristic1.WriteValue':
        case 'org.bluez.GattCharacteristic1.StartNotify':
        case 'org.bluez.GattCharacteristic1.StopNotify': {
          const d = [...devices.values()].find((x) => path.startsWith(`${devPath(x.address)}/`))
          const c = d?.chars?.find((x) => charPath(d.address, x) === path)
          if (!d || !c || !objects.has(path)) return err('org.freedesktop.DBus.Error.UnknownObject')
          if (member === 'ReadValue') return [d.onRead?.(c) ?? new Uint8Array()]
          if (member === 'WriteValue') {
            const replies = d.onWrite?.(c, body[0] as Uint8Array) ?? []
            queueMicrotask(() => {
              for (const r of replies) fake.notify(d.address, c, r)
            })
          }
          return []
        }
        case 'org.bluez.AgentManager1.RegisterAgent':
        case 'org.bluez.AgentManager1.UnregisterAgent':
          return []
        default:
          return err('org.freedesktop.DBus.Error.UnknownMethod', `${call.interface}.${member}`)
      }
    },
    async addMatch(rule) {
      fake.matches.push(rule)
    },
    onSignal(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    exportObject(path, iface, handler) {
      exported.set(`${path}|${iface}`, handler)
      return () => exported.delete(`${path}|${iface}`)
    },
    close() {},

    addDevice(device) {
      devices.set(device.address, device)
      if ((device.known ?? true) || fake.discovering) ensureObject(device)
    },
    failConnects(address, errors) {
      connectFailures.set(address, [...errors])
    },
    dropBeforeResolve(address) {
      dropOnConnect.add(address)
    },
    failPair(address, error) {
      pairFailures.set(address, error)
    },
    hangPair(address) {
      hungPairs.set(address, () => undefined)
    },
    drop(address) {
      const d = devices.get(address)
      if (d) linkDown(d)
    },
    advertise(address, rssi) {
      setProps(devPath(address), 'org.bluez.Device1', { RSSI: rssi })
    },
    notify(address, char, value) {
      setProps(charPath(address, char), 'org.bluez.GattCharacteristic1', { Value: value })
    },
    device(address) {
      return objects.get(devPath(address))?.get('org.bluez.Device1') ?? null
    },
    invoke(path, iface, member, body) {
      const handler = exported.get(`${path}|${iface}`)
      if (!handler)
        return Promise.resolve({ error: 'org.freedesktop.DBus.Error.UnknownObject', text: path })
      return handler(member, body)
    },
  }
  return fake
}

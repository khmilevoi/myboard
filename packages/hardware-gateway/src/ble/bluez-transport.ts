// The real BleTransport over the BlueZ D-Bus API (org.bluez Adapter1, Device1, GattService1,
// GattCharacteristic1). Hardware truth: packages/shared/hardware/bf950-spike.md (chore/bf950-spike).
//
// - The host needs `Privacy = device` in /etc/bluetooth/main.conf; otherwise the scale keeps no bond
//   and every bonded connect fails.
// - pinConnectionParams runs the MGMT helper (conn-params-pinner.ts). bluetoothd loads the scale's
//   own 2A04 parameters (100-200 ms) after every session, and with them a bonded connect never
//   completes, so the session pins a working set right before each connect.
// - A bonded connect that BlueZ aborts locally (`le-connection-abort-by-local`), or a bonded link
//   that drops before its services resolve (what an encryption failure 0x06 "PIN or Key Missing"
//   looks like over D-Bus: BlueZ 5.82 has no Device1.Disconnected signal with the HCI reason),
//   is a BondRejectedError. The session then removes the bond and pairs again, which always works.
// - Pairing goes through Device1.Pair from the same bus connection that registered the gateway's
//   Agent1, so BlueZ asks that agent; a Just Works model (BF 950) never calls it.
import type { BleAddress } from '@shared/hardware/models'

import {
  BleOperationError,
  BondRejectedError,
  PairingAuthFailedError,
  PairingCancelledError,
  PairingTimeoutError,
  ScaleUnreachableError,
  TransportUnavailableError,
} from '../errors'
import type { ConnParamsPinner } from './conn-params-pinner'
import {
  BLUEZ,
  DbusCallError,
  PROPERTIES,
  getManagedObjects,
  variant,
  type DbusPort,
  type DbusSignal,
  type ManagedObjects,
} from './dbus'
import type { Advertisement, BleConnection, BleTransport, GattRef, HardwareInfo } from './transport'

const ADAPTER1 = 'org.bluez.Adapter1'
const DEVICE1 = 'org.bluez.Device1'
const GATT_SERVICE1 = 'org.bluez.GattService1'
const GATT_CHAR1 = 'org.bluez.GattCharacteristic1'

export const SERVICES_RESOLVE_MS = 20_000
export const DISCONNECT_WAIT_MS = 5_000

export type BluezTransportDeps = {
  port: DbusPort
  /** Adapter name, e.g. `hci0`. */
  adapter: string
  pinner: ConnParamsPinner
}

const deviceSuffix = (address: BleAddress) => `dev_${address.toUpperCase().replace(/:/g, '_')}`

/** D-Bus failures that mean BlueZ itself is not reachable, not that one operation failed. */
const UNAVAILABLE_ERRORS = new Set([
  'org.freedesktop.DBus.Error.Disconnected',
  'org.freedesktop.DBus.Error.ServiceUnknown',
  'org.freedesktop.DBus.Error.NoServer',
  'org.freedesktop.DBus.Error.FileNotFound',
  'org.freedesktop.DBus.Error.AccessDenied',
  'org.freedesktop.DBus.Error.NameHasNoOwner',
])

function bleError(operation: string, error: DbusCallError) {
  if (UNAVAILABLE_ERRORS.has(error.errorName)) {
    return new TransportUnavailableError({ reason: `${operation}: ${error.message}`, cause: error })
  }
  return new BleOperationError({ operation: `${operation}: ${error.errorName} ${error.text}` })
}

const gattError = (operation: string, error: DbusCallError) =>
  new BleOperationError({ operation: `${operation}: ${error.errorName} ${error.text}` })

const asBytes = (value: unknown): Uint8Array =>
  value instanceof Uint8Array
    ? new Uint8Array(value)
    : Array.isArray(value)
      ? Uint8Array.from(value as number[])
      : new Uint8Array()

function toHardwareInfo(props: Record<string, unknown>): HardwareInfo | null {
  const address = props.Address
  if (typeof address !== 'string') return null
  const manufacturer = (props.ManufacturerData ?? {}) as Record<string, unknown>
  return {
    address: address.toUpperCase() as BleAddress,
    name: typeof props.Name === 'string' ? props.Name : null,
    serviceUuids: Array.isArray(props.UUIDs)
      ? (props.UUIDs as unknown[]).filter((u) => typeof u === 'string').map((u) => u.toLowerCase())
      : [],
    manufacturerData: Object.fromEntries(
      Object.entries(manufacturer).map(([id, data]) => [Number(id), asBytes(data)]),
    ),
  }
}

const isBondedProps = (props: Record<string, unknown>) =>
  props.Bonded === true || (props.Bonded === undefined && props.Paired === true)

export function makeBluezTransport(deps: BluezTransportDeps): BleTransport {
  const { port, pinner } = deps
  const adapterPath = `/org/bluez/${deps.adapter}`
  const devicePath = (address: BleAddress) => `${adapterPath}/${deviceSuffix(address)}`
  const adapterIndex = Number.parseInt(deps.adapter.replace(/^hci/, ''), 10) || 0

  // ---- signals ----
  let matched: Promise<void | DbusCallError> | null = null
  const ensureSignals = async () => {
    matched ??= port.addMatch(`type='signal',sender='${BLUEZ}'`).then((r) => {
      if (r instanceof Error) matched = null
      return r
    })
    return matched
  }
  /** PropertiesChanged on `iface` at `path` (or under it when `prefix`). */
  const onProps = (
    match: { path: string; iface: string; prefix?: boolean },
    listener: (path: string, changed: Record<string, unknown>) => void,
  ) =>
    port.onSignal((s: DbusSignal) => {
      if (s.interface !== PROPERTIES || s.member !== 'PropertiesChanged') return
      if (match.prefix ? !s.path.startsWith(match.path) : s.path !== match.path) return
      if (s.body[0] !== match.iface) return
      listener(s.path, (s.body[1] ?? {}) as Record<string, unknown>)
    })

  // ---- small calls ----
  const call = (
    path: string,
    iface: string,
    member: string,
    signature = '',
    body: unknown[] = [],
  ) => port.call({ destination: BLUEZ, path, interface: iface, member, signature, body })

  const getAll = async (path: string, iface: string) => {
    const reply = await call(path, PROPERTIES, 'GetAll', 's', [iface])
    if (reply instanceof Error) return reply
    return (reply[0] ?? {}) as Record<string, unknown>
  }

  /** Device1 properties, or null when BlueZ has no object for the address. */
  const deviceProps = async (address: BleAddress) => {
    const props = await getAll(devicePath(address), DEVICE1)
    if (props instanceof DbusCallError) {
      if (props.errorName === 'org.freedesktop.DBus.Error.UnknownObject') return null
      if (props.errorName === 'org.freedesktop.DBus.Error.UnknownMethod') return null
      return bleError('read device', props)
    }
    return props
  }

  // ---- discovery, shared by scan windows and connects to devices BlueZ has not seen yet ----
  let discoveryUsers = 0
  let discoveryStart: Promise<void | TransportUnavailableError | BleOperationError> | null = null
  const acquireDiscovery = async (): Promise<
    (() => Promise<void>) | TransportUnavailableError | BleOperationError
  > => {
    discoveryUsers++
    discoveryStart ??= (async () => {
      const filter = await call(adapterPath, ADAPTER1, 'SetDiscoveryFilter', 'a{sv}', [
        { Transport: variant('s', 'le'), DuplicateData: variant('b', true) },
      ])
      if (filter instanceof Error) return bleError('set discovery filter', filter)
      const started = await call(adapterPath, ADAPTER1, 'StartDiscovery')
      if (started instanceof Error && started.errorName !== 'org.bluez.Error.InProgress')
        return bleError('start discovery', started)
    })()
    const started = await discoveryStart
    if (started instanceof Error) {
      discoveryUsers--
      if (discoveryUsers === 0) discoveryStart = null
      return started
    }
    let released = false
    return async () => {
      if (released) return
      released = true
      discoveryUsers--
      if (discoveryUsers > 0) return
      discoveryStart = null
      await call(adapterPath, ADAPTER1, 'StopDiscovery')
    }
  }

  /** Waits until BlueZ has a Device1 object for the address, discovering while it waits. */
  const ensureDevice = async (address: BleAddress, signal: AbortSignal) => {
    const signals = await ensureSignals()
    if (signals instanceof Error) return bleError('subscribe to BlueZ signals', signals)
    const existing = await deviceProps(address)
    if (existing instanceof Error) return existing
    if (existing) return { props: existing, release: async () => undefined }
    if (signal.aborted) return new ScaleUnreachableError()

    const path = devicePath(address)
    let appeared!: () => void
    const seen = new Promise<void>((resolve) => (appeared = resolve))
    const off = port.onSignal((s) => {
      if (s.member === 'InterfacesAdded' && s.body[0] === path) appeared()
    })
    const release = await acquireDiscovery()
    if (release instanceof Error) {
      off()
      return release
    }
    const aborted = new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true }),
    )
    // The object may have appeared between the first look and the match.
    const again = await deviceProps(address)
    if (!(again instanceof Error) && again === null) await Promise.race([seen, aborted])
    off()
    const props = again instanceof Error || again === null ? await deviceProps(address) : again
    if (props instanceof Error || props === null) {
      await release()
      return props instanceof Error ? props : new ScaleUnreachableError()
    }
    return { props, release }
  }

  // ---- connection ----
  const openConnection = async (
    address: BleAddress,
    path: string,
    bonded: boolean,
  ): Promise<BleConnection | BondRejectedError | BleOperationError | TransportUnavailableError> => {
    let isConnected = true
    let resolveDisconnected!: () => void
    const disconnected = new Promise<void>((resolve) => (resolveDisconnected = resolve))
    let resolved!: () => void
    const servicesResolved = new Promise<void>((resolve) => (resolved = resolve))
    const offDevice = onProps({ path, iface: DEVICE1 }, (_p, changed) => {
      if (changed.ServicesResolved === true) resolved()
      if (changed.Connected === false) {
        isConnected = false
        resolveDisconnected()
      }
    })
    void disconnected.then(offDevice)

    const now = await getAll(path, DEVICE1)
    if (now instanceof Error) {
      offDevice()
      return bleError('read device', now)
    }
    if (now.Connected === false) {
      offDevice()
      return bonded
        ? new BondRejectedError({ cause: new Error('link dropped right after connect') })
        : new BleOperationError({ operation: 'connect: link dropped' })
    }
    if (now.ServicesResolved !== true) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const outcome = await Promise.race([
        servicesResolved.then(() => 'resolved' as const),
        disconnected.then(() => 'dropped' as const),
        new Promise<'timeout'>(
          (resolve) => (timer = setTimeout(() => resolve('timeout'), SERVICES_RESOLVE_MS)),
        ),
      ])
      clearTimeout(timer)
      if (outcome === 'dropped') {
        return bonded
          ? new BondRejectedError({ cause: new Error('link dropped before services resolved') })
          : new BleOperationError({ operation: 'connect: link dropped before services resolved' })
      }
      if (outcome === 'timeout') {
        await call(path, DEVICE1, 'Disconnect')
        offDevice()
        return new BleOperationError({ operation: 'connect: services did not resolve' })
      }
    }

    const objects = await getManagedObjects(port)
    if (objects instanceof Error) {
      await call(path, DEVICE1, 'Disconnect')
      offDevice()
      return bleError('list GATT objects', objects)
    }
    const chars = characteristicMap(objects, path)

    const charPath = (ref: GattRef) => chars.get(`${ref.service}|${ref.characteristic}`) ?? null
    const missing = (ref: GattRef) =>
      new BleOperationError({
        operation: `no characteristic ${ref.characteristic} in ${ref.service}`,
      })
    const gone = (what: string) => new BleOperationError({ operation: `${what}: not connected` })

    return {
      address,
      disconnected,
      async read(ref) {
        const p = charPath(ref)
        if (!p) return missing(ref)
        if (!isConnected) return gone('read')
        const reply = await call(p, GATT_CHAR1, 'ReadValue', 'a{sv}', [{}])
        if (reply instanceof Error) return gattError(`read ${ref.characteristic}`, reply)
        return asBytes(reply[0])
      },
      async write(ref, value, opts) {
        const p = charPath(ref)
        if (!p) return missing(ref)
        if (!isConnected) return gone('write')
        const type = opts?.withResponse === false ? 'command' : 'request'
        const reply = await call(p, GATT_CHAR1, 'WriteValue', 'aya{sv}', [
          value,
          { type: variant('s', type) },
        ])
        if (reply instanceof Error) return gattError(`write ${ref.characteristic}`, reply)
      },
      async subscribe(ref, onValue) {
        const p = charPath(ref)
        if (!p) return missing(ref)
        if (!isConnected) return gone('subscribe')
        const off = onProps({ path: p, iface: GATT_CHAR1 }, (_path, changed) => {
          if (changed.Value !== undefined) onValue(asBytes(changed.Value))
        })
        const started = await call(p, GATT_CHAR1, 'StartNotify')
        if (started instanceof Error) {
          off()
          return gattError(`subscribe ${ref.characteristic}`, started)
        }
        return async () => {
          off()
          if (isConnected) await call(p, GATT_CHAR1, 'StopNotify')
        }
      },
      async disconnect() {
        if (!isConnected) return
        await call(path, DEVICE1, 'Disconnect')
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([
          disconnected,
          new Promise<void>((resolve) => (timer = setTimeout(resolve, DISCONNECT_WAIT_MS))),
        ])
        clearTimeout(timer)
        isConnected = false
        resolveDisconnected()
      },
    }
  }

  return {
    async adapterState() {
      const reply = await call(adapterPath, PROPERTIES, 'Get', 'ss', [ADAPTER1, 'Powered'])
      if (reply instanceof Error) {
        return new TransportUnavailableError({
          reason: `adapter ${deps.adapter}: ${reply.message}`,
          cause: reply,
        })
      }
      return { powered: reply[0] === true }
    },

    async startDiscovery(onAdvertisement) {
      const signals = await ensureSignals()
      if (signals instanceof Error) return bleError('subscribe to BlueZ signals', signals)
      const objects = await getManagedObjects(port)
      if (objects instanceof Error) return bleError('list devices', objects)
      const known = new Map<string, Record<string, unknown>>()
      for (const [path, ifaces] of Object.entries(objects)) {
        const dev = ifaces[DEVICE1]
        if (dev && path.startsWith(`${adapterPath}/`)) known.set(path, { ...dev })
      }
      const emit = (props: Record<string, unknown>) => {
        if (typeof props.RSSI !== 'number') return
        const info = toHardwareInfo(props)
        if (info) onAdvertisement({ ...info, rssi: props.RSSI } satisfies Advertisement)
      }
      const offAdded = port.onSignal((s) => {
        if (s.member !== 'InterfacesAdded') return
        const path = String(s.body[0])
        const dev = (s.body[1] as Record<string, Record<string, unknown>> | undefined)?.[DEVICE1]
        if (!dev || !path.startsWith(`${adapterPath}/`)) return
        known.set(path, { ...dev })
        emit(dev)
      })
      const offChanged = onProps(
        { path: `${adapterPath}/`, iface: DEVICE1, prefix: true },
        (path, changed) => {
          const props = { ...known.get(path), ...changed }
          known.set(path, props)
          if (changed.RSSI !== undefined) emit(props)
        },
      )
      const release = await acquireDiscovery()
      if (release instanceof Error) {
        offAdded()
        offChanged()
        return release
      }
      return async () => {
        offAdded()
        offChanged()
        await release()
      }
    },

    async listBonded() {
      const objects = await getManagedObjects(port)
      if (objects instanceof Error) return bleError('list devices', objects)
      const bonded: HardwareInfo[] = []
      for (const [path, ifaces] of Object.entries(objects)) {
        const dev = ifaces[DEVICE1]
        if (!dev || !path.startsWith(`${adapterPath}/`) || !isBondedProps(dev)) continue
        const info = toHardwareInfo(dev)
        if (info) bonded.push(info)
      }
      return bonded
    },

    async isBonded(address) {
      const props = await deviceProps(address)
      if (props instanceof Error) return props
      return props !== null && isBondedProps(props)
    },

    async pinConnectionParams(address, params) {
      const props = await deviceProps(address)
      if (props instanceof Error) return props
      const addressType = props?.AddressType === 'random' ? 'random' : 'public'
      return pinner({ adapterIndex, address, addressType, params })
    },

    async pair(address, _agent, signal) {
      const device = await ensureDevice(address, signal)
      if (device instanceof ScaleUnreachableError)
        return new PairingCancelledError({ cause: device })
      if (device instanceof Error) return device
      const path = devicePath(address)
      const wasConnected = device.props.Connected === true
      try {
        if (isBondedProps(device.props)) return
        const onAbort = () => void call(path, DEVICE1, 'CancelPairing')
        signal.addEventListener('abort', onAbort, { once: true })
        const reply = await call(path, DEVICE1, 'Pair')
        signal.removeEventListener('abort', onAbort)
        if (reply instanceof Error) {
          switch (reply.errorName) {
            case 'org.bluez.Error.AlreadyExists':
              break
            case 'org.bluez.Error.AuthenticationFailed':
            case 'org.bluez.Error.AuthenticationRejected':
              return new PairingAuthFailedError({ cause: reply })
            case 'org.bluez.Error.AuthenticationCanceled':
              return new PairingCancelledError({ cause: reply })
            case 'org.bluez.Error.AuthenticationTimeout':
              return new PairingTimeoutError({ cause: reply })
            default:
              return signal.aborted
                ? new PairingCancelledError({ cause: reply })
                : bleError('pair', reply)
          }
        }
        // Without Trusted, BlueZ may refuse the scale's own reconnect attempts; harmless otherwise.
        await call(path, PROPERTIES, 'Set', 'ssv', [DEVICE1, 'Trusted', variant('b', true)])
      } finally {
        await device.release()
        // Pair connects by itself; a link this call opened is closed again (the session pairs on
        // its own open connection and keeps it).
        if (!wasConnected) await call(path, DEVICE1, 'Disconnect')
      }
    },

    async removeBond(address) {
      const reply = await call(adapterPath, ADAPTER1, 'RemoveDevice', 'o', [devicePath(address)])
      if (reply instanceof Error) {
        if (reply.errorName === 'org.bluez.Error.DoesNotExist') return
        if (reply.errorName === 'org.freedesktop.DBus.Error.UnknownObject') return
        return bleError('remove bond', reply)
      }
    },

    async connect(address, signal) {
      if (signal.aborted) return new ScaleUnreachableError()
      const device = await ensureDevice(address, signal)
      if (device instanceof Error) return device
      const path = devicePath(address)
      const bonded = isBondedProps(device.props)
      try {
        const onAbort = () => void call(path, DEVICE1, 'Disconnect')
        signal.addEventListener('abort', onAbort, { once: true })
        const reply = await call(path, DEVICE1, 'Connect')
        signal.removeEventListener('abort', onAbort)
        if (signal.aborted) {
          await call(path, DEVICE1, 'Disconnect')
          return new ScaleUnreachableError()
        }
        if (reply instanceof Error && reply.errorName !== 'org.bluez.Error.AlreadyConnected') {
          if (bonded && reply.text.includes('le-connection-abort-by-local'))
            return new BondRejectedError({ cause: reply })
          return bleError('connect', reply)
        }
      } finally {
        await device.release()
      }
      return openConnection(address, path, bonded)
    },
  }
}

/** `service|characteristic` (lowercase 128-bit UUIDs) -> object path, for one device. */
export function characteristicMap(objects: ManagedObjects, devicePath: string) {
  const services = new Map<string, string>()
  for (const [path, ifaces] of Object.entries(objects)) {
    const svc = ifaces[GATT_SERVICE1]
    if (svc && path.startsWith(`${devicePath}/`) && typeof svc.UUID === 'string')
      services.set(path, svc.UUID.toLowerCase())
  }
  const chars = new Map<string, string>()
  for (const [path, ifaces] of Object.entries(objects)) {
    const ch = ifaces[GATT_CHAR1]
    if (!ch || !path.startsWith(`${devicePath}/`) || typeof ch.UUID !== 'string') continue
    const service = services.get(String(ch.Service))
    if (service) chars.set(`${service}|${ch.UUID.toLowerCase()}`, path)
  }
  return chars
}

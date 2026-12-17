import type { BleAddress } from '@shared/hardware/models'

import type {
  BleOperationError,
  BondRejectedError,
  PairingAuthFailedError,
  PairingCancelledError,
  PairingTimeoutError,
  ScaleUnreachableError,
  TransportUnavailableError,
} from '../errors'
import type { PairingAgent } from './pairing-agent'

export type HardwareInfo = {
  address: BleAddress
  name: string | null
  serviceUuids: string[] // lowercase 128-bit form
  manufacturerData: Record<number, Uint8Array>
}
export type Advertisement = HardwareInfo & { rssi: number }
export type GattRef = { service: string; characteristic: string } // lowercase 128-bit UUIDs
/** LE connection parameters in controller units: intervals x1.25 ms, latency in events, timeout x10 ms. */
export type ConnectionParams = {
  minInterval: number
  maxInterval: number
  latency: number
  supervisionTimeout: number
}
export type BleConnection = {
  readonly address: BleAddress
  read(ref: GattRef): Promise<Uint8Array | BleOperationError>
  write(
    ref: GattRef,
    value: Uint8Array,
    opts?: { withResponse?: boolean },
  ): Promise<void | BleOperationError>
  /** Notifications and indications alike (BlueZ StartNotify). */
  subscribe(
    ref: GattRef,
    onValue: (value: Uint8Array) => void,
  ): Promise<(() => Promise<void>) | BleOperationError>
  disconnect(): Promise<void>
  readonly disconnected: Promise<void>
}
export type BleTransport = {
  adapterState(): Promise<{ powered: boolean } | TransportUnavailableError>
  /** Discovery; the listener sees every advertisement until the returned stop is called. */
  startDiscovery(
    onAdvertisement: (ad: Advertisement) => void,
  ): Promise<(() => Promise<void>) | TransportUnavailableError | BleOperationError>
  listBonded(): Promise<HardwareInfo[] | TransportUnavailableError | BleOperationError>
  isBonded(address: BleAddress): Promise<boolean | TransportUnavailableError | BleOperationError>
  /** Pins the parameters the controller uses for this address from the next connect on (BlueZ: MGMT Load Connection Parameters; needs CAP_NET_ADMIN). */
  pinConnectionParams(
    address: BleAddress,
    params: ConnectionParams,
  ): Promise<void | TransportUnavailableError | BleOperationError>
  /**
   * Bonds with the hardware; callable while connected (the session pairs on its open connection).
   * A Just Works model bonds without ever calling the agent; a passkey model calls agent.requestPasskey.
   */
  pair(
    address: BleAddress,
    agent: PairingAgent,
    signal: AbortSignal,
  ): Promise<
    | void
    | PairingAuthFailedError
    | PairingTimeoutError
    | PairingCancelledError
    | TransportUnavailableError
    | BleOperationError
  >
  removeBond(address: BleAddress): Promise<void | TransportUnavailableError | BleOperationError>
  /**
   * `BondRejectedError` when the hardware refuses the stored bond: a bonded connect aborted locally
   * (`le-connection-abort-by-local`) or encryption failing with "PIN or Key Missing". The caller removes the bond and pairs again.
   */
  connect(
    address: BleAddress,
    signal: AbortSignal,
  ): Promise<
    | BleConnection
    | ScaleUnreachableError
    | BondRejectedError
    | TransportUnavailableError
    | BleOperationError
  >
}

export const uuid16 = (short: number): string =>
  `0000${short.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`

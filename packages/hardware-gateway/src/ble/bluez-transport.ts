// SEAM for the next plan: the real BlueZ transport. Nothing here talks to dbus yet.
//
// What the hardware spike found and the next plan implements:
// - dbus `org.bluez`: Adapter1 discovery (filter LE), Device1 Connect/Pair/RemoveDevice,
//   GattCharacteristic1 StartNotify/WriteValue/ReadValue.
// - The host needs `Privacy = device` in `/etc/bluetooth/main.conf`; otherwise the scale keeps no
//   bond and every bonded connect fails with "PIN or Key Missing".
// - `pinConnectionParams` goes through MGMT Load Connection Parameters (needs CAP_NET_ADMIN), or
//   `[ConnectionParameters]` in `/var/lib/bluetooth/<adapter>/<address>/info` plus a bluetoothd
//   restart. The scale's own 2A04 set (100-200 ms) makes every bonded connect fail.
// - Map `le-connection-abort-by-local` on a bonded device and encryption failure 0x06 to
//   `BondRejectedError`.
// - First connects may fail; the caller retries.
import { TransportUnavailableError } from '../errors'
import type { BleTransport } from './transport'

export function makeBluezTransport(): BleTransport {
  const unavailable = async () =>
    new TransportUnavailableError({ reason: 'BlueZ transport not implemented yet' })
  return {
    adapterState: unavailable,
    startDiscovery: unavailable,
    listBonded: unavailable,
    isBonded: unavailable,
    pinConnectionParams: unavailable,
    pair: unavailable,
    removeBond: unavailable,
    connect: unavailable,
  }
}

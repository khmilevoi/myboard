import type { ConnectionParams } from '../ble/transport'
import { uuid16 } from '../ble/transport'
import { DriverNotImplementedError } from '../errors'
import type { HardwareDriver } from './driver'

// Beurer BF 950 (spike 2026-12-17, packages/shared/hardware/bf950-spike.md).
//
// Session the next plan implements in openSession (one ordered conversation per connection):
//   1. enable indications on 2A9D (Weight Measurement), 2A9C (Body Composition), 2A9F (User Control Point);
//   2. write Current Time 2A2B with encodeCurrentTime(now) (the scale clock drifts);
//   3. Consent per user through 2A9F (encodeConsent), answered `20 02 01`;
//   4. the stored readings are then pushed as 2A9D / 2A9C indications; feed makeMeasurementAssembler.
//
// GATT map: Device Information 0x180A, Battery 0x180F, Current Time 0x1805 (2A2B), User Data 0x181C
// (2A85 birth date, 2A8C gender, 2A8E height, 2A99, 2A9A, 2A9F), Weight Scale 0x181D (2A9E, 2A9D),
// Body Composition 0x181B (2A9B, 2A9C), vendor service 0xFFFF (0000-000C: user list, initials, take
// measurement, Beurer I/II/III 0008-000A) and vendor service 0xFAA0 (FAA2 write, FAA1 notify).
//
// Not yet known (SPIKE): Register New User with a board-chosen code, profile write, Delete User,
// the slot limit, and bone mass (not in the SIG profile; candidates are vendor 0008-000A).

/** The kernel default that works unbonded: 30-50 ms interval, 420 ms supervision timeout. */
export const BF950_CONNECTION_PARAMS: ConnectionParams = {
  minInterval: 24,
  maxInterval: 40,
  latency: 0,
  supervisionTimeout: 42,
}

export function makeBeurerBf950Driver(): HardwareDriver {
  return {
    model: 'beurer-bf950',
    recognize: (info) =>
      info.name !== null &&
      /^BF\s?950$/i.test(info.name) &&
      info.serviceUuids.includes(uuid16(0x181d)),
    pairing: 'just-works',
    connectionParams: BF950_CONNECTION_PARAMS,
    // SPIKE: seam for the next plan (real BlueZ wiring).
    openSession: async () => new DriverNotImplementedError({ operation: 'openSession' }),
  }
}

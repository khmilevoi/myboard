import type { HardwareModel } from '@shared/hardware/models'
import type {
  ConsentCode,
  ScaleProfile,
  ScaleUserIndex,
  ScaleUserSummary,
} from '@shared/hardware/spike-assumptions'

import type { BleConnection, ConnectionParams, HardwareInfo } from '../ble/transport'
import type {
  BleOperationError,
  ConsentRejectedError,
  DriverNotImplementedError,
  DriverProtocolError,
  ScaleUserSlotsFullError,
} from '../errors'
import type { DriverMeasurement } from '../server/reading-buffer'

export type ScaleUserAuth = { index: ScaleUserIndex; consentCode: ConsentCode }
export type UserMeasurement = DriverMeasurement & { index: ScaleUserIndex }

export type DriverError =
  | ConsentRejectedError
  | ScaleUserSlotsFullError
  | DriverProtocolError
  | DriverNotImplementedError
  | BleOperationError

export type DriverSession = {
  readBattery(): Promise<number | DriverError> // 0-100 integer
  /** UDS Consent; on success the user's stored readings start arriving for collect(). Attach == consent. */
  consent(auth: ScaleUserAuth): Promise<void | DriverError>
  listUsers(): Promise<ScaleUserSummary[] | DriverError>
  createUser(input: {
    consentCode: ConsentCode
    profile: ScaleProfile
  }): Promise<ScaleUserIndex | DriverError>
  /** Requires a successful consent(auth) earlier in this session (the driver consents itself if not). */
  updateUser(auth: ScaleUserAuth, profile: ScaleProfile): Promise<void | DriverError>
  /** Every measurement received since openSession, once nothing arrived for quietMs (max maxMs), or the link dropped. Driver does not delete records; dedup is the server's via ref. */
  collect(opts: {
    quietMs: number
    maxMs: number
    signal: AbortSignal
  }): Promise<UserMeasurement[] | DriverError>
}

export type HardwareDriver = {
  model: HardwareModel
  recognize(info: HardwareInfo): boolean
  /** How the model bonds; documentation for the handler/README, the transport decides the actual method. */
  pairing: 'just-works' | 'passkey'
  /** Pinned before every connect when non-null (BF 950: its own preferred parameters break bonded reconnects). */
  connectionParams: ConnectionParams | null
  /** Subscribes to the model's indications and writes the clock (`now`). First call on a fresh connection. */
  openSession(conn: BleConnection, now: Date): Promise<DriverSession | DriverError>
}

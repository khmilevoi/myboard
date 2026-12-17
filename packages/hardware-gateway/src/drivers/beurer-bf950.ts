import type { ScaleUserIndex, ScaleUserSummary } from '@shared/hardware/spike-assumptions'

import type { BleConnection, ConnectionParams, GattRef } from '../ble/transport'
import { uuid16 } from '../ble/transport'
import {
  BleOperationError,
  ConsentRejectedError,
  DriverNotImplementedError,
  DriverProtocolError,
} from '../errors'
import type { DriverSession, HardwareDriver } from './driver'
import {
  decodeUserControlPointResponse,
  encodeConsent,
  encodeCurrentTime,
  makeMeasurementAssembler,
} from './sig-scale-codec'

// Beurer BF 950 (spike 2026-12-17, packages/shared/hardware/bf950-spike.md on chore/bf950-spike).
//
// One ordered conversation per connection, proven on the real scale:
//   1. enable indications on 2A9D (Weight Measurement), 2A9C (Body Composition), 2A9F (User Control
//      Point);
//   2. write Current Time 2A2B (the scale clock drifts);
//   3. Consent per user through 2A9F (`02 idx codeLE16`), answered `20 02 01`;
//   4. the readings stored since the last sync are then pushed as 2A9D / 2A9C indications.
//
// The user list is the vendor characteristic 0xFFFF/0001: write `00`, then one notification per
// user, `00 idx i1 i2 i3 yearLE16 month day heightCm sex activity`, ended by `01` (`02`: no users).
// It needs an encrypted link but no Consent. Only the slot index and the initials leave the driver;
// the birth date, height and sex in the same frame are never decoded.
//
// Not proven on the hardware, so not implemented: Register New User with a board-chosen code
// (createUser), profile writes (updateUser), Delete User, the slot limit, and bone mass.

/** The kernel default that works unbonded: 30-50 ms interval, 420 ms supervision timeout. */
export const BF950_CONNECTION_PARAMS: ConnectionParams = {
  minInterval: 24,
  maxInterval: 40,
  latency: 0,
  supervisionTimeout: 42,
}

const ref = (service: number, characteristic: number): GattRef => ({
  service: uuid16(service),
  characteristic: uuid16(characteristic),
})
export const BF950_GATT = {
  battery: ref(0x180f, 0x2a19),
  currentTime: ref(0x1805, 0x2a2b),
  weight: ref(0x181d, 0x2a9d),
  bodyComposition: ref(0x181b, 0x2a9c),
  userControlPoint: ref(0x181c, 0x2a9f),
  userList: ref(0xffff, 0x0001),
} as const

export const CONSENT_RESPONSE_MS = 10_000
export const USER_LIST_MS = 5_000

const UCP_CONSENT = 0x02
const UCP_SUCCESS = 0x01
const UCP_USER_NOT_AUTHORIZED = 0x05

const USER_LIST_ENTRY = 0x00
const USER_LIST_END = 0x01
const USER_LIST_EMPTY = 0x02
const INITIALS_FROM = 2
const INITIALS_TO = 5

/** The `i1 i2 i3` bytes as printable ASCII without padding; undefined when nothing is left. */
function decodeInitials(frame: Uint8Array): string | undefined {
  const bytes = frame.subarray(INITIALS_FROM, INITIALS_TO)
  let text = ''
  for (const byte of bytes) {
    if (byte === 0x00) break
    if (byte < 0x20 || byte > 0x7e) return undefined
    text += String.fromCharCode(byte)
  }
  const trimmed = text.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

/** Parses the vendor user-list notifications collected so far; null until the list ended. */
export function decodeUserList(frames: Uint8Array[]): ScaleUserSummary[] | null {
  const users: ScaleUserSummary[] = []
  for (const frame of frames) {
    const status = frame[0]
    if (status === USER_LIST_END || status === USER_LIST_EMPTY) {
      return users.sort((a, b) => a.index - b.index)
    }
    const index = frame[1]
    if (status === USER_LIST_ENTRY && index !== undefined && index >= 1 && index <= 8) {
      const initials = decodeInitials(frame)
      users.push(
        initials === undefined
          ? { index: index as ScaleUserIndex }
          : { index: index as ScaleUserIndex, initials },
      )
    }
  }
  return null
}

/** Resolves on the first of: `wake()` returning true, the timeout, the link dropping, the abort. */
function waitUntil(
  conn: BleConnection,
  opts: { ms: number; signal?: AbortSignal },
  register: (check: () => void) => () => void,
  done: () => boolean,
): Promise<'done' | 'timeout' | 'dropped' | 'aborted'> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (outcome: 'done' | 'timeout' | 'dropped' | 'aborted') => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      unregister()
      opts.signal?.removeEventListener('abort', onAbort)
      resolve(outcome)
    }
    const onAbort = () => finish('aborted')
    const timer = setTimeout(() => finish('timeout'), opts.ms)
    const unregister = register(() => {
      if (done()) finish('done')
    })
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    void conn.disconnected.then(() => finish('dropped'))
    if (opts.signal?.aborted) finish('aborted')
    else if (done()) finish('done')
  })
}

async function openBf950Session(
  conn: BleConnection,
  now: Date,
): Promise<DriverSession | BleOperationError> {
  const assembler = makeMeasurementAssembler()
  let lastActivity = Date.now()
  const waiters = new Set<() => void>()
  const wakeAll = () => {
    for (const wake of waiters) wake()
  }
  const register = (check: () => void) => {
    waiters.add(check)
    return () => waiters.delete(check)
  }

  const ucpResponses: Uint8Array[] = []
  const userListFrames: Uint8Array[] = []
  let userListSubscribed = false

  // A malformed indication is dropped; the pair logic in the assembler keeps the rest consistent.
  const subscriptions: Array<[GattRef, (value: Uint8Array) => void]> = [
    [
      BF950_GATT.weight,
      (v) => {
        assembler.weight(v)
        lastActivity = Date.now()
        wakeAll()
      },
    ],
    [
      BF950_GATT.bodyComposition,
      (v) => {
        assembler.bodyComposition(v)
        lastActivity = Date.now()
        wakeAll()
      },
    ],
    [
      BF950_GATT.userControlPoint,
      (v) => {
        ucpResponses.push(v)
        wakeAll()
      },
    ],
  ]
  for (const [gatt, onValue] of subscriptions) {
    const sub = await conn.subscribe(gatt, onValue)
    if (sub instanceof Error) return sub
  }
  const clock = await conn.write(BF950_GATT.currentTime, encodeCurrentTime(now), {
    withResponse: true,
  })
  if (clock instanceof Error) return clock

  const linkLost = (what: string) => new BleOperationError({ operation: `${what}: link lost` })

  return {
    async readBattery() {
      const value = await conn.read(BF950_GATT.battery)
      if (value instanceof Error) return value
      if (value.length < 1) return new DriverProtocolError({ reason: 'empty battery level' })
      return Math.min(100, Math.max(0, value[0]!))
    },

    async consent(auth) {
      ucpResponses.length = 0
      const written = await conn.write(
        BF950_GATT.userControlPoint,
        encodeConsent(auth.index, auth.consentCode),
        { withResponse: true },
      )
      if (written instanceof Error) return written
      let response: ReturnType<typeof decodeUserControlPointResponse> | null = null
      const outcome = await waitUntil(conn, { ms: CONSENT_RESPONSE_MS }, register, () => {
        for (const frame of ucpResponses) {
          const decoded = decodeUserControlPointResponse(frame)
          if (!(decoded instanceof Error) && decoded.opcode === UCP_CONSENT) {
            response = decoded
            return true
          }
        }
        return false
      })
      if (outcome === 'dropped') return linkLost('consent')
      const r = response as ReturnType<typeof decodeUserControlPointResponse> | null
      if (outcome !== 'done' || r === null || r instanceof Error) {
        return new DriverProtocolError({ reason: 'no consent response from the scale' })
      }
      if (r.result === UCP_USER_NOT_AUTHORIZED) return new ConsentRejectedError()
      if (r.result !== UCP_SUCCESS) {
        return new DriverProtocolError({ reason: `consent answered with result ${r.result}` })
      }
      // The stored readings follow the Consent; collect() measures its quiet time from here.
      lastActivity = Date.now()
    },

    async listUsers() {
      if (!userListSubscribed) {
        const sub = await conn.subscribe(BF950_GATT.userList, (v) => {
          userListFrames.push(v)
          wakeAll()
        })
        if (sub instanceof Error) return sub
        userListSubscribed = true
      }
      userListFrames.length = 0
      const written = await conn.write(BF950_GATT.userList, Uint8Array.of(0x00), {
        withResponse: true,
      })
      if (written instanceof Error) return written
      const outcome = await waitUntil(
        conn,
        { ms: USER_LIST_MS },
        register,
        () => decodeUserList(userListFrames) !== null,
      )
      if (outcome === 'dropped') return linkLost('user list')
      const users = decodeUserList(userListFrames)
      if (users === null) return new DriverProtocolError({ reason: 'user list did not end' })
      return users
    },

    async createUser() {
      return new DriverNotImplementedError({
        operation: 'createUser (Register New User is unproven on the BF 950)',
      })
    },

    async updateUser() {
      return new DriverNotImplementedError({
        operation: 'updateUser (profile writes are unproven on the BF 950)',
      })
    },

    async collect({ quietMs, maxMs, signal }) {
      const deadline = Date.now() + maxMs
      for (;;) {
        const quietLeft = lastActivity + quietMs - Date.now()
        const maxLeft = deadline - Date.now()
        if (quietLeft <= 0 || maxLeft <= 0) break
        const outcome = await waitUntil(
          conn,
          { ms: Math.min(quietLeft, maxLeft), signal },
          register,
          () => false,
        )
        if (outcome === 'dropped' || outcome === 'aborted') break
      }
      return assembler.flush()
    },
  }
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
    openSession: openBf950Session,
  }
}

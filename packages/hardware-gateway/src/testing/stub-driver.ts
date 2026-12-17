import type { HardwareModel } from '@shared/hardware/models'
import {
  SCALE_USER_SLOTS,
  type ConsentCode,
  type ScaleProfile,
  type ScaleUserIndex,
} from '@shared/hardware/spike-assumptions'

import type { ConnectionParams, HardwareInfo } from '../ble/transport'
import type { DriverError, DriverSession, HardwareDriver, UserMeasurement } from '../drivers/driver'
import { ConsentRejectedError, ScaleUserSlotsFullError } from '../errors'
import type { DriverMeasurement } from '../server/reading-buffer'

type StubUser = { index: ScaleUserIndex; consentCode: ConsentCode; profile?: ScaleProfile }
type ScaleState = {
  users: StubUser[]
  measurements: Map<ScaleUserIndex, DriverMeasurement[]>
  battery: number
}
export type StubOp = 'openSession' | keyof DriverSession
export type StubCall = { op: StubOp; address: string; args: unknown }

export type StubDriver = HardwareDriver & {
  setUsers(address: string, users: StubUser[]): void
  setMeasurements(address: string, index: ScaleUserIndex, m: DriverMeasurement[]): void
  setBattery(address: string, percent: number): void
  failNext(op: StubOp, error: DriverError): void
  calls: StubCall[]
}

export function makeStubDriver(
  opts: {
    model?: HardwareModel
    recognize?: (info: HardwareInfo) => boolean
    pairing?: 'just-works' | 'passkey'
    connectionParams?: ConnectionParams | null
  } = {},
): StubDriver {
  const scales = new Map<string, ScaleState>()
  const failures = new Map<StubOp, DriverError[]>()
  const calls: StubCall[] = []

  const scale = (address: string): ScaleState => {
    const existing = scales.get(address)
    if (existing) return existing
    const fresh: ScaleState = { users: [], measurements: new Map(), battery: 100 }
    scales.set(address, fresh)
    return fresh
  }
  const nextFailure = (op: StubOp): DriverError | null => failures.get(op)?.shift() ?? null

  return {
    model: opts.model ?? 'beurer-bf950',
    recognize: opts.recognize ?? (() => false),
    pairing: opts.pairing ?? 'just-works',
    connectionParams: opts.connectionParams ?? null,
    calls,
    setUsers: (address, users) => {
      scale(address).users = users.map((u) => ({ ...u }))
    },
    setMeasurements: (address, index, m) => {
      scale(address).measurements.set(index, [...m])
    },
    setBattery: (address, percent) => {
      scale(address).battery = percent
    },
    failNext: (op, error) => {
      failures.set(op, [...(failures.get(op) ?? []), error])
    },
    async openSession(conn) {
      calls.push({ op: 'openSession', address: conn.address, args: null })
      const failure = nextFailure('openSession')
      if (failure) return failure
      const state = scale(conn.address)
      const consented = new Set<ScaleUserIndex>()

      const record = (op: keyof DriverSession, args: unknown) => {
        calls.push({ op, address: conn.address, args })
        return nextFailure(op)
      }
      const consentOf = (index: ScaleUserIndex, code: ConsentCode): void | DriverError => {
        const user = state.users.find((u) => u.index === index)
        if (!user || user.consentCode !== code) return new ConsentRejectedError()
        consented.add(index)
      }

      const session: DriverSession = {
        async readBattery() {
          return record('readBattery', null) ?? state.battery
        },
        async consent(auth) {
          const failure = record('consent', { index: auth.index })
          if (failure) return failure
          return consentOf(auth.index, auth.consentCode)
        },
        async listUsers() {
          return record('listUsers', null) ?? state.users.map((u) => ({ index: u.index }))
        },
        async createUser(input) {
          const failure = record('createUser', { profile: input.profile })
          if (failure) return failure
          const taken = new Set(state.users.map((u) => u.index))
          for (let i = 1; i <= SCALE_USER_SLOTS; i++) {
            if (taken.has(i as ScaleUserIndex)) continue
            const index = i as ScaleUserIndex
            state.users.push({ index, consentCode: input.consentCode, profile: input.profile })
            consented.add(index)
            return index
          }
          return new ScaleUserSlotsFullError()
        },
        async updateUser(auth, profile) {
          const failure = record('updateUser', { index: auth.index, profile })
          if (failure) return failure
          if (!consented.has(auth.index)) {
            const consent = consentOf(auth.index, auth.consentCode)
            if (consent instanceof Error) return consent
          }
          const user = state.users.find((u) => u.index === auth.index)
          if (user) user.profile = profile
        },
        async collect() {
          const failure = record('collect', null)
          if (failure) return failure
          const out: UserMeasurement[] = []
          for (const index of consented) {
            for (const m of state.measurements.get(index) ?? []) out.push({ ...m, index })
            state.measurements.delete(index)
          }
          return out
        },
      }
      return session
    },
  }
}

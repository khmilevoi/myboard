import type { GatewayCommand, GatewayEvent } from '@shared/hardware/gateway-protocol'
import type { BleAddress } from '@shared/hardware/models'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { makePinBroker } from '../ble/pairing-agent'
import { makeFakeTransport } from '../testing/fake-transport'
import { makeRecordingLogger } from '../testing/recording-logger'
import { makeStubDriver } from '../testing/stub-driver'
import { makeCommandHandler } from './command-handler'
import { makeBleQueue, makeHardwareState } from './hardware-state'
import type { SessionDone } from './reading-loop'

const address = 'AA:BB:CC:DD:EE:01' as BleAddress
const other = 'AA:BB:CC:DD:EE:02' as BleAddress
const profile = { heightCm: 170, birthDate: '1990-06-15', sex: 'female' as const }
const info = (a: BleAddress, name: string) => ({
  address: a,
  name,
  serviceUuids: [],
  manufacturerData: {},
})

afterEach(() => vi.useRealTimers())

const settle = () => vi.advanceTimersByTimeAsync(10)

function setup(
  opts: { pairing?: 'just-works' | 'passkey'; bonded?: boolean; pinWaitMs?: number } = {},
) {
  vi.useFakeTimers()
  const transport = makeFakeTransport()
  transport.addHardware(info(address, 'BF950'), {
    bonded: opts.bonded ?? true,
    pairing: opts.pairing === 'passkey' ? { kind: 'passkey', passkey: '123456' } : undefined,
  })
  transport.addHardware(info(other, 'Other'))
  const driver = makeStubDriver({
    pairing: opts.pairing ?? 'just-works',
    recognize: (i) => i.name === 'BF950',
  })
  const registry = {
    recognize: (i: { name: string | null }) =>
      i.name === 'BF950' ? ('beurer-bf950' as const) : null,
    get: (m: string) => (m === 'beurer-bf950' ? driver : null),
  }
  const events: GatewayEvent[] = []
  const emit = (e: GatewayEvent) => void events.push(e)
  const broker = makePinBroker({
    pinWaitMs: opts.pinWaitMs,
    onPinRequired: (pairingId) =>
      emit({ type: 'pairing.progress', pairingId, stage: 'pin_required' }),
  })
  const state = makeHardwareState()
  const requested: string[] = []
  const sessionDone: SessionDone[] = []
  const log = makeRecordingLogger()
  const handler = makeCommandHandler({
    transport,
    registry,
    state,
    broker,
    queue: makeBleQueue(),
    emit,
    log,
    requestSession: (id, onDone) => {
      requested.push(id)
      if (onDone) sessionDone.push(onDone)
    },
  })
  const send = (c: GatewayCommand) => handler.handle(c)
  return { transport, driver, events, state, requested, sessionDone, log, handler, send }
}

const syncCmd = (consentCode = '1234'): GatewayCommand => ({
  id: 'sync',
  type: 'bindings.sync',
  hardware: [{ hardwareId: 'h1', address, model: 'beurer-bf950' }],
  bindings: [{ hardwareId: 'h1', address, model: 'beurer-bf950', index: 1, consentCode }],
})
const stages = (events: GatewayEvent[]) =>
  events.flatMap((e) => (e.type === 'pairing.progress' ? [e.stage] : []))
const pairCmd: GatewayCommand = {
  id: 'c1',
  type: 'pair',
  pairingId: 'p1',
  address,
  model: 'beurer-bf950',
}

describe('scan', () => {
  it('starts discovery, reports each recognized address once per window, then stops and finishes', async () => {
    const { transport, events, send } = setup()
    send({ id: 's', type: 'scan.start', durationMs: 30_000 })
    await settle()
    expect(transport.discoveryActive).toBe(true)
    transport.advertise(address, -50)
    transport.advertise(address, -40)
    transport.advertise(other)
    expect(events).toEqual([
      { type: 'scan.result', address, name: 'BF950', rssi: -50, model: 'beurer-bf950' },
    ])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(transport.discoveryActive).toBe(false)
    expect(events.at(-1)).toEqual({ type: 'scan.finished' })
    transport.advertise(address)
    expect(events).toHaveLength(2)
  })

  it('scan.stop finishes early', async () => {
    const { transport, events, send } = setup()
    send({ id: 's', type: 'scan.start', durationMs: 30_000 })
    await settle()
    send({ id: 's2', type: 'scan.stop' })
    await settle()
    expect(transport.discoveryActive).toBe(false)
    expect(events).toEqual([{ type: 'scan.finished' }])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(events).toHaveLength(1)
  })

  it('a new scan.start restarts the window and reports again', async () => {
    const { transport, events, send } = setup()
    send({ id: 's', type: 'scan.start', durationMs: 30_000 })
    await settle()
    transport.advertise(address)
    await vi.advanceTimersByTimeAsync(20_000)
    send({ id: 's2', type: 'scan.start', durationMs: 30_000 })
    await settle()
    transport.advertise(address)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(events.filter((e) => e.type === 'scan.finished')).toHaveLength(0)
    expect(events.filter((e) => e.type === 'scan.result')).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(events.filter((e) => e.type === 'scan.finished')).toHaveLength(1)
  })

  it('a close queued by the old window cannot end a restarted one', async () => {
    const { transport, events, send } = setup()
    send({ id: 's', type: 'scan.start', durationMs: 30_000 })
    await settle()
    await vi.advanceTimersByTimeAsync(29_980)
    // The restart is queued but has not run when the old window's timer fires (sync advance).
    send({ id: 's2', type: 'scan.start', durationMs: 30_000 })
    vi.advanceTimersByTime(40)
    await vi.advanceTimersByTimeAsync(20)
    expect(transport.discoveryActive).toBe(true)
    expect(events.filter((e) => e.type === 'scan.finished')).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(events.filter((e) => e.type === 'scan.finished')).toHaveLength(1)
  })
})

describe('stop', () => {
  it('ignores commands after stop and logs it', async () => {
    const { transport, events, send, handler, log } = setup()
    await handler.stop()
    const before = log.lines.length
    send({ id: 's', type: 'scan.start', durationMs: 30_000 })
    await settle()
    expect(transport.discoveryActive).toBe(false)
    expect(events).toEqual([])
    expect(log.lines.length).toBeGreaterThan(before)
  })
})

describe('pair', () => {
  it('a just-works scale emits bonded without pin_required', async () => {
    const { events, send, transport } = setup({ bonded: false })
    send(pairCmd)
    await settle()
    expect(stages(events)).toEqual(['bonded'])
    expect(transport.bonded()).toEqual([address])
  })

  it('passkey model: pin_required, then bonded after the right pin', async () => {
    const { events, send } = setup({ pairing: 'passkey', bonded: false })
    send(pairCmd)
    await settle()
    expect(stages(events)).toEqual(['pin_required'])
    send({ id: 'c2', type: 'pairing.pin', pairingId: 'p1', pin: '123456' })
    await settle()
    expect(stages(events)).toEqual(['pin_required', 'bonded'])
  })

  it('wrong pin gives pin_rejected and a second pin bonds', async () => {
    const { events, send } = setup({ pairing: 'passkey', bonded: false })
    send(pairCmd)
    await settle()
    send({ id: 'c2', type: 'pairing.pin', pairingId: 'p1', pin: '000000' })
    await settle()
    send({ id: 'c3', type: 'pairing.pin', pairingId: 'p1', pin: '123456' })
    await settle()
    expect(stages(events)).toEqual(['pin_required', 'pin_rejected', 'pin_required', 'bonded'])
  })

  it('three wrong pins end in failed', async () => {
    const { events, send } = setup({ pairing: 'passkey', bonded: false })
    send(pairCmd)
    for (let i = 0; i < 3; i++) {
      await settle()
      send({ id: `w${i}`, type: 'pairing.pin', pairingId: 'p1', pin: '000000' })
    }
    await settle()
    expect(stages(events).at(-1)).toBe('failed')
    expect(stages(events)).not.toContain('bonded')
    expect(events.at(-1)).toMatchObject({ stage: 'failed', reason: 'pin_rejected' })
  })

  it('no pin in 120s ends in failed with reason pairing_timeout', async () => {
    const { events, send } = setup({ pairing: 'passkey', bonded: false })
    send(pairCmd)
    await settle()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(events.at(-1)).toEqual({
      type: 'pairing.progress',
      pairingId: 'p1',
      stage: 'failed',
      reason: 'pairing_timeout',
    })
  })
})

describe('pairing cap', () => {
  it('the 180s cap ends pairing as pairing_timeout even when the PIN wait is longer', async () => {
    const { events, send } = setup({ pairing: 'passkey', bonded: false, pinWaitMs: 300_000 })
    send(pairCmd)
    await settle()
    await vi.advanceTimersByTimeAsync(179_000)
    expect(events.at(-1)).toMatchObject({ stage: 'pin_required' })
    await vi.advanceTimersByTimeAsync(1_500)
    expect(events.at(-1)).toEqual({
      type: 'pairing.progress',
      pairingId: 'p1',
      stage: 'failed',
      reason: 'pairing_timeout',
    })
  })
})

describe('scale users', () => {
  it('create emits scaleUser.created with the slot and a scaleUsers list', async () => {
    const { events, send } = setup()
    send(syncCmd())
    send({
      id: 'c',
      type: 'scaleUser.create',
      hardwareId: 'h1',
      address,
      consentCode: '1234',
      profile,
    })
    await settle()
    expect(events).toEqual([
      { type: 'scaleUser.created', commandId: 'c', index: 1 },
      { type: 'scaleUsers', hardwareId: 'h1', users: [{ index: 1 }] },
    ])
  })

  it('create on a scale that never becomes reachable fails with scale_unreachable after 60s', async () => {
    const { events, send, transport } = setup()
    transport.setReachable(address, false)
    send(syncCmd())
    send({
      id: 'c',
      type: 'scaleUser.create',
      hardwareId: 'h1',
      address,
      consentCode: '1234',
      profile,
    })
    await vi.advanceTimersByTimeAsync(59_000)
    expect(events).toEqual([])
    await vi.advanceTimersByTimeAsync(2_000)
    expect(events).toEqual([
      { type: 'command.failed', commandId: 'c', reason: 'scale_unreachable' },
    ])
  })

  it('attach with a wrong consent code emits command.failed consent_rejected', async () => {
    const { events, send, driver } = setup()
    driver.setUsers(address, [{ index: 1, consentCode: '1111' }])
    send({
      id: 'a',
      type: 'scaleUser.attach',
      hardwareId: 'h1',
      address,
      index: 1,
      consentCode: '9999',
    })
    await settle()
    expect(events).toEqual([{ type: 'command.failed', commandId: 'a', reason: 'consent_rejected' }])
  })

  it('attach with the right code emits scaleUser.attached', async () => {
    const { events, send, driver } = setup()
    driver.setUsers(address, [{ index: 1, consentCode: '1111' }])
    send({
      id: 'a',
      type: 'scaleUser.attach',
      hardwareId: 'h1',
      address,
      index: 1,
      consentCode: '1111',
    })
    await settle()
    expect(events).toEqual([{ type: 'scaleUser.attached', commandId: 'a' }])
  })

  it('update queues and requests a session without connecting itself', async () => {
    const { send, state, requested, transport } = setup()
    send({
      id: 'u',
      type: 'scaleUser.update',
      hardwareId: 'h1',
      address,
      index: 1,
      consentCode: '1234',
      profile,
      revision: 3,
    })
    await settle()
    expect(state.takeUpdates('h1').map((u) => u.revision)).toEqual([3])
    expect(requested).toEqual(['h1'])
    expect(transport.connections).toBe(0)
  })

  it('bindings.sync requests a session for newly bound hardware', async () => {
    const { send, requested } = setup()
    send(syncCmd())
    send(syncCmd())
    expect(requested).toEqual(['h1'])
  })

  it('bindings.sync requests a session for newly attached hardware without bindings', async () => {
    const { send, requested } = setup()
    const attachOnly: GatewayCommand = {
      id: 'sync',
      type: 'bindings.sync',
      hardware: [{ hardwareId: 'h1', address, model: 'beurer-bf950' }],
      bindings: [],
    }
    send(attachOnly)
    send(attachOnly)
    expect(requested).toEqual(['h1'])
  })

  it('session.request runs a session and answers session.finished with its readings', async () => {
    const { send, requested, sessionDone, events } = setup()
    send(syncCmd())
    requested.length = 0
    send({ id: 'r1', type: 'session.request', hardwareId: 'h1' })
    expect(requested).toEqual(['h1'])
    sessionDone[0]?.({ ok: true, readingIndexes: [1, 1] })
    expect(events.at(-1)).toEqual({
      type: 'session.finished',
      commandId: 'r1',
      hardwareId: 'h1',
      ok: true,
      readingIndexes: [1, 1],
    })
    send({ id: 'r2', type: 'session.request', hardwareId: 'h1' })
    sessionDone[1]?.({ ok: false, reason: 'scale_unreachable' })
    expect(events.at(-1)).toEqual({
      type: 'session.finished',
      commandId: 'r2',
      hardwareId: 'h1',
      ok: false,
      reason: 'scale_unreachable',
      readingIndexes: [],
    })
  })

  it('session.request for hardware the gateway does not know fails at once', async () => {
    const { send, requested, events } = setup()
    send({ id: 'r1', type: 'session.request', hardwareId: 'nope' })
    expect(requested).toEqual([])
    expect(events).toEqual([
      {
        type: 'session.finished',
        commandId: 'r1',
        hardwareId: 'nope',
        ok: false,
        reason: 'unknown_hardware',
        readingIndexes: [],
      },
    ])
  })

  it('unpair removes the bond', async () => {
    const { send, transport, events } = setup()
    send({ id: 'x', type: 'unpair', hardwareId: 'h1', address })
    await settle()
    expect(transport.bonded()).toEqual([])
    expect(events).toEqual([])
  })

  it('create for unknown hardware fails with unknown_hardware', async () => {
    const { send, events } = setup()
    send({
      id: 'c',
      type: 'scaleUser.create',
      hardwareId: 'nope',
      address: 'AA:BB:CC:DD:EE:99' as BleAddress,
      consentCode: '1234',
      profile,
    })
    await settle()
    expect(events).toEqual([{ type: 'command.failed', commandId: 'c', reason: 'unknown_hardware' }])
  })

  it('never puts a consent code in a log line', async () => {
    const { send, log, driver } = setup()
    driver.setUsers(address, [{ index: 1, consentCode: '1111' }])
    send(syncCmd('4321'))
    send({
      id: 'a',
      type: 'scaleUser.attach',
      hardwareId: 'h1',
      address,
      index: 1,
      consentCode: '4321',
    })
    send({
      id: 'c',
      type: 'scaleUser.create',
      hardwareId: 'nope',
      address: 'AA:BB:CC:DD:EE:99' as BleAddress,
      consentCode: '4321',
      profile,
    })
    await settle()
    expect(log.lines.length).toBeGreaterThan(0)
    expect(JSON.stringify(log.lines)).not.toContain('4321')
  })
})

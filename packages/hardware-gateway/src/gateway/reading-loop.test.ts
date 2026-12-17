import type { GatewayEvent, GatewayReading } from '@shared/hardware/gateway-protocol'
import type { BleAddress } from '@shared/hardware/models'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { makePinBroker } from '../ble/pairing-agent'
import { makeDriverRegistry } from '../drivers/registry'
import { ConsentRejectedError, DriverProtocolError } from '../errors'
import type { ReadingBuffer } from '../server/reading-buffer'
import { makeFakeTransport } from '../testing/fake-transport'
import { makeRecordingLogger } from '../testing/recording-logger'
import { makeStubDriver } from '../testing/stub-driver'
import { makeBleQueue, makeHardwareState } from './hardware-state'
import { makeReadingLoop } from './reading-loop'

const INTERVAL = 60_000
const address = 'AA:BB:CC:DD:EE:01' as BleAddress
const info = { address, name: 'BF950', serviceUuids: [], manufacturerData: {} }
const hw = { hardwareId: 'h1', address, model: 'beurer-bf950' as const }
const profile = { heightCm: 170, birthDate: '1990-06-15', sex: 'female' as const }

afterEach(() => vi.useRealTimers())

function setup(
  opts: {
    bindings?: number[]
    hardware?: boolean
    slow?: { readBattery?: number; collect?: number }
  } = {},
) {
  vi.useFakeTimers()
  const transport = makeFakeTransport()
  transport.addHardware(info, { bonded: true })
  const driver = makeStubDriver()
  driver.setUsers(
    address,
    [1, 2, 3].map((i) => ({ index: i as 1, consentCode: `code${i}` })),
  )
  const state = makeHardwareState()
  const bindings = (opts.bindings ?? [1]).map((i) => ({
    ...hw,
    index: i as 1,
    consentCode: `code${i}`,
  }))
  state.applySync({
    id: 's',
    type: 'bindings.sync',
    hardware: opts.hardware === false ? [] : [hw],
    bindings,
  })
  const events: GatewayEvent[] = []
  const added: GatewayReading[][] = []
  const log = makeRecordingLogger()
  const order: string[] = []
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  // Same stub, with chosen session steps taking time (the fake timers drive the wait).
  const slowDriver: typeof driver = {
    ...driver,
    openSession: async (...args) => {
      const session = await driver.openSession(...args)
      if (session instanceof Error) return session
      return {
        ...session,
        readBattery: async () => {
          if (opts.slow?.readBattery) await sleep(opts.slow.readBattery)
          return session.readBattery()
        },
        collect: async (o) => {
          if (opts.slow?.collect) await sleep(opts.slow.collect)
          return session.collect(o)
        },
      }
    },
  }
  const buffer: ReadingBuffer = {
    add: async (r) => {
      order.push('add')
      added.push(r)
    },
    pending: () => added.flat(),
    ack: async () => undefined,
    quarantine: async () => undefined,
    size: () => added.flat().length,
  }
  const kick = vi.fn(() => order.push('kick'))
  const broker = makePinBroker({ onPinRequired: () => undefined })
  const loop = makeReadingLoop({
    transport,
    registry: makeDriverRegistry([slowDriver]),
    state,
    queue: makeBleQueue(),
    agent: broker.agent,
    buffer,
    uploader: { kick },
    emit: (e) => events.push(e),
    log,
    sessionIntervalMs: INTERVAL,
    now: () => new Date(0),
  })
  const sessions = () => driver.calls.filter((c) => c.op === 'openSession').length
  return { transport, driver, state, loop, events, added, log, order, kick, sessions }
}

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
// A session waits COLLECT quiet time only in a real driver; the stub returns at once.

describe('makeReadingLoop', () => {
  it("a bound scale's session yields battery, scaleUsers and buffered readings", async () => {
    const t = setup()
    t.driver.setBattery(address, 64)
    t.driver.setMeasurements(address, 1, [{ takenAt: 1000, metrics: { weight: 70 } }])
    t.loop.start()
    await settle()
    expect(t.events).toContainEqual({ type: 'battery', hardwareId: 'h1', percent: 64 })
    expect(t.events).toContainEqual({
      type: 'scaleUsers',
      hardwareId: 'h1',
      users: [{ index: 1 }, { index: 2 }, { index: 3 }],
    })
    expect(t.added).toHaveLength(1)
    expect(t.added[0]).toMatchObject([
      { hardwareId: 'h1', scaleUserIndex: 1, takenAt: 1000, metrics: { weight: { value: 70 } } },
    ])
    expect(t.kick).toHaveBeenCalledTimes(1)
    await t.loop.stop()
  })

  it('readings are in the buffer before the uploader is kicked', async () => {
    const t = setup({ bindings: [1, 2] })
    t.driver.setMeasurements(address, 1, [{ takenAt: 1, metrics: { weight: 70 } }])
    t.driver.setMeasurements(address, 2, [{ takenAt: 2, metrics: { weight: 80 } }])
    t.loop.start()
    await settle()
    expect(t.order).toEqual(['add', 'kick'])
    expect(t.added[0]).toHaveLength(2)
    await t.loop.stop()
  })

  it('runs the next session sessionIntervalMs after the previous one ended', async () => {
    const t = setup()
    t.loop.start()
    await settle()
    expect(t.sessions()).toBe(1)
    await settle(INTERVAL - 1)
    expect(t.sessions()).toBe(1)
    await settle(1)
    expect(t.sessions()).toBe(2)
    await settle(INTERVAL)
    expect(t.sessions()).toBe(3)
    await t.loop.stop()
  })

  it('counts the interval from the end of a slow session, not its start', async () => {
    const t = setup({ slow: { collect: 20_000 } })
    t.loop.start()
    await settle(20_000)
    expect(t.sessions()).toBe(1)
    await settle(INTERVAL - 1)
    expect(t.sessions()).toBe(1) // start + INTERVAL has passed; the old timing would have fired
    await settle(1)
    expect(t.sessions()).toBe(2)
    const stopping = t.loop.stop()
    await settle(20_000)
    await stopping
  })

  it('an unbound scale gets one session that lists its users and nothing else', async () => {
    const t = setup({ bindings: [] })
    t.loop.start()
    await settle()
    expect(t.sessions()).toBe(1)
    expect(t.events).toContainEqual({
      type: 'scaleUsers',
      hardwareId: 'h1',
      users: [{ index: 1 }, { index: 2 }, { index: 3 }],
    })
    const ops = t.driver.calls.map((c) => c.op)
    expect(ops).not.toContain('consent')
    expect(ops).not.toContain('collect')
    t.loop.requestSession('h1')
    await settle(INTERVAL * 3)
    expect(t.sessions()).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
    await t.loop.stop()
  })

  it('an unbound scale whose user list fails is retried at the next interval', async () => {
    const t = setup({ bindings: [] })
    t.driver.failNext('listUsers', new DriverProtocolError({ reason: 'garbled' }))
    t.loop.start()
    await settle()
    expect(t.sessions()).toBe(1)
    expect(t.events.some((e) => e.type === 'scaleUsers')).toBe(false)
    await settle(INTERVAL)
    expect(t.sessions()).toBe(2)
    expect(t.events.some((e) => e.type === 'scaleUsers')).toBe(true)
    await settle(INTERVAL * 3)
    expect(t.sessions()).toBe(2)
    await t.loop.stop()
  })

  it('hardware not attached to this gateway gets no session', async () => {
    const t = setup({ bindings: [], hardware: false })
    t.loop.start()
    t.loop.requestSession('h1')
    await settle(INTERVAL * 3)
    expect(t.sessions()).toBe(0)
    expect(t.transport.connections).toBe(0)
    await t.loop.stop()
  })

  it('requestSession runs a session at once and coalesces repeated requests', async () => {
    const t = setup()
    t.loop.requestSession('h1')
    t.loop.requestSession('h1')
    t.loop.requestSession('h1')
    await settle()
    expect(t.sessions()).toBe(2) // the running one plus exactly one follow-up
    await settle(INTERVAL - 1)
    expect(t.sessions()).toBe(2)
    await settle(1)
    expect(t.sessions()).toBe(3)
    await t.loop.stop()
  })

  it("requestSession's onDone hears the session's buffered reading indexes", async () => {
    const t = setup({ bindings: [1] })
    t.driver.setMeasurements(address, 1, [{ takenAt: 1000, metrics: { weight: 70 } }])
    t.driver.setMeasurements(address, 2, [{ takenAt: 1000, metrics: { weight: 60 } }])
    const done = vi.fn()
    t.loop.requestSession('h1', done)
    await settle()
    // Index 2 is not bound, so its reading is neither buffered nor reported.
    expect(done).toHaveBeenCalledExactlyOnceWith({ ok: true, readingIndexes: [1] })
    await t.loop.stop()
  })

  it('a request during a running session is answered by the follow-up session', async () => {
    const t = setup({ slow: { collect: 1_000 } })
    t.loop.requestSession('h1')
    await settle(10)
    const done = vi.fn()
    t.loop.requestSession('h1', done)
    await settle(1_000)
    expect(t.sessions()).toBe(2)
    expect(done).not.toHaveBeenCalled()
    await settle(1_000)
    expect(done).toHaveBeenCalledExactlyOnceWith({ ok: true, readingIndexes: [] })
    await t.loop.stop()
  })

  it("onDone hears scale_unreachable when the scale doesn't answer", async () => {
    const t = setup()
    t.transport.setReachable(address, false)
    const done = vi.fn()
    t.loop.requestSession('h1', done)
    await settle(60_000)
    expect(done).toHaveBeenCalledExactlyOnceWith({ ok: false, reason: 'scale_unreachable' })
    await t.loop.stop()
  })

  it('stop answers requests queued behind a session that never starts', async () => {
    const t = setup({ slow: { collect: 1_000 } })
    t.loop.requestSession('h1')
    await settle(10)
    const done = vi.fn()
    t.loop.requestSession('h1', done)
    const stopped = t.loop.stop()
    await settle(1_000)
    await stopped
    expect(done).toHaveBeenCalledExactlyOnceWith({ ok: false, reason: 'internal_error' })
  })

  it('a queued profile update is applied in the requested session and echoes its revision', async () => {
    const t = setup()
    t.state.queueUpdate({
      id: 'u',
      type: 'scaleUser.update',
      hardwareId: 'h1',
      address,
      index: 1,
      consentCode: 'code1',
      profile,
      revision: 4,
    })
    t.loop.requestSession('h1')
    await settle()
    expect(t.events).toContainEqual({
      type: 'scaleUser.updated',
      hardwareId: 'h1',
      index: 1,
      revision: 4,
    })
    expect(t.driver.calls.filter((c) => c.op === 'updateUser')).toHaveLength(1)
    expect(t.state.hasUpdates('h1')).toBe(false)
    await t.loop.stop()
  })

  it('a pending update for an unbound index is applied with its own consent code', async () => {
    const t = setup({ bindings: [1] })
    t.state.queueUpdate({
      id: 'u',
      type: 'scaleUser.update',
      hardwareId: 'h1',
      address,
      index: 2,
      consentCode: 'code2',
      profile,
      revision: 7,
    })
    t.loop.start()
    await settle()
    expect(t.events).toContainEqual({
      type: 'scaleUser.updated',
      hardwareId: 'h1',
      index: 2,
      revision: 7,
    })
    expect(t.state.hasUpdates('h1')).toBe(false)
    expect(JSON.stringify(t.log.lines)).not.toContain('code2')
    await t.loop.stop()
  })

  it('an unbound update whose consent fails is dropped with a warning', async () => {
    const t = setup({ bindings: [1] })
    t.state.queueUpdate({
      id: 'u',
      type: 'scaleUser.update',
      hardwareId: 'h1',
      address,
      index: 2,
      consentCode: 'code2',
      profile,
      revision: 7,
    })
    t.driver.failNext('consent', new ConsentRejectedError()) // binding 1
    t.driver.failNext('consent', new ConsentRejectedError()) // the update's own
    t.loop.start()
    await settle()
    expect(t.events.some((e) => e.type === 'scaleUser.updated')).toBe(false)
    expect(t.state.hasUpdates('h1')).toBe(false)
    expect(t.log.lines.some((l) => l.level === 'warn' && l.msg.includes('dropping'))).toBe(true)
    expect(JSON.stringify(t.log.lines)).not.toContain('code2')
    await t.loop.stop()
  })

  it('a failed update is retried on the following session', async () => {
    const t = setup()
    t.state.queueUpdate({
      id: 'u',
      type: 'scaleUser.update',
      hardwareId: 'h1',
      address,
      index: 1,
      consentCode: 'code1',
      profile,
      revision: 2,
    })
    t.driver.failNext('updateUser', new DriverProtocolError({ reason: 'x' }))
    t.loop.start()
    await settle()
    expect(t.events.some((e) => e.type === 'scaleUser.updated')).toBe(false)
    expect(t.state.hasUpdates('h1')).toBe(true)
    await settle(INTERVAL)
    expect(t.events).toContainEqual({
      type: 'scaleUser.updated',
      hardwareId: 'h1',
      index: 1,
      revision: 2,
    })
    await t.loop.stop()
  })

  it('a consent failure for one binding still reads the others', async () => {
    const t = setup({ bindings: [1, 2] })
    t.driver.setMeasurements(address, 2, [{ takenAt: 5, metrics: { weight: 80 } }])
    t.driver.failNext('consent', new ConsentRejectedError())
    t.loop.start()
    await settle()
    expect(t.added.flat()).toMatchObject([{ scaleUserIndex: 2 }])
    const warn = t.log.lines.find((l) => l.msg.includes('consent'))
    expect(warn?.level).toBe('warn')
    expect(JSON.stringify(t.log.lines)).not.toContain('code1')
    await t.loop.stop()
  })

  it('measurements of unbound users are not buffered', async () => {
    const t = setup({ bindings: [1] })
    t.driver.setMeasurements(address, 1, [{ takenAt: 1, metrics: { weight: 70 } }])
    t.driver.setMeasurements(address, 3, [{ takenAt: 2, metrics: { weight: 90 } }])
    t.loop.start()
    await settle()
    expect(t.added.flat().map((r) => r.scaleUserIndex)).toEqual([1])
    await t.loop.stop()
  })

  it('a reading with only unknown metrics is not buffered', async () => {
    const t = setup()
    t.driver.setMeasurements(address, 1, [{ takenAt: 1, metrics: { 'mystery-metric': 1 } }])
    t.loop.start()
    await settle()
    expect(t.added).toEqual([])
    expect(t.kick).not.toHaveBeenCalled()
    await t.loop.stop()
  })

  it('an unreachable scale is retried at the next interval', async () => {
    const t = setup()
    t.transport.setReachable(address, false)
    t.loop.start()
    await settle(20_000)
    expect(t.sessions()).toBe(0)
    expect(t.log.lines.some((l) => l.level === 'info' && l.msg.includes('unreachable'))).toBe(true)
    expect(t.log.lines.some((l) => l.level !== 'info')).toBe(false)
    t.transport.setReachable(address, true)
    await settle(INTERVAL)
    expect(t.sessions()).toBe(1)
    await t.loop.stop()
  })

  it('stop between session steps makes no further driver calls', async () => {
    const t = setup({ slow: { readBattery: 10_000 } })
    t.loop.start()
    await settle(1_000)
    const stopping = t.loop.stop()
    await settle(10_000)
    await stopping
    const ops = t.driver.calls.map((c) => c.op)
    expect(ops).toContain('readBattery')
    expect(ops).not.toContain('consent')
    expect(ops).not.toContain('listUsers')
    expect(ops).not.toContain('collect')
  })

  it('hardware unattached by a later bindings.sync gets no further session', async () => {
    const t = setup()
    t.loop.start()
    await settle()
    expect(t.sessions()).toBe(1)
    t.state.applySync({ id: 's2', type: 'bindings.sync', hardware: [], bindings: [] })
    await settle(INTERVAL * 3)
    expect(t.sessions()).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
    await t.loop.stop()
  })

  it('stop clears timers', async () => {
    const t = setup()
    t.loop.start()
    await settle()
    await t.loop.stop()
    expect(vi.getTimerCount()).toBe(0)
    await settle(INTERVAL * 2)
    expect(t.sessions()).toBe(1)
  })
})

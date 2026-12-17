import type { BleAddress } from '@shared/hardware/models'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { makePinBroker } from '../ble/pairing-agent'
import { BondRejectedError, DriverProtocolError, ScaleUnreachableError } from '../errors'
import { makeFakeTransport } from '../testing/fake-transport'
import { makeRecordingLogger } from '../testing/recording-logger'
import { makeStubDriver } from '../testing/stub-driver'
import { makeBleQueue } from './hardware-state'
import { runSession } from './session'

const address = 'AA:BB:CC:DD:EE:01' as BleAddress
const info = { address, name: 'BF950', serviceUuids: [], manufacturerData: {} }
const params = { minInterval: 6, maxInterval: 12, latency: 0, supervisionTimeout: 400 }

afterEach(() => vi.useRealTimers())

function setup(opts: { bonded?: boolean } = {}) {
  const transport = makeFakeTransport()
  transport.addHardware(info, { bonded: opts.bonded ?? true })
  const driver = makeStubDriver({ connectionParams: params })
  const broker = makePinBroker({ onPinRequired: () => undefined })
  const deps = {
    transport,
    queue: makeBleQueue(),
    agent: broker.agent,
    log: makeRecordingLogger(),
    now: () => new Date(0),
  }
  return { transport, driver, deps }
}

describe('runSession', () => {
  it('pins connection params before connecting', async () => {
    const { transport, driver, deps } = setup()
    const r = await runSession(deps, { address, driver }, { connectWaitMs: 5000 }, async () => {
      expect(transport.pinned(address)).toEqual(params)
      return 'ok'
    })
    expect(r).toBe('ok')
  })

  it('retries failed connects and succeeds on a later attempt', async () => {
    vi.useFakeTimers()
    const { transport, driver, deps } = setup()
    transport.failNextConnects(address, 2)
    const p = runSession(deps, { address, driver }, { connectWaitMs: 60_000 }, async () => 'ok')
    await vi.advanceTimersByTimeAsync(4_000)
    expect(await p).toBe('ok')
    expect(transport.connections).toBe(1)
  })

  it('gives up with ScaleUnreachableError after connectWaitMs', async () => {
    vi.useFakeTimers()
    const { transport, driver, deps } = setup()
    transport.setReachable(address, false)
    const p = runSession(deps, { address, driver }, { connectWaitMs: 15_000 }, async () => 'ok')
    await vi.advanceTimersByTimeAsync(16_000)
    expect(await p).toBeInstanceOf(ScaleUnreachableError)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('pairs on the open connection when not bonded', async () => {
    const { transport, driver, deps } = setup({ bonded: false })
    const r = await runSession(deps, { address, driver }, { connectWaitMs: 5000 }, async () => 'ok')
    expect(r).toBe('ok')
    expect(transport.pairCalls).toBe(1)
    expect(transport.bonded()).toEqual([address])
  })

  it('a rejected bond is removed and re-paired once, then the session runs', async () => {
    const { transport, driver, deps } = setup()
    transport.rejectBond(address)
    const r = await runSession(deps, { address, driver }, { connectWaitMs: 5000 }, async () => 'ok')
    expect(r).toBe('ok')
    expect(transport.pairCalls).toBe(1)
    expect(transport.bonded()).toEqual([address])
  })

  const spyConnection = (driver: ReturnType<typeof makeStubDriver>) => {
    let isClosed = false
    const open = driver.openSession.bind(driver)
    driver.openSession = (conn, now) => {
      void conn.disconnected.then(() => (isClosed = true))
      return open(conn, now)
    }
    return async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      return isClosed
    }
  }

  it('always disconnects, also when fn fails', async () => {
    const { driver, deps } = setup()
    const closed = spyConnection(driver)
    const r = await runSession(
      deps,
      { address, driver },
      { connectWaitMs: 5000 },
      async () => new DriverProtocolError({ reason: 'x' }),
    )
    expect(r).toBeInstanceOf(DriverProtocolError)
    expect(await closed()).toBe(true)
  })

  it('disconnects on abort', async () => {
    const { driver, deps } = setup()
    const closed = spyConnection(driver)
    const controller = new AbortController()
    const r = await runSession(
      deps,
      { address, driver },
      { connectWaitMs: 5000, signal: controller.signal },
      async () => {
        controller.abort()
        return 'done'
      },
    )
    expect(r).toBe('done')
    expect(await closed()).toBe(true)
  })

  it('ends a session cancelled mid-connect: disconnects at once, no pair or openSession', async () => {
    const { transport, driver, deps } = setup({ bonded: false })
    const realConnect = transport.connect.bind(transport)
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    let opened = null as Awaited<ReturnType<typeof realConnect>> | null
    let enter: () => void = () => undefined
    const entered = new Promise<void>((resolve) => (enter = resolve))
    transport.connect = async (address) => {
      enter()
      await gate
      opened = await realConnect(address, new AbortController().signal)
      return opened
    }
    const controller = new AbortController()
    let ran = false
    const p = runSession(
      deps,
      { address, driver },
      { connectWaitMs: 5000, signal: controller.signal },
      async () => {
        ran = true
        return 'ok'
      },
    )
    await entered
    controller.abort()
    release()
    expect(await p).toBeInstanceOf(ScaleUnreachableError)
    expect(driver.calls.filter((c) => c.op === 'openSession')).toHaveLength(0)
    expect(transport.pairCalls).toBe(0)
    expect(ran).toBe(false)
    let closed = false
    if (opened && !(opened instanceof Error)) {
      void opened.disconnected.then(() => (closed = true))
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(closed).toBe(true)
  })

  it('pairing does not start when the caller signal is already aborted', async () => {
    const { transport, driver, deps } = setup({ bonded: false })
    const controller = new AbortController()
    const realPair = transport.pair.bind(transport)
    let pairSignalAborted: boolean | null = null
    transport.pair = (address, agent, signal) => {
      pairSignalAborted = signal.aborted
      return realPair(address, agent, signal)
    }
    const realConnect = transport.connect.bind(transport)
    transport.connect = async (address, signal) => {
      const conn = await realConnect(address, signal)
      controller.abort()
      return conn
    }
    const r = await runSession(
      deps,
      { address, driver },
      { connectWaitMs: 5000, signal: controller.signal },
      async () => 'ok',
    )
    expect(r).toBeInstanceOf(ScaleUnreachableError)
    expect(pairSignalAborted).toBeNull()
  })

  it('disconnects when openSession throws', async () => {
    const { driver, deps } = setup()
    let closed = false
    driver.openSession = async (conn) => {
      void conn.disconnected.then(() => (closed = true))
      throw new Error('boom')
    }
    await expect(
      runSession(deps, { address, driver }, { connectWaitMs: 5000 }, async () => 'ok'),
    ).rejects.toThrow('boom')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(closed).toBe(true)
  })

  it('a bond rejected twice returns the error and removes the bond exactly once', async () => {
    const { transport, driver, deps } = setup()
    transport.connect = async () => new BondRejectedError()
    const realRemove = transport.removeBond.bind(transport)
    let removed = 0
    transport.removeBond = async (a) => {
      removed += 1
      return realRemove(a)
    }
    const r = await runSession(deps, { address, driver }, { connectWaitMs: 5000 }, async () => 'ok')
    expect(r).toBeInstanceOf(BondRejectedError)
    expect(removed).toBe(1)
  })
})

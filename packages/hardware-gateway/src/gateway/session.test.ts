import type { BleAddress } from '@shared/hardware/models'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { makePinBroker } from '../ble/pairing-agent'
import { DriverProtocolError, ScaleUnreachableError } from '../errors'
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
})

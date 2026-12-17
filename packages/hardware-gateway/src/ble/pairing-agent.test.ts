import type { BleAddress } from '@shared/hardware/models'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PairingCancelledError, PairingTimeoutError } from '../errors'
import { makePinBroker, PIN_WAIT_MS } from './pairing-agent'

const address = 'AA:BB:CC:DD:EE:01' as BleAddress
const signal = new AbortController().signal

afterEach(() => {
  vi.useRealTimers()
})

describe('makePinBroker', () => {
  it('asks for the pin once and resolves with the supplied pin', async () => {
    const asked: string[] = []
    const broker = makePinBroker({ onPinRequired: (id) => asked.push(id) })
    broker.begin('p1', address)
    const pending = broker.agent.requestPasskey(address, signal)
    expect(asked).toEqual(['p1'])
    expect(broker.supplyPin('p1', '123456')).toBe(true)
    expect(await pending).toBe('123456')
    expect(asked).toEqual(['p1'])
  })

  it('times out after 120s with PairingTimeoutError and leaves no timer', async () => {
    vi.useFakeTimers()
    const broker = makePinBroker({ onPinRequired: () => undefined })
    broker.begin('p1', address)
    let outcome: unknown = 'unresolved'
    void broker.agent.requestPasskey(address, signal).then((o) => (outcome = o))
    await vi.advanceTimersByTimeAsync(PIN_WAIT_MS - 1)
    expect(PIN_WAIT_MS).toBe(120_000)
    expect(outcome).toBe('unresolved')
    await vi.advanceTimersByTimeAsync(1)
    expect(outcome).toBeInstanceOf(PairingTimeoutError)
    expect(vi.getTimerCount()).toBe(0)
    expect(broker.supplyPin('p1', '123456')).toBe(false)
  })

  it('a throwing onPinRequired cancels the request and leaks nothing', async () => {
    vi.useFakeTimers()
    const broker = makePinBroker({
      onPinRequired: () => {
        throw new Error('boom')
      },
    })
    broker.begin('p1', address)
    const controller = new AbortController()
    const r = await broker.agent.requestPasskey(address, controller.signal)
    expect(r).toBeInstanceOf(PairingCancelledError)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('an aborted signal wins over a pre-supplied pin', async () => {
    const broker = makePinBroker({ onPinRequired: () => undefined })
    broker.begin('p1', address)
    broker.supplyPin('p1', '123456')
    const controller = new AbortController()
    controller.abort()
    expect(await broker.agent.requestPasskey(address, controller.signal)).toBeInstanceOf(
      PairingCancelledError,
    )
  })

  it('begin with an existing id ends the previous pairing first', async () => {
    vi.useFakeTimers()
    const broker = makePinBroker({ onPinRequired: () => undefined })
    broker.begin('p1', address)
    const first = broker.agent.requestPasskey(address, signal)
    broker.begin('p1', address)
    expect(await first).toBeInstanceOf(PairingCancelledError)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('refuses a passkey request for an address nobody is pairing', async () => {
    const asked: string[] = []
    const broker = makePinBroker({ onPinRequired: (id) => asked.push(id) })
    expect(await broker.agent.requestPasskey(address, signal)).toBeInstanceOf(PairingCancelledError)
    expect(asked).toEqual([])
  })

  it('end cancels a waiting request', async () => {
    vi.useFakeTimers()
    const broker = makePinBroker({ onPinRequired: () => undefined })
    broker.begin('p1', address)
    const pending = broker.agent.requestPasskey(address, signal)
    broker.end('p1')
    expect(await pending).toBeInstanceOf(PairingCancelledError)
    expect(broker.supplyPin('p1', '123456')).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('an abort signal cancels a waiting request', async () => {
    vi.useFakeTimers()
    const broker = makePinBroker({ onPinRequired: () => undefined })
    broker.begin('p1', address)
    const controller = new AbortController()
    const pending = broker.agent.requestPasskey(address, controller.signal)
    controller.abort()
    expect(await pending).toBeInstanceOf(PairingCancelledError)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('supplyPin for an unknown pairing returns false', () => {
    const broker = makePinBroker({ onPinRequired: () => undefined })
    expect(broker.supplyPin('nope', '123456')).toBe(false)
  })

  it('a pin supplied before the request is used', async () => {
    const asked: string[] = []
    const broker = makePinBroker({ onPinRequired: (id) => asked.push(id) })
    broker.begin('p1', address)
    expect(broker.supplyPin('p1', '654321')).toBe(true)
    expect(await broker.agent.requestPasskey(address, signal)).toBe('654321')
    expect(asked).toEqual([])
  })
})

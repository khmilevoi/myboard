import type { BleAddress } from '@shared/hardware/models'
import { describe, expect, it } from 'vitest'

import { makeBleQueue, makeHardwareState } from './hardware-state'

const profile = { heightCm: 170, birthDate: '1990-06-15', sex: 'female' as const }
const addr = 'AA:BB:CC:DD:EE:01' as BleAddress
const hw = { hardwareId: 'h1', address: addr, model: 'beurer-bf950' as const }
const binding = (index: number) => ({ ...hw, index: index as 1, consentCode: '1234' })
const sync = (bindings: ReturnType<typeof binding>[]) => ({
  id: 's',
  type: 'bindings.sync' as const,
  hardware: [hw],
  bindings,
})
const update = (index: number, revision: number) => ({
  id: `u${revision}`,
  type: 'scaleUser.update' as const,
  hardwareId: 'h1',
  address: addr,
  index: index as 1,
  consentCode: '1234',
  profile,
  revision,
})

describe('hardware state', () => {
  it('sync replaces bindings wholesale and reports newly bound hardware', () => {
    const state = makeHardwareState()
    expect(state.applySync(sync([binding(1)])).newlyBound).toEqual(['h1'])
    expect(state.applySync(sync([binding(1)])).newlyBound).toEqual([])
    expect(state.applySync(sync([binding(2)])).newlyBound).toEqual(['h1'])
    expect(state.bindingsFor('h1')).toEqual([{ index: 2, consentCode: '1234' }])
    expect(state.hardwareByAddress(addr)?.hardwareId).toBe('h1')
    expect(state.hardwareById('h1')?.model).toBe('beurer-bf950')
    expect(state.attached()).toHaveLength(1)
    state.applySync({ ...sync([]), hardware: [] })
    expect(state.attached()).toEqual([])
    expect(state.hardwareById('h1')).toBeNull()
  })

  it('keeps only the highest revision per profile', () => {
    const state = makeHardwareState()
    state.applySync(sync([binding(1)]))
    state.queueUpdate(update(1, 2))
    state.queueUpdate(update(1, 1))
    expect(state.hasUpdates('h1')).toBe(true)
    const taken = state.takeUpdates('h1')
    expect(taken.map((u) => u.revision)).toEqual([2])
    expect(state.hasUpdates('h1')).toBe(false)
    state.queueUpdate(update(1, 5))
    state.requeueUpdate(update(1, 3))
    expect(state.takeUpdates('h1').map((u) => u.revision)).toEqual([5])
    state.requeueUpdate(update(1, 3))
    expect(state.takeUpdates('h1').map((u) => u.revision)).toEqual([3])
  })

  it('requeueUpdate ignores an index that is no longer bound', () => {
    const state = makeHardwareState()
    state.applySync(sync([binding(1)]))
    state.requeueUpdate(update(2, 1))
    expect(state.hasUpdates('h1')).toBe(false)
    state.applySync(sync([]))
    state.requeueUpdate(update(1, 1))
    expect(state.hasUpdates('h1')).toBe(false)
  })

  it('drops pending updates for profiles no longer bound', () => {
    const state = makeHardwareState()
    state.applySync(sync([binding(1), binding(2)]))
    state.queueUpdate(update(1, 1))
    state.queueUpdate(update(2, 1))
    state.applySync(sync([binding(2)]))
    expect(state.takeUpdates('h1').map((u) => u.index)).toEqual([2])
  })
})

describe('ble queue', () => {
  it('runs sessions one at a time', async () => {
    const queue = makeBleQueue()
    const log: string[] = []
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const first = queue.run(async () => {
      log.push('a start')
      await gate
      log.push('a end')
      return 1
    })
    const second = queue.run(async () => {
      log.push('b start')
      return 2
    })
    await Promise.resolve()
    expect(log).toEqual(['a start'])
    release()
    expect(await Promise.all([first, second])).toEqual([1, 2])
    expect(log).toEqual(['a start', 'a end', 'b start'])
  })

  it('keeps going after a failed task', async () => {
    const queue = makeBleQueue()
    await queue.run(async () => Promise.reject(new Error('x'))).catch(() => undefined)
    expect(await queue.run(async () => 7)).toBe(7)
  })
})

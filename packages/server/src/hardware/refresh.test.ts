import { SCALE_REFRESH_GAP_MS, SCALE_REFRESH_TIMEOUT_MS } from '@shared/hardware/board-api'
import type { GatewayCommand } from '@shared/hardware/gateway-protocol'
import { describe, expect, it } from 'vitest'

import { createMemoryOps, createMemoryPubSub } from '../test/memory-ops'
import type { GatewayConnections } from './connections'
import { handleGatewayEvent } from './gateway-events'
import type { HardwareDeps } from './http'
import { refreshGapKey } from './keys'
import type { BindingRecord, GatewayRecord, HardwareRecord } from './records'
import { readScaleRefresh, requestScaleRefresh } from './refresh'
import { putGateway, putHardware, updateBindings } from './store'

const gateway: GatewayRecord = {
  id: 'g1',
  label: 'Hall',
  tokenHash: 'f'.repeat(64),
  createdAt: 1,
  createdBy: 'acc-a',
  lastSeenAt: 1,
  connectedAt: 1,
  adapter: { powered: true },
  bonded: [],
}

const scale: HardwareRecord = {
  id: 'h1',
  gatewayId: 'g1',
  address: 'AA:AA:AA:AA:AA:01',
  model: 'beurer-bf950',
  createdAt: 2,
  battery: null,
  lastReadingAt: null,
  scaleUsers: [{ index: 1 }, { index: 2 }],
}

const binding = (index: number, accountId: string): BindingRecord => ({
  hardwareId: 'h1',
  index,
  accountId,
  consentCode: '1234',
  createdAt: 3,
  profileRevision: 1,
  appliedRevision: 1,
})

async function setup(opts: { online?: boolean; bindings?: BindingRecord[] } = {}) {
  const ops = createMemoryOps(createMemoryPubSub())
  await putGateway(ops, gateway)
  await putHardware(ops, scale)
  await updateBindings(ops, 'h1', () => opts.bindings ?? [binding(1, 'acc-a'), binding(2, 'acc-b')])
  const sent: Array<{ gatewayId: string; command: GatewayCommand }> = []
  const online = { value: opts.online ?? true }
  const connections: GatewayConnections = {
    attach: () => undefined,
    detach: () => undefined,
    isOnline: () => online.value,
    send: (gatewayId, command) => {
      if (!online.value) return false
      sent.push({ gatewayId, command })
      return true
    },
    close: () => undefined,
    closeAll: () => undefined,
  }
  const clock = { now: 1_000 }
  const deps: HardwareDeps = {
    ops,
    now: () => clock.now,
    connections,
    publish: async () => undefined,
  }
  const finish = (
    commandId: string,
    result: { ok: true; readingIndexes: Array<1 | 2> } | { ok: false; reason: string },
    from: GatewayRecord = gateway,
  ) =>
    handleGatewayEvent(deps, from, {
      type: 'session.finished',
      commandId,
      hardwareId: 'h1',
      ...(result.ok
        ? { ok: true, readingIndexes: result.readingIndexes }
        : { ok: false, reason: result.reason, readingIndexes: [] }),
    })
  return { ops, deps, sent, online, clock, finish }
}

async function start(t: Awaited<ReturnType<typeof setup>>, accountId = 'acc-a') {
  const accepted = await requestScaleRefresh(t.deps, accountId)
  if (accepted instanceof Error) throw accepted
  const command = t.sent.at(-1)?.command
  if (command?.type !== 'session.request') throw new Error('no session.request sent')
  return { refreshId: accepted.refreshId, commandId: command.id }
}

describe('scale refresh', () => {
  it("sends session.request to the scale's gateway and counts the requester's own readings", async () => {
    const t = await setup()
    const { refreshId, commandId } = await start(t)
    expect(t.sent).toEqual([
      { gatewayId: 'g1', command: { id: commandId, type: 'session.request', hardwareId: 'h1' } },
    ])
    expect(await readScaleRefresh(t.deps, 'acc-a', refreshId)).toEqual({ status: 'pending' })

    // Index 2 belongs to acc-b: its reading is not acc-a's news.
    await t.finish(commandId, { ok: true, readingIndexes: [1, 2, 1] })
    expect(await readScaleRefresh(t.deps, 'acc-a', refreshId)).toEqual({
      status: 'finished',
      newReadings: 2,
    })
  })

  it('reports a finished session without readings as zero new readings', async () => {
    const t = await setup()
    const { refreshId, commandId } = await start(t)
    await t.finish(commandId, { ok: true, readingIndexes: [] })
    expect(await readScaleRefresh(t.deps, 'acc-a', refreshId)).toEqual({
      status: 'finished',
      newReadings: 0,
    })
  })

  it("passes the gateway's failure reason through", async () => {
    const t = await setup()
    const { refreshId, commandId } = await start(t)
    await t.finish(commandId, { ok: false, reason: 'scale_unreachable' })
    expect(await readScaleRefresh(t.deps, 'acc-a', refreshId)).toEqual({
      status: 'failed',
      reason: 'scale_unreachable',
    })
  })

  it('treats a gateway command.failed for the request as a failed refresh', async () => {
    const t = await setup()
    const { refreshId, commandId } = await start(t)
    await handleGatewayEvent(t.deps, gateway, {
      type: 'command.failed',
      commandId,
      reason: 'internal_error',
    })
    expect(await readScaleRefresh(t.deps, 'acc-a', refreshId)).toEqual({
      status: 'failed',
      reason: 'internal_error',
    })
  })

  it('ignores an answer from a gateway the command did not go to', async () => {
    const t = await setup()
    const { refreshId, commandId } = await start(t)
    await t.finish(commandId, { ok: true, readingIndexes: [1] }, { ...gateway, id: 'g2' })
    expect(await readScaleRefresh(t.deps, 'acc-a', refreshId)).toEqual({ status: 'pending' })
  })

  it('times out a refresh nobody answers', async () => {
    const t = await setup()
    const { refreshId } = await start(t)
    t.clock.now += SCALE_REFRESH_TIMEOUT_MS + 1
    expect(await readScaleRefresh(t.deps, 'acc-a', refreshId)).toEqual({
      status: 'failed',
      reason: 'timeout',
    })
  })

  it('answers no_hardware_bound to an account without a binding', async () => {
    const t = await setup()
    const result = await requestScaleRefresh(t.deps, 'acc-c')
    expect(result).toMatchObject({ code: 'no_hardware_bound', status: 409 })
    expect(t.sent).toEqual([])
  })

  it('answers gateway_offline when the scale’s gateway is not connected', async () => {
    const t = await setup({ online: false })
    const result = await requestScaleRefresh(t.deps, 'acc-a')
    expect(result).toMatchObject({ code: 'gateway_offline', status: 409 })
    // An offline attempt does not use up the scale's gap.
    expect(await t.ops.pttl(refreshGapKey('h1'))).toBe(-2)
  })

  it('rate-limits a scale for the gap after a refresh, for every account on it', async () => {
    const t = await setup()
    await start(t)
    expect(await requestScaleRefresh(t.deps, 'acc-a')).toMatchObject({
      code: 'refresh_rate_limited',
      status: 429,
    })
    expect(await requestScaleRefresh(t.deps, 'acc-b')).toMatchObject({
      code: 'refresh_rate_limited',
    })
    const left = await t.ops.pttl(refreshGapKey('h1'))
    expect(left).toBeGreaterThan(0)
    expect(left).toBeLessThanOrEqual(SCALE_REFRESH_GAP_MS)
  })

  it("hides another account's refresh", async () => {
    const t = await setup()
    const { refreshId } = await start(t)
    expect(await readScaleRefresh(t.deps, 'acc-b', refreshId)).toMatchObject({
      code: 'refresh_not_found',
      status: 404,
    })
  })
})

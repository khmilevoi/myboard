import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { GatewayCommand } from '@shared/hardware/gateway-protocol'
import type { BleAddress } from '@shared/hardware/models'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { GatewayConfig } from './config'
import { GatewayRevokedError } from './errors'
import { startGatewayService, type GatewayService } from './service'
import { startFakeBoard, type FakeBoard } from './testing/fake-board'
import { makeFakeTransport } from './testing/fake-transport'
import { makeRecordingLogger } from './testing/recording-logger'
import { makeStubDriver } from './testing/stub-driver'
import { makeBackoff } from './time'

const address = 'AA:BB:CC:DD:EE:01' as BleAddress
const info = { address, name: 'BF950', serviceUuids: [], manufacturerData: {} }
const hardware = { hardwareId: 'h1', address, model: 'beurer-bf950' as const }
const sync: GatewayCommand = {
  id: 'sync-1',
  type: 'bindings.sync',
  hardware: [hardware],
  bindings: [{ ...hardware, index: 1, consentCode: '1234' }],
}

let board: FakeBoard
let stateDir: string
const services: GatewayService[] = []

beforeEach(async () => {
  board = await startFakeBoard()
  stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hardware-gateway-service-'))
})

afterEach(async () => {
  await Promise.all(services.splice(0).map((s) => s.stop()))
  await board.close()
  await fs.rm(stateDir, { recursive: true, force: true })
})

function world(opts: { bonded?: boolean } = {}) {
  const transport = makeFakeTransport()
  transport.addHardware(info, { bonded: opts.bonded ?? true })
  const driver = makeStubDriver({ recognize: (i) => i.name === 'BF950' })
  driver.setUsers(address, [{ index: 1, consentCode: '1234' }])
  driver.setMeasurements(address, 1, [{ takenAt: 1_700_000_000_000, metrics: { weight: 71.5 } }])
  return { transport, driver }
}

async function start(w: ReturnType<typeof world>, overrides: Partial<GatewayConfig> = {}) {
  const config: GatewayConfig = {
    serverUrl: board.url,
    stateDir,
    label: 'test',
    registrationCode: board.code,
    sessionIntervalMs: 60_000,
    ...overrides,
  }
  const service = await startGatewayService({
    config,
    transport: w.transport,
    registerAgent: async () => async () => undefined,
    drivers: [w.driver],
    log: makeRecordingLogger(),
    backoff: () => makeBackoff({ initialMs: 20, maxMs: 50, jitter: 0 }),
  })
  if (service instanceof Error) throw service
  services.push(service)
  return service
}

describe('gateway service', () => {
  it('registers with the code, opens the stream and reports heartbeat and bonded', async () => {
    await start(world())
    await board.waitFor(() => board.events.some((e) => e.type === 'bonded'))
    expect(board.registrations).toBe(1)
    expect(board.events).toContainEqual({ type: 'heartbeat', adapter: { powered: true } })
    expect(board.events).toContainEqual({
      type: 'bonded',
      hardware: [{ address, model: 'beurer-bf950' }],
    })
    const stored = JSON.parse(await fs.readFile(path.join(stateDir, 'token.json'), 'utf8'))
    expect(stored.token).toBeTypeOf('string')
  })

  it('full flow: scan -> just-works pair -> bindings.sync -> session -> reading stored on the board', async () => {
    const w = world({ bonded: false })
    await start(w)
    await board.waitFor(() => board.streamOpens === 1)

    board.send({ id: 'c1', type: 'scan.start', durationMs: 300 })
    await board.waitFor(() => w.transport.discoveryActive)
    w.transport.advertise(address)
    await board.waitFor(() => board.events.some((e) => e.type === 'scan.finished'))
    expect(board.events).toContainEqual({
      type: 'scan.result',
      address,
      name: 'BF950',
      rssi: -60,
      model: 'beurer-bf950',
    })

    board.send({ id: 'c2', type: 'pair', pairingId: 'p1', address, model: 'beurer-bf950' })
    await board.waitFor(() =>
      board.events.some((e) => e.type === 'pairing.progress' && e.stage === 'bonded'),
    )
    expect(
      board.events.some((e) => e.type === 'pairing.progress' && e.stage === 'pin_required'),
    ).toBe(false)

    board.send(sync)
    await board.waitFor(() => board.readings.length === 1)
    expect(board.readings[0]).toMatchObject({
      hardwareId: 'h1',
      scaleUserIndex: 1,
      takenAt: 1_700_000_000_000,
    })
    expect(board.readings[0]?.metrics.weight?.value).toBe(71.5)
    expect(board.events.some((e) => e.type === 'scaleUsers')).toBe(true)
  })

  it('a reading taken while the board answers 503 is delivered after it recovers', async () => {
    board.setReadingsDown(true)
    const w = world()
    await start(w)
    await board.waitFor(() => board.streamOpens === 1)
    board.send(sync)
    await board.waitFor(() => w.driver.calls.some((c) => c.op === 'collect'))
    await board.waitFor(() => board.readings503 >= 1)
    expect(board.readings).toHaveLength(0)

    board.setReadingsDown(false)
    await board.waitFor(() => board.readings.length === 1)
  })

  it('a reading buffered before a restart is delivered by the next service instance', async () => {
    board.setReadingsDown(true)
    const w = world()
    const first = await start(w)
    await board.waitFor(() => board.streamOpens === 1)
    board.send(sync)
    await board.waitFor(() => w.driver.calls.some((c) => c.op === 'collect'))
    await first.stop()
    expect(board.readings).toHaveLength(0)

    board.setReadingsDown(false)
    await start(world())
    await board.waitFor(() => board.readings.length === 1)
  })

  it('reconnects after the board drops the stream and receives later commands', async () => {
    const w = world()
    await start(w)
    await board.waitFor(() => board.streamOpens === 1)
    board.dropStream()
    await board.waitFor(() => board.streamOpens === 2)

    board.send(sync)
    await board.waitFor(() => board.readings.length === 1)
  })

  it('revocation stops the service, clears token.json and resolves stopped with GatewayRevokedError', async () => {
    const service = await start(world())
    await board.waitFor(() => board.streamOpens === 1)
    board.revoke()

    const outcome = await service.stopped
    expect(outcome).toBeInstanceOf(GatewayRevokedError)
    await expect(fs.access(path.join(stateDir, 'token.json'))).rejects.toThrow()

    const opens = board.streamOpens
    const registrations = board.registrations
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(board.streamOpens).toBe(opens)
    expect(board.registrations).toBe(registrations)
  })

  it('revocation detected through the readings upload also stops the service', async () => {
    const service = await start(world())
    await board.waitFor(() => board.streamOpens === 1)
    board.revokeReadingsOnly()
    board.send(sync)

    const outcome = await service.stopped
    expect(outcome).toBeInstanceOf(GatewayRevokedError)
    await expect(fs.access(path.join(stateDir, 'token.json'))).rejects.toThrow()
  })

  it('the registration code is single-use: a second register with it is rejected', async () => {
    const first = await start(world())
    await board.waitFor(() => board.registrations === 1)
    await first.stop()
    await fs.rm(path.join(stateDir, 'token.json'))

    const second = await startGatewayService({
      config: {
        serverUrl: board.url,
        stateDir,
        label: 'test',
        registrationCode: board.code,
        sessionIntervalMs: 60_000,
      },
      transport: makeFakeTransport(),
      registerAgent: async () => async () => undefined,
      drivers: [makeStubDriver({ recognize: () => false })],
      log: makeRecordingLogger(),
    })
    expect(second).toBeInstanceOf(Error)
    expect(board.registrations).toBe(1)
  })

  it('restart with a stored token does not re-register even if the code is still configured', async () => {
    const first = await start(world())
    await board.waitFor(() => board.streamOpens === 1)
    await first.stop()

    await start(world())
    await board.waitFor(() => board.streamOpens === 2)
    expect(board.registrations).toBe(1)
  })
})

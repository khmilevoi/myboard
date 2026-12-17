import type { BleAddress } from '@shared/hardware/models'

import type { PairingAgent } from '../ble/pairing-agent'
import type { BleConnection, BleTransport } from '../ble/transport'
import type { DriverSession, HardwareDriver } from '../drivers/driver'
import {
  BondRejectedError,
  PairingTimeoutError,
  ScaleUnreachableError,
  TransportUnavailableError,
} from '../errors'
import type { Logger } from '../log'
import { sleep } from '../time'
import type { BleQueue } from './hardware-state'

export const CONNECT_RETRY_MS = 2_000
export const COMMAND_CONNECT_WAIT_MS = 60_000
export const PERIODIC_CONNECT_WAIT_MS = 15_000
export const SESSION_PAIR_TIMEOUT_MS = 30_000

export type SessionDeps = {
  transport: BleTransport
  queue: BleQueue
  agent: PairingAgent
  log: Logger
  now: () => Date
}

async function connectWithRecovery(
  deps: SessionDeps,
  target: { address: BleAddress },
  opts: { connectWaitMs: number },
  stopper: AbortSignal,
) {
  const { transport, log } = deps
  const deadline = Date.now() + opts.connectWaitMs
  let recovered = false
  for (;;) {
    if (stopper.aborted) return new ScaleUnreachableError()
    const conn = await transport.connect(target.address, stopper)
    if (!(conn instanceof Error)) return conn
    if (conn instanceof BondRejectedError) {
      if (recovered) return conn
      recovered = true
      log.warn('hardware rejected the stored bond, removing it', { address: target.address })
      const removed = await transport.removeBond(target.address)
      if (removed instanceof Error) return removed
      continue
    }
    if (conn instanceof TransportUnavailableError) return conn
    if (Date.now() + CONNECT_RETRY_MS > deadline) return new ScaleUnreachableError({ cause: conn })
    log.info('connect failed, retrying', { address: target.address, reason: conn.message })
    await sleep(CONNECT_RETRY_MS, stopper)
  }
}

async function pairOpen(deps: SessionDeps, address: BleAddress, stopper: AbortSignal) {
  const bonded = await deps.transport.isBonded(address)
  if (bonded instanceof Error) return bonded
  if (bonded) return undefined
  const controller = new AbortController()
  const onStop = () => controller.abort()
  if (stopper.aborted) controller.abort()
  stopper.addEventListener('abort', onStop, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, SESSION_PAIR_TIMEOUT_MS)
  const paired = await deps.transport.pair(address, deps.agent, controller.signal)
  clearTimeout(timer)
  stopper.removeEventListener('abort', onStop)
  if (paired instanceof Error) return timedOut ? new PairingTimeoutError({ cause: paired }) : paired
  return undefined
}

export async function runSession<T>(
  deps: SessionDeps,
  target: { address: BleAddress; driver: HardwareDriver },
  opts: { connectWaitMs: number; signal?: AbortSignal },
  fn: (session: DriverSession) => Promise<T | Error>,
): Promise<T | Error> {
  return deps.queue.run(async () => {
    const { transport, log } = deps
    const { address, driver } = target

    if (driver.connectionParams) {
      const pinned = await transport.pinConnectionParams(address, driver.connectionParams)
      if (pinned instanceof Error)
        log.error('pinning connection parameters failed', { address, reason: pinned.message })
    }

    // Aborts both on the caller's signal and when the connect wait is used up.
    const stopper = new AbortController()
    const onAbort = () => stopper.abort()
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    if (opts.signal?.aborted) stopper.abort()
    const waitTimer = setTimeout(() => stopper.abort(), opts.connectWaitMs)

    const conn: BleConnection | Error = await connectWithRecovery(
      deps,
      target,
      opts,
      stopper.signal,
    )
    clearTimeout(waitTimer)
    opts.signal?.removeEventListener('abort', onAbort)
    if (conn instanceof Error) return conn

    const disconnect = () =>
      conn.disconnect().catch((e) => log.warn('disconnect failed', { address, reason: String(e) }))

    try {
      // A connection that arrives after the caller gave up is not used.
      if (opts.signal?.aborted) return new ScaleUnreachableError()

      const paired = await pairOpen(deps, address, opts.signal ?? new AbortController().signal)
      if (paired instanceof Error) return paired

      const session = await driver.openSession(conn, deps.now())
      if (session instanceof Error) return session

      return await fn(session).catch((e: unknown) =>
        e instanceof Error ? e : new Error(String(e)),
      )
    } finally {
      await disconnect()
    }
  })
}

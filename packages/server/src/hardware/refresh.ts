import { randomUUID } from 'node:crypto'

import {
  SCALE_REFRESH_GAP_MS,
  SCALE_REFRESH_TIMEOUT_MS,
  type ScaleRefreshAccepted,
  type ScaleRefreshStatus,
} from '@shared/hardware/board-api'
import type { GatewayEvent } from '@shared/hardware/gateway-protocol'

import { getJson, setJson } from '../auth/records'
import { runExclusive } from '../storage/key-lock'
import {
  GatewayOfflineError,
  NoHardwareBoundError,
  RefreshNotFoundError,
  RefreshRateLimitedError,
} from './errors'
import type { HardwareDeps } from './http'
import { refreshCommandKey, refreshGapKey, refreshKey } from './keys'
import {
  RefreshCommandRecordSchema,
  type RefreshRecord,
  RefreshRecordSchema,
  type RefreshTarget,
} from './records'
import { getBindings, listHardware } from './store'

/** How long a refresh can still be read back; well past `SCALE_REFRESH_TIMEOUT_MS`. */
export const REFRESH_TTL_MS = 10 * 60_000

type SessionFinished = Extract<GatewayEvent, { type: 'session.finished' }>

/** Takes the scale's refresh slot unless a refresh is younger than the gap; `false` when taken. */
async function claimGap(deps: HardwareDeps, hardwareId: string): Promise<boolean> {
  const key = refreshGapKey(hardwareId)
  return runExclusive(key, async () => {
    if ((await deps.ops.pttl(key)) > 0) return false
    await deps.ops.set(key, '1', SCALE_REFRESH_GAP_MS)
    return true
  })
}

/**
 * `POST /api/hardware/refresh`: asks the gateway owning each scale the viewer is bound to for a
 * reading session now. Scales on an offline gateway are skipped, and so is a scale refreshed less
 * than `SCALE_REFRESH_GAP_MS` ago; when nothing is left the answer says why.
 */
export async function requestScaleRefresh(
  deps: HardwareDeps,
  accountId: string,
): Promise<ScaleRefreshAccepted | Error> {
  const hardware = await listHardware(deps.ops)
  if (hardware instanceof Error) return hardware

  const bound: Array<{ hardwareId: string; gatewayId: string | null; indexes: number[] }> = []
  for (const item of hardware) {
    const bindings = await getBindings(deps.ops, item.id)
    if (bindings instanceof Error) return bindings
    const indexes = bindings.filter((b) => b.accountId === accountId).map((b) => b.index)
    if (indexes.length > 0) bound.push({ hardwareId: item.id, gatewayId: item.gatewayId, indexes })
  }
  if (bound.length === 0) return new NoHardwareBoundError()

  const online = bound.flatMap((item) =>
    item.gatewayId !== null && deps.connections.isOnline(item.gatewayId)
      ? [{ ...item, gatewayId: item.gatewayId }]
      : [],
  )
  if (online.length === 0) return new GatewayOfflineError()

  const targets: RefreshTarget[] = []
  for (const item of online) {
    if (!(await claimGap(deps, item.hardwareId))) continue
    targets.push({
      hardwareId: item.hardwareId,
      gatewayId: item.gatewayId,
      commandId: randomUUID(),
      indexes: item.indexes as RefreshTarget['indexes'],
      status: 'pending',
      newReadings: 0,
      reason: null,
    })
  }
  if (targets.length === 0) return new RefreshRateLimitedError()

  // Stored before any command goes out: a gateway can answer before `send` returns.
  const record: RefreshRecord = {
    id: randomUUID(),
    accountId,
    createdAt: deps.now(),
    targets,
  }
  await setJson(deps.ops, refreshKey(record.id), record, REFRESH_TTL_MS)
  for (const target of targets) {
    await setJson(
      deps.ops,
      refreshCommandKey(target.commandId),
      { refreshId: record.id },
      REFRESH_TTL_MS,
    )
  }

  const unsent: string[] = []
  for (const target of targets) {
    const sent = deps.connections.send(target.gatewayId, {
      id: target.commandId,
      type: 'session.request',
      hardwareId: target.hardwareId,
    })
    if (!sent) unsent.push(target.commandId)
  }
  if (unsent.length === targets.length) {
    await deps.ops.del(refreshKey(record.id))
    for (const target of targets) await deps.ops.del(refreshGapKey(target.hardwareId))
    return new GatewayOfflineError()
  }
  for (const commandId of unsent) {
    const failed = await settleTarget(deps, record.id, commandId, null, (target) => ({
      ...target,
      status: 'failed',
      reason: 'gateway_offline',
    }))
    if (failed instanceof Error) return failed
  }
  return { refreshId: record.id }
}

/** Rewrites one pending target under the refresh's lock; a settled or foreign one stays as is. */
async function settleTarget(
  deps: HardwareDeps,
  refreshId: string,
  commandId: string,
  gatewayId: string | null,
  settle: (target: RefreshTarget) => RefreshTarget,
): Promise<void | Error> {
  const key = refreshKey(refreshId)
  return runExclusive(key, async () => {
    const record = await getJson(deps.ops, key, RefreshRecordSchema)
    if (record instanceof Error) return record
    if (record === null) return
    let changed = false
    const targets = record.targets.map((target) => {
      if (target.commandId !== commandId || target.status !== 'pending') return target
      // Only the gateway the command went to may answer it.
      if (gatewayId !== null && target.gatewayId !== gatewayId) return target
      changed = true
      return settle(target)
    })
    if (!changed) return
    const left = await deps.ops.pttl(key)
    await setJson(deps.ops, key, { ...record, targets }, left > 0 ? left : REFRESH_TTL_MS)
  })
}

async function refreshIdFor(deps: HardwareDeps, commandId: string): Promise<string | null | Error> {
  const found = await getJson(deps.ops, refreshCommandKey(commandId), RefreshCommandRecordSchema)
  if (found instanceof Error || found === null) return found
  return found.refreshId
}

/** Gateway event `session.finished`; a command that is no refresh's (or expired) is ignored. */
export async function applySessionFinished(
  deps: HardwareDeps,
  gatewayId: string,
  event: SessionFinished,
): Promise<void | Error> {
  const refreshId = await refreshIdFor(deps, event.commandId)
  if (refreshId === null || refreshId instanceof Error) return refreshId ?? undefined
  return settleTarget(deps, refreshId, event.commandId, gatewayId, (target) =>
    event.ok
      ? {
          ...target,
          status: 'finished',
          newReadings: event.readingIndexes.filter((index) => target.indexes.includes(index))
            .length,
        }
      : { ...target, status: 'failed', reason: event.reason ?? 'internal_error' },
  )
}

/** Gateway event `command.failed` for a `session.request` (the gateway crashed handling it). */
export async function failScaleRefreshCommand(
  deps: HardwareDeps,
  gatewayId: string,
  commandId: string,
  reason: string,
): Promise<void | Error> {
  const refreshId = await refreshIdFor(deps, commandId)
  if (refreshId === null || refreshId instanceof Error) return refreshId ?? undefined
  return settleTarget(deps, refreshId, commandId, gatewayId, (target) => ({
    ...target,
    status: 'failed',
    reason,
  }))
}

/**
 * `GET /api/hardware/refresh/:id`: pending while any scale is still in its session (until the
 * timeout); finished when at least one scale finished, with the requester's readings summed;
 * otherwise failed with the first scale's reason.
 */
export async function readScaleRefresh(
  deps: HardwareDeps,
  accountId: string,
  refreshId: string,
): Promise<ScaleRefreshStatus | Error> {
  const record = await getJson(deps.ops, refreshKey(refreshId), RefreshRecordSchema)
  if (record instanceof Error) return record
  if (record === null || record.accountId !== accountId) return new RefreshNotFoundError()

  const timedOut = deps.now() - record.createdAt > SCALE_REFRESH_TIMEOUT_MS
  if (!timedOut && record.targets.some((target) => target.status === 'pending')) {
    return { status: 'pending' }
  }
  const finished = record.targets.filter((target) => target.status === 'finished')
  if (finished.length > 0) {
    return {
      status: 'finished',
      newReadings: finished.reduce((sum, target) => sum + target.newReadings, 0),
    }
  }
  const failed = record.targets.find((target) => target.status === 'failed')
  return { status: 'failed', reason: failed?.reason ?? 'timeout' }
}

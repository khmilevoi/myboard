import type { ModuleCronContext } from '@shared/modules/contracts'

import { pushSentKey } from './domain/keys'
import { PushSentSchema } from './domain/medication'
import { dueGroups, reminderNotification, shouldRemind } from './domain/reminders'
import { monthOf } from './domain/time'
import { CourseReader } from './storage'

/** How long a day's reminder bookkeeping is kept. */
const PUSH_SENT_TTL_MS = 3 * 86_400_000

/**
 * One account's reminder pass: every due group of today that was never sent, or was sent at least
 * `repeatMinutes` ago, goes out again until its doses are marked, moved or skipped. The send times
 * live in `push/sent/<date>`, so a catch-up run or a second run in the same minute sends nothing
 * twice; a new day starts with an empty record and yesterday's groups are never sent again.
 */
export async function remindAccount(
  context: ModuleCronContext,
  accountId: string,
  nowMs: number,
): Promise<Error | void> {
  const subscribed = await context.api.push.hasSubscribers(accountId)
  if (subscribed instanceof Error) return subscribed
  if (!subscribed) return
  const storage = context.api.accounts.storage(accountId)
  const reader = await CourseReader.open(storage, nowMs)
  if (reader instanceof Error) return reader
  if (!reader.settings.reminders) return
  const meds = await reader.meds()
  if (meds instanceof Error) return meds
  if (meds.length === 0) return
  const intake = await reader.intake([monthOf(reader.today)])
  if (intake instanceof Error) return intake
  const groups = dueGroups(meds, intake, reader.now)
  if (groups.length === 0) return

  const key = pushSentKey(reader.today)
  const stored = await storage.get(key, PushSentSchema)
  if (stored instanceof Error) return stored
  const sent = { ...stored }
  let changed = false
  let failure: Error | null = null
  for (const group of groups) {
    if (!shouldRemind(sent[group.time], nowMs, reader.settings.repeatMinutes)) continue
    const result = await context.api.push.notify(
      accountId,
      reminderNotification(reader.today, group),
    )
    if (result instanceof Error) {
      failure ??= result
      continue
    }
    sent[group.time] = nowMs
    changed = true
  }
  if (changed) {
    const written = await storage.set(key, sent, { ttlMs: PUSH_SENT_TTL_MS })
    if (written instanceof Error) return written
  }
  if (failure) return failure
}

/** Every account in turn; one account's failure never stops the others. */
export async function runReminders(context: ModuleCronContext): Promise<Error | void> {
  const accounts = await context.api.accounts.list()
  if (accounts instanceof Error) return accounts
  const nowMs = context.now()
  const failures: Error[] = []
  for (const accountId of accounts) {
    const result = await remindAccount(context, accountId, nowMs).catch((cause: unknown) =>
      cause instanceof Error ? cause : new Error(String(cause)),
    )
    if (result instanceof Error) failures.push(result)
  }
  if (failures.length > 0) {
    return new AggregateError(
      failures,
      `Medication reminders failed for ${failures.length} account(s)`,
    )
  }
}

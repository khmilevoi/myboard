import { BOARD_PATH } from '@shared/app-paths'
import type { PushNotification } from '@shared/push/contract'

import { dosesOn, type Dose } from './course'
import { doseText } from './format'
import type { IntakeEvent, Medication } from './medication'
import type { LocalMoment } from './time'

/** The module the reminder's action buttons post back to (`POST /api/modules/<id>/actions/…`). */
export const REMINDER_ACTION_TARGET = 'module:medications'
export const REMINDER_ACTION_EVENT = 'pushAction'
export const SNOOZE_MINUTES = 30

/** A cron tick runs a little late or early; a resend this close to due still goes out. */
const SEND_SLACK_MS = 30_000

export type DueGroup = { time: string; doses: Dose[] }

/** Today's open doses whose time has come, grouped by where they sit now (moved doses too). */
export function dueGroups(
  meds: readonly Medication[],
  intake: ReadonlyMap<string, IntakeEvent>,
  now: LocalMoment,
): DueGroup[] {
  const groups: DueGroup[] = []
  for (const dose of dosesOn(meds, intake, now.date)) {
    if (dose.status !== 'pending' || dose.time > now.time) continue
    const last = groups.at(-1)
    if (last && last.time === dose.time) last.doses.push(dose)
    else groups.push({ time: dose.time, doses: [dose] })
  }
  return groups
}

/** Whether a group is due a (re)send: never sent today, or the repeat interval has passed. */
export function shouldRemind(
  lastSentMs: number | undefined,
  nowMs: number,
  repeatMinutes: number,
): boolean {
  if (lastSentMs === undefined) return true
  return nowMs - lastSentMs >= repeatMinutes * 60_000 - SEND_SLACK_MS
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/** «Пора принять Sinupret · 16:00», or «Пора принять лекарства · 16:00» for several. */
export function reminderTitle(doses: readonly Dose[], time: string): string {
  const names = new Set(doses.map((dose) => dose.med.name))
  const subject = names.size === 1 ? [...names][0] : 'лекарства'
  return clip(`Пора принять ${subject} · ${time}`, 120)
}

/** «Gardimax — 1 пшик, Sinupret — 2 таблетки». */
export function reminderBody(doses: readonly Dose[]): string {
  return clip(
    doses.map((dose) => `${dose.med.name} — ${doseText(dose.med.form, dose.amount)}`).join(', '),
    400,
  )
}

export function reminderTag(date: string, time: string): string {
  return `medications:${date}:${time}`
}

export type ReminderActionPayload = {
  date: string
  time: string
  items: { medId: string; slot: string }[]
}

/** One notification per reminder time; it replaces the previous one of that time on the phone. */
export function reminderNotification(date: string, group: DueGroup): PushNotification {
  const payload: ReminderActionPayload = {
    date,
    time: group.time,
    items: group.doses.map((dose) => ({ medId: dose.med.id, slot: dose.slot })),
  }
  return {
    title: reminderTitle(group.doses, group.time),
    body: reminderBody(group.doses),
    tag: reminderTag(date, group.time),
    renotify: true,
    requireInteraction: true,
    url: BOARD_PATH,
    actions: [
      { id: 'take', title: 'Принял' },
      { id: 'snooze', title: `Отложить ${SNOOZE_MINUTES} мин` },
    ],
    onAction: { typeId: REMINDER_ACTION_TARGET, event: REMINDER_ACTION_EVENT, payload },
  }
}

/** «Прислать проверочное»: what a reminder looks like, with nothing to act on. */
export function testNotification(): PushNotification {
  return {
    title: 'Пора принять лекарства · проверка',
    body: 'Так будут выглядеть напоминания. Они повторяются, пока приём не отмечен.',
    tag: 'medications:test',
    renotify: true,
    requireInteraction: false,
    url: BOARD_PATH,
    actions: [],
    onAction: null,
  }
}

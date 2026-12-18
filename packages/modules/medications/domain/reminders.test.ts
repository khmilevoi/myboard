import { PushNotificationSchema } from '@shared/push/contract'
import { describe, expect, it } from 'vitest'

import { foldIntake } from './course'
import {
  dueGroups,
  reminderBody,
  reminderNotification,
  reminderTitle,
  shouldRemind,
  testNotification,
} from './reminders'
import { GARDIMAX, SAMPLE_COURSE, SINUPRET, intake } from './testing'
import { localMoment } from './time'

const TODAY = '2026-12-18'
const at = (time: string) => ({ ...localMoment(0, 'UTC'), date: TODAY, time })

describe('dueGroups', () => {
  it('collects today’s open doses whose time has come, by where they sit now', () => {
    const map = foldIntake([
      intake(TODAY, 'gardimax', '10:00', 'taken'),
      intake(TODAY, 'nasonex', '10:00', 'skipped'),
      intake(TODAY, 'multilac', '10:00', 'pending', { movedTo: '16:30' }),
    ])
    expect(dueGroups(SAMPLE_COURSE, map, at('16:00')).map((group) => group.time)).toEqual([
      '10:00',
      '16:00',
    ])
    const groups = dueGroups(SAMPLE_COURSE, map, at('16:30'))
    expect(groups.map((group) => [group.time, group.doses.map((dose) => dose.med.id)])).toEqual([
      ['10:00', ['sinupret']],
      ['16:00', ['gardimax', 'sinupret']],
      ['16:30', ['multilac']],
    ])
    expect(dueGroups(SAMPLE_COURSE, map, at('09:59'))).toEqual([])
  })
})

describe('reminder text', () => {
  const doses = dueGroups([GARDIMAX, SINUPRET], new Map(), at('16:00'))[1].doses

  it('names one med or says «лекарства»', () => {
    expect(reminderTitle(doses, '16:00')).toBe('Пора принять лекарства · 16:00')
    expect(reminderTitle([doses[1]], '16:00')).toBe('Пора принять Sinupret · 16:00')
    expect(reminderBody(doses)).toBe('Gardimax — 1 пшик, Sinupret — 2 таблетки')
  })

  it('builds a notification the push contract accepts, with take and snooze', () => {
    const notification = reminderNotification(TODAY, { time: '16:00', doses })
    expect(notification).toMatchObject({
      tag: 'medications:2026-12-18:16:00',
      renotify: true,
      requireInteraction: true,
      url: '/board/',
      actions: [
        { id: 'take', title: 'Принял' },
        { id: 'snooze', title: 'Отложить 30 мин' },
      ],
      onAction: {
        typeId: 'module:medications',
        event: 'pushAction',
        payload: {
          date: TODAY,
          time: '16:00',
          items: [
            { medId: 'gardimax', slot: '16:00' },
            { medId: 'sinupret', slot: '16:00' },
          ],
        },
      },
    })
    // Everything but the module target, which the platform widens separately.
    const { onAction, ...rest } = notification
    expect(PushNotificationSchema.safeParse({ ...rest, onAction: null }).success).toBe(true)
    expect(onAction?.event).toBe('pushAction')
    expect(PushNotificationSchema.safeParse(testNotification()).success).toBe(true)
  })
})

describe('shouldRemind', () => {
  it('sends once, then again after the repeat interval', () => {
    const sent = 1_000_000
    expect(shouldRemind(undefined, sent, 10)).toBe(true)
    expect(shouldRemind(sent, sent + 60_000, 10)).toBe(false)
    expect(shouldRemind(sent, sent + 9 * 60_000 + 45_000, 10)).toBe(true)
    expect(shouldRemind(sent, sent + 5 * 60_000, 5)).toBe(true)
  })
})

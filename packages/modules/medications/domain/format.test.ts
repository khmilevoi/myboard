import { describe, expect, it } from 'vitest'

import {
  dayTitle,
  daysText,
  doseText,
  formatAmount,
  scheduleText,
  sinceText,
  timesPerDayText,
} from './format'
import { GARDIMAX, NASONEX, SINUPRET } from './testing'

describe('format', () => {
  it('declines units by amount', () => {
    expect(doseText('tablet', 1)).toBe('1 таблетка')
    expect(doseText('tablet', 2)).toBe('2 таблетки')
    expect(doseText('tablet', 8)).toBe('8 таблеток')
    expect(doseText('tablet', 21)).toBe('21 таблетка')
    expect(doseText('tablet', 0.5)).toBe('0,5 таблетки')
    expect(doseText('spray', 1)).toBe('1 пшик')
    expect(doseText('spray', 2)).toBe('2 пшика')
    expect(doseText('spray', 104)).toBe('104 пшика')
    expect(doseText('spray', 11)).toBe('11 пшиков')
    expect(doseText('drops', 5)).toBe('5 капель')
    expect(doseText('capsule', 1)).toBe('1 капсула')
    expect(doseText('injection', 3)).toBe('3 укола')
    expect(doseText('liquid', 2.5)).toBe('2,5 мл')
    expect(doseText('other', 2)).toBe('2 дозы')
    expect(formatAmount(1.25)).toBe('1,25')
  })

  it('describes the schedule', () => {
    expect(timesPerDayText(1)).toBe('1 раз в день')
    expect(timesPerDayText(3)).toBe('3 раза в день')
    expect(timesPerDayText(5)).toBe('5 раз в день')
    expect(scheduleText(GARDIMAX)).toBe('3 раза в день · 10:00, 16:00, 22:00')
    expect(scheduleText(NASONEX)).toBe('2 раза в день · 10:00, 22:00')
    expect(scheduleText(SINUPRET)).toBe('3 раза в день · 10:00, 16:00, 22:00 · до 31 дек.')
  })

  it('names days', () => {
    expect(dayTitle('2026-12-18')).toBe('Пятница, 18 декабря')
    expect(sinceText('2026-12-13')).toBe('с воскресенья')
    expect(daysText(1)).toBe('1 день')
    expect(daysText(2)).toBe('2 дня')
    expect(daysText(12)).toBe('12 дней')
  })
})

import { describe, expect, it } from 'vitest'

import {
  addDays,
  addMinutesInDay,
  datesBetween,
  isIsoDate,
  isValidTimeZone,
  localMoment,
  monthsBetween,
  previousMonth,
  weekdayIndex,
} from './time'

describe('localMoment', () => {
  it('reads the wall clock of the zone', () => {
    // 2026-12-18 11:06 UTC is 12:06 in Warsaw (CET, +1).
    expect(localMoment(Date.UTC(2026, 11, 18, 11, 6), 'Europe/Warsaw')).toEqual({
      date: '2026-12-18',
      time: '12:06',
      minutes: 726,
    })
    expect(localMoment(Date.UTC(2026, 11, 18, 23, 30), 'Europe/Warsaw').date).toBe('2026-12-19')
    expect(localMoment(Date.UTC(2026, 11, 18, 23, 30), 'America/New_York').date).toBe('2026-12-18')
  })

  it('follows the spring-forward gap in Warsaw', () => {
    // 2026-03-29: 02:00 CET jumps to 03:00 CEST at 01:00 UTC.
    expect(localMoment(Date.UTC(2026, 2, 29, 0, 59), 'Europe/Warsaw').time).toBe('01:59')
    expect(localMoment(Date.UTC(2026, 2, 29, 1, 0), 'Europe/Warsaw').time).toBe('03:00')
  })

  it('follows the fall-back repeat in Warsaw', () => {
    // 2026-10-25: 03:00 CEST falls back to 02:00 CET at 01:00 UTC.
    expect(localMoment(Date.UTC(2026, 9, 25, 0, 30), 'Europe/Warsaw').time).toBe('02:30')
    expect(localMoment(Date.UTC(2026, 9, 25, 1, 30), 'Europe/Warsaw').time).toBe('02:30')
    expect(localMoment(Date.UTC(2026, 9, 25, 22, 59), 'Europe/Warsaw')).toMatchObject({
      date: '2026-10-25',
      time: '23:59',
    })
  })

  it('prints midnight as 00:00', () => {
    expect(localMoment(Date.UTC(2026, 11, 17, 23, 0), 'Europe/Warsaw')).toEqual({
      date: '2026-12-18',
      time: '00:00',
      minutes: 0,
    })
  })
})

describe('calendar helpers', () => {
  it('validates zones and dates', () => {
    expect(isValidTimeZone('Europe/Warsaw')).toBe(true)
    expect(isValidTimeZone('Mars/Olympus')).toBe(false)
    expect(isIsoDate('2026-02-28')).toBe(true)
    expect(isIsoDate('2026-02-30')).toBe(false)
    expect(isIsoDate('2026-2-3')).toBe(false)
  })

  it('walks days, months and weekdays across boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(datesBetween('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ])
    expect(datesBetween('2026-12-02', '2026-12-01')).toEqual([])
    expect(previousMonth('2027-01')).toBe('2026-12')
    expect(monthsBetween('2026-11-20', '2027-01-03')).toEqual(['2026-11', '2026-12', '2027-01'])
    expect(weekdayIndex('2026-12-18')).toBe(4) // Friday
    expect(weekdayIndex('2026-12-20')).toBe(6) // Sunday
  })

  it('keeps a move inside the day', () => {
    expect(addMinutesInDay('22:00', 30)).toBe('22:30')
    expect(addMinutesInDay('23:45', 30)).toBe('23:59')
  })
})

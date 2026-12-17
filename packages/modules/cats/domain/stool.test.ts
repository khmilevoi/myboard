import { describe, expect, it } from 'vitest'

import {
  StoolEventsSchema,
  activeStools,
  stoolAlerts,
  stoolDays,
  stoolStatus,
  stoolSummary,
  todayLatestStool,
  worstStoolScore,
  type StoolEntry,
  type StoolEvent,
} from './stool'

const ZONE = 'Europe/Warsaw'
const KARINA = { accountId: 'a1', name: 'Карина' }
const LESHA = { accountId: 'a2', name: 'Леша' }
const HOUR = 3_600_000

/** Epoch ms of a Warsaw wall-clock time. */
const at = (iso: string) => Temporal.PlainDateTime.from(iso).toZonedDateTime(ZONE).epochMilliseconds

let seq = 0
function entry(iso: string, score: number, patch: Partial<StoolEntry> = {}): StoolEntry {
  seq += 1
  return {
    id: `s${seq}`,
    ts: seq,
    op: 'log',
    at: at(iso),
    score,
    blood: false,
    mucus: false,
    createdBy: KARINA,
    ...patch,
  }
}

const D = (iso: string) => Temporal.PlainDate.from(iso)

describe('StoolEventsSchema', () => {
  it('drops a malformed element instead of the whole log', () => {
    const good = entry('2026-12-17T08:40', 2)
    const parsed = StoolEventsSchema.parse([good, { op: 'log', score: 9 }, 'junk'])
    expect(parsed).toEqual([good])
  })
})

describe('activeStools', () => {
  it('applies a removal by the same author and lists newest first, ties by write time', () => {
    const a = entry('2026-12-16T08:00', 2)
    const b = entry('2026-12-17T08:00', 3)
    const c = entry('2026-12-17T08:00', 4)
    const removal: StoolEvent = {
      id: 'r1',
      ts: 99,
      op: 'remove',
      entryId: a.id,
      createdBy: KARINA,
    }
    expect(activeStools([a, b, c, removal]).map((e) => e.id)).toEqual([c.id, b.id])
  })

  it('ignores a removal by another account or of an unknown id', () => {
    const a = entry('2026-12-16T08:00', 2)
    const foreign: StoolEvent = { id: 'r1', ts: 9, op: 'remove', entryId: a.id, createdBy: LESHA }
    const unknown: StoolEvent = { id: 'r2', ts: 9, op: 'remove', entryId: 'x', createdBy: KARINA }
    expect(activeStools([a, foreign, unknown]).map((e) => e.id)).toEqual([a.id])
  })

  it('never removes an unattributed entry', () => {
    const a = entry('2026-12-16T08:00', 2, { createdBy: null })
    const removal: StoolEvent = { id: 'r1', ts: 9, op: 'remove', entryId: a.id, createdBy: null }
    expect(activeStools([a, removal])).toHaveLength(1)
  })
})

describe('todayLatestStool', () => {
  const today = D('2026-12-17')

  it('takes the greatest `at` of the day, a tie going to the later write, unsorted input', () => {
    const early = entry('2026-12-17T07:00', 5)
    const first = entry('2026-12-17T09:00', 3)
    const second = entry('2026-12-17T09:00', 4)
    expect(todayLatestStool([second, early, first], today, ZONE)).toBe(second)
  })

  it('counts the day in the duty zone, not UTC', () => {
    // 00:30 in Warsaw is still the 16th in UTC; 23:30 on the 16th in Warsaw is not today.
    const justAfterMidnight = entry('2026-12-17T00:30', 2)
    const lateYesterday = entry('2026-12-16T23:30', 6)
    expect(todayLatestStool([lateYesterday, justAfterMidnight], today, ZONE)).toBe(
      justAfterMidnight,
    )
    expect(todayLatestStool([lateYesterday], today, ZONE)).toBeNull()
    expect(todayLatestStool([entry('2026-12-18T00:10', 3)], today, ZONE)).toBeNull()
  })

  it('skips a removed entry once `activeStools` folded it away', () => {
    const kept = entry('2026-12-17T08:00', 2)
    const removed = entry('2026-12-17T10:00', 7)
    const removal: StoolEvent = {
      id: 'r-today',
      ts: 1_000,
      op: 'remove',
      entryId: removed.id,
      createdBy: KARINA,
    }
    expect(todayLatestStool(activeStools([kept, removed, removal]), today, ZONE)).toBe(kept)
  })

  it('picks the newest across several cats’ entries', () => {
    const ofelia = entry('2026-12-17T08:00', 2)
    const busya = entry('2026-12-17T11:00', 5)
    expect(todayLatestStool([ofelia, busya], today, ZONE)).toBe(busya)
    expect(todayLatestStool([], today, ZONE)).toBeNull()
  })
})

describe('stoolStatus', () => {
  it.each([
    [1, 'watch'],
    [2, 'ok'],
    [3, 'ok'],
    [4, 'watch'],
    [5, 'loose'],
    [6, 'loose'],
    [7, 'loose'],
  ] as const)('scores %i as %s', (score, status) => {
    expect(stoolStatus({ score, blood: false, mucus: false })).toBe(status)
  })

  it('is blood whatever the score, and mucus is at least watch', () => {
    expect(stoolStatus({ score: 2, blood: true, mucus: false })).toBe('blood')
    expect(stoolStatus({ score: 7, blood: true, mucus: true })).toBe('blood')
    expect(stoolStatus({ score: 2, blood: false, mucus: true })).toBe('watch')
    expect(stoolStatus({ score: 6, blood: false, mucus: true })).toBe('loose')
  })
})

describe('worstStoolScore', () => {
  it('picks the score furthest from 2, a tie going to the higher', () => {
    expect(worstStoolScore([])).toBeNull()
    expect(worstStoolScore([2, 3, 2])).toBe(3)
    expect(worstStoolScore([1, 3])).toBe(3)
    expect(worstStoolScore([1, 2])).toBe(1)
    expect(worstStoolScore([4, 1, 5])).toBe(5)
  })
})

describe('stoolDays', () => {
  it('gives each of the days ending today its worst score, count, blood and mucus', () => {
    const entries = [
      entry('2026-12-17T08:40', 2),
      entry('2026-12-16T19:02', 3),
      entry('2026-12-16T07:15', 2, { mucus: true }),
      entry('2026-12-14T21:10', 5, { blood: true }),
      // 00:30 Warsaw on the 15th is still the 14th in UTC: the day follows the zone.
      entry('2026-12-15T00:30', 4),
      entry('2026-12-10T08:00', 7),
    ]
    expect(stoolDays(entries, D('2026-12-17'), 4, ZONE)).toEqual([
      { date: '2026-12-14', worst: 5, count: 1, blood: true, mucus: false },
      { date: '2026-12-15', worst: 4, count: 1, blood: false, mucus: false },
      { date: '2026-12-16', worst: 3, count: 2, blood: false, mucus: true },
      { date: '2026-12-17', worst: 2, count: 1, blood: false, mucus: false },
    ])
  })

  it('leaves a day without entries empty', () => {
    expect(stoolDays([], D('2026-12-17'), 1, ZONE)).toEqual([
      { date: '2026-12-17', worst: null, count: 0, blood: false, mucus: false },
    ])
  })
})

describe('stoolSummary', () => {
  it('averages, shares and counts blood days over the 14 days ending today', () => {
    const entries = [
      entry('2026-12-17T08:40', 2),
      entry('2026-12-16T08:00', 3, { blood: true }),
      entry('2026-12-16T20:00', 5, { blood: true }),
      entry('2026-12-04T08:00', 4),
      // Outside: the 3rd is the 15th day back.
      entry('2026-12-03T08:00', 7, { blood: true }),
    ]
    expect(stoolSummary(entries, D('2026-12-17'), ZONE)).toEqual({
      count: 4,
      average: 3.5,
      normalShare: 0.5,
      bloodDays: 1,
    })
  })

  it('has no average or share without entries', () => {
    expect(stoolSummary([], D('2026-12-17'), ZONE)).toEqual({
      count: 0,
      average: null,
      normalShare: null,
      bloodDays: 0,
    })
  })
})

describe('stoolAlerts', () => {
  const NOW = at('2026-12-17T12:00')
  const newestFirst = (entries: StoolEntry[]) => activeStools(entries)

  it('says nothing without entries, even after 48 hours', () => {
    expect(stoolAlerts([], NOW, ZONE)).toEqual([])
  })

  it('warns once more than 48 hours passed since the latest entry', () => {
    const latest = entry('2026-12-15T11:00', 2)
    expect(stoolAlerts([latest], NOW, ZONE)).toEqual([
      { kind: 'noStool', level: 'warn', at: latest.at, hours: 49 },
    ])
    expect(stoolAlerts([entry('2026-12-15T12:00', 2)], NOW, ZONE)).toEqual([])
    expect(stoolAlerts([entry('2026-12-15T12:00', 2)], NOW + 1, ZONE)).toHaveLength(1)
  })

  it('raises blood in the last 7 calendar days, with its latest time', () => {
    const older = entry('2026-12-11T09:00', 2, { blood: true })
    const recent = entry('2026-12-14T21:10', 3, { blood: true })
    const today = entry('2026-12-17T08:00', 2)
    expect(stoolAlerts(newestFirst([older, recent, today]), NOW, ZONE)).toEqual([
      { kind: 'blood', level: 'alarm', at: recent.at },
    ])
    // The 10th is the 8th day back: outside the week.
    expect(
      stoolAlerts(newestFirst([entry('2026-12-10T09:00', 2, { blood: true }), today]), NOW, ZONE),
    ).toEqual([])
  })

  it('warns about mucus in the last 7 days', () => {
    const mucus = entry('2026-12-16T09:00', 2, { mucus: true })
    expect(stoolAlerts(newestFirst([mucus]), NOW, ZONE)).toEqual([
      { kind: 'mucus', level: 'warn', at: mucus.at },
    ])
  })

  it('raises three loose entries in a row, and not two', () => {
    const three = [
      entry('2026-12-17T08:00', 5),
      entry('2026-12-16T20:00', 7),
      entry('2026-12-16T08:00', 6),
    ]
    expect(stoolAlerts(newestFirst(three), NOW, ZONE)).toEqual([
      { kind: 'looseStreak', level: 'alarm' },
    ])
    const broken = [...three.slice(0, 2), entry('2026-12-16T09:00', 3)]
    expect(stoolAlerts(newestFirst(broken), NOW, ZONE)).toEqual([])
  })

  it('orders the alarms before the warnings', () => {
    const entries = newestFirst([
      entry('2026-12-14T08:00', 6, { mucus: true }),
      entry('2026-12-14T20:00', 5, { blood: true }),
      entry('2026-12-15T08:00', 7),
    ])
    expect(stoolAlerts(entries, NOW + 2 * 24 * HOUR, ZONE).map((alert) => alert.kind)).toEqual([
      'blood',
      'looseStreak',
      'mucus',
      'noStool',
    ])
  })
})

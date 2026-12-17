import { describe, expect, it } from 'vitest'

import {
  STOOL_SCALE,
  formatStoolAverage,
  formatStoolDayHeading,
  formatStoolShare,
  formatStoolWhen,
  stoolAlertText,
  stoolPillText,
  stoolTodayText,
} from './stool-format'

const at = (iso: string) =>
  Temporal.PlainDateTime.from(iso).toZonedDateTime('Europe/Warsaw').epochMilliseconds
// Thursday 2026-12-17, 12:00 in Warsaw.
const NOW = at('2026-12-17T12:00')
const D = (iso: string) => Temporal.PlainDate.from(iso)

describe('stool format', () => {
  it('notes today’s entry with its label, then its flags', () => {
    expect(stoolTodayText({ score: 3, blood: false, mucus: false })).toBe('Сегодня: 3 · норма')
    expect(stoolTodayText({ score: 5, blood: true, mucus: true })).toBe(
      'Сегодня: 5 · кашица · кровь · слизь',
    )
  })

  it('holds the seven approved labels in order', () => {
    expect(STOOL_SCALE.map((item) => `${item.score} ${item.label}`)).toEqual([
      '1 твёрдый',
      '2 идеал',
      '3 норма',
      '4 мягкий',
      '5 кашица',
      '6 жидкий',
      '7 вода',
    ])
  })

  it('lets blood, then mucus, outrank the score in the pill', () => {
    expect(stoolPillText({ score: 2, blood: false, mucus: false })).toBe('идеал')
    expect(stoolPillText({ score: 2, blood: false, mucus: true })).toBe('слизь')
    expect(stoolPillText({ score: 5, blood: true, mucus: true })).toBe('кровь')
  })

  it('says today, yesterday, or the date, in Warsaw time', () => {
    expect(formatStoolWhen(at('2026-12-17T08:40'), NOW)).toBe('сегодня 08:40')
    expect(formatStoolWhen(at('2026-12-16T21:10'), NOW)).toBe('вчера 21:10')
    expect(formatStoolWhen(at('2026-12-14T07:05'), NOW)).toBe('14 дек 07:05')
  })

  it('heads the history days', () => {
    expect(formatStoolDayHeading(D('2026-12-17'), D('2026-12-17'))).toBe('Сегодня, чт 17 дек')
    expect(formatStoolDayHeading(D('2026-12-16'), D('2026-12-17'))).toBe('Вчера, ср 16 дек')
    expect(formatStoolDayHeading(D('2026-12-14'), D('2026-12-17'))).toBe('Пн 14 дек')
  })

  it('words every alert', () => {
    expect(stoolAlertText({ kind: 'blood', level: 'alarm', at: at('2026-12-14T21:10') }, NOW)).toBe(
      'Кровь в понедельник. Если повторится — к ветеринару.',
    )
    expect(stoolAlertText({ kind: 'blood', level: 'alarm', at: at('2026-12-17T08:00') }, NOW)).toBe(
      'Кровь сегодня. Если повторится — к ветеринару.',
    )
    expect(stoolAlertText({ kind: 'looseStreak', level: 'alarm' }, NOW)).toBe(
      'Жидкий стул три раза подряд — к ветеринару.',
    )
    expect(stoolAlertText({ kind: 'mucus', level: 'warn', at: at('2026-12-16T08:00') }, NOW)).toBe(
      'Слизь вчера. Понаблюдайте за следующим стулом.',
    )
    expect(
      stoolAlertText(
        { kind: 'noStool', level: 'warn', at: at('2026-12-15T08:40'), hours: 51 },
        NOW,
      ),
    ).toBe('Нет стула 2 дня (с вт 08:40)')
    expect(
      stoolAlertText(
        { kind: 'noStool', level: 'warn', at: at('2026-12-12T08:40'), hours: 123 },
        NOW,
      ),
    ).toBe('Нет стула 5 дней (с сб 08:40)')
  })

  it('formats the summary figures', () => {
    expect(formatStoolAverage(2.875)).toBe('2,9')
    expect(formatStoolShare(0.8181)).toBe('82%')
  })
})

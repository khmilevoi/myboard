import { describe, expect, it } from 'vitest'

import { formatGenitiveNumeral } from './ru-count'

describe('formatGenitiveNumeral', () => {
  it.each([
    [1, 'одного'],
    [2, 'двух'],
    [3, 'трёх'],
    [4, 'четырёх'],
    [8, 'восьми'],
    [11, 'одиннадцати'],
    [12, 'двенадцати'],
    [19, 'девятнадцати'],
    [20, 'двадцати'],
    [21, '21'],
  ])('%i -> %s', (count, expected) => {
    expect(formatGenitiveNumeral(count)).toBe(expected)
  })
})

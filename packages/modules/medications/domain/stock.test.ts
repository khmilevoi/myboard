import { describe, expect, it } from 'vitest'

import {
  applyStockDelta,
  daysLeft,
  isLowStock,
  stockDelta,
  stockLineText,
  stockTagText,
} from './stock'
import { GARDIMAX, NASONEX, SINUPRET } from './testing'

describe('stock', () => {
  it('counts days and «мало» below three days', () => {
    expect(daysLeft(8, SINUPRET)).toBe(1)
    expect(isLowStock(8, SINUPRET)).toBe(true)
    expect(isLowStock(18, SINUPRET)).toBe(false)
    expect(stockTagText(SINUPRET, 8)).toBe('осталось 8 · на 1 день')
    expect(stockTagText(NASONEX, 104)).toBe('запас 104 пшика')
    expect(stockTagText(GARDIMAX, null)).toBe('запас не задан')
    expect(stockLineText(SINUPRET, 8)).toBe('8 таблеток · на 1 день')
  })

  it('a taken dose goes out, its undo comes back, never below zero', () => {
    expect(stockDelta({ status: 'pending', amount: 2 }, { status: 'taken', amount: 2 })).toBe(-2)
    expect(stockDelta({ status: 'taken', amount: 2 }, { status: 'pending', amount: 2 })).toBe(2)
    expect(stockDelta({ status: 'taken', amount: 2 }, { status: 'taken', amount: 1 })).toBe(1)
    expect(stockDelta({ status: 'skipped', amount: 2 }, { status: 'skipped', amount: 2 })).toBe(0)
    expect(applyStockDelta(1, -2)).toBe(0)
    expect(applyStockDelta(0.3, -0.25)).toBe(0.05)
  })
})

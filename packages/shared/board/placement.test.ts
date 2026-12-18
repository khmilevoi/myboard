import { describe, expect, it } from 'vitest'

import { placeInstance, removeInstanceFromBoard, makeLayout, nextLayoutY } from './placement'
import type { BoardSnapshot } from './types'

const size = { w: 6, h: 5, minW: 2, minH: 3 }

describe('placeInstance', () => {
  it('prepends the instance and its layout item below the lowest item', () => {
    const board: BoardSnapshot = {
      id: 'b',
      name: 'B',
      instances: [{ id: 'a', typeId: 't' }],
      layout: [
        { i: 'a', x: 0, y: 0, w: 1, h: 4 },
        { i: 'c', x: 0, y: 2, w: 1, h: 8 },
      ],
    }
    const next = placeInstance(board, { id: 'n', typeId: 'x' }, size)
    expect(next.instances[0]).toEqual({ id: 'n', typeId: 'x' })
    expect(next.layout[0]).toEqual({ i: 'n', x: 0, y: 10, w: 6, h: 5, minW: 2, minH: 3 })
    expect(next.layout).toHaveLength(3)
  })

  it('puts the first item at y 0', () => {
    const board: BoardSnapshot = { id: 'b', name: 'B', instances: [], layout: [] }
    expect(nextLayoutY(board.layout)).toBe(0)
    expect(placeInstance(board, { id: 'n', typeId: 'x' }, size).layout[0]?.y).toBe(0)
  })

  it('keeps unknown keys and leaves mobileLayout alone', () => {
    const board = {
      id: 'b',
      name: 'B',
      instances: [],
      layout: [],
      mobileLayout: [{ i: 'q', x: 0, y: 0, w: 1, h: 1 }],
      future: 42,
    } as BoardSnapshot
    const next = placeInstance(board, { id: 'n', typeId: 'x' }, size)
    expect(next.mobileLayout).toEqual(board.mobileLayout)
    expect((next as Record<string, unknown>).future).toBe(42)
  })
})

describe('makeLayout', () => {
  it('copies the default size', () => {
    expect(makeLayout('i', 3, size)).toEqual({ i: 'i', x: 0, y: 3, w: 6, h: 5, minW: 2, minH: 3 })
  })
})

describe('removeInstanceFromBoard', () => {
  it('removes from instances, layout and mobileLayout', () => {
    const board: BoardSnapshot = {
      id: 'b',
      name: 'B',
      instances: [
        { id: 'a', typeId: 't' },
        { id: 'c', typeId: 't' },
      ],
      layout: [
        { i: 'a', x: 0, y: 0, w: 1, h: 1 },
        { i: 'c', x: 0, y: 1, w: 1, h: 1 },
      ],
      mobileLayout: [{ i: 'a', x: 0, y: 0, w: 1, h: 1 }],
    }
    const next = removeInstanceFromBoard(board, 'a')
    expect(next.instances).toEqual([{ id: 'c', typeId: 't' }])
    expect(next.layout.map((l) => l.i)).toEqual(['c'])
    expect(next.mobileLayout).toEqual([])
  })

  it('adds no mobileLayout when there was none', () => {
    const board: BoardSnapshot = {
      id: 'b',
      name: 'B',
      instances: [{ id: 'a', typeId: 't' }],
      layout: [{ i: 'a', x: 0, y: 0, w: 1, h: 1 }],
    }
    const next = removeInstanceFromBoard(board, 'a')
    expect(JSON.parse(JSON.stringify(next))).toEqual({
      id: 'b',
      name: 'B',
      instances: [],
      layout: [],
    })
  })
})

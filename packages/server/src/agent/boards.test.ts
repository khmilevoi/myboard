import type { BoardSnapshots } from '@shared/board/types'
import type { ServerWidgetCatalogEntry } from '@shared/widgets/catalog'
import { describe, expect, it } from 'vitest'

import { EVENTS_CHANNEL } from '../storage/handlers'
import { createMemoryOps, createMemoryPubSub, type MemoryOps } from '../test/memory-ops'
import { BOARDS_KEY, placeWidget, readBoards, removeWidget, toAgentBoards } from './boards'
import {
  BoardNotFoundError,
  BoardsUnreadableError,
  InstanceNotFoundError,
  NoSharedBoardError,
  UnknownWidgetTypeError,
} from './errors'

const catalog: readonly ServerWidgetCatalogEntry[] = [
  {
    typeId: 'cats',
    title: 'Кошки',
    description: 'Cats',
    group: 'pets',
    defaultSize: { w: 4, h: 8, minW: 2, minH: 3 },
    modules: ['cats'],
    hasServerEvents: false,
  },
  {
    typeId: 'clock',
    title: 'Часы',
    description: 'Clock',
    group: 'general',
    defaultSize: { w: 2, h: 3 },
    modules: [],
    hasServerEvents: false,
  },
]

function makeSetup(boards?: unknown) {
  const pubsub = createMemoryPubSub()
  const ops = createMemoryOps(pubsub)
  const events: { key: string; value: unknown }[] = []
  pubsub.subscribe(EVENTS_CHANNEL, (message) => {
    events.push(JSON.parse(message) as { key: string; value: unknown })
  })
  let next = 0
  const makeId = () => {
    next += 1
    return `new-${next}`
  }
  const seed = async () => {
    if (boards !== undefined) await ops.set(BOARDS_KEY, JSON.stringify(boards))
  }
  return { ops, events, makeId, seed }
}

async function stored(ops: MemoryOps): Promise<BoardSnapshots> {
  return JSON.parse((await ops.get(BOARDS_KEY)) ?? 'null') as BoardSnapshots
}

const homeBoard = {
  id: 'home',
  name: 'Home',
  instances: [
    { id: 'a', typeId: 'clock' },
    { id: 'b', typeId: 'cats' },
  ],
  layout: [
    { i: 'a', x: 0, y: 0, w: 2, h: 4 },
    { i: 'b', x: 2, y: 2, w: 4, h: 8 },
  ],
  mobileLayout: [
    { i: 'b', x: 0, y: 0, w: 4, h: 8 },
    { i: 'a', x: 0, y: 8, w: 2, h: 4 },
  ],
}
const otherBoard = { id: 'other', name: 'Other', instances: [], layout: [] }

describe('readBoards', () => {
  it('reads an absent key as no boards', async () => {
    const { ops } = makeSetup()
    expect(await readBoards(ops)).toEqual([])
  })

  it('answers BoardsUnreadableError for a value that fails the schema', async () => {
    const { ops, seed } = makeSetup([{ id: 1 }])
    await seed()
    expect(await readBoards(ops)).toBeInstanceOf(BoardsUnreadableError)
  })

  it('answers BoardsUnreadableError for a value that is not JSON', async () => {
    const { ops } = makeSetup()
    await ops.set(BOARDS_KEY, '{not json')
    expect(await readBoards(ops)).toBeInstanceOf(BoardsUnreadableError)
  })
})

describe('toAgentBoards', () => {
  it('marks the first board default and titles instances from the catalog', () => {
    const boards: BoardSnapshots = [
      { ...homeBoard, instances: [...homeBoard.instances, { id: 'z', typeId: 'gone' }] },
      otherBoard,
    ]
    expect(toAgentBoards(boards, catalog)).toEqual({
      boards: [
        {
          id: 'home',
          name: 'Home',
          isDefault: true,
          instances: [
            { id: 'a', typeId: 'clock', title: 'Часы' },
            { id: 'b', typeId: 'cats', title: 'Кошки' },
            { id: 'z', typeId: 'gone', title: null },
          ],
        },
        { id: 'other', name: 'Other', isDefault: false, instances: [] },
      ],
    })
  })
})

describe('placeWidget', () => {
  it('places below the lowest item and prepends', async () => {
    const { ops, events, makeId, seed } = makeSetup([homeBoard, otherBoard])
    await seed()

    const placed = await placeWidget({ ops, catalog, boardId: 'home', typeId: 'cats', makeId })

    expect(placed).toEqual({
      boardId: 'home',
      instance: { id: 'new-1', typeId: 'cats', title: 'Кошки' },
    })
    const [home, other] = await stored(ops)
    expect(home!.instances[0]).toEqual({ id: 'new-1', typeId: 'cats' })
    expect(home!.layout[0]).toEqual({ i: 'new-1', x: 0, y: 10, w: 4, h: 8, minW: 2, minH: 3 })
    expect(home!.layout).toHaveLength(3)
    expect(home!.mobileLayout).toEqual(homeBoard.mobileLayout)
    expect(other).toEqual(otherBoard)
    expect(events).toEqual([{ key: BOARDS_KEY, value: await stored(ops) }])
  })

  it('answers NoSharedBoardError on empty storage', async () => {
    const { ops, events, makeId } = makeSetup()
    const placed = await placeWidget({ ops, catalog, boardId: 'local', typeId: 'cats', makeId })
    expect(placed).toBeInstanceOf(NoSharedBoardError)
    expect((placed as NoSharedBoardError).status).toBe(404)
    expect((placed as NoSharedBoardError).code).toBe('no_shared_board')
    expect((placed as NoSharedBoardError).message).toBe(
      'No shared board exists; create one on the board first',
    )
    expect(await ops.get(BOARDS_KEY)).toBeNull()
    expect(events).toEqual([])
  })

  it('answers NoSharedBoardError for an empty board list', async () => {
    const { ops, makeId, seed } = makeSetup([])
    await seed()
    const placed = await placeWidget({ ops, catalog, boardId: 'local', typeId: 'cats', makeId })
    expect(placed).toBeInstanceOf(NoSharedBoardError)
  })

  it('answers BoardNotFoundError for an unknown boardId', async () => {
    const { ops, events, makeId, seed } = makeSetup([homeBoard])
    await seed()
    const placed = await placeWidget({ ops, catalog, boardId: 'nope', typeId: 'cats', makeId })
    expect(placed).toBeInstanceOf(BoardNotFoundError)
    expect((placed as BoardNotFoundError).status).toBe(404)
    expect((placed as BoardNotFoundError).code).toBe('board_not_found')
    expect(events).toEqual([])
  })

  it('answers UnknownWidgetTypeError for an unknown typeId', async () => {
    const { ops, events, makeId, seed } = makeSetup([homeBoard])
    await seed()
    const placed = await placeWidget({ ops, catalog, boardId: 'home', typeId: 'nope', makeId })
    expect(placed).toBeInstanceOf(UnknownWidgetTypeError)
    expect((placed as UnknownWidgetTypeError).status).toBe(422)
    expect((placed as UnknownWidgetTypeError).code).toBe('unknown_widget_type')
    expect(await stored(ops)).toEqual([homeBoard])
    expect(events).toEqual([])
  })

  it('lands both of two concurrent calls, each publishing one event', async () => {
    const { ops, events, makeId, seed } = makeSetup([homeBoard])
    await seed()

    const results = await Promise.all([
      placeWidget({ ops, catalog, boardId: 'home', typeId: 'cats', makeId }),
      placeWidget({ ops, catalog, boardId: 'home', typeId: 'clock', makeId }),
    ])

    expect(results.every((result) => !(result instanceof Error))).toBe(true)
    const [home] = await stored(ops)
    const ids = home!.instances.map((instance) => instance.id)
    expect(ids).toEqual(expect.arrayContaining(['new-1', 'new-2', 'a', 'b']))
    expect(ids).toHaveLength(4)
    expect(home!.layout.map((item) => item.i)).toEqual(
      expect.arrayContaining(['new-1', 'new-2', 'a', 'b']),
    )
    expect(events).toHaveLength(2)
    expect(events[1]).toEqual({ key: BOARDS_KEY, value: await stored(ops) })
  })

  it('keeps an unknown extra board field', async () => {
    const { ops, makeId, seed } = makeSetup([{ ...homeBoard, futureField: { keep: true } }])
    await seed()
    const placed = await placeWidget({ ops, catalog, boardId: 'home', typeId: 'clock', makeId })
    expect(placed).not.toBeInstanceOf(Error)
    const [home] = await stored(ops)
    expect((home as Record<string, unknown>).futureField).toEqual({ keep: true })
  })

  it('answers BoardsUnreadableError and writes nothing when the stored value is broken', async () => {
    const { ops, events, makeId, seed } = makeSetup({ not: 'an array' })
    await seed()
    const placed = await placeWidget({ ops, catalog, boardId: 'home', typeId: 'cats', makeId })
    expect(placed).toBeInstanceOf(BoardsUnreadableError)
    expect((placed as BoardsUnreadableError).status).toBe(500)
    expect((placed as BoardsUnreadableError).code).toBe('boards_unreadable')
    expect(await ops.get(BOARDS_KEY)).toBe(JSON.stringify({ not: 'an array' }))
    expect(events).toEqual([])
  })
})

describe('removeWidget', () => {
  it('removes from instances, layout and mobileLayout', async () => {
    const { ops, events, seed } = makeSetup([homeBoard, otherBoard])
    await seed()

    const removed = await removeWidget({ ops, boardId: 'home', instanceId: 'b' })

    expect(removed).toBeUndefined()
    const [home, other] = await stored(ops)
    expect(home).toEqual({
      ...homeBoard,
      instances: [{ id: 'a', typeId: 'clock' }],
      layout: [{ i: 'a', x: 0, y: 0, w: 2, h: 4 }],
      mobileLayout: [{ i: 'a', x: 0, y: 8, w: 2, h: 4 }],
    })
    expect(other).toEqual(otherBoard)
    expect(events).toEqual([{ key: BOARDS_KEY, value: await stored(ops) }])
  })

  it('adds no mobileLayout to a board that has none', async () => {
    const { ops, seed } = makeSetup([otherBoard, { ...homeBoard, mobileLayout: undefined }])
    await seed()
    await removeWidget({ ops, boardId: 'home', instanceId: 'a' })
    const [, home] = await stored(ops)
    expect(Object.hasOwn(home!, 'mobileLayout')).toBe(false)
  })

  it('answers InstanceNotFoundError for an unknown instance', async () => {
    const { ops, events, seed } = makeSetup([homeBoard])
    await seed()
    const removed = await removeWidget({ ops, boardId: 'home', instanceId: 'nope' })
    expect(removed).toBeInstanceOf(InstanceNotFoundError)
    expect((removed as InstanceNotFoundError).status).toBe(404)
    expect((removed as InstanceNotFoundError).code).toBe('instance_not_found')
    expect(events).toEqual([])
  })

  it('answers BoardNotFoundError for an unknown board', async () => {
    const { ops, seed } = makeSetup([homeBoard])
    await seed()
    const removed = await removeWidget({ ops, boardId: 'nope', instanceId: 'a' })
    expect(removed).toBeInstanceOf(BoardNotFoundError)
  })

  it('answers NoSharedBoardError on empty storage', async () => {
    const { ops } = makeSetup()
    const removed = await removeWidget({ ops, boardId: 'local', instanceId: 'a' })
    expect(removed).toBeInstanceOf(NoSharedBoardError)
  })
})

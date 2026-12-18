import type { AgentBoards, AgentInstance, AgentPlaced } from '@shared/agent/contract'
import { placeInstance, removeInstanceFromBoard } from '@shared/board/placement'
import { BoardSnapshotsShema, type BoardSnapshots } from '@shared/board/types'
import { JSONParseError, safeParse } from '@shared/json'
import type { ServerWidgetCatalogEntry } from '@shared/widgets/catalog'

import { publishChange } from '../storage/handlers'
import { runExclusive } from '../storage/key-lock'
import type { ValkeyOps } from '../storage/valkey'
import {
  BoardNotFoundError,
  BoardsStorageError,
  BoardsUnreadableError,
  InstanceNotFoundError,
  NoSharedBoardError,
  UnknownWidgetTypeError,
  type AgentBoardError,
} from './errors'

/**
 * The shared board record: namespace `root:` + relative key `boards` (board-storage.ts on the
 * client). A persistence contract — never derive it differently.
 */
export const BOARDS_KEY = 'root:boards'

/** Reads every shared board; an absent key is no boards. The device-local board is never here. */
export async function readBoards(
  ops: ValkeyOps,
): Promise<BoardsStorageError | BoardsUnreadableError | BoardSnapshots> {
  const raw = await ops
    .get(BOARDS_KEY)
    .catch((cause) => new BoardsStorageError({ operation: 'read', cause }))
  if (raw instanceof Error) return raw
  if (raw === null) return []

  const json = safeParse(raw)
  if (json instanceof JSONParseError) return new BoardsUnreadableError({ cause: json })

  // Loose snapshots: unknown board fields pass through and are written back untouched.
  const parsed = BoardSnapshotsShema.safeParse(json)
  if (!parsed.success) return new BoardsUnreadableError({ cause: parsed.error })
  return parsed.data
}

/** Agent view of the boards: the first board is the default; an unknown type has no title. */
export function toAgentBoards(
  boards: BoardSnapshots,
  catalog: readonly ServerWidgetCatalogEntry[],
): AgentBoards {
  const titles = new Map(catalog.map((entry) => [entry.typeId, entry.title]))
  return {
    boards: boards.map((board, index) => ({
      id: board.id,
      name: board.name,
      isDefault: index === 0,
      instances: board.instances.map(
        (instance): AgentInstance => ({
          id: instance.id,
          typeId: instance.typeId,
          title: titles.get(instance.typeId) ?? null,
        }),
      ),
    })),
  }
}

/** Finds the target board among the shared ones, or says why it cannot be reached. */
function findBoard(boards: BoardSnapshots, boardId: string) {
  if (boards.length === 0) return new NoSharedBoardError()
  const board = boards.find((candidate) => candidate.id === boardId)
  if (board === undefined) return new BoardNotFoundError({ boardId })
  return board
}

/** Writes the whole board list and publishes the one storage event open boards update from. */
async function writeBoards(ops: ValkeyOps, boards: BoardSnapshots) {
  const written = await ops
    .set(BOARDS_KEY, JSON.stringify(boards))
    .catch((cause) => new BoardsStorageError({ operation: 'write', cause }))
  if (written instanceof Error) return written

  // The write has landed, so the mutation succeeded; open boards catch up on their next read.
  const published = await publishChange(ops, BOARDS_KEY, boards).catch(
    (cause) => new BoardsStorageError({ operation: 'publish', cause }),
  )
  if (published instanceof Error) console.warn('[agent] boards change not published', published)
  return undefined
}

/**
 * Places a widget below the lowest item of a shared board. The read-modify-write runs under the
 * per-key lock storage `append` uses, so concurrent server writers never lose each other's update.
 * Browsers PUT `root:boards` without the lock; the lock orders only server writers.
 */
export function placeWidget(input: {
  ops: ValkeyOps
  catalog: readonly ServerWidgetCatalogEntry[]
  boardId: string
  typeId: string
  makeId: () => string
}): Promise<AgentBoardError | AgentPlaced> {
  const entry = input.catalog.find((candidate) => candidate.typeId === input.typeId)
  if (entry === undefined) {
    return Promise.resolve(new UnknownWidgetTypeError({ typeId: input.typeId }))
  }

  return runExclusive(BOARDS_KEY, async () => {
    const boards = await readBoards(input.ops)
    if (boards instanceof Error) return boards
    const board = findBoard(boards, input.boardId)
    if (board instanceof Error) return board

    const instance = { id: input.makeId(), typeId: entry.typeId }
    const next = boards.map((candidate) =>
      candidate === board ? placeInstance(candidate, instance, entry.defaultSize) : candidate,
    )
    const written = await writeBoards(input.ops, next)
    if (written instanceof Error) return written

    return { boardId: board.id, instance: { ...instance, title: entry.title } }
  })
}

/** Removes a widget instance from a shared board's instances, layout and mobile layout. */
export function removeWidget(input: {
  ops: ValkeyOps
  boardId: string
  instanceId: string
}): Promise<AgentBoardError | undefined> {
  return runExclusive(BOARDS_KEY, async () => {
    const boards = await readBoards(input.ops)
    if (boards instanceof Error) return boards
    const board = findBoard(boards, input.boardId)
    if (board instanceof Error) return board
    if (!board.instances.some((instance) => instance.id === input.instanceId)) {
      return new InstanceNotFoundError({ boardId: board.id, instanceId: input.instanceId })
    }

    const next = boards.map((candidate) =>
      candidate === board ? removeInstanceFromBoard(candidate, input.instanceId) : candidate,
    )
    return writeBoards(input.ops, next)
  })
}

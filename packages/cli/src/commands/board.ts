import { AGENT_PATHS, AgentPlacedSchema } from '@shared/agent/contract'

import { ApiError } from '../errors'
import { writeData } from '../output'
import type { CommandContext, CommandHandler } from '../run'
import { fetchBoards } from './manifest'

/** The `--board-id` flag, else the board the server marks as default (the first shared one). */
async function resolveBoardId(context: CommandContext, flag: string | null) {
  if (flag !== null) return flag

  const list = await fetchBoards(context.api)
  if (list instanceof Error) return list

  const board = list.boards.find((candidate) => candidate.isDefault)
  if (board === undefined) {
    return new ApiError({
      status: 404,
      code: 'no_shared_board',
      message: 'This account has no shared board yet: create a board in the board UI first',
    })
  }
  return board.id
}

/** `myboard board add <typeId> [--board-id <id>]`: places a widget the way the board UI would. */
export const boardAddCommand: CommandHandler<'board-add'> = async (command, context) => {
  const boardId = await resolveBoardId(context, command.boardId)
  if (boardId instanceof Error) return boardId

  const res = await context.api.request('POST', AGENT_PATHS.instances(boardId), {
    typeId: command.typeId,
  })
  if (res instanceof Error) return res

  const placed = AgentPlacedSchema.safeParse(res.body)
  if (!placed.success) {
    return new ApiError({
      status: res.status,
      code: 'invalid_placed',
      message:
        'The board placed the widget but sent an answer this CLI cannot read; run "myboard boards"',
      cause: placed.error,
    })
  }
  writeData(context.io, placed.data)
}

/** `myboard board rm <instanceId>`: removes a placed widget from whichever board holds it. */
export const boardRmCommand: CommandHandler<'board-rm'> = async (command, context) => {
  const list = await fetchBoards(context.api)
  if (list instanceof Error) return list

  const board = list.boards.find((candidate) =>
    candidate.instances.some((instance) => instance.id === command.instanceId),
  )
  if (board === undefined) {
    return new ApiError({
      status: 404,
      code: 'instance_not_found',
      message: `No board holds the widget instance "${command.instanceId}"; run "myboard boards"`,
    })
  }

  const res = await context.api.request(
    'DELETE',
    AGENT_PATHS.instance(board.id, command.instanceId),
  )
  if (res instanceof Error) return res

  writeData(context.io, { removed: command.instanceId, boardId: board.id })
}

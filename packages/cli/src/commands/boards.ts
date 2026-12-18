import { writeData } from '../output'
import type { CommandHandler } from '../run'
import { fetchBoards } from './manifest'

/** `myboard boards`: every board with its placed widget instances. */
export const boardsCommand: CommandHandler<'boards'> = async (_command, context) => {
  const boards = await fetchBoards(context.api)
  if (boards instanceof Error) return boards

  writeData(context.io, boards)
}

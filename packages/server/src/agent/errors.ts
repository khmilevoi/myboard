import * as errore from 'errore'

/**
 * Base for every failure the agent board routes answer with. `message` is public: the route sends
 * it as `{ error: { code, message } }` with `status`, so it must never carry anything but ids the
 * caller sent.
 */
export class AgentBoardError extends Error {
  status = 500
  code = 'agent_board_error'
}

/** Only the device-local `local` board exists; the server cannot reach it and never creates one. */
export class NoSharedBoardError extends errore.createTaggedError({
  name: 'NoSharedBoardError',
  message: 'No shared board exists; create one on the board first',
  extends: AgentBoardError,
}) {
  status = 404
  code = 'no_shared_board'
}

export class BoardNotFoundError extends errore.createTaggedError({
  name: 'BoardNotFoundError',
  message: 'Board $boardId not found',
  extends: AgentBoardError,
}) {
  status = 404
  code = 'board_not_found'
}

export class InstanceNotFoundError extends errore.createTaggedError({
  name: 'InstanceNotFoundError',
  message: 'Widget instance $instanceId not found on board $boardId',
  extends: AgentBoardError,
}) {
  status = 404
  code = 'instance_not_found'
}

export class UnknownWidgetTypeError extends errore.createTaggedError({
  name: 'UnknownWidgetTypeError',
  message: 'Unknown widget type $typeId',
  extends: AgentBoardError,
}) {
  status = 422
  code = 'unknown_widget_type'
}

/** The stored `root:boards` value is not JSON or fails the board snapshot schema. */
export class BoardsUnreadableError extends errore.createTaggedError({
  name: 'BoardsUnreadableError',
  message: 'Stored boards are unreadable',
  extends: AgentBoardError,
}) {
  status = 500
  code = 'boards_unreadable'
}

/** Valkey rejected the read or the write of `root:boards`. */
export class BoardsStorageError extends errore.createTaggedError({
  name: 'BoardsStorageError',
  message: 'Board storage failed to $operation',
  extends: AgentBoardError,
}) {
  status = 500
  code = 'boards_storage_failed'
}

import type { AgentManifest } from '@shared/agent/contract'

import type { Command } from '../args'
import { ApiError, UsageError } from '../errors'
import { writeData } from '../output'
import { readPayload, type CommandContext, type CommandHandler } from '../run'
import { fetchBoards, fetchManifest, findAction, findModule, findWidget } from './manifest'

type CallCommand = Extract<Command, { name: 'call' }>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Decides whether `<owner>.<action>` is a module action or a widget event. */
function resolveOwnerKind(manifest: AgentManifest, command: CallCommand) {
  const { owner, action } = command
  const module = findModule(manifest, owner)
  const widget = findWidget(manifest, owner)
  const hasModuleAction = module !== null && findAction(module.actions, action) !== null
  const hasWidgetEvent = widget !== null && findAction(widget.events, action) !== null
  const unknown = (what: string) =>
    new UsageError({
      code: 'unknown_action',
      message: `${what} has no "${owner}.${action}". Run "myboard describe ${owner}" for the list`,
    })

  // --instance names a placed widget, so it addresses a widget event like --widget does.
  const force = command.force ?? (command.instance === null ? null : 'widget')
  if (force === 'module') return hasModuleAction ? 'module' : unknown('No module')
  if (force === 'widget') return hasWidgetEvent ? 'widget' : unknown('No widget')

  if (hasModuleAction && hasWidgetEvent) {
    return new UsageError({
      code: 'ambiguous_action',
      message: `Both the module and the widget "${owner}" define "${action}": pass --module or --widget/--instance`,
    })
  }
  if (hasModuleAction) return 'module'
  if (hasWidgetEvent) return 'widget'
  return unknown('No module or widget')
}

/** `--instance`, or the only placed instance of the widget type on any board. */
async function resolveInstance(context: CommandContext, command: CallCommand) {
  if (command.instance !== null) return command.instance

  const boards = await fetchBoards(context.api)
  if (boards instanceof Error) return boards

  const ids = boards.boards.flatMap((board) =>
    board.instances.filter((instance) => instance.typeId === command.owner).map((i) => i.id),
  )
  if (ids.length === 0) {
    return new ApiError({
      status: 404,
      code: 'no_instance',
      message: `No "${command.owner}" widget is placed on any board: run \`myboard board add ${command.owner}\` first`,
    })
  }
  if (ids.length > 1) {
    return new UsageError({
      code: 'instance_required',
      message: `Several "${command.owner}" widgets are placed (${ids.join(', ')}): pass --instance <id>`,
    })
  }
  return ids[0]
}

/**
 * `myboard call <owner>.<action> [payload]`: sends a module action or a widget event and prints
 * the result's `data`. The manifest is always fetched first: it is session-gated, so an expired
 * session is renewed before the action goes out — the module and widget routes do not answer 401
 * without nginx and would otherwise run the action unattributed.
 */
export const callCommand: CommandHandler<'call'> = async (command, context) => {
  const payload = await readPayload(command.payload, context.io)
  if (payload instanceof Error) return payload

  const manifest = await fetchManifest(context.api)
  if (manifest instanceof Error) return manifest

  const kind = resolveOwnerKind(manifest, command)
  if (kind instanceof Error) return kind

  const owner = encodeURIComponent(command.owner)
  const action = encodeURIComponent(command.action)
  const res = await (async () => {
    if (kind === 'module') {
      return context.api.request('POST', `/api/modules/${owner}/actions/${action}`, { payload })
    }
    const instanceId = await resolveInstance(context, command)
    if (instanceId instanceof Error) return instanceId
    return context.api.request('POST', `/api/widgets/${owner}/${action}`, {
      instanceId,
      payload,
    })
  })()
  if (res instanceof Error) return res

  // Both routes answer `{ data }`; a `data` of `undefined` is dropped by JSON, so print null.
  if (!isRecord(res.body)) {
    return new ApiError({
      status: res.status,
      code: 'invalid_response',
      message: 'The board answered without a { data } envelope',
    })
  }
  writeData(context.io, res.body.data ?? null)
}

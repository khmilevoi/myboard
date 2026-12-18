import type { AgentAction, AgentManifest, AgentModule, AgentWidget } from '@shared/agent/contract'

import { UsageError } from '../errors'
import { writeData, writeText } from '../output'
import type { CommandHandler } from '../run'
import { fetchManifest, findAction, findModule, findWidget } from './manifest'

const DETAILS_HINT = 'Run "myboard describe <module|widget>[.<action>]" for details.'

function listOrNone(items: readonly string[]) {
  return items.length === 0 ? 'none' : items.join(', ')
}

function moduleHeading(module: AgentModule) {
  return `Module ${module.id} (${module.scopes.join(', ')})`
}

function widgetHeading(widget: AgentWidget) {
  return `Widget ${widget.typeId} "${widget.title}" [${widget.group}] modules: ${listOrNone(widget.modules)}`
}

/** The description's lines under `prefix`; none at all for an empty description. */
function indent(text: string, prefix: string) {
  if (text === '') return []
  return text.split('\n').map((line) => `${prefix}${line}`)
}

function describeOverview(manifest: AgentManifest) {
  const modules = manifest.modules.map((module) => {
    const names = module.actions.map((action) => action.name)
    return `  ${module.id} (${module.scopes.join(', ')}) — ${names.length} actions: ${listOrNone(names)}`
  })
  const widgets = manifest.widgets.map((widget) => {
    const events = widget.events.map((event) => event.name)
    return `  ${widget.typeId} "${widget.title}" [${widget.group}] modules: ${listOrNone(widget.modules)} events: ${listOrNone(events)}`
  })
  return ['Modules', ...modules, '', 'Widgets', ...widgets, '', DETAILS_HINT].join('\n')
}

function describeActions(input: { heading: string; owner: string; actions: AgentAction[] }) {
  const lines = input.actions.map((action) =>
    [
      `  ${input.owner}.${action.name} (${action.kind})`,
      ...indent(action.description, '    '),
      `    payload: ${JSON.stringify(action.payload)}`,
    ].join('\n'),
  )
  const body = lines.length === 0 ? ['  (no actions)'] : lines
  return [input.heading, ...body].join('\n')
}

function describeOne(input: { owner: string; source: string; action: AgentAction }) {
  const { owner, source, action } = input
  return [
    `${owner}.${action.name} (${action.kind}) — ${source}`,
    ...indent(action.description, '  '),
    'payload:',
    JSON.stringify(action.payload, null, 2),
    'result:',
    JSON.stringify(action.result, null, 2),
  ].join('\n')
}

function unknownTarget(message: string) {
  return new UsageError({
    code: 'unknown_target',
    message: `${message}. Run "myboard describe" for the list`,
  })
}

function splitTarget(target: string) {
  const dot = target.indexOf('.')
  if (dot === -1) return { name: target, action: null }
  return { name: target.slice(0, dot), action: target.slice(dot + 1) }
}

/**
 * `myboard describe [<module|widget>[.<action>]] [--json]`: the manifest, one module and/or widget
 * (a module and a widget may share a name, e.g. `cats`), or one action with its JSON Schemas.
 * `--json` prints the manifest, `{ modules, widgets }` for a name, and for `<name>.<action>` the
 * action itself — or `{ module, widget }` when both define it.
 */
export const describeCommand: CommandHandler<'describe'> = async (command, context) => {
  const manifest = await fetchManifest(context.api)
  if (manifest instanceof Error) return manifest

  const { io } = context
  if (command.target === null) {
    if (command.json) return writeData(io, manifest)
    return writeText(io, describeOverview(manifest))
  }

  const { name, action } = splitTarget(command.target)
  const module = findModule(manifest, name)
  const widget = findWidget(manifest, name)
  if (module === null && widget === null) {
    return unknownTarget(`No module or widget is named "${name}"`)
  }

  if (action === null) {
    if (command.json) {
      return writeData(io, {
        modules: module === null ? [] : [module],
        widgets: widget === null ? [] : [widget],
      })
    }
    const sections = [
      module === null
        ? null
        : describeActions({ heading: moduleHeading(module), owner: name, actions: module.actions }),
      widget === null
        ? null
        : describeActions({ heading: widgetHeading(widget), owner: name, actions: widget.events }),
    ].filter((section) => section !== null)
    return writeText(io, sections.join('\n\n'))
  }

  const moduleAction = module === null ? null : findAction(module.actions, action)
  const widgetEvent = widget === null ? null : findAction(widget.events, action)
  if (moduleAction === null && widgetEvent === null) {
    return unknownTarget(`"${name}" has no action "${action}"`)
  }

  if (command.json) {
    if (widgetEvent === null) return writeData(io, moduleAction)
    if (moduleAction === null) return writeData(io, widgetEvent)
    return writeData(io, { module: moduleAction, widget: widgetEvent })
  }

  const blocks = [
    moduleAction === null
      ? null
      : describeOne({ owner: name, source: `module ${name}`, action: moduleAction }),
    widgetEvent === null
      ? null
      : describeOne({ owner: name, source: `widget ${name}`, action: widgetEvent }),
  ].filter((block) => block !== null)
  writeText(io, blocks.join('\n\n'))
}

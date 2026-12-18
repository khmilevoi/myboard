import { writeData } from '../output'
import type { CommandHandler } from '../run'
import { fetchManifest } from './manifest'

/** `myboard widgets`: every widget type that can be placed, with its modules and event names. */
export const widgetsCommand: CommandHandler<'widgets'> = async (_command, context) => {
  const manifest = await fetchManifest(context.api)
  if (manifest instanceof Error) return manifest

  writeData(context.io, {
    widgets: manifest.widgets.map((widget) => ({
      typeId: widget.typeId,
      title: widget.title,
      description: widget.description,
      group: widget.group,
      modules: widget.modules,
      defaultSize: widget.defaultSize,
      events: widget.events.map((event) => event.name),
    })),
  })
}

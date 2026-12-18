import fs from 'node:fs'
import path from 'node:path'

import { generateModules, type ModuleMeta } from './modules'
import {
  BANNER,
  discoverWidgetDirs,
  uniqueBindings,
  writeGeneratedOutputs,
  type ServerCodegenPaths,
} from './shared'

export function emitServerList(widgetDirs: string[]) {
  const bindings = uniqueBindings(widgetDirs)
  const imports = bindings
    .map(({ dir, identifier }) => `import ${identifier} from '@widgets/${dir}/server'`)
    .join('\n')
  const list = bindings
    .map(
      ({ dir, identifier }) => `  toRuntimeWidgetServerDefinition({
    typeId: ${JSON.stringify(dir)},
    definition: ${identifier},
  })`,
    )
    .join(',\n')
  return `${BANNER}import { toRuntimeWidgetServerDefinition } from '@shared/widgets/contracts'
${imports}

export const widgetServerList = [
${list}
]
`
}

export function emitScopedOwners(input: {
  widgetDirs: string[]
  moduleScopes: Record<string, readonly string[]>
}) {
  const block = (open: string, close: string, lines: string[]) =>
    lines.length === 0 ? open + close : [open, ...lines, '  ' + close].join('\n')
  const widgetTypeIds = block(
    '[',
    ']',
    input.widgetDirs.map((dir) => `    ${JSON.stringify(dir)},`),
  )
  const moduleScopes = block(
    '{',
    '}',
    Object.entries(input.moduleScopes).map(
      ([id, scopes]) => `    ${JSON.stringify(id)}: ${JSON.stringify(scopes)},`,
    ),
  )
  return `${BANNER}export const scopedOwnerList = {
  widgetTypeIds: ${widgetTypeIds},
  moduleScopes: ${moduleScopes},
} as const
`
}

const TITLE_LINE = /^\s*title:\s*(['"])(.+?)\1,?\s*$/m

/**
 * Every widget's catalog title, for the widget-app manifest's name (prototype). Read as text
 * from `client.ts`: the server image's codegen cannot import client definitions (React, lucide).
 */
export function emitWidgetTitles(widgetsDir: string, widgetDirs: string[]) {
  const entries = widgetDirs.flatMap((dir) => {
    const file = path.resolve(widgetsDir, dir, 'client.ts')
    if (!fs.existsSync(file)) return []
    const title = TITLE_LINE.exec(fs.readFileSync(file, 'utf8'))?.[2]
    return title ? [`  ${JSON.stringify(dir)}: ${JSON.stringify(title)},`] : []
  })
  return `${BANNER}export const WIDGET_TITLES: Record<string, string> = {\n${entries.join('\n')}\n}\n`
}

export function prepareServer(
  { widgetsDir, serverListFile, scopedOwnersFile, serverWidgetTitlesFile }: ServerCodegenPaths,
  modules: ModuleMeta[],
) {
  const widgetDirs = discoverWidgetDirs(widgetsDir)
  if (widgetDirs instanceof Error) return widgetDirs
  const existedWidgetDirs = widgetDirs.filter((dir) =>
    fs.existsSync(path.resolve(widgetsDir, dir, 'server.ts')),
  )
  return [
    { file: serverListFile, content: emitServerList(existedWidgetDirs) },
    { file: serverWidgetTitlesFile, content: emitWidgetTitles(widgetsDir, widgetDirs) },
    {
      file: scopedOwnersFile,
      content: emitScopedOwners({
        widgetDirs,
        moduleScopes: Object.fromEntries(modules.map((meta) => [meta.dir, meta.scopes])),
      }),
    },
  ]
}

export async function generateServer(paths: ServerCodegenPaths) {
  const modules = await generateModules(paths)
  if (modules instanceof Error) return modules
  const outputs = prepareServer(paths, modules)
  if (outputs instanceof Error) return outputs
  return writeGeneratedOutputs(outputs)
}

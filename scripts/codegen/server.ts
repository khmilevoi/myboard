import fs from 'node:fs'
import path from 'node:path'

import { generateModules, type ModuleMeta } from './modules'
import {
  BANNER,
  discoverWidgetDirs,
  MissingWidgetEntrypointError,
  uniqueBindings,
  writeGeneratedOutputs,
  type GeneratedOutput,
  stableJson,
  type ServerCodegenPaths,
} from './shared'
import { loadWidgetStaticMetas, type LoadedWidgetStaticMeta } from './widget-meta'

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

export function emitServerCatalog(widgets: LoadedWidgetStaticMeta[]) {
  const entries = [...widgets]
    .sort((a, b) => a.dir.localeCompare(b.dir))
    .map(
      ({ dir, meta, modules, hasServer }) => `  {
    typeId: ${JSON.stringify(dir)},
    title: ${JSON.stringify(meta.title)},
    description: ${JSON.stringify(meta.description)},
    group: ${JSON.stringify(meta.group ?? 'general')},
    defaultSize: ${stableJson(meta.defaultSize).replace(/\n/g, '\n    ')},
    modules: ${JSON.stringify(modules)},
    hasServerEvents: ${hasServer},
  },`,
    )
  const list = entries.length === 0 ? '[]' : ['[', ...entries, ']'].join('\n')
  return `${BANNER}import type { ServerWidgetCatalogEntry } from '@shared/widgets/catalog'

export const serverWidgetCatalog: readonly ServerWidgetCatalogEntry[] = ${list}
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

export async function prepareServer(
  { widgetsDir, serverListFile, serverCatalogFile, scopedOwnersFile }: ServerCodegenPaths,
  modules: ModuleMeta[],
): Promise<Error | GeneratedOutput[]> {
  const widgetDirs = discoverWidgetDirs(widgetsDir)
  if (widgetDirs instanceof Error) return widgetDirs
  const existedWidgetDirs = widgetDirs.filter((dir) =>
    fs.existsSync(path.resolve(widgetsDir, dir, 'server.ts')),
  )
  // Every widget needs meta.ts: the server image runs only this codegen, so a widget without it
  // would silently drop out of serverWidgetCatalog and the agent manifest.
  for (const dir of widgetDirs) {
    const metaEntrypoint = path.resolve(widgetsDir, dir, 'meta.ts')
    if (!fs.existsSync(metaEntrypoint)) {
      return new MissingWidgetEntrypointError({ widgetId: dir, side: 'meta', path: metaEntrypoint })
    }
  }
  // Only the dependency-free meta.ts is imported: never client.ts, whose imports (React,
  // widget-sdk, module packages) are not installed in the server image.
  const catalogWidgets = await loadWidgetStaticMetas(widgetsDir, widgetDirs)
  if (catalogWidgets instanceof Error) return catalogWidgets
  return [
    { file: serverListFile, content: emitServerList(existedWidgetDirs) },
    { file: serverCatalogFile, content: emitServerCatalog(catalogWidgets) },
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
  const outputs = await prepareServer(paths, modules)
  if (outputs instanceof Error) return outputs
  return writeGeneratedOutputs(outputs)
}

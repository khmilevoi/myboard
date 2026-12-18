import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import * as errore from 'errore'

import { generateModules, UnknownModuleReferenceError, type ModuleMeta } from './modules'
import {
  assignPorts,
  BANNER,
  CodegenIoError,
  discoverWidgetDirs,
  InvalidPortsConfigError,
  MissingWidgetEntrypointError,
  stableJson,
  writeGeneratedOutputs,
  type ClientCodegenPaths,
  type GeneratedOutput,
} from './shared'
import {
  isWidgetStaticMetaLike,
  readWidgetModuleIds,
  WidgetModuleDependencyMismatchError,
  type WidgetStaticMeta,
} from './widget-meta'

type WidgetClientLike = WidgetStaticMeta & {
  loadComponent: unknown
  modules?: { id: string }[]
}
export type WidgetMeta = Omit<WidgetClientLike, 'loadComponent' | 'modules'> & {
  dir: string
  modules?: string[]
}

export class WidgetClientImportError extends errore.createTaggedError({
  name: 'WidgetClientImportError',
  message: 'Failed to import client definition for widget $widgetId',
}) {}
export class InvalidWidgetClientDefinitionError extends errore.createTaggedError({
  name: 'InvalidWidgetClientDefinitionError',
  message: 'Invalid client definition for widget $widgetId',
}) {}

export function emitCatalog(metas: WidgetMeta[]) {
  const entries = metas
    .map(
      (meta) => `  toWidgetType({
    id: ${JSON.stringify(meta.dir)},
    title: ${JSON.stringify(meta.title)},
    description: ${JSON.stringify(meta.description)},
    defaultSize: ${stableJson(meta.defaultSize).replace(/\n/g, '\n    ')},
    icon: ${JSON.stringify(meta.icon)},${meta.group ? `\n    group: ${JSON.stringify(meta.group)},` : ''}${meta.modules?.length ? `\n    modules: ${JSON.stringify(meta.modules)},` : ''}${meta.tiers ? `\n    tiers: ${stableJson(meta.tiers).replace(/\n/g, '\n    ')},` : ''}
    loadComponent: () => loadRemoteModule(${JSON.stringify(meta.dir)}),
  })`,
    )
    .join(',\n')
  return `${BANNER}import { loadRemote } from '@module-federation/runtime'
import { toWidgetType, type WidgetClientDefinition, type WidgetType } from 'widget-sdk/define-widget-client'

import type { WidgetIconName } from './widget-icons.generated'

async function loadRemoteModule(id: string) {
  const module = await loadRemote<
    WidgetClientDefinition | { default: WidgetClientDefinition }
  >(\`\${id}/client\`)
  const definition =
    module && typeof module === 'object' && 'default' in module ? module.default : module
  if (!definition) throw new Error(\`Remote widget \${id}/client returned no definition\`)
  return definition.loadComponent()
}

export const widgetTypes = [
${entries}
] as (WidgetType & { icon: WidgetIconName })[]
`
}

export function emitIcons(metas: WidgetMeta[]) {
  const icons = [...new Set(metas.map((meta) => meta.icon))].sort((a, b) => a.localeCompare(b))
  if (icons.length === 0) {
    return `${BANNER}import type { LucideIcon } from 'lucide-react'

export type WidgetIconName = never

export const WIDGET_ICONS: Record<WidgetIconName, LucideIcon> = {}
`
  }
  return `${BANNER}import type { LucideIcon } from 'lucide-react'
import { ${icons.join(', ')} } from 'lucide-react'

export type WidgetIconName = ${icons.map((icon) => `'${icon}'`).join(' | ')}

export const WIDGET_ICONS: Record<WidgetIconName, LucideIcon> = { ${icons.join(', ')} }
`
}

export async function prepareClient(
  paths: ClientCodegenPaths,
  modules: ModuleMeta[],
): Promise<Error | GeneratedOutput[]> {
  const widgetDirs = discoverWidgetDirs(paths.widgetsDir)
  if (widgetDirs instanceof Error) return widgetDirs
  const clientWidgetDirs = widgetDirs.filter((dir) =>
    fs.existsSync(path.resolve(paths.widgetsDir, dir, 'client.ts')),
  )
  const portsText = fs.existsSync(paths.portsFile)
    ? errore.try(() => fs.readFileSync(paths.portsFile, 'utf8'))
    : '{}'
  if (portsText instanceof Error) {
    return new CodegenIoError({ operation: 'read', path: paths.portsFile, cause: portsText })
  }
  const currentPorts = errore.try(() => JSON.parse(portsText) as Record<string, number>)
  if (currentPorts instanceof Error) {
    return new CodegenIoError({ operation: 'parse', path: paths.portsFile, cause: currentPorts })
  }
  if (!isPortsConfig(currentPorts)) return new InvalidPortsConfigError({ path: paths.portsFile })
  const clientWidgetDirSet = new Set(clientWidgetDirs)
  const clientPorts = Object.fromEntries(
    Object.entries(currentPorts).filter(([widgetId]) => clientWidgetDirSet.has(widgetId)),
  )
  const moduleIds = new Set(modules.map((meta) => meta.dir))
  const metas: WidgetMeta[] = []
  for (const dir of clientWidgetDirs) {
    const widgetDir = path.resolve(paths.widgetsDir, dir)
    const metaEntrypoint = path.resolve(widgetDir, 'meta.ts')
    if (!fs.existsSync(metaEntrypoint)) {
      return new MissingWidgetEntrypointError({ widgetId: dir, side: 'meta', path: metaEntrypoint })
    }
    const entrypoint = path.resolve(widgetDir, 'client.ts')
    const imported = await import(pathToFileURL(entrypoint).href).catch(
      (cause) => new WidgetClientImportError({ widgetId: dir, cause }),
    )
    if (imported instanceof Error) return imported
    const meta = errore.try(() => extractWidgetMeta(imported.default, dir))
    if (meta instanceof InvalidWidgetClientDefinitionError) return meta
    if (meta instanceof Error) {
      return new InvalidWidgetClientDefinitionError({ widgetId: dir, cause: meta })
    }
    const unknownModule = (meta.modules ?? []).find((id) => !moduleIds.has(id))
    if (unknownModule !== undefined) {
      return new UnknownModuleReferenceError({ widgetId: dir, moduleId: unknownModule })
    }
    // Server codegen reads a widget's modules from package.json (it never imports client.ts),
    // so the two lists must agree.
    const declaredModules = readWidgetModuleIds(widgetDir)
    if (declaredModules instanceof Error) return declaredModules
    const usedModules = [...new Set(meta.modules ?? [])].sort((a, b) => a.localeCompare(b))
    if (usedModules.join(',') !== declaredModules.join(',')) {
      return new WidgetModuleDependencyMismatchError({
        widgetId: dir,
        used: usedModules.join(', '),
        declared: declaredModules.join(', '),
      })
    }
    metas.push(meta)
  }
  const ports = assignPorts(clientWidgetDirs, clientPorts)
  if (ports instanceof Error) return ports
  return [
    { file: paths.portsFile, content: `${stableJson(ports)}\n` },
    { file: paths.clientCatalogFile, content: emitCatalog(metas) },
    { file: paths.clientIconsFile, content: emitIcons(metas) },
  ]
}

function isPortsConfig(value: unknown): value is Record<string, number> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const ports = Object.values(value)
  return (
    ports.every(
      (port) => typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65_535,
    ) && new Set(ports).size === ports.length
  )
}

function isWidgetClientLike(value: unknown): value is WidgetClientLike {
  if (!isWidgetStaticMetaLike(value)) return false
  const definition = value as Record<string, unknown>
  return typeof definition.loadComponent === 'function' && isModuleReferenceList(definition.modules)
}

function extractWidgetMeta(
  value: unknown,
  dir: string,
): InvalidWidgetClientDefinitionError | WidgetMeta {
  if (!isWidgetClientLike(value)) return new InvalidWidgetClientDefinitionError({ widgetId: dir })
  const meta = {
    dir,
    title: value.title,
    description: value.description,
    defaultSize: value.defaultSize,
    tiers: value.tiers,
    icon: value.icon,
    ...(value.group === undefined ? {} : { group: value.group }),
    ...(value.modules === undefined
      ? {}
      : { modules: value.modules.map((reference) => reference.id) }),
  }
  const serialized = errore.try(() => stableJson(meta))
  if (serialized instanceof Error) {
    return new InvalidWidgetClientDefinitionError({ widgetId: dir, cause: serialized })
  }
  return meta
}

function isModuleReferenceList(value: unknown) {
  if (value === undefined) return true
  return (
    Array.isArray(value) &&
    value.every(
      (reference) =>
        reference !== null && typeof reference === 'object' && typeof reference.id === 'string',
    )
  )
}

export async function generateClient(paths: ClientCodegenPaths): Promise<Error | void> {
  const modules = await generateModules(paths)
  if (modules instanceof Error) return modules
  const outputs = await prepareClient(paths, modules)
  if (outputs instanceof Error) return outputs
  return writeGeneratedOutputs(outputs)
}

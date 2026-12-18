import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import * as errore from 'errore'

import { CodegenIoError, isJavaScriptIdentifier, stableJson } from './shared'

// Mirrors WIDGET_GROUP_IDS and WidgetStaticMeta in packages/shared/widgets/catalog.ts (scripts
// cannot import them: deep relative imports are linted). Drift is a compile error in
// scripts/codegen.test.ts.
const WIDGET_GROUP_IDS: readonly string[] = ['pets', 'health', 'documents', 'general']
type WidgetTierThreshold = { minWidthPx: number; minHeightPx: number }
export type WidgetStaticMeta = {
  title: string
  description: string
  defaultSize: { w: number; h: number; minW?: number; minH?: number }
  icon: string
  group?: 'pets' | 'health' | 'documents' | 'general'
  tiers?: {
    tiny: WidgetTierThreshold
    compact: WidgetTierThreshold
    standard: WidgetTierThreshold
    large: WidgetTierThreshold
  }
}

export type LoadedWidgetStaticMeta = {
  dir: string
  meta: WidgetStaticMeta
  /** Module ids, from the widget package.json `module-<id>` dependencies, sorted. */
  modules: string[]
  hasServer: boolean
}

export class WidgetMetaImportError extends errore.createTaggedError({
  name: 'WidgetMetaImportError',
  message: 'Failed to import meta.ts for widget $widgetId',
}) {}
export class InvalidWidgetMetaError extends errore.createTaggedError({
  name: 'InvalidWidgetMetaError',
  message: 'Invalid meta.ts for widget $widgetId',
}) {}
export class WidgetModuleDependencyMismatchError extends errore.createTaggedError({
  name: 'WidgetModuleDependencyMismatchError',
  message:
    'Widget $widgetId uses modules [$used] in client.ts but its package.json depends on [$declared]',
}) {}

const MODULE_PACKAGE_PREFIX = 'module-'

/**
 * The module ids a widget package depends on: every `module-<id>` entry of its package.json
 * `dependencies`, sorted. Server codegen reads modules from here because it must never import
 * a widget's client entrypoint.
 */
export function readWidgetModuleIds(widgetDir: string) {
  const packageFile = path.resolve(widgetDir, 'package.json')
  const text = errore.try(() => fs.readFileSync(packageFile, 'utf8'))
  if (text instanceof Error) {
    return new CodegenIoError({ operation: 'read', path: packageFile, cause: text })
  }
  const parsed = errore.try(() => JSON.parse(text) as { dependencies?: unknown })
  if (parsed instanceof Error) {
    return new CodegenIoError({ operation: 'parse', path: packageFile, cause: parsed })
  }
  const dependencies =
    parsed.dependencies !== null && typeof parsed.dependencies === 'object'
      ? Object.keys(parsed.dependencies)
      : []
  return dependencies
    .filter((name) => name.startsWith(MODULE_PACKAGE_PREFIX))
    .map((name) => name.slice(MODULE_PACKAGE_PREFIX.length))
    .sort((a, b) => a.localeCompare(b))
}

/** Imports only each widget's dependency-free `meta.ts` and reads its package.json. */
export async function loadWidgetStaticMetas(
  widgetsDir: string,
  dirs: string[],
): Promise<Error | LoadedWidgetStaticMeta[]> {
  const loaded: LoadedWidgetStaticMeta[] = []
  for (const dir of dirs) {
    const widgetDir = path.resolve(widgetsDir, dir)
    const entrypoint = path.resolve(widgetDir, 'meta.ts')
    const imported = await import(pathToFileURL(entrypoint).href).catch(
      (cause) => new WidgetMetaImportError({ widgetId: dir, cause }),
    )
    if (imported instanceof Error) return imported
    const meta: unknown = imported.default
    if (!isWidgetStaticMetaLike(meta)) return new InvalidWidgetMetaError({ widgetId: dir })
    const serialized = errore.try(() => stableJson(meta))
    if (serialized instanceof Error) {
      return new InvalidWidgetMetaError({ widgetId: dir, cause: serialized })
    }
    const modules = readWidgetModuleIds(widgetDir)
    if (modules instanceof Error) return modules
    loaded.push({
      dir,
      meta,
      modules,
      hasServer: fs.existsSync(path.resolve(widgetDir, 'server.ts')),
    })
  }
  return loaded
}

/**
 * The rules for the fields `meta.ts` and a client definition share: plain strings, an icon that
 * can be emitted as an identifier, a known catalog group, a positive finite default size, and a complete tier
 * table when present.
 */
export function isWidgetStaticMetaLike(value: unknown): value is WidgetStaticMeta {
  if (value === null || typeof value !== 'object') return false
  const definition = value as Record<string, unknown>
  const size = definition.defaultSize
  if (size === null || typeof size !== 'object') return false
  const dimensions = size as Record<string, unknown>
  return (
    typeof definition.title === 'string' &&
    typeof definition.description === 'string' &&
    typeof definition.icon === 'string' &&
    isJavaScriptIdentifier(definition.icon) &&
    (definition.group === undefined ||
      (typeof definition.group === 'string' && WIDGET_GROUP_IDS.includes(definition.group))) &&
    typeof dimensions.w === 'number' &&
    Number.isFinite(dimensions.w) &&
    dimensions.w > 0 &&
    typeof dimensions.h === 'number' &&
    Number.isFinite(dimensions.h) &&
    dimensions.h > 0 &&
    isOptionalPositiveFiniteNumber(dimensions.minW) &&
    isOptionalPositiveFiniteNumber(dimensions.minH) &&
    isTierConfig(definition.tiers)
  )
}

function isOptionalPositiveFiniteNumber(value: unknown) {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value) && value > 0)
}

function isTierConfig(value: unknown) {
  if (value === undefined) return true
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const tiers = value as Record<string, unknown>
  const names = ['compact', 'large', 'standard', 'tiny']
  if (Object.keys(tiers).sort().join(',') !== names.join(',')) return false
  return names.every((name) => isTierThreshold(tiers[name]))
}

function isTierThreshold(value: unknown) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const threshold = value as Record<string, unknown>
  if (Object.keys(threshold).sort().join(',') !== 'minHeightPx,minWidthPx') return false
  return (
    isNonnegativeFiniteNumber(threshold.minWidthPx) &&
    isNonnegativeFiniteNumber(threshold.minHeightPx)
  )
}

function isNonnegativeFiniteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

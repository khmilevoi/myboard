import type { WidgetDefaultSize } from '../board/placement'

export type { WidgetDefaultSize }

/**
 * Catalog sections, in the order the add-widget panel shows them. The labels live in
 * widget-sdk's `WIDGET_GROUPS`, which is typed against this list so the two cannot drift.
 */
export const WIDGET_GROUP_IDS = ['pets', 'health', 'documents', 'general'] as const
export type WidgetGroupIdShared = (typeof WIDGET_GROUP_IDS)[number]

export type WidgetTierThreshold = { minWidthPx: number; minHeightPx: number }

/**
 * The static, dependency-free part of a widget definition. Each widget keeps it in its own
 * `meta.ts`, which server codegen imports without pulling in the client entrypoint.
 */
export type WidgetStaticMeta = {
  title: string
  description: string
  defaultSize: WidgetDefaultSize
  icon: string
  group?: WidgetGroupIdShared
  tiers?: {
    tiny: WidgetTierThreshold
    compact: WidgetTierThreshold
    standard: WidgetTierThreshold
    large: WidgetTierThreshold
  }
}

/** One widget type as the server knows it; generated into `widget-catalog.generated.ts`. */
export type ServerWidgetCatalogEntry = {
  typeId: string
  title: string
  description: string
  group: WidgetGroupIdShared
  defaultSize: WidgetDefaultSize
  modules: readonly string[]
  hasServerEvents: boolean
}

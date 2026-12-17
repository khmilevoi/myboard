import { action, atom, computed, reatomBoolean } from '@reatom/core'
import { WIDGET_GROUPS, type WidgetGroupId } from 'widget-sdk/define-widget-client'

import { widgetTypes, type WidgetType } from '@/widget-registry/model/registry'

export const isAddWidgetMenuOpen = reatomBoolean(false, 'board.addWidgetMenu.open')
export const catalogQuery = atom('', 'board.addWidgetMenu.query')

export const filteredWidgetTypes = computed<WidgetType[]>(() => {
  const query = catalogQuery().trim().toLowerCase()
  if (!query) return widgetTypes
  return widgetTypes.filter(
    (type) =>
      type.title.toLowerCase().includes(query) || type.description.toLowerCase().includes(query),
  )
}, 'board.addWidgetMenu.filtered')

export type WidgetCatalogGroup = {
  id: WidgetGroupId
  title: string
  types: WidgetType[]
}

const GROUP_IDS = Object.keys(WIDGET_GROUPS) as WidgetGroupId[]

function groupOf(type: WidgetType): WidgetGroupId {
  return type.group && type.group in WIDGET_GROUPS ? type.group : 'general'
}

/** The filtered catalog split into sections, in WIDGET_GROUPS order; empty sections are dropped. */
export const groupedWidgetTypes = computed<WidgetCatalogGroup[]>(() => {
  const types = filteredWidgetTypes()
  return GROUP_IDS.map((id) => ({
    id,
    title: WIDGET_GROUPS[id],
    types: types.filter((type) => groupOf(type) === id),
  })).filter((group) => group.types.length > 0)
}, 'board.addWidgetMenu.grouped')

export const openAddWidgetMenu = isAddWidgetMenuOpen.setTrue
export const toggleAddWidgetMenu = isAddWidgetMenuOpen.toggle

export const closeAddWidgetMenu = action(() => {
  isAddWidgetMenuOpen.setFalse()
  catalogQuery.set('')
}, 'board.addWidgetMenu.close')

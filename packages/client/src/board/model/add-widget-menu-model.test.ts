// @vitest-environment jsdom
import { context } from '@reatom/core'
import { beforeEach, describe, expect, it } from 'vitest'

import {
  catalogQuery,
  closeAddWidgetMenu,
  filteredWidgetTypes,
  groupedWidgetTypes,
  isAddWidgetMenuOpen,
  openAddWidgetMenu,
  toggleAddWidgetMenu,
} from './add-widget-menu-model'

beforeEach(() => {
  context.reset()
})

describe('add widget menu model', () => {
  it('tracks menu visibility through Reatom actions', () => {
    expect(isAddWidgetMenuOpen()).toBe(false)

    openAddWidgetMenu()
    expect(isAddWidgetMenuOpen()).toBe(true)

    toggleAddWidgetMenu()
    expect(isAddWidgetMenuOpen()).toBe(false)

    toggleAddWidgetMenu()
    expect(isAddWidgetMenuOpen()).toBe(true)

    closeAddWidgetMenu()
    expect(isAddWidgetMenuOpen()).toBe(false)
  })
})

describe('catalog search model', () => {
  it('returns all widgets when the query is empty', () => {
    catalogQuery.set('')
    expect(filteredWidgetTypes().length).toBeGreaterThanOrEqual(2)
  })

  it('filters by title and description, case-insensitively', () => {
    catalogQuery.set('часы')
    expect(filteredWidgetTypes().map((t) => t.id)).toEqual(['clock'])

    catalogQuery.set('очередь')
    expect(filteredWidgetTypes().map((t) => t.id)).toEqual(['ofelia-poop-duty'])
  })

  it('splits the catalog into sections in a fixed order', () => {
    catalogQuery.set('')
    const groups = groupedWidgetTypes()
    expect(groups.map((group) => group.title)).toEqual([
      'Питомцы',
      'Здоровье',
      'Документы',
      'Общее',
    ])
    expect(groups.find((group) => group.id === 'pets')?.types.map((t) => t.id)).toEqual([
      'cat-stool',
      'cats',
      'ofelia-poop-duty',
      'ofelia-stats',
    ])
    expect(groups.find((group) => group.id === 'general')?.types.map((t) => t.id)).toEqual([
      'clock',
    ])
  })

  it('drops sections the search leaves empty', () => {
    catalogQuery.set('часы')
    expect(groupedWidgetTypes().map((group) => group.id)).toEqual(['general'])
  })

  it('clears the query when the menu closes', () => {
    catalogQuery.set('часы')
    closeAddWidgetMenu()
    expect(catalogQuery()).toBe('')
  })
})

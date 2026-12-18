import { action, atom } from '@reatom/core'
import { makeLayout, placeInstance, removeInstanceFromBoard } from '@shared/board/placement'
import { BoardSnapshot, type LayoutItem } from '@shared/board/types'
import { nanoid } from 'nanoid'

import { findWidgetType } from '@/widget-registry/model/registry'

import { activeBoard, boards } from './board-storage'
import { resolveBoardLayout } from './mobile-layout'

export const expandedInstanceId = atom<string | null>(null, 'board.expandedInstanceId')

export const addBoard = action((name: string) => {
  boards.set((snapshots) => {
    const nextSnapshot: BoardSnapshot = {
      id: nanoid(),
      name,
      instances: [],
      layout: [],
    }

    if (!snapshots) return [nextSnapshot]
    return [nextSnapshot, ...snapshots]
  })
})

export const updateBoard = action((id: string, name: string) => {
  boards.set((snapshots) => {
    if (!snapshots) return snapshots
    return snapshots.map((snapshot) => {
      if (snapshot.id === id) return { ...snapshot, name }
      return snapshot
    })
  })
})

export const removeBoard = action((id: string) => {
  boards.set((snapshots) => {
    if (!snapshots) return snapshots
    return snapshots.filter((snapshot) => snapshot.id !== id)
  })
})

export const addInstance = action((typeId: string) => {
  const active = activeBoard()
  if (!active) return

  const type = findWidgetType(typeId)
  if (type instanceof Error) return type

  const id = nanoid()

  activeBoard.update((active) => {
    if (!active) return active
    return placeInstance(active, { id, typeId }, type.defaultSize)
  })
}, 'board.addInstance')

export { makeLayout }

export const removeInstance = action((id: string) => {
  activeBoard.update((active) => {
    if (!active) return active
    return removeInstanceFromBoard(active, id)
  })
}, 'board.removeInstance')

export const updateLayout = action((next: LayoutItem[]) => {
  activeBoard.update((active) => {
    if (!active) return active
    return {
      ...active,
      layout: next,
    }
  })
}, 'board.updateLayout')

/**
 * Persists a mobile-width layout change.
 *
 * Deliberately a no-op while mobileLayout is absent: onLayoutChange also fires on
 * mount, after the compactor normalizes the layout, and writing then would freeze
 * the mobile layout without any user interaction. materializeMobileLayout is what
 * creates the field, and it is bound to the start of a real gesture.
 */
export const updateMobileLayout = action((next: LayoutItem[]) => {
  activeBoard.update((active) => {
    if (!active) return active
    if (!active.mobileLayout) return active
    return { ...active, mobileLayout: next }
  })
}, 'board.updateMobileLayout')

/**
 * Freezes the currently resolved mobile layout into the board, making it
 * authoritative. Called at the start of a drag or resize on a mobile-width
 * viewport. Idempotent: once the field exists the user's own arrangement wins.
 */
export const materializeMobileLayout = action(() => {
  activeBoard.update((active) => {
    if (!active) return active
    if (active.mobileLayout) return active
    return { ...active, mobileLayout: resolveBoardLayout(active, true) }
  })
}, 'board.materializeMobileLayout')

/** Returns the board to derived mode by removing the override entirely. */
export const resetMobileLayout = action(() => {
  activeBoard.update((active) => {
    if (!active) return active
    const next = { ...active }
    delete next.mobileLayout
    return next
  })
}, 'board.resetMobileLayout')

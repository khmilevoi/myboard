import type { BoardSnapshot, LayoutItem, WidgetInstance } from './types'

export type WidgetDefaultSize = { w: number; h: number; minW?: number; minH?: number }

export const makeLayout = (id: string, y: number, defaultSize: WidgetDefaultSize): LayoutItem => ({
  i: id,
  x: 0,
  y,
  w: defaultSize.w,
  h: defaultSize.h,
  minW: defaultSize.minW,
  minH: defaultSize.minH,
})

/** The y just below the lowest item: max(item.y + item.h), 0 for an empty layout. */
export const nextLayoutY = (layout: readonly LayoutItem[]): number =>
  layout.reduce((max, item) => Math.max(max, item.y + item.h), 0)

/** Prepends the instance and its layout item at nextLayoutY; mobileLayout untouched. */
export const placeInstance = (
  board: BoardSnapshot,
  instance: WidgetInstance,
  defaultSize: WidgetDefaultSize,
): BoardSnapshot => ({
  ...board,
  instances: [instance, ...board.instances],
  layout: [makeLayout(instance.id, nextLayoutY(board.layout), defaultSize), ...board.layout],
})

/** Drops the instance from instances, layout and (when present) mobileLayout. */
export const removeInstanceFromBoard = (
  board: BoardSnapshot,
  instanceId: string,
): BoardSnapshot => ({
  ...board,
  instances: board.instances.filter((instance) => instance.id !== instanceId),
  layout: board.layout.filter((item) => item.i !== instanceId),
  mobileLayout: board.mobileLayout?.filter((item) => item.i !== instanceId),
})

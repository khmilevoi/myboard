import type { WidgetStaticMeta } from '@shared/widgets/catalog'

export default {
  title: 'Кошки',
  description: 'Профиль, вес и цель каждой кошки',
  defaultSize: { w: 4, h: 8, minW: 2, minH: 3 },
  icon: 'PawPrint',
  group: 'pets',
  tiers: {
    tiny: { minWidthPx: 0, minHeightPx: 0 },
    compact: { minWidthPx: 181, minHeightPx: 120 },
    standard: { minWidthPx: 321, minHeightPx: 300 },
    large: { minWidthPx: 561, minHeightPx: 420 },
  },
} satisfies WidgetStaticMeta

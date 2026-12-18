import type { WidgetStaticMeta } from '@shared/widgets/catalog'

export default {
  title: 'Стул',
  description: 'Консистенция по шкале Purina, кровь и слизь',
  defaultSize: { w: 4, h: 8, minW: 2, minH: 3 },
  icon: 'NotebookPen',
  group: 'pets',
  tiers: {
    tiny: { minWidthPx: 0, minHeightPx: 0 },
    compact: { minWidthPx: 181, minHeightPx: 120 },
    standard: { minWidthPx: 280, minHeightPx: 330 },
    large: { minWidthPx: 561, minHeightPx: 420 },
  },
} satisfies WidgetStaticMeta

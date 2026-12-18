import type { WidgetStaticMeta } from '@shared/widgets/catalog'

export default {
  title: 'Лекарства',
  description: 'Курс лечения: приёмы на сегодня, статистика и напоминания',
  defaultSize: { w: 4, h: 9, minW: 2, minH: 3 },
  icon: 'Pill',
  group: 'health',
  tiers: {
    tiny: { minWidthPx: 0, minHeightPx: 0 },
    compact: { minWidthPx: 181, minHeightPx: 150 },
    standard: { minWidthPx: 280, minHeightPx: 300 },
    large: { minWidthPx: 561, minHeightPx: 420 },
  },
} satisfies WidgetStaticMeta

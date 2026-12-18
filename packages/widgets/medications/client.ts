import { medicationsModule } from 'module-medications'
import { defineWidgetClient } from 'widget-sdk/define-widget-client'

export const medicationsWidget = defineWidgetClient({
  title: 'Лекарства',
  description: 'Курс лечения: приёмы на сегодня, статистика и напоминания',
  defaultSize: { w: 4, h: 9, minW: 2, minH: 3 },
  icon: 'Pill',
  group: 'health',
  modules: [medicationsModule],
  tiers: {
    tiny: { minWidthPx: 0, minHeightPx: 0 },
    compact: { minWidthPx: 181, minHeightPx: 150 },
    standard: { minWidthPx: 280, minHeightPx: 300 },
    large: { minWidthPx: 561, minHeightPx: 420 },
  },
  loadComponent: async () => {
    const { Medications } = await import('./ui/Medications')
    return { default: Medications }
  },
})

export default medicationsWidget

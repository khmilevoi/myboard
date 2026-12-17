import { catsModule } from 'module-cats'
import { defineWidgetClient } from 'widget-sdk/define-widget-client'

async function ensureTemporal(): Promise<void> {
  if (typeof globalThis.Temporal !== 'undefined') return

  const { Temporal } = await import('@js-temporal/polyfill')
  Object.defineProperty(globalThis, 'Temporal', {
    configurable: true,
    writable: true,
    value: Temporal,
  })
}

export const catStoolWidget = defineWidgetClient({
  title: 'Стул',
  description: 'Консистенция по шкале Purina, кровь и слизь',
  defaultSize: { w: 4, h: 8, minW: 2, minH: 3 },
  icon: 'NotebookPen',
  group: 'pets',
  modules: [catsModule],
  tiers: {
    tiny: { minWidthPx: 0, minHeightPx: 0 },
    compact: { minWidthPx: 181, minHeightPx: 120 },
    standard: { minWidthPx: 280, minHeightPx: 330 },
    large: { minWidthPx: 561, minHeightPx: 420 },
  },
  loadComponent: async () => {
    await ensureTemporal()
    const { CatStool } = await import('./ui/CatStool')
    return { default: CatStool }
  },
})

export default catStoolWidget

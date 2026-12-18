import { catsModule } from 'module-cats'
import { defineWidgetClient } from 'widget-sdk/define-widget-client'

import meta from './meta'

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
  ...meta,
  modules: [catsModule],
  loadComponent: async () => {
    await ensureTemporal()
    const { CatStool } = await import('./ui/CatStool')
    return { default: CatStool }
  },
})

export default catStoolWidget

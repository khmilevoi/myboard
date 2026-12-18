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

export const ofeliaWidget = defineWidgetClient({
  ...meta,
  modules: [catsModule],
  loadComponent: async () => {
    await ensureTemporal()
    const { OfeliaPoopDuty } = await import('./ui/OfeliaPoopDuty')
    return { default: OfeliaPoopDuty }
  },
})

export default ofeliaWidget

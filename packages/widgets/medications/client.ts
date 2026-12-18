import { medicationsModule } from 'module-medications'
import { defineWidgetClient } from 'widget-sdk/define-widget-client'

import meta from './meta'

export const medicationsWidget = defineWidgetClient({
  ...meta,
  modules: [medicationsModule],
  loadComponent: async () => {
    const { Medications } = await import('./ui/Medications')
    return { default: Medications }
  },
})

export default medicationsWidget

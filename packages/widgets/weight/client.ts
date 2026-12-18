import { healthModule } from 'module-health'
import { defineWidgetClient } from 'widget-sdk/define-widget-client'

import meta from './meta'

export const weightWidget = defineWidgetClient({
  ...meta,
  modules: [healthModule],
  loadComponent: async () => {
    const { Weight } = await import('./ui/Weight')
    return { default: Weight }
  },
})

export default weightWidget

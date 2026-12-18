import { healthModule } from 'module-health'
import { defineWidgetClient } from 'widget-sdk/define-widget-client'

import meta from './meta'

export const nutritionWidget = defineWidgetClient({
  ...meta,
  modules: [healthModule],
  loadComponent: async () => {
    const { Nutrition } = await import('./ui/Nutrition')
    return { default: Nutrition }
  },
})

export default nutritionWidget

import { defineWidgetClient } from 'widget-sdk/define-widget-client'

import meta from './meta'

export const clockWidget = defineWidgetClient({
  ...meta,
  loadComponent: () => import('./ui/Clock').then(({ Clock }) => ({ default: Clock })),
})

export default clockWidget

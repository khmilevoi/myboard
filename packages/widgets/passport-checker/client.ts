import { defineWidgetClient } from 'widget-sdk/define-widget-client'

import meta from './meta'
import type { PassportCheckerEvents } from './types'

export const passportCheckerWidget = defineWidgetClient<PassportCheckerEvents>({
  ...meta,
  loadComponent: () =>
    import('./ui/PassportChecker').then(({ PassportChecker }) => ({ default: PassportChecker })),
})

export default passportCheckerWidget

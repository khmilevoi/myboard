import { registerSW } from 'virtual:pwa-register'

import { markUpdateReady, setUpdateServiceWorker, startUpdateChecks } from './pwa-update'

/** Kept apart from pwa-update.ts: `virtual:pwa-register` exists only in the Vite build. */
export function registerAppServiceWorker() {
  setUpdateServiceWorker(
    registerSW({
      immediate: true,
      onNeedRefresh() {
        markUpdateReady()
      },
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return
        startUpdateChecks(registration)
      },
      onRegisterError(error) {
        console.warn('Service worker registration failed:', error)
      },
    }),
  )
}

import '../setup'
import './global.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { initTheme } from '@/theme/model/theme-model'
import {
  ensureWidgetManifest,
  listenForInstallPrompt,
  replaceStaleWorker,
  servedByStaleWorker,
} from '@/widget-app/model/widget-app-model'
import { preloadWidgetChunks } from '@/widget-registry/model/registry'

import { appRoute, boardUrlFor } from './model/app-route'
import { registerAppServiceWorker } from './model/pwa'
import { App } from './ui/App'

const boardUrl = boardUrlFor(window.location)
if (boardUrl) window.history.replaceState(window.history.state, '', boardUrl)
if (appRoute.kind === 'widget') {
  if (servedByStaleWorker(appRoute.typeId, appRoute.instanceId)) void replaceStaleWorker()
  ensureWidgetManifest(appRoute.typeId, appRoute.instanceId)
  listenForInstallPrompt(appRoute.instanceId)
}

initTheme()
registerAppServiceWorker()
preloadWidgetChunks()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

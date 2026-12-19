import '../setup'
import './global.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { http } from '@/runtime'
import { initTheme } from '@/theme/model/theme-model'
import {
  ensureWidgetManifest,
  leaveStaleWorker,
  listenForInstallPrompt,
  servedByStaleWorker,
} from '@/widget-app/model/widget-app-model'
import { makeBrowserPushEnvironment, makePushAccess } from '@/widget-host/model/push-access'
import { preloadWidgetChunks } from '@/widget-registry/model/registry'

import { appRoute, boardUrlFor } from './model/app-route'
import { reportPushState } from './model/push-diagnostics'
import { registerAppServiceWorker } from './model/pwa'
import { makeBrowserRootWorkerEnv, makeRootWorkerRetirement } from './model/root-worker'
import { App } from './ui/App'

// A resubscription waits for the board's worker to finish its first install: the whole precache.
const RESUBSCRIBE_WORKER_WAIT_MS = 60_000
const rootWorker = makeRootWorkerRetirement({
  env: makeBrowserRootWorkerEnv(),
  http,
  push: makePushAccess({
    http,
    env: makeBrowserPushEnvironment({ workerWaitMs: RESUBSCRIBE_WORKER_WAIT_MS }),
  }),
})

const boardUrl = boardUrlFor(window.location)
if (boardUrl) window.history.replaceState(window.history.state, '', boardUrl)
if (appRoute.kind === 'widget') {
  if (servedByStaleWorker(appRoute.typeId, appRoute.instanceId)) {
    void leaveStaleWorker(rootWorker.retire)
  }
  ensureWidgetManifest(appRoute.typeId, appRoute.instanceId)
  listenForInstallPrompt(appRoute.instanceId)
}

initTheme()
registerAppServiceWorker({
  onRegistered: () =>
    void rootWorker
      .retire()
      .then(rootWorker.restorePush)
      .then(() => reportPushState(http)),
})
preloadWidgetChunks()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

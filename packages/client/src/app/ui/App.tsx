import { lazy, Suspense } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { FullscreenOverlay } from '@/widget-host/ui/FullscreenOverlay'

import { appRoute } from '../model/app-route'
import { ErrorBoundary } from './ErrorBoundary'
import { Header } from './Header'
import { UpdateBanner } from './UpdateBanner'

import styles from './App.module.css'

const WidgetApp = lazy(() =>
  import('@/widget-app/ui/WidgetApp').then((mod) => ({ default: mod.WidgetApp })),
)
const Board = lazy(() => import('@/board/ui/Board').then((mod) => ({ default: mod.Board })))

export const App = reatomMemo(() => {
  if (appRoute.kind === 'widget') {
    return (
      <ErrorBoundary>
        <Suspense fallback={<div className={styles.app} />}>
          <WidgetApp instanceId={appRoute.instanceId} />
        </Suspense>
        <UpdateBanner />
      </ErrorBoundary>
    )
  }

  return (
    <ErrorBoundary>
      <div className={styles.app}>
        <Header />
        <main className={styles.main}>
          <Suspense fallback={<div className={styles.boardFallback} />}>
            <Board />
          </Suspense>
        </main>
        <FullscreenOverlay />
        <UpdateBanner />
      </div>
    </ErrorBoundary>
  )
}, 'App')

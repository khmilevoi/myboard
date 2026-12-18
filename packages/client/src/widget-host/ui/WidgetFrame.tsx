import { useEvent } from '@khmilevoi/use-event'
import { wrap } from '@reatom/core'
import { makeHardwareBoardClient } from '@shared/hardware/board-client'
import { AlertTriangle } from 'lucide-react'
import { lazy, Suspense, useMemo } from 'react'
import {
  DEFAULT_TIERS,
  resolveTier,
  WidgetRuntimeContext,
  type WidgetMode,
  type WidgetRuntimeProps,
  type WidgetTier,
} from 'widget-runtime'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { Badge } from 'widget-sdk/ui/badge'

import { hostRuntime, http } from '@/runtime'
import { useElementSize } from '@/shared/element-size/model/use-element-size'
import { resolvedTheme } from '@/theme/model/theme-model'
import { findWidgetType } from '@/widget-registry/model/registry'

import { makeBoardAccess } from '../model/board-access'
import { makeHardwareAccess } from '../model/hardware-access'
import { makeBrowserPushEnvironment, makePushAccess } from '../model/push-access'
import { getWidgetReloadKey, retryWidget } from '../model/widget-frame-model'
import { WidgetErrorBoundary } from './WidgetErrorBoundary'
import { WidgetLoadingCard } from './WidgetLoadingCard'

import styles from './WidgetFrame.module.css'

export type WidgetFrameProps = {
  instanceId: string
  typeId: string
  mode: WidgetMode
  /** Forces a tier (e.g. the fullscreen overlay). Omit to measure the rendered frame size instead. */
  tier?: WidgetTier
  onRequestFullscreen?: () => void
  onRequestClose?: () => void
  onDelete?: () => void
  /** Offered on the board card and in fullscreen: open the widget as an app of its own. */
  onRequestOpenApp?: () => void
  /** Set inside a widget app: leave it for the board. */
  onRequestOpenBoard?: () => void
}

export const WidgetFrame = reatomMemo<WidgetFrameProps>(
  ({ instanceId, typeId, mode, tier: tierOverride, ...callbacks }) => {
    const type = findWidgetType(typeId)
    const theme = resolvedTheme()
    const reloadKey = getWidgetReloadKey(instanceId)
    const { width, height, ref } = useElementSize()

    const onDelete = useEvent(callbacks.onDelete ?? (() => null))
    const onRequestFullscreen = useEvent(callbacks.onRequestFullscreen ?? (() => null))
    const onRequestClose = useEvent(callbacks.onRequestClose ?? (() => null))

    // `onDelete` above is a useEvent handle and so is always truthy, even when
    // the host passed nothing — it cannot be used to decide whether a delete
    // affordance exists. The raw prop can.
    const deleteAction = callbacks.onDelete ? onDelete : undefined

    // Same reasoning: stable handles, so an inline arrow from the host does not
    // rebuild the runtime props on every render, and absent stays absent.
    const openApp = useEvent(callbacks.onRequestOpenApp ?? (() => null))
    const openBoard = useEvent(callbacks.onRequestOpenBoard ?? (() => null))
    const openAppAction = callbacks.onRequestOpenApp ? openApp : undefined
    const openBoardAction = callbacks.onRequestOpenBoard ? openBoard : undefined

    const tiers = type instanceof Error ? DEFAULT_TIERS : (type.tiers ?? DEFAULT_TIERS)
    const tier = tierOverride ?? resolveTier({ width, height }, tiers)

    const LazyWidget = useMemo(() => {
      if (type instanceof Error) return null
      return lazy(type.loadComponent)
      // reloadKey is unused above but must stay a dependency: lazy() caches a
      // failed import's rejected promise, so retrying requires a fresh lazy()
      // call rather than reusing the memoized component.
      // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [type, reloadKey])

    const widgetStorage = useMemo(() => {
      return hostRuntime.makeWidgetStorage({ instanceId, typeId })
    }, [instanceId, typeId])
    const widgetApi = useMemo(() => {
      return hostRuntime.makeWidgetApi({ instanceId, typeId })
    }, [instanceId, typeId])
    const widgetModules = useMemo(() => {
      return hostRuntime.makeWidgetModules(type instanceof Error ? [] : (type.modules ?? []))
    }, [type])

    const board = useMemo(() => makeBoardAccess(), [])
    const hardware = useMemo(
      () => makeHardwareAccess({ client: makeHardwareBoardClient(http) }),
      [],
    )
    const push = useMemo(() => makePushAccess({ http, env: makeBrowserPushEnvironment() }), [])

    const context = useMemo<WidgetRuntimeProps>(() => {
      return {
        instanceId,
        typeId,
        mode,
        tier,
        theme,
        requestFullscreen: onRequestFullscreen,
        requestClose: onRequestClose,
        requestDelete: onDelete,
        reportError: (error) => console.warn(`[widget ${instanceId}] error:`, error),
        storage: widgetStorage,
        api: widgetApi,
        identity: hostRuntime.identity,
        modules: widgetModules,
        board,
        hardware,
        push,
        requestOpenApp: openAppAction,
        requestOpenBoard: openBoardAction,
      }
    }, [
      instanceId,
      typeId,
      mode,
      tier,
      theme,
      onRequestFullscreen,
      onRequestClose,
      onDelete,
      widgetStorage,
      widgetApi,
      widgetModules,
      board,
      hardware,
      push,
      openAppAction,
      openBoardAction,
    ])

    if (type instanceof Error) {
      return (
        <div className={styles.frame}>
          <div className={styles.errorCard}>
            <span className={styles.errorTile}>
              <AlertTriangle size={22} aria-hidden />
            </span>
            <div className={styles.errorTitle}>Виджет не отвечает</div>
            <div className={styles.errorText}>{type.message}</div>
            <Badge variant="outline" className={styles.errorBadge}>
              {type.name}
            </Badge>
            {deleteAction && (
              <div className={styles.errorActions}>
                <button className={styles.delete} aria-label="Удалить" onClick={deleteAction}>
                  Удалить
                </button>
              </div>
            )}
          </div>
        </div>
      )
    }

    return (
      <div className={styles.frame} data-widget-surface ref={ref}>
        <WidgetRuntimeContext.Provider value={context}>
          <WidgetErrorBoundary
            resetKey={reloadKey}
            onError={(error) =>
              console.warn(`[widget ${instanceId}] render failed:`, error.message)
            }
            onRetry={wrap(() => retryWidget(instanceId))}
            onDelete={deleteAction}
          >
            <Suspense fallback={<WidgetLoadingCard type={type} onDelete={deleteAction} />}>
              {LazyWidget && <LazyWidget />}
            </Suspense>
          </WidgetErrorBoundary>
        </WidgetRuntimeContext.Provider>
      </div>
    )
  },
  'WidgetFrame',
)

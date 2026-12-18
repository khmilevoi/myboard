import { wrap } from '@reatom/core'
import { Download } from 'lucide-react'
import { useEffect } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { openBoard } from '@/app/model/app-route'
import { WidgetFrame } from '@/widget-host/ui/WidgetFrame'
import { findWidgetType } from '@/widget-registry/model/registry'

import {
  applyWidgetManifest,
  installPrompt,
  lookupWidgetAppInstance,
  promptInstall,
} from '../model/widget-app-model'

import styles from './WidgetApp.module.css'

export type WidgetAppProps = { instanceId: string }

/** Prototype: one placed widget, fullscreen, as an app of its own. */
export const WidgetApp = reatomMemo<WidgetAppProps>(({ instanceId }) => {
  const lookup = lookupWidgetAppInstance(instanceId)
  const instance = lookup.status === 'found' ? lookup.instance : null
  const type = instance ? findWidgetType(instance.typeId) : null
  const title = !instance ? null : type instanceof Error || !type ? instance.typeId : type.title
  const canInstall = installPrompt() !== null

  useEffect(() => {
    if (title === null) return
    document.title = title
    applyWidgetManifest(instanceId, title)
  }, [instanceId, title])

  if (lookup.status === 'loading') return <div className={styles.app} />

  if (!instance) {
    return (
      <div className={styles.app}>
        <div className={styles.missing}>
          <p>Этого виджета больше нет на доске.</p>
          <button type="button" className={styles.button} onClick={openBoard}>
            На доску
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.app}>
      <main className={styles.main}>
        <WidgetFrame
          instanceId={instance.id}
          typeId={instance.typeId}
          mode="large"
          tier="fullscreen"
          onRequestClose={openBoard}
          onRequestOpenBoard={openBoard}
        />
      </main>
      {canInstall && (
        <div className={styles.banner} role="status">
          <Download size={16} aria-hidden />
          <span className={styles.text}>Установить «{title}»</span>
          <button
            type="button"
            className={styles.bannerButton}
            onClick={wrap(() => promptInstall())}
          >
            Установить
          </button>
        </div>
      )}
    </div>
  )
}, 'WidgetApp')

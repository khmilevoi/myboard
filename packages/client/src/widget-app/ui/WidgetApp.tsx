import { wrap } from '@reatom/core'
import { Download, X } from 'lucide-react'
import { useEffect } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { openBoard } from '@/app/model/app-route'
import { WidgetFrame } from '@/widget-host/ui/WidgetFrame'
import { findWidgetType } from '@/widget-registry/model/registry'

import { resolveInstallBanner, type InstallBanner } from '../model/install-banner'
import {
  applyWidgetIcon,
  canWebInstall,
  bannerDismissed,
  checkRelatedInstalled,
  copyWidgetAppLink,
  dismissInstallBanner,
  installed,
  installPrompt,
  knownInstalled,
  launchedAsApp,
  linkCopied,
  lookupWidgetAppInstance,
  openedInBoardWindow,
  promptInstall,
  relatedInstalled,
} from '../model/widget-app-model'

import styles from './WidgetApp.module.css'

export type WidgetAppProps = { instanceId: string }

/** Prototype: one placed widget, fullscreen, as an app of its own. */
export const WidgetApp = reatomMemo<WidgetAppProps>(({ instanceId }) => {
  const lookup = lookupWidgetAppInstance(instanceId)
  const instance = lookup.status === 'found' ? lookup.instance : null
  const type = instance ? findWidgetType(instance.typeId) : null
  const typeId = instance?.typeId ?? ''
  const title = !instance ? null : type instanceof Error || !type ? instance.typeId : type.title
  const banner = resolveInstallBanner({
    dismissed: bannerDismissed(),
    installed: installed(),
    relatedInstalled: relatedInstalled(),
    launchedAsApp: launchedAsApp(),
    knownInstalled: knownInstalled(),
    openedInBoardWindow: openedInBoardWindow(),
    canPrompt: installPrompt() !== null || canWebInstall(),
    standalone: window.matchMedia('(display-mode: standalone)').matches,
    android: /Android/i.test(navigator.userAgent),
  })

  useEffect(() => {
    if (title === null) return
    document.title = title
    applyWidgetIcon(typeId)
    void checkRelatedInstalled()
  }, [title, typeId])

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
      {title !== null && <InstallBannerView banner={banner} title={title} />}
    </div>
  )
}, 'WidgetApp')

const BANNER_TEXT: Record<Exclude<InstallBanner['kind'], 'hidden'>, (title: string) => string> = {
  prompt: (title) => `«${title}» на главный экран`,
  'open-in-chrome': () => 'Чтобы установить: ⋮ вверху → «Открыть в Chrome»',
  manual: () => 'Меню Chrome ⋮ → «Установить приложение»',
}

const InstallBannerView = reatomMemo<{ banner: InstallBanner; title: string }>(
  ({ banner, title }) => {
    if (banner.kind === 'hidden') return null

    return (
      <div className={styles.banner} role="status" data-testid="widget-app-install">
        <Download className={styles.bannerIcon} size={16} aria-hidden />
        <span className={styles.text}>{BANNER_TEXT[banner.kind](title)}</span>
        {banner.kind === 'prompt' && (
          <button
            type="button"
            className={styles.bannerButton}
            onClick={wrap(() => promptInstall())}
          >
            Установить
          </button>
        )}
        {banner.kind === 'open-in-chrome' && (
          <button
            type="button"
            className={styles.bannerButton}
            onClick={wrap(() => copyWidgetAppLink())}
          >
            {linkCopied() ? 'Скопировано' : 'Ссылка'}
          </button>
        )}
        <button
          type="button"
          className={styles.bannerClose}
          aria-label="Скрыть"
          onClick={wrap(() => dismissInstallBanner())}
        >
          <X size={16} aria-hidden />
        </button>
      </div>
    )
  },
  'InstallBannerView',
)

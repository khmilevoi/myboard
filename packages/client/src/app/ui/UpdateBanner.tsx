import { wrap } from '@reatom/core'
import { RefreshCw } from 'lucide-react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import {
  applyUpdate,
  dismissUpdateToast,
  updateApplying,
  updateToastVisible,
} from '../model/pwa-update'

import styles from './UpdateBanner.module.css'

/** The toast that announces a waiting release. «Позже» hides it; the account menu keeps the way in. */
export const UpdateBanner = reatomMemo(() => {
  const visible = updateToastVisible()
  const applying = updateApplying()

  if (!visible) return null

  return (
    <div className={styles.banner} role="status" data-testid="update-toast">
      <RefreshCw className={styles.icon} size={16} strokeWidth={2} aria-hidden />
      <span className={styles.text}>Вышла новая версия</span>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.later}
          onClick={wrap(() => dismissUpdateToast())}
          disabled={applying}
        >
          Позже
        </button>
        <button
          type="button"
          className={styles.button}
          onClick={wrap(() => applyUpdate())}
          disabled={applying}
        >
          {applying ? 'Обновляем…' : 'Обновить'}
        </button>
      </div>
    </div>
  )
}, 'UpdateBanner')

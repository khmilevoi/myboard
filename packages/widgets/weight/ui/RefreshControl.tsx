import { wrap } from '@reatom/core'
import { RefreshCw } from 'lucide-react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import type { ScaleRefresh } from '@/model/scale-refresh'

import styles from './weight.module.css'

export type RefreshButtonProps = { refresh: ScaleRefresh }

/** «Проверить весы»: a scale session now instead of at the gateway's next timer. */
export const RefreshButton = reatomMemo<RefreshButtonProps>(({ refresh }) => {
  if (!refresh.available) return null
  const running = refresh.running()
  return (
    <button
      type="button"
      className={styles.refresh}
      aria-label="Проверить весы"
      title="Проверить весы"
      data-testid="weight-refresh"
      data-running={running || undefined}
      disabled={running}
      onClick={wrap(() => {
        void refresh.refresh()
      })}
    >
      <RefreshCw aria-hidden />
    </button>
  )
}, 'RefreshButton')

export type HeadDateProps = { refresh: ScaleRefresh; date: string }

/** The reading's date, or for a few seconds what the refresh found. */
export const HeadDate = reatomMemo<HeadDateProps>(({ refresh, date }) => {
  const note = refresh.note()
  return (
    <span
      className={styles.date}
      data-testid={note === null ? 'weight-taken-at' : 'weight-refresh-note'}
      data-tone={note?.tone}
      data-note={note === null ? undefined : ''}
      aria-live="polite"
    >
      {note === null ? date : note.text}
    </span>
  )
}, 'HeadDate')

import { Check } from 'lucide-react'
import { medsCountText } from 'module-medications/domain/format'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { WidgetControls } from 'widget-sdk/ui/WidgetControls'

import { useMount } from '../context'

import styles from '../medications.module.css'

// Design «tiny» (≤ 180px): the next time and how many meds it has.
export const TinyTier = reatomMemo(() => {
  const { card, chrome } = useMount()
  const day = card.view.todayView()
  const next = card.view.next()

  return (
    <div className={styles.tiny}>
      <WidgetControls placement="overlay" {...chrome} />
      <span className={styles.tinyLabel}>Лекарства</span>
      {next ? (
        <>
          <span className={styles.big}>{next.time}</span>
          <span className={styles.small}>{medsCountText(next.doses.length)}</span>
        </>
      ) : day && day.total > 0 ? (
        <>
          <span className={styles.tinyDone}>
            <Check aria-hidden strokeWidth={3} />
          </span>
          <span className={styles.small}>всё отмечено</span>
        </>
      ) : (
        <span className={styles.small}>сегодня приёмов нет</span>
      )}
    </div>
  )
}, 'MedicationsTinyTier')

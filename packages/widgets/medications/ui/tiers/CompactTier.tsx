import { wrap } from '@reatom/core'
import { Check } from 'lucide-react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { useMount } from '../context'
import { AllDone, CardHeader, Failure, Progress } from '../parts'

import styles from '../medications.module.css'

// Design «compact» (181–279px): the day's progress, the next time and «Принять все».
export const CompactTier = reatomMemo(() => {
  const { card } = useMount()
  const day = card.view.todayView()
  const next = card.view.next()
  const total = day?.total ?? 0
  const done = day?.done ?? 0

  return (
    <div className={styles.compact}>
      <CardHeader label="Лекарства" count={total > 0 ? `${done} из ${total}` : null} />
      {total > 0 && <Progress done={done} total={total} />}
      {next ? (
        <>
          <div className={styles.next}>
            <span className={styles.small}>{next.overdue ? 'Просрочено' : 'Следующий'}</span>
            <span className={styles.nextTime} data-late={next.overdue || undefined}>
              {next.time}
            </span>
          </div>
          <p className={styles.nextNames}>{next.doses.map((dose) => dose.med.name).join(' · ')}</p>
          <Failure />
          <button
            type="button"
            className={styles.primary}
            onClick={wrap(() => void card.view.takeAll(next.doses))}
          >
            <Check aria-hidden />
            {`Принять все (${next.doses.length})`}
          </button>
        </>
      ) : total > 0 ? (
        <AllDone days={card.view.streakDays()} />
      ) : (
        <p className={styles.empty}>Сегодня приёмов нет</p>
      )}
    </div>
  )
}, 'MedicationsCompactTier')

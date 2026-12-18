import { wrap } from '@reatom/core'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { useMount } from '../context'
import { AllDone, CardHeader, DoneToggle, DoseGroups, Failure, Progress } from '../parts'

import styles from '../medications.module.css'

// Design «standard» (280–560px): today's open doses by time; the marked ones fold under
// «Выполнено · N».
export const StandardTier = reatomMemo(() => {
  const { card } = useMount()
  const day = card.view.todayView()
  const open = card.view.doneOpen()
  const total = day?.total ?? 0
  const done = day?.done ?? 0
  const pending = day?.pending ?? []
  const completed = day?.completed ?? []

  return (
    <div className={styles.standard}>
      <CardHeader label="Лекарства · сегодня" count={total > 0 ? `${done} из ${total}` : null} />
      {total > 0 && <Progress done={done} total={total} />}
      {total === 0 ? (
        <p className={styles.empty}>Сегодня приёмов нет</p>
      ) : (
        <div className={styles.list}>
          {pending.length > 0 ? (
            <DoseGroups groups={pending} />
          ) : (
            !open && <AllDone days={card.view.streakDays()} />
          )}
          {open && <DoseGroups groups={completed} done />}
        </div>
      )}
      <Failure />
      {completed.length > 0 && (
        <DoneToggle
          count={done}
          open={open}
          onToggle={wrap(() => card.view.doneOpen.set(!card.view.doneOpen()))}
        />
      )}
    </div>
  )
}, 'MedicationsStandardTier')

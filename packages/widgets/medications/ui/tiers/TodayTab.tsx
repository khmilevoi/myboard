import { wrap } from '@reatom/core'
import { ChevronDown } from 'lucide-react'
import { dayTitle } from 'module-medications/domain/format'
import { stockLineText } from 'module-medications/domain/stock'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { useMount } from '../context'
import { AllDone, DoseGroups, Failure, Progress } from '../parts'

import base from '../medications.module.css'
import styles from './fullscreen.module.css'

const DayStrip = reatomMemo(() => {
  const { card } = useMount()
  const days = card.view.strip()
  const picked = card.view.viewDate()
  return (
    <div className={styles.days} role="group" aria-label="День">
      {days.map((day) => (
        <button
          key={day.date}
          type="button"
          aria-pressed={day.date === picked}
          aria-label={`${dayTitle(day.date)}${day.done ? ', всё принято' : ''}`}
          data-done={day.done || undefined}
          onClick={wrap(() => card.view.selected.set(day.isToday ? null : day.date))}
        >
          <span aria-hidden>{day.weekday}</span>
          <b aria-hidden>{day.day}</b>
        </button>
      ))}
    </div>
  )
}, 'MedicationsDayStrip')

/** Today's low stocks, the design's «Запасы». */
const Stocks = reatomMemo(() => {
  const { card } = useMount()
  const low = card.view.lowStocks()
  if (low.length === 0) return null
  return (
    <section className={styles.stocks} aria-label="Запасы">
      <span className={styles.lbl}>Запасы</span>
      {low.map(({ med, stock }) => (
        <div key={med.id} className={styles.stock}>
          <span className={base.tagWarn}>мало</span>
          <b>{med.name}</b>
          <span>{stock ? stockLineText(med, stock.amount) : ''}</span>
        </div>
      ))}
    </section>
  )
}, 'MedicationsStocks')

// «Сегодня»: the picked day of the strip; on a wide screen the marked doses and the stocks sit in
// a column on the right, on a phone they fold under the list.
export const TodayTab = reatomMemo(() => {
  const { card } = useMount()
  const day = card.view.selectedView()
  const open = card.view.doneOpen()
  const isToday = card.view.viewDate() === card.view.today()
  const total = day?.total ?? 0
  const done = day?.done ?? 0
  const pending = day?.pending ?? []
  const completed = day?.completed ?? []

  return (
    <div className={styles.today}>
      <div className={styles.main}>
        <DayStrip />
        <div className={styles.dayHead}>
          <span className={styles.dayTitle}>{day ? dayTitle(day.date) : ''}</span>
          {total > 0 && <span className={base.count}>{`${done} из ${total}`}</span>}
        </div>
        {total > 0 && <Progress done={done} total={total} count={false} />}
        {total === 0 ? (
          <p className={base.empty}>
            {isToday ? 'Сегодня приёмов нет' : 'В этот день приёмов нет'}
          </p>
        ) : pending.length > 0 ? (
          <DoseGroups groups={pending} big />
        ) : (
          isToday && <AllDone days={card.view.streakDays()} />
        )}
        <Failure />
      </div>
      <aside className={styles.aside} data-open={open || undefined}>
        {completed.length > 0 && (
          <>
            <span className={`${styles.lbl} ${styles.asideLabel}`}>{`Выполнено · ${done}`}</span>
            <button
              type="button"
              className={`${base.doneToggle} ${styles.fold}`}
              aria-expanded={open}
              onClick={wrap(() => card.view.doneOpen.set(!card.view.doneOpen()))}
            >
              {`Выполнено · ${done}`}
              <ChevronDown aria-hidden data-open={open || undefined} />
            </button>
            <div className={styles.completed}>
              <DoseGroups groups={completed} done />
            </div>
          </>
        )}
        {isToday && <Stocks />}
      </aside>
    </div>
  )
}, 'MedicationsTodayTab')

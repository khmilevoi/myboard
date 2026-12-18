import { Check, X } from 'lucide-react'
import { sinceText, weekdayShort } from 'module-medications/domain/format'
import type { StatCell } from 'module-medications/domain/stats'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { useMount } from '../context'
import { FormIcon } from '../icons'

import styles from './fullscreen.module.css'

const CELL_LABELS: Record<StatCell, string> = {
  ok: 'принято',
  no: 'пропущено',
  q: 'не отмечено',
  pd: 'впереди',
  none: 'не по курсу',
}

const Cell = reatomMemo<{ cell: StatCell; label: string }>(
  ({ cell, label }) => (
    <span className={styles.cell} data-cell={cell} role="img" aria-label={label}>
      {cell === 'ok' && <Check aria-hidden strokeWidth={3} />}
      {cell === 'no' && <X aria-hidden strokeWidth={2.5} />}
      {cell === 'q' && '?'}
    </span>
  ),
  'MedicationsStatCell',
)

// «Статистика»: the last seven days per med, one row per time of the day.
export const StatsTab = reatomMemo(() => {
  const { card } = useMount()
  const stats = card.view.stats()
  const today = card.view.today()

  return (
    <div className={styles.scroll}>
      {stats.length === 0 && <p className={styles.note}>За последние 7 дней приёмов не было</p>}
      {stats.map((item) => (
        <section key={item.med.id} className={styles.scard} aria-label={item.med.name}>
          <h3>
            <FormIcon form={item.med.form} />
            {item.med.name}
            <span>
              {item.startedIn !== null ? sinceText(item.startedIn) : `${item.taken} из ${item.due}`}
            </span>
          </h3>
          <div className={styles.sgrid}>
            {item.rows[0]?.cells.map(({ date }) => (
              <span key={date} className={styles.dh} data-now={date === today || undefined}>
                {weekdayShort(date)}
              </span>
            ))}
            {item.rows.flatMap((row) =>
              row.cells.map(({ date, cell }) => (
                <Cell
                  key={`${row.slot}|${date}`}
                  cell={cell}
                  label={`${weekdayShort(date)} ${row.slot}: ${CELL_LABELS[cell]}`}
                />
              )),
            )}
          </div>
        </section>
      ))}
      {stats.length > 0 && (
        <p className={styles.legend}>
          <span>● принято</span>
          <span>✕ пропущено</span>
          <span data-warn>? не отмечено</span>
          <span>○ впереди</span>
          <span>· не по курсу</span>
        </p>
      )}
    </div>
  )
}, 'MedicationsStatsTab')

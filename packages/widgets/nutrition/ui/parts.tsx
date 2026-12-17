import { Clock, Info, Upload } from 'lucide-react'
import type { NutritionDaySummary, NutritionSummary } from 'module-health/domain/nutrition'
import { useRef } from 'react'
import type { ChangeEvent } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import {
  WEEKDAYS_SHORT,
  formatBalanceDetail,
  formatBarsLabel,
  formatDay,
  formatFinishedDays,
  formatIncompleteNote,
  formatKcal,
  formatMatchedDays,
  formatRange,
  formatSigned,
  formatStaleNote,
} from '@/model/format'
import type { ImportStatus } from '@/model/nutrition-view'

import styles from './nutrition.module.css'

/** The weekly-goal bar. Purely visual: the numbers beside it carry the meaning. */
export const Progress = reatomMemo<{ summary: NutritionSummary; thick?: boolean }>(
  ({ summary, thick }) => {
    if (summary.progress === null || summary.targetKcal === null) return null
    return (
      <div
        className={styles.progress}
        data-thick={thick || undefined}
        role="img"
        aria-label={`Съедено ${formatKcal(summary.eatenKcal ?? 0)} из ${formatKcal(summary.targetKcal)} ккал недельной цели`}
      >
        <span style={{ inlineSize: `${(summary.progress * 100).toFixed(1)}%` }} />
      </div>
    )
  },
  'NutritionProgress',
)

function barScale(summary: NutritionSummary): number {
  const logged = summary.days.map((day) => day.kcal ?? 0)
  const perDayTarget = summary.targetKcal === null ? 0 : summary.targetKcal / 7
  return Math.max(1, ...logged, perDayTarget) * 1.125
}

type BarsProps = {
  days: readonly NutritionDaySummary[]
  summary: NutritionSummary | null
  height: number
  showValues?: boolean
  showDays?: boolean
}

/**
 * One column per day. A missing day is a dashed "?" box, never an empty bar; an upcoming day is a
 * flat line; today is hatched. There is no daily norm line: the target is weekly only.
 */
export const Bars = reatomMemo<BarsProps>(({ days, summary, height, showValues, showDays }) => {
  const scale = summary ? barScale(summary) : 1
  return (
    <div>
      <div className={styles.bars} role="img" aria-label={formatBarsLabel(days)}>
        {days.map((day) => (
          <div key={day.date} className={styles.barColumn} data-testid="nutrition-bar">
            {showValues && (
              <span className={styles.barValue} data-blank={day.status === 'upcoming' || undefined}>
                {day.status === 'logged'
                  ? `${day.estimated ? '≈' : ''}${formatKcal(day.kcal ?? 0)}`
                  : day.status === 'missing'
                    ? 'нет'
                    : '·'}
              </span>
            )}
            <div className={styles.barWrap} style={{ blockSize: `${height}px` }}>
              {day.status === 'logged' && (
                <span
                  className={styles.bar}
                  data-today={day.isToday || undefined}
                  style={{ blockSize: `${Math.max(4, ((day.kcal ?? 0) / scale) * 100)}%` }}
                />
              )}
              {day.status === 'missing' && (
                <span
                  className={styles.gapBar}
                  style={{ blockSize: `${Math.round(height * 0.45)}px` }}
                >
                  <span>?</span>
                </span>
              )}
              {day.status === 'upcoming' && <span className={styles.flatBar} />}
            </div>
          </div>
        ))}
      </div>
      {showDays && (
        <div className={styles.barDays} aria-hidden>
          {days.map((day) => (
            <span key={day.date} data-now={day.isToday || undefined}>
              {WEEKDAYS_SHORT[day.weekday].toUpperCase()}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}, 'NutritionBars')

/** The gap or staleness note, or nothing when the week is whole and fresh. */
export const DataNote = reatomMemo<{ summary: NutritionSummary; now: number }>(
  ({ summary, now }) => {
    if (summary.stale) {
      return (
        <div className={styles.note} data-stale="true" role="note">
          <Clock aria-hidden />
          <span>{formatStaleNote(summary.updatedAt, now)}</span>
        </div>
      )
    }
    if (!summary.incomplete) return null
    return (
      <div className={styles.note} role="note">
        <Info aria-hidden />
        <span>{formatIncompleteNote(summary.missingDates, summary.targetKcal !== null)}</span>
      </div>
    )
  },
  'NutritionDataNote',
)

/** Four pips for the weekly workout goal; unknown workouts leave every pip empty. */
export const Pips = reatomMemo<{ done: number | null; goal: number }>(
  ({ done, goal }) => (
    <span className={styles.pips} aria-hidden>
      {Array.from({ length: goal }, (_, index) => (
        <span key={index} data-on={done !== null && index < done ? 'true' : undefined} />
      ))}
    </span>
  ),
  'NutritionPips',
)

/** The day list: one row per started day, the rest of the week collapsed into "впереди". */
export const DayRows = reatomMemo<{ summary: NutritionSummary }>(({ summary }) => {
  const started = summary.days.filter((day) => day.status !== 'upcoming')
  const upcoming = summary.days.filter((day) => day.status === 'upcoming')
  return (
    <ul className={styles.rows} aria-label="По дням, ккал">
      {started.map((day) => (
        <li key={day.date} className={styles.row} data-testid="nutrition-day">
          <span className={styles.rowDay}>{WEEKDAYS_SHORT[day.weekday]}</span>
          <span className={styles.small}>{formatDay(day.date)}</span>
          {day.status === 'missing' && <span className={styles.tag}>нет записей</span>}
          {day.isToday && day.status === 'logged' && (
            <span className={styles.tag} data-accent="true">
              идёт
            </span>
          )}
          {day.estimated && day.status === 'logged' && <span className={styles.tag}>оценка</span>}
          <span className={styles.rowValue}>
            {day.status === 'logged' ? formatKcal(day.kcal ?? 0) : '—'}
          </span>
        </li>
      ))}
      {upcoming.length > 0 && (
        <li className={styles.row}>
          <span className={styles.rowDayDim}>
            {upcoming.length === 1
              ? WEEKDAYS_SHORT[upcoming[0].weekday]
              : `${WEEKDAYS_SHORT[upcoming[0].weekday]}–${WEEKDAYS_SHORT[upcoming[upcoming.length - 1].weekday]}`}
          </span>
          <span className={styles.small}>
            {upcoming.length === 1
              ? formatDay(upcoming[0].date)
              : formatRange(upcoming[0].date, upcoming[upcoming.length - 1].date)}{' '}
            · впереди
          </span>
        </li>
      )}
    </ul>
  )
}, 'NutritionDayRows')

/**
 * Eaten − expenditure over complete days that have both, always beside the number of such days.
 * The sign is not coloured, and the result never changes the week's remaining budget.
 */
export const BalancePanel = reatomMemo<{ summary: NutritionSummary }>(({ summary }) => {
  const started = summary.days.filter((day) => day.status !== 'upcoming')
  return (
    <section className={styles.panel} aria-label="Баланс">
      <span className={styles.label}>Баланс · съедено − расход</span>
      {summary.balanceKcal === null ? (
        <div className={styles.hole}>
          <b>Пока нет совпавших полных дней</b>
          <span className={styles.small}>
            Баланс появится, когда за законченный день будут и еда, и расход.
          </span>
        </div>
      ) : (
        <p className={styles.balanceRow}>
          <span className={styles.number} data-testid="nutrition-balance">
            {formatSigned(summary.balanceKcal)}
          </span>
          <span className={styles.unit}>ккал</span>
          <span className={styles.small}>
            за <b>{formatMatchedDays(summary.balanceDays)}</b>{' '}
            {formatFinishedDays(summary.finishedDays)}
          </span>
        </p>
      )}
      <ul className={styles.balanceRows}>
        {started.map((day) => (
          <li
            key={day.date}
            className={styles.balanceItem}
            data-off={day.balanceKcal === null || undefined}
            data-testid="nutrition-balance-day"
          >
            <span className={styles.balanceDay}>
              {WEEKDAYS_SHORT[day.weekday]}, {formatDay(day.date)}
            </span>
            <span className={styles.balanceDetail}>{formatBalanceDetail(day)}</span>
            <span className={styles.balanceResult}>
              {day.balanceKcal === null ? 'не учтён' : formatSigned(day.balanceKcal)}
            </span>
          </li>
        ))}
      </ul>
      <p className={styles.small}>
        Считаем только дни, где есть и еда, и расход, и день закончился. Баланс не меняет остаток
        недели.
      </p>
    </section>
  )
}, 'NutritionBalancePanel')

type ImportButtonProps = {
  status: ImportStatus
  onPick: (file: File) => void
  variant?: 'button' | 'icon'
}

/**
 * The one way data gets in from the card: pick a v1 JSON file. The file is checked and sent by the
 * view; the server stores it in the signed-in account. Nothing is typed in here.
 */
export const ImportButton = reatomMemo<ImportButtonProps>(({ status, onPick, variant }) => {
  const input = useRef<HTMLInputElement>(null)
  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // Cleared so picking the same file again (after fixing it) fires a change again.
    event.target.value = ''
    if (file) onPick(file)
  }
  const busy = status.kind === 'busy'
  return (
    <div className={styles.importBox}>
      <button
        type="button"
        className={variant === 'icon' ? styles.iconButton : styles.button}
        onClick={() => input.current?.click()}
        disabled={busy}
        aria-label={variant === 'icon' ? 'Импортировать JSON недели' : undefined}
        title="Импортировать JSON недели"
      >
        <Upload aria-hidden />
        {variant !== 'icon' && (busy ? 'Импорт…' : 'Импортировать JSON')}
      </button>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={onChange}
        data-testid="nutrition-import-input"
      />
      {(status.kind === 'done' || status.kind === 'error') && (
        <span
          className={styles.importStatus}
          data-error={status.kind === 'error' || undefined}
          role={status.kind === 'error' ? 'alert' : 'status'}
        >
          {status.message}
        </span>
      )}
    </div>
  )
}, 'NutritionImportButton')

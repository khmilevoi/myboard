import { wrap } from '@reatom/core'
import { Plus, Trash2 } from 'lucide-react'
import { CatCardHeader } from 'module-cats/ui/CatCardHeader'
import { CatSwitcher } from 'module-cats/ui/CatSwitcher'
import { MemberAvatar } from 'module-cats/ui/MemberAvatar'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import type { WidgetChrome } from 'widget-sdk/ui/WidgetControls'

import type {
  StoolAlertView,
  StoolChartPoint,
  StoolEntryView,
  StoolHistoryDay,
  StoolSummaryView,
  StoolWeekDayView,
} from '../model/stool-card'
import { EMPTY_DAY_SPRITE, stoolSprite } from './sprites'
import { useStool } from './stool-context'

import styles from './parts.module.css'

/** The empty state's text (design state C). */
export const EMPTY_TEXT = 'Пока нет записей. Отметьте после уборки лотка.'

/** The red drop beside "Есть кровь" and in the blood alert. */
export const BloodDrop = reatomMemo(
  () => (
    <svg className={styles.drop} viewBox="0 0 10 13" aria-hidden>
      <path d="M5 0C5 0 0 6 0 8.5A5 5 0 0 0 10 8.5C10 6 5 0 5 0Z" fill="currentColor" />
    </svg>
  ),
  'StoolBloodDrop',
)

export const StoolSprite = reatomMemo<{ score: number | null; className?: string }>(
  ({ score, className }) => (
    <img
      className={`${styles.sprite} ${className ?? ''}`}
      src={score === null ? EMPTY_DAY_SPRITE : stoolSprite(score)}
      alt=""
      draggable={false}
    />
  ),
  'StoolSprite',
)

/** "Стул · Офелия" with the cat switcher and the card controls. */
export const StoolHeader = reatomMemo<{ chrome: WidgetChrome }>(({ chrome }) => {
  const { card, manage } = useStool()
  const current = card.choice.current()
  const options = card.choice.options()
  const name = card.view.name()
  if (current === null || options === null) return null

  return (
    <CatCardHeader
      icon={null}
      title={name === null ? 'Стул' : `Стул · ${name}`}
      switcher={
        <CatSwitcher
          kind="cat"
          variant="menu"
          options={options.map((cat) => ({ id: cat.id, label: cat.name, cats: [cat] }))}
          currentId={current.id}
          onChoose={card.choice.choose}
          manage={manage}
        />
      }
      chrome={chrome}
    />
  )
}, 'StoolHeader')

export const StatusPill = reatomMemo<{ entry: StoolEntryView }>(
  ({ entry }) => (
    <span className={styles.pill} data-status={entry.status}>
      {entry.blood && <BloodDrop />}
      {entry.pill}
    </span>
  ),
  'StoolStatusPill',
)

/** The latest entry: big sprite, score, status, when and who (design states A and B). */
export const LatestEntry = reatomMemo<{ entry: StoolEntryView; size: 'standard' | 'compact' }>(
  ({ entry, size }) => (
    <div className={styles.latest} data-size={size} data-testid="stool-latest">
      <span className={styles.latestSprite}>
        <StoolSprite score={entry.score} />
      </span>
      <div className={styles.latestText}>
        <p className={styles.score}>
          <span>{entry.score}</span>
          <small className={styles.of}>из 7</small>
          <StatusPill entry={entry} />
        </p>
        <p className={styles.meta}>
          <span>{entry.when}</span>
          {entry.author.kind === 'account' && (
            <>
              <span aria-hidden>·</span>
              <MemberAvatar author={entry.author} px={18} />
              <span className={styles.authorName}>{entry.author.name}</span>
            </>
          )}
        </p>
      </div>
    </div>
  ),
  'StoolLatestEntry',
)

/** Seven days ending today: the worst score of each, its count, a red dot for blood. */
export const WeekStrip = reatomMemo<{ days: StoolWeekDayView[] }>(
  ({ days }) => (
    <ol className={styles.week} aria-label="Последние 7 дней">
      {days.map((day) => (
        <li
          key={day.date}
          className={styles.day}
          data-today={day.today}
          aria-label={
            day.worst === null
              ? `${day.weekday}: нет записей`
              : `${day.weekday}: ${day.worst}${day.count > 1 ? `, записей ${day.count}` : ''}${day.blood ? ', кровь' : ''}`
          }
        >
          <b className={styles.weekday}>{day.weekday}</b>
          <StoolSprite score={day.worst} className={styles.daySprite} />
          <span className={styles.dayScore} data-status={day.status}>
            {day.worst === null ? '—' : day.worst}
            {day.count > 1 && <small className={styles.dayCount}>×{day.count}</small>}
          </span>
          {day.blood && <span className={styles.bloodDot} />}
        </li>
      ))}
    </ol>
  ),
  'StoolWeekStrip',
)

export const Alerts = reatomMemo<{ alerts: StoolAlertView[] }>(({ alerts }) => {
  if (alerts.length === 0) return null
  return (
    <ul className={styles.alerts}>
      {alerts.map((alert) => (
        <li key={alert.key} className={styles.alert} data-level={alert.level} role="status">
          {alert.key === 'blood' && <BloodDrop />}
          <span>{alert.text}</span>
        </li>
      ))}
    </ul>
  )
}, 'StoolAlerts')

export const LogButton = reatomMemo<{ onClick: () => void }>(
  ({ onClick }) => (
    <button type="button" className={styles.primary} onClick={onClick}>
      <Plus aria-hidden />
      Записать
    </button>
  ),
  'StoolLogButton',
)

export const SummaryTiles = reatomMemo<{ summary: StoolSummaryView }>(
  ({ summary }) => (
    <dl className={styles.stats}>
      <div className={styles.stat}>
        <dt>средний балл</dt>
        <dd data-testid="stool-average">{summary.average}</dd>
      </div>
      <div className={styles.stat}>
        <dt>в норме</dt>
        <dd data-testid="stool-normal">{summary.normalShare}</dd>
      </div>
      <div className={styles.stat} data-alarm={summary.bloodDays > 0}>
        <dt>{summary.bloodDays === 1 ? 'день с кровью' : 'дней с кровью'}</dt>
        <dd data-testid="stool-blood-days">{summary.bloodDays}</dd>
      </div>
    </dl>
  ),
  'StoolSummaryTiles',
)

/** A score's vertical place in the plot: 1 at the top, 7 at the bottom, in percent. */
const scoreTop = (score: number) => ((score - 1) / 6) * 100

/** The 14-day score chart: the 2–3 band, a dot per entry, red where there was blood. */
export const ScoreChart = reatomMemo<{ points: StoolChartPoint[] }>(
  ({ points }) => (
    <div className={styles.chart} role="img" aria-label="Баллы за 14 дней">
      <div className={styles.plot}>
        {[1, 4, 7].map((score) => (
          <span key={score} className={styles.axis} style={{ top: `${scoreTop(score)}%` }}>
            {score}
          </span>
        ))}
        <span
          className={styles.band}
          // Half a step either side of 2 and 3, so the dots of both sit inside it.
          style={{ top: `${scoreTop(1.5)}%`, height: `${scoreTop(3.5) - scoreTop(1.5)}%` }}
        />
        {points.map((point) => (
          <span
            key={point.id}
            className={styles.point}
            data-blood={point.blood}
            style={{ left: `${point.x * 100}%`, top: `${scoreTop(point.score)}%` }}
          />
        ))}
      </div>
    </div>
  ),
  'StoolScoreChart',
)

const HistoryRow = reatomMemo<{ entry: StoolEntryView }>(({ entry }) => {
  const { card } = useStool()
  const confirming = card.confirmRemove() === entry.id
  const removing = !card.remove.ready()

  return (
    <li className={styles.row} data-testid="stool-history-row">
      <StoolSprite score={entry.score} className={styles.rowSprite} />
      <div className={styles.rowText}>
        <p className={styles.rowTitle}>
          {`${entry.score} · ${entry.label}`}
          {(entry.blood || entry.mucus) && <StatusPill entry={entry} />}
        </p>
        <p className={styles.rowTime}>{entry.time}</p>
      </div>
      {confirming ? (
        <span className={styles.confirm}>
          <button
            type="button"
            className={styles.danger}
            disabled={removing}
            onClick={wrap(() => card.remove(entry.id))}
          >
            Удалить
          </button>
          <button
            type="button"
            className={styles.ghost}
            onClick={wrap(() => card.confirmRemove.set(null))}
          >
            Отмена
          </button>
        </span>
      ) : (
        <>
          <MemberAvatar author={entry.author} px={22} />
          {entry.own && (
            <button
              type="button"
              className={styles.iconButton}
              aria-label={`Удалить запись ${entry.time}`}
              onClick={wrap(() => card.confirmRemove.set(entry.id))}
            >
              <Trash2 aria-hidden />
            </button>
          )}
        </>
      )}
    </li>
  )
}, 'StoolHistoryRow')

export const History = reatomMemo<{ days: StoolHistoryDay[] }>(({ days }) => {
  const { card } = useStool()
  if (days.length === 0) return <p className={styles.muted}>{EMPTY_TEXT}</p>
  return (
    <div className={styles.history}>
      {card.removeFailed() && (
        <p className={styles.failure} role="alert">
          Не удалось удалить запись
        </p>
      )}
      {days.map((day) => (
        <section key={day.date} aria-label={day.heading}>
          <h3 className={styles.dayHeading}>{day.heading}</h3>
          <ul className={styles.rows}>
            {day.entries.map((entry) => (
              <HistoryRow key={entry.id} entry={entry} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}, 'StoolHistory')

import { wrap } from '@reatom/core'
import { Clock, Utensils } from 'lucide-react'
import {
  NUTRITION_WORKOUT_GOAL,
  type NutritionDaySummary,
  type NutritionSummary,
} from 'module-health/domain/nutrition'
import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { type WidgetTier, useWidgetContext } from 'widget-runtime'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { useAtomValue } from 'widget-sdk/reatom/use-atom-value'
import { type WidgetChrome, useWidgetChrome, WidgetControls } from 'widget-sdk/ui/WidgetControls'

import {
  formatFreshness,
  formatKcal,
  formatRange,
  formatUpdated,
  remainingText,
  workoutsText,
} from '@/model/format'
import { makeNutritionView, type ImportStatus, type WeekFrame } from '@/model/nutrition-view'

import { BalancePanel, Bars, DataNote, DayRows, ImportButton, Pips, Progress } from './parts'

import styles from './nutrition.module.css'

const LIMITS_NOTE =
  'Дневных лимитов нет — цель только недельная. Расход и тренировки не добавляют калорий к бюджету.'

export const Nutrition = reatomMemo(() => {
  const { tier, modules } = useWidgetContext()
  const chrome = useWidgetChrome()
  const view = useMemo(() => makeNutritionView(modules, Date.now), [modules])

  const onRetry = useMemo(() => wrap(() => view.retry()), [view])
  const onPick = useMemo(() => wrap((file: File) => view.importFile(file)), [view])

  const state = useAtomValue(view.state)
  const summary = useAtomValue(view.summary)
  const frame = useAtomValue(view.frame)
  const emptyDays = useAtomValue(view.emptyDays)
  const importStatus = useAtomValue(view.importStatus)
  const now = useAtomValue(view.now)

  const large = tier === 'large' || tier === 'fullscreen'

  let content: ReactNode
  if (state === 'loading') {
    content = <Loading tier={tier} chrome={chrome} />
  } else if (state === 'error') {
    content = (
      <div className={styles.message} role="alert">
        <WidgetControls {...chrome} />
        <p className={styles.messageTitle}>Не удалось загрузить питание</p>
        <button type="button" className={styles.button} onClick={onRetry}>
          Повторить
        </button>
      </div>
    )
  } else if (state === 'ready' && summary && summary.eatenKcal !== null) {
    content = (
      <Week
        tier={tier}
        chrome={chrome}
        summary={summary}
        now={now}
        importStatus={importStatus}
        onPick={onPick}
      />
    )
  } else {
    content = (
      <EmptyWeek
        tier={tier}
        chrome={chrome}
        frame={frame}
        days={state === 'ready' && summary ? summary.days : emptyDays}
        summary={state === 'ready' ? summary : null}
        lastWeek={state === 'outdated' && summary ? summary : null}
        importStatus={importStatus}
        onPick={onPick}
      />
    )
  }

  return (
    <div
      className={styles.widget}
      data-tier={tier satisfies WidgetTier}
      data-stale={(state === 'ready' && summary?.stale) || undefined}
      data-large={large || undefined}
    >
      {content}
    </div>
  )
}, 'Nutrition')

type HeaderProps = { chrome: WidgetChrome; actions?: ReactNode; children?: ReactNode }

/**
 * `actions` sit right before the widget controls, so on a narrow fullscreen view (where the header
 * wraps) they stay on the title row next to "close" and only `children` move to the second row.
 */
const CardHeader = reatomMemo<HeaderProps>(
  ({ chrome, actions, children }) => (
    <header className={styles.cardHeader}>
      <Utensils aria-hidden className={styles.headerIcon} />
      <h3 className={styles.headerTitle}>Питание</h3>
      {children}
      {actions}
      <WidgetControls {...chrome} placement="inline" />
    </header>
  ),
  'NutritionCardHeader',
)

const Loading = reatomMemo<{ tier: WidgetTier; chrome: WidgetChrome }>(
  ({ chrome }) => (
    <div className={styles.card} aria-busy="true" aria-label="Загрузка питания">
      <CardHeader chrome={chrome} />
      <span className={`${styles.skeleton} ${styles.skeletonValue}`} />
      <span className={`${styles.skeleton} ${styles.skeletonBar}`} />
      <span className={`${styles.skeleton} ${styles.skeletonChart}`} />
    </div>
  ),
  'NutritionLoading',
)

type WeekProps = {
  tier: WidgetTier
  chrome: WidgetChrome
  summary: NutritionSummary
  now: number
  importStatus: ImportStatus
  onPick: (file: File) => void
}

const EatenValue = reatomMemo<{ summary: NutritionSummary; size: 'md' | 'lg' | 'xl' }>(
  ({ summary, size }) => (
    <span className={styles.value} data-size={size}>
      <span className={styles.number} data-testid="nutrition-eaten">
        {formatKcal(summary.eatenKcal ?? 0)}
      </span>
      <span className={styles.unit}>
        {summary.targetKcal === null ? 'ккал' : `/ ${formatKcal(summary.targetKcal)} ккал`}
      </span>
    </span>
  ),
  'NutritionEatenValue',
)

const Remaining = reatomMemo<{ summary: NutritionSummary }>(({ summary }) => {
  const text = remainingText(summary)
  return (
    <span className={styles.remaining} data-testid="nutrition-remaining">
      {text ?? 'цель не задана'}
    </span>
  )
}, 'NutritionRemaining')

const Week = reatomMemo<WeekProps>(({ tier, chrome, summary, now, importStatus, onPick }) => {
  const range = formatRange(summary.weekStart, summary.weekEnd)

  if (tier === 'tiny') {
    return (
      <div className={styles.tiny}>
        <WidgetControls {...chrome} />
        <span className={styles.label}>Питание · нед.</span>
        <span className={styles.number} data-testid="nutrition-eaten">
          {formatKcal(summary.eatenKcal ?? 0)}
        </span>
        <span className={styles.small}>
          {summary.targetKcal === null ? 'ккал' : `из ${formatKcal(summary.targetKcal)} ккал`}
        </span>
        <div className={styles.tinyProgress}>
          <Progress summary={summary} />
        </div>
        {(summary.stale || summary.incomplete) && (
          <span className={styles.flag}>{summary.stale ? 'УСТАРЕЛИ' : 'НЕПОЛНЫЕ'}</span>
        )}
      </div>
    )
  }

  if (tier === 'compact') {
    const remaining = remainingText(summary)
    return (
      <div className={styles.card}>
        <CardHeader chrome={chrome} />
        <EatenValue summary={summary} size="md" />
        <p className={styles.small}>{remaining ?? 'цель не задана'} · Пн–Вс</p>
        <Progress summary={summary} />
        <Bars days={summary.days} summary={summary} height={26} />
        <div className={styles.compactFooter}>
          <span className={styles.strong}>Тренировки {workoutsText(summary, 'из')}</span>
          {(summary.stale || summary.incomplete) && (
            <span className={styles.chip}>{summary.stale ? 'устарели' : 'пропуск'}</span>
          )}
        </div>
      </div>
    )
  }

  if (tier === 'standard') {
    return (
      <div className={styles.card}>
        <CardHeader chrome={chrome} />
        <div className={styles.head}>
          <span className={styles.label}>Съедено за неделю</span>
          <span className={styles.small}>{range}</span>
        </div>
        <p className={styles.valueRow}>
          <EatenValue summary={summary} size="lg" />
          <Remaining summary={summary} />
        </p>
        <Progress summary={summary} thick />
        <Bars days={summary.days} summary={summary} height={56} showValues showDays />
        <DataNote summary={summary} now={now} />
        <div className={styles.tall}>
          <span className={styles.label}>По дням, ккал</span>
          <DayRows summary={summary} />
        </div>
        <div className={styles.workoutsRow}>
          <span className={styles.strong}>Тренировки</span>
          <Pips done={summary.workouts} goal={summary.workoutGoal} />
          <span className={styles.mono} data-testid="nutrition-workouts">
            {workoutsText(summary, '/')}
          </span>
          <span className={styles.freshness}>
            <Clock aria-hidden />
            {formatFreshness(summary.updatedAt, now)}
          </span>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.large}>
      <CardHeader
        chrome={chrome}
        actions={<ImportButton status={importStatus} onPick={onPick} variant="icon" />}
      >
        <span className={styles.headerMeta}>
          <span className={styles.small}>{range}</span>
          <span className={`${styles.small} ${styles.headerUpdated}`}>
            <Clock aria-hidden />
            <span className={styles.wideOnly}>Обновлено </span>
            {formatUpdated(summary.updatedAt, now)}
          </span>
        </span>
      </CardHeader>
      <div className={styles.largeBody}>
        <section className={styles.largeMain} aria-label="Неделя">
          <span className={styles.label}>Съедено за неделю · Пн–Вс</span>
          <p className={styles.valueRow}>
            <EatenValue summary={summary} size="xl" />
            <Remaining summary={summary} />
          </p>
          <Progress summary={summary} thick />
          <Bars days={summary.days} summary={summary} height={120} showValues showDays />
          <DataNote summary={summary} now={now} />
          <p className={styles.small}>{LIMITS_NOTE}</p>
        </section>
        <aside className={styles.largeSide}>
          <BalancePanel summary={summary} />
          <section className={styles.panel} aria-label="Тренировки">
            <div className={styles.head}>
              <span className={styles.label}>Тренировки</span>
              <Pips done={summary.workouts} goal={summary.workoutGoal} />
            </div>
            <p className={styles.strong} data-testid="nutrition-workouts">
              {summary.workouts === null
                ? 'Нет данных о тренировках'
                : `${workoutsText(summary, 'из')} за неделю`}
            </p>
          </section>
        </aside>
      </div>
    </div>
  )
}, 'NutritionWeek')

type EmptyWeekProps = {
  tier: WidgetTier
  chrome: WidgetChrome
  frame: WeekFrame
  days: readonly NutritionDaySummary[]
  summary: NutritionSummary | null
  lastWeek: NutritionSummary | null
  importStatus: ImportStatus
  onPick: (file: File) => void
}

/** Nothing recorded this week (or nothing ever): gaps, not zeros, and the way to import. */
const EmptyWeek = reatomMemo<EmptyWeekProps>(
  ({ tier, chrome, frame, days, summary, lastWeek, importStatus, onPick }) => {
    if (tier === 'tiny') {
      return (
        <div className={styles.tiny}>
          <WidgetControls {...chrome} />
          <span className={styles.label}>Питание · нед.</span>
          <span className={styles.number}>—</span>
          <span className={styles.small}>нет записей</span>
        </div>
      )
    }
    const workouts = summary?.workouts ?? null
    return (
      <div className={styles.card}>
        <CardHeader chrome={chrome} />
        <div className={styles.head}>
          <span className={styles.label}>Съедено за неделю</span>
          <span className={styles.small}>{formatRange(frame.weekStart, frame.weekEnd)}</span>
        </div>
        <Bars days={days} summary={null} height={tier === 'compact' ? 26 : 56} showDays />
        <div className={styles.hole} data-testid="nutrition-empty">
          <b>На этой неделе пока нет записей</b>
          <span className={styles.small}>Пустая неделя — это «нет данных», а не ноль.</span>
          {lastWeek && (
            <span className={styles.small}>
              Последние данные — за {formatRange(lastWeek.weekStart, lastWeek.weekEnd)}
            </span>
          )}
          <ImportButton status={importStatus} onPick={onPick} />
        </div>
        <div className={styles.workoutsRow}>
          <span className={styles.strong}>Тренировки</span>
          <Pips done={workouts} goal={NUTRITION_WORKOUT_GOAL} />
          <span className={styles.mono}>
            {workouts ?? 0} / {NUTRITION_WORKOUT_GOAL}
          </span>
        </div>
      </div>
    )
  },
  'NutritionEmptyWeek',
)

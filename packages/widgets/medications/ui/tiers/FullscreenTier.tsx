import { wrap } from '@reatom/core'
import { Flame } from 'lucide-react'
import { daysText } from 'module-medications/domain/format'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { WidgetControls } from 'widget-sdk/ui/WidgetControls'

import type { MedicationsTab } from '@/model/medications-view'

import { useMount } from '../context'
import { CourseTab } from './CourseTab'
import { StatsTab } from './StatsTab'
import { TodayTab } from './TodayTab'

import styles from './fullscreen.module.css'

const TABS: { id: MedicationsTab; label: string }[] = [
  { id: 'today', label: 'Сегодня' },
  { id: 'stats', label: 'Статистика' },
  { id: 'course', label: 'Лечение' },
]

const StreakBadge = reatomMemo(() => {
  const { card } = useMount()
  const days = card.view.streakDays()
  if (days === 0) return null
  const text = daysText(days)
  return (
    <span className={styles.streak} title={`${text} подряд без пропусков`}>
      <Flame aria-hidden />
      <span className={styles.streakWide}>{text}</span>
      <span className={styles.streakNarrow} aria-hidden>
        {days}
      </span>
    </span>
  )
}, 'MedicationsStreakBadge')

// Design «Полноэкранный режим» (= the large tier): «Сегодня» with the day strip, «Статистика» for
// seven days and «Лечение» with the course. On a phone the tabs move under the title.
export const FullscreenTier = reatomMemo(() => {
  const { card, chrome } = useMount()
  const tab = card.view.tab()

  return (
    <div className={styles.full}>
      <header className={styles.head}>
        <h2 className={styles.title}>Лекарства</h2>
        <div className={styles.tabs} role="group" aria-label="Раздел">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={tab === item.id}
              onClick={wrap(() => card.view.tab.set(item.id))}
            >
              {item.label}
            </button>
          ))}
        </div>
        <StreakBadge />
        <WidgetControls {...chrome} placement="inline" className={styles.controls} />
      </header>
      {tab === 'today' ? <TodayTab /> : tab === 'stats' ? <StatsTab /> : <CourseTab />}
    </div>
  )
}, 'MedicationsFullscreenTier')

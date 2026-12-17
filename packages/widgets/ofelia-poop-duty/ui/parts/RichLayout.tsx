import { Cat, ChevronLeft, ChevronRight } from 'lucide-react'
import { LitterSwitcher } from 'module-cats/ui/LitterSwitcher'
import { personInitial } from 'module-cats/ui/person'
import { useState } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { WidgetControls, type WidgetChrome } from 'widget-sdk/ui/WidgetControls'

import { formatWeekRange, pluralizeDays, selectedDaySubtitle } from '../format'
import { useOfelia } from '../ofelia-context'
import { ActionButtons } from './ActionButtons'
import { ActionErrorNote } from './ActionErrorNote'
import { Avatar } from './Avatar'
import { AvatarWithBadge } from './AvatarWithBadge'
import { CommentThread } from './CommentThread'
import { HistoryList } from './HistoryList'
import { MobileTabs } from './MobileTabs'
import { StoolButton } from './StoolButton'
import { WeekStrip } from './WeekStrip'

import styles from './RichLayout.module.css'

export type RichLayoutProps = {
  /** Expand and delete on a board card, close in fullscreen. */
  chrome: WidgetChrome
}

// Connected columns: each reads only its own stream atom, so an SSE update to
// history or comments re-renders just that column — never the selected-day panel.
// `view.selectedIso` and not `view.selected` on purpose: the column needs to
// know only *which* day is highlighted, so confirming or forgiving the selected
// day does not re-render the whole history.
const HistoryColumn = reatomMemo(() => {
  const { history, today, view } = useOfelia()
  return (
    <HistoryList
      groups={history()}
      today={today()?.toString() ?? null}
      selectedDate={view.selectedIso()}
    />
  )
}, 'HistoryColumn')

const CommentsColumn = reatomMemo(() => {
  const { comments, commentsFailed, commentsWarning, viewer, today, onSend } = useOfelia()
  const current = viewer()
  return (
    <CommentThread
      comments={comments()}
      failed={commentsFailed()}
      warning={commentsWarning()}
      viewer={current ? { kind: 'account', ...current } : null}
      today={today()?.toString() ?? null}
      onSend={onSend}
    />
  )
}, 'CommentsColumn')

export const RichLayout = reatomMemo<RichLayoutProps>(({ chrome }) => {
  const { view, actions, nav, card } = useOfelia()
  const [tab, setTab] = useState<'history' | 'comments'>('history')
  const selected = view.selected()
  if (!selected) return null

  const balance = view.balance()
  const canForgive = view.canForgive()
  const days = view.days()
  const range = formatWeekRange(days)
  const selectedDay = days.find((day) => day.iso === selected.iso)
  const actionPending = view.actionPending()
  const actionErrorMessage = view.actionErrorMessage()
  const rotation = card.choice.litter()?.settings()?.rotation

  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <span className={styles.tile}>
            <Cat size={21} aria-hidden />
          </span>
          <div>
            <div className={styles.titleRow}>
              <h2 className={styles.title}>{card.choice.current()?.title ?? 'Лоток'}</h2>
              <LitterSwitcher choice={card.choice} manage={card.manage} variant="menu" />
              <span className={styles.badge}>large</span>
            </div>
            {rotation && (
              <div className={styles.subtitle}>
                {`Кто убирает · ${rotation.join(' и ')} по очереди`}
              </div>
            )}
          </div>
        </div>
        <WidgetControls placement="inline" className={styles.headerClose} {...chrome} />
      </header>

      <div className={styles.body}>
        <section className={styles.panel}>
          <div className={styles.today}>
            <span className={styles.todayAvatarLarge}>
              <AvatarWithBadge
                person={selected.person}
                px={62}
                badge={selectedDay?.debtOwner ? personInitial(selectedDay.debtOwner) : undefined}
                badgeTone={selectedDay?.debtOwner ?? undefined}
              />
            </span>
            <div className={styles.todayMeta}>
              <div className={styles.todayName}>{selected.person}</div>
              <span className={styles.statusChip}>{selectedDaySubtitle(selected, balance)}</span>
            </div>
          </div>

          <div className={styles.actionsDesktop}>
            <ActionButtons
              status={selected.status}
              canUndo={selected.canUndo}
              canForgive={canForgive}
              primaryLabel="Подтвердить уборку"
              inactive={selected.isFuture || actionPending}
              onConfirm={actions.onConfirm}
              onUndo={actions.onUndo}
              onDebt={actions.onDebt}
              onForgive={actions.onForgive}
              extra={<StoolButton />}
            />
            <ActionErrorNote message={actionErrorMessage} />
          </div>

          <div className={styles.balance}>
            <div className={styles.balanceTitle}>Баланс долга</div>
            {balance.map((entry) => (
              <div key={entry.person} className={styles.balanceRow} data-over={entry.over}>
                <Avatar person={entry.person} size="sm" />
                <span className={styles.balanceName}>{entry.person}</span>
                <span className={styles.balanceValue}>{pluralizeDays(entry.debt)}</span>
              </div>
            ))}
          </div>
        </section>

        <section className={styles.detail}>
          <div className={styles.weekNav}>
            <div className={styles.weekTitle}>
              <span className={styles.weekLabel}>Неделя</span>
              <span className={styles.weekRange}>{range}</span>
            </div>
            <div className={styles.weekButtons}>
              <button
                type="button"
                className={styles.navButton}
                aria-label="Прошлая неделя"
                onClick={nav.onPrevWeek}
              >
                <ChevronLeft size={15} aria-hidden />
              </button>
              <button type="button" className={styles.todayButton} onClick={nav.onCurrentWeek}>
                Сегодня
              </button>
              <button
                type="button"
                className={styles.navButton}
                aria-label="Следующая неделя"
                onClick={nav.onNextWeek}
              >
                <ChevronRight size={15} aria-hidden />
              </button>
            </div>
          </div>

          <WeekStrip days={days} onSelectDay={actions.onSelectDay} />

          <MobileTabs className={styles.mobileTabsVisible} tab={tab} onChange={setTab} />

          <div className={styles.split} data-tab={tab}>
            <div className={styles.historyCol}>
              <div className={styles.colLabel}>История</div>
              <HistoryColumn />
            </div>
            <div className={styles.commentsCol}>
              <div className={styles.colLabel}>Комментарии</div>
              <CommentsColumn />
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}, 'RichLayout')

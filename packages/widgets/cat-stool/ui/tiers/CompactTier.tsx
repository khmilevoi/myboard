import { StoolSheet } from 'module-cats/ui/StoolSheet'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { Alerts, EMPTY_TEXT, LatestEntry, LogButton, StoolHeader, WeekStrip } from '../parts'
import { useStool } from '../stool-context'
import type { TierProps } from './StandardTier'
import { useLogSheet } from './use-log-sheet'

import styles from './tiers.module.css'

// Design state B: the latest entry and «＋ Записать». The drawn card is 268 × 236; a taller one
// (the single column of a 360 px phone) adds, from the height it fits at, the most urgent alert,
// then the week strip and the other alerts (tiers.module.css).
export const CompactTier = reatomMemo<TierProps>(({ chrome }) => {
  const { card } = useStool()
  const sheet = useLogSheet(card)
  const latest = card.view.latest()
  const alerts = card.view.alerts()
  const week = card.view.week()
  const name = card.view.name() ?? ''

  return (
    <div className={styles.compact}>
      <StoolHeader chrome={chrome} />
      {latest === null ? (
        <p className={styles.empty} data-testid="stool-empty">
          {EMPTY_TEXT}
        </p>
      ) : (
        <>
          <LatestEntry entry={latest} size="compact" />
          {week && (
            <div className={styles.compactTall}>
              <WeekStrip days={week} />
            </div>
          )}
          <div className={styles.compactAlert}>
            <Alerts alerts={alerts.slice(0, 1)} />
          </div>
          <div className={styles.compactTall}>
            <Alerts alerts={alerts.slice(1)} />
          </div>
        </>
      )}
      <div className={styles.spacer} />
      <LogButton onClick={sheet.onLog} />
      <StoolSheet form={card.form} name={name} open={sheet.open} onOpenChange={sheet.setOpen} />
    </div>
  )
}, 'CatStoolCompactTier')

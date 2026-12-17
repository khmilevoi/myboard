import { StoolSheet } from 'module-cats/ui/StoolSheet'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { Alerts, History, LogButton, ScoreChart, StoolHeader, SummaryTiles } from '../parts'
import { useStool } from '../stool-context'
import type { TierProps } from './StandardTier'
import { useLogSheet } from './use-log-sheet'

import styles from './tiers.module.css'

// Design section 3 (= the large tier): the 14-day summary and chart, the alerts and the history
// by day, where the author of an entry can remove it.
export const FullscreenTier = reatomMemo<TierProps>(({ chrome }) => {
  const { card } = useStool()
  const sheet = useLogSheet(card)
  const summary = card.view.summary()
  const alerts = card.view.alerts()
  const name = card.view.name() ?? ''

  return (
    <div className={styles.full}>
      <StoolHeader chrome={chrome} />
      <div className={styles.scroll}>
        <p className={styles.period}>Последние 14 дней</p>
        {summary && <SummaryTiles summary={summary} />}
        <ScoreChart points={card.view.chart()} />
        <Alerts alerts={alerts} />
        <History days={card.view.history()} />
      </div>
      <LogButton onClick={sheet.onLog} />
      <StoolSheet form={card.form} name={name} open={sheet.open} onOpenChange={sheet.setOpen} />
    </div>
  )
}, 'CatStoolFullscreenTier')

import { StoolSheet } from 'module-cats/ui/StoolSheet'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import type { WidgetChrome } from 'widget-sdk/ui/WidgetControls'

import { Alerts, EMPTY_TEXT, LatestEntry, LogButton, StoolHeader, WeekStrip } from '../parts'
import { useStool } from '../stool-context'
import { useLogSheet } from './use-log-sheet'

import styles from './tiers.module.css'

export type TierProps = { chrome: WidgetChrome }

// Design state A: the latest entry, the seven days, the alerts and «＋ Записать».
export const StandardTier = reatomMemo<TierProps>(({ chrome }) => {
  const { card } = useStool()
  const sheet = useLogSheet(card)
  const latest = card.view.latest()
  const week = card.view.week()
  const alerts = card.view.alerts()
  const name = card.view.name() ?? ''

  return (
    <div className={styles.standard}>
      <StoolHeader chrome={chrome} />
      {latest === null ? (
        <p className={styles.empty} data-testid="stool-empty">
          {EMPTY_TEXT}
        </p>
      ) : (
        <LatestEntry entry={latest} size="standard" />
      )}
      {/* Drawn empty too: the week the first entries will fill, not a blank card. */}
      {week && <WeekStrip days={week} />}
      <Alerts alerts={alerts} />
      <div className={styles.spacer} />
      <LogButton onClick={sheet.onLog} />
      <StoolSheet form={card.form} name={name} open={sheet.open} onOpenChange={sheet.setOpen} />
    </div>
  )
}, 'CatStoolStandardTier')

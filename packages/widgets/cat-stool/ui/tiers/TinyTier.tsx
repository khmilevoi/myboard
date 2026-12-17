import { StoolSprite } from 'module-cats/ui/StoolSprite'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { WidgetControls } from 'widget-sdk/ui/WidgetControls'

import { useStool } from '../stool-context'
import type { TierProps } from './StandardTier'

import styles from './tiers.module.css'

// The smallest card: the latest score and its sprite, a red mark for an alarm.
export const TinyTier = reatomMemo<TierProps>(({ chrome }) => {
  const { card } = useStool()
  const latest = card.view.latest()
  const alarm = card.view.alerts().some((alert) => alert.level === 'alarm')

  return (
    <div className={styles.tiny} data-alarm={alarm}>
      <WidgetControls placement="overlay" {...chrome} />
      <StoolSprite score={latest?.score ?? null} className={styles.tinySprite} />
      <span className={styles.tinyScore}>{latest === null ? '—' : latest.score}</span>
      <span className={styles.tinyLabel}>Стул</span>
    </div>
  )
}, 'CatStoolTinyTier')

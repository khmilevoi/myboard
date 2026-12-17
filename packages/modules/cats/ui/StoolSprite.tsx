import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { EMPTY_DAY_SPRITE, stoolSprite } from './stool-sprites'

import styles from './StoolSprite.module.css'

/** The red drop beside "Есть кровь" and in the blood alert. */
export const BloodDrop = reatomMemo(
  () => (
    <svg className={styles.drop} viewBox="0 0 10 13" aria-hidden>
      <path d="M5 0C5 0 0 6 0 8.5A5 5 0 0 0 10 8.5C10 6 5 0 5 0Z" fill="currentColor" />
    </svg>
  ),
  'StoolBloodDrop',
)

/** A Purina score's sprite, or the dotted circle of a day without entries; decorative. */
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

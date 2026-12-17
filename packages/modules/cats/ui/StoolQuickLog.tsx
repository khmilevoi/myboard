import { wrap } from '@reatom/core'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import { IDEAL_STOOL_SCORE } from '../domain/stool'
import type { LitterStool } from '../model/litter-stool'
import { STOOL_SCALE } from '../stool-format'
import { CatAvatar } from './CatAvatar'
import { BloodDrop, StoolSprite } from './StoolSprite'

import styles from './StoolQuickLog.module.css'

export type StoolQuickLogProps = {
  stool: LitterStool
  /** After a score was saved. */
  onSaved(): void
}

/**
 * The quick stool entry a litter card opens in a popover: a shared litter's cats first, then the
 * seven scores in a 4 + 3 grid and the blood and mucus chips. A score saves at once, now. The
 * cat's entry logged today shows as the pressed score; the chips start from its flags.
 */
export const StoolQuickLog = reatomMemo<StoolQuickLogProps>(({ stool, onSaved }) => {
  const needsChoice = stool.needsChoice()
  const catId = stool.catId()
  const blood = stool.blood()
  const mucus = stool.mucus()
  const failure = stool.failure()
  const selected = stool.today()?.score ?? null
  const saving = !stool.log.ready()
  const ready = catId !== null && !saving

  const onScore = wrap(async (score: number) => {
    const result = await wrap(stool.log(score))
    if (result instanceof Error) return
    onSaved()
  })

  return (
    <div className={styles.root} data-testid="stool-quick-log">
      {needsChoice && (
        <div className={styles.cats} role="radiogroup" aria-label="Кошка">
          {stool.cats().map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="radio"
              aria-checked={catId === cat.id}
              className={styles.cat}
              onClick={wrap(() => stool.picked.set(cat.id))}
            >
              <CatAvatar name={cat.name} tone={cat.tone} photoUrl={cat.avatar} size="button" />
              <span className={styles.catName}>{cat.name}</span>
            </button>
          ))}
        </div>
      )}
      <div className={styles.scale} role="group" aria-label="Консистенция">
        {STOOL_SCALE.map((item) => (
          <button
            key={item.score}
            type="button"
            className={styles.score}
            data-slot="stool-score"
            aria-label={`${item.score} · ${item.label}`}
            aria-pressed={selected === item.score}
            disabled={!ready}
            onClick={() => onScore(item.score)}
          >
            <StoolSprite score={item.score} className={styles.sprite} />
            <span className={styles.number}>
              {item.score}
              {item.score === IDEAL_STOOL_SCORE && (
                <span className={styles.star} aria-hidden>
                  ★
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
      <div className={styles.flags}>
        <button
          type="button"
          className={styles.flag}
          data-tone="alarm"
          aria-pressed={blood}
          onClick={wrap(() => stool.blood.set(!blood))}
        >
          <BloodDrop />
          кровь
        </button>
        <button
          type="button"
          className={styles.flag}
          aria-pressed={mucus}
          onClick={wrap(() => stool.mucus.set(!mucus))}
        >
          слизь
        </button>
      </div>
      {failure && (
        <p className={styles.failure} role="alert">
          {failure}
        </p>
      )}
    </div>
  )
}, 'StoolQuickLog')

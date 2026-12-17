import blood from './stool-sprites/blood.png'
import none from './stool-sprites/none.png'
import stool1 from './stool-sprites/stool-1.png'
import stool2 from './stool-sprites/stool-2.png'
import stool3 from './stool-sprites/stool-3.png'
import stool4 from './stool-sprites/stool-4.png'
import stool5 from './stool-sprites/stool-5.png'
import stool6 from './stool-sprites/stool-6.png'
import stool7 from './stool-sprites/stool-7.png'

const SCORES = [stool1, stool2, stool3, stool4, stool5, stool6, stool7] as const

/** The sprite of a Purina score, 1–7 (see `stool-sprites/CREDITS.md`). */
export function stoolSprite(score: number): string {
  return SCORES[Math.min(Math.max(Math.round(score), 1), 7) - 1]
}

/** The blood drop. */
export const BLOOD_SPRITE = blood

/** The dotted circle of a day without entries. */
export const EMPTY_DAY_SPRITE = none

import { DOSE_MAX, DOSE_MIN } from 'module-medications/domain/medication'

/**
 * The − / + steppers: whole units from one up, quarters below one (½ or ¼ tablet), within the
 * course's 0.25–100 range.
 */
export function stepDose(value: number, direction: 1 | -1): number {
  const step = direction > 0 ? (value >= 1 ? 1 : 0.25) : value > 1 ? 1 : 0.25
  const next = Math.round((value + direction * step) * 4) / 4
  return Math.min(DOSE_MAX, Math.max(DOSE_MIN, next))
}

import { wrap } from '@reatom/core'
import type { ReactNode } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { ToggleGroup, ToggleGroupItem } from 'widget-sdk/ui/toggle-group'

import styles from './SegmentedToggle.module.css'

export type SegmentedOption = {
  value: string
  label: string
  icon?: ReactNode
  /** `alarm` paints the chosen option red: "Есть кровь". */
  tone?: 'alarm'
}

export type SegmentedToggleProps = {
  /** The group's accessible name. */
  label: string
  options: readonly SegmentedOption[]
  value: string
  onChange(value: string): void
}

/**
 * A full-width segmented choice of one option (design: the stool sheet's «Крови нет / Есть
 * кровь»). Equal columns, never wrapping, 44 px tall for a thumb. A press on the chosen option
 * keeps it chosen.
 */
export const SegmentedToggle = reatomMemo<SegmentedToggleProps>(
  ({ label, options, value, onChange }) => (
    <ToggleGroup
      type="single"
      className={styles.group}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      aria-label={label}
      value={value}
      onValueChange={wrap((next: string) => {
        if (next !== '') onChange(next)
      })}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          className={styles.item}
          data-tone={option.tone}
        >
          {option.icon}
          <span className={styles.text}>{option.label}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  ),
  'SegmentedToggle',
)

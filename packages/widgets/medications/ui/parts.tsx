import { wrap } from '@reatom/core'
import { BellOff, Check, ChevronDown, Clock, Flame, X } from 'lucide-react'
import type { Dose, DoseGroup } from 'module-medications/domain/course'
import { daysText, doseText } from 'module-medications/domain/format'
import type { ReactNode } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { WidgetControls } from 'widget-sdk/ui/WidgetControls'

import { useMount } from './context'
import { FormIcon } from './icons'

import styles from './medications.module.css'

/** «Лекарства · сегодня», the «без напоминаний» tag or the day's count, and the card controls. */
export const CardHeader = reatomMemo<{ label: string; count?: string | null }>(
  ({ label, count = null }) => {
    const { card, chrome } = useMount()
    const off = card.reminders.off()
    return (
      <header className={styles.header}>
        <h3 className={styles.label}>{off ? 'Лекарства' : label}</h3>
        {off ? (
          <span className={`${styles.tagWarn} ${styles.offTag}`} data-testid="no-reminders">
            <BellOff aria-hidden />
            <span className={styles.offText}>без напоминаний</span>
          </span>
        ) : (
          count !== null && <span className={styles.count}>{count}</span>
        )}
        <WidgetControls {...chrome} placement="inline" className={styles.controls} />
      </header>
    )
  },
  'MedicationsCardHeader',
)

/**
 * The day's progress bar, with the count beside it while the card header shows the «без
 * напоминаний» tag instead. A view that prints the count elsewhere passes `count={false}`.
 */
export const Progress = reatomMemo<{ done: number; total: number; count?: boolean }>(
  ({ done, total, count = true }) => {
    const { card } = useMount()
    const off = count && card.reminders.off()
    const share = total === 0 ? 0 : Math.round((done / total) * 100)
    return (
      <div className={styles.progress}>
        <div
          className={styles.bar}
          role="progressbar"
          aria-label="Отмечено за день"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
        >
          <i style={{ inlineSize: `${share}%` }} />
        </div>
        {off && <span className={styles.count}>{`${done} из ${total}`}</span>}
      </div>
    )
  },
  'MedicationsProgress',
)

export const MedTile = reatomMemo<{ dose: Pick<Dose, 'med'> }>(
  ({ dose }) => (
    <span className={styles.tile}>
      <FormIcon form={dose.med.form} />
    </span>
  ),
  'MedicationsMedTile',
)

function doseLine(dose: Dose): string {
  const amount = doseText(dose.med.form, dose.amount)
  if (dose.status === 'skipped') return 'пропущено'
  if (dose.status === 'taken') return dose.takenAt ? `${amount} · в ${dose.takenAt}` : amount
  if (dose.movedTo !== null) return `${amount} · перенесено с ${dose.slot}`
  return amount
}

function statusLabel(dose: Dose): string {
  const name = dose.med.name
  if (dose.status === 'taken') return `${name} принят, отменить`
  if (dose.status === 'skipped') return `${name} пропущен, отменить`
  if (dose.movedTo !== null) return `${name} перенесён, принять`
  return `Принять ${name}`
}

/** The circle: an empty ring, a filled check, a muted cross or a dashed clock for a moved dose. */
export const StatusButton = reatomMemo<{ dose: Dose; big?: boolean; disabled?: boolean }>(
  ({ dose, big = false, disabled = false }) => {
    const { card } = useMount()
    const state =
      dose.status === 'taken'
        ? 'ok'
        : dose.status === 'skipped'
          ? 'no'
          : dose.movedTo !== null
            ? 'moved'
            : 'open'
    return (
      <button
        type="button"
        className={styles.status}
        data-state={state}
        data-big={big || undefined}
        aria-label={statusLabel(dose)}
        disabled={disabled}
        onClick={wrap(() => void card.view.toggle(dose))}
      >
        {state === 'ok' && <Check aria-hidden strokeWidth={3} />}
        {state === 'no' && <X aria-hidden strokeWidth={2.5} />}
        {state === 'moved' && <Clock aria-hidden />}
      </button>
    )
  },
  'MedicationsStatusButton',
)

/** One dose: the row opens its time's intake sheet, the circle marks it at once. */
export const DoseRow = reatomMemo<{
  dose: Dose
  group: readonly Dose[]
  time: string
  big?: boolean
  readOnly?: boolean
}>(({ dose, group, time, big = false, readOnly = false }) => {
  const { openIntake } = useMount()
  const moved = dose.status === 'pending' && dose.movedTo !== null
  return (
    <li className={styles.row} data-testid="dose-row">
      <button
        type="button"
        className={styles.rowMain}
        disabled={readOnly}
        aria-label={`${dose.med.name}, ${time}: открыть приём`}
        onClick={() => openIntake(dose.date, time, group)}
      >
        <MedTile dose={dose} />
        <span className={styles.rowText}>
          <b>{dose.med.name}</b>
          <span data-moved={moved || undefined}>{doseLine(dose)}</span>
        </span>
      </button>
      <StatusButton dose={dose} big={big} disabled={readOnly} />
    </li>
  )
}, 'MedicationsDoseRow')

/** A time's header: the time, «просрочено», and «Принять все». */
export const GroupHeader = reatomMemo<{ group: DoseGroup; readOnly?: boolean; takeAll?: boolean }>(
  ({ group, readOnly = false, takeAll = true }) => {
    const { card } = useMount()
    return (
      <div className={styles.group}>
        <span className={styles.groupTime}>{group.time}</span>
        {group.overdue && <span className={styles.late}>просрочено</span>}
        {takeAll && !readOnly && (
          <button
            type="button"
            className={styles.link}
            onClick={wrap(() => void card.view.takeAll(group.doses))}
            aria-label={`Принять все в ${group.time}`}
          >
            Принять все
          </button>
        )}
      </div>
    )
  },
  'MedicationsGroupHeader',
)

/** Groups of doses, each under its time. */
export const DoseGroups = reatomMemo<{
  groups: readonly DoseGroup[]
  big?: boolean
  readOnly?: boolean
  done?: boolean
}>(
  ({ groups, big = false, readOnly = false, done = false }) => (
    <div className={styles.groups}>
      {groups.map((group) => (
        <section key={group.time} aria-label={group.time}>
          <GroupHeader group={group} readOnly={readOnly} takeAll={!done} />
          <ul className={styles.rows}>
            {group.doses.map((dose) => (
              <DoseRow
                key={`${dose.med.id}|${dose.slot}`}
                dose={dose}
                group={group.doses}
                time={group.time}
                big={big}
                readOnly={readOnly}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  ),
  'MedicationsDoseGroups',
)

/** «Выполнено · N» that folds the marked doses open below the list. */
export const DoneToggle = reatomMemo<{ count: number; open: boolean; onToggle(): void }>(
  ({ count, open, onToggle }) => (
    <button type="button" className={styles.doneToggle} aria-expanded={open} onClick={onToggle}>
      {`Выполнено · ${count}`}
      <ChevronDown aria-hidden data-open={open || undefined} />
    </button>
  ),
  'MedicationsDoneToggle',
)

/** «3 дня подряд без пропусков» with the flame. */
export const StreakLine = reatomMemo<{ days: number }>(
  ({ days }) =>
    days > 0 ? (
      <p className={styles.streakLine}>
        <Flame aria-hidden />
        {`${daysText(days)} подряд без пропусков`}
      </p>
    ) : null,
  'MedicationsStreakLine',
)

/** The design's «все отмечены» state: a big check, the words and the streak. */
export const AllDone = reatomMemo<{ days: number; children?: ReactNode }>(
  ({ days, children }) => (
    <div className={styles.allDone}>
      <span className={styles.status} data-state="ok" data-big aria-hidden>
        <Check strokeWidth={3} />
      </span>
      <p className={styles.allDoneTitle}>Все приёмы на сегодня отмечены</p>
      <StreakLine days={days} />
      {children}
    </div>
  ),
  'MedicationsAllDone',
)

/** The message a failed write leaves until the next one succeeds. */
export const Failure = reatomMemo(() => {
  const { card } = useMount()
  const text = card.view.failure()
  return text ? (
    <p className={styles.failure} role="alert">
      {text}
    </p>
  ) : null
}, 'MedicationsFailure')

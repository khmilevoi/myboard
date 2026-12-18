import { wrap } from '@reatom/core'
import { ArrowLeft, Check, Clock, Minus, NotebookPen, Plus, X } from 'lucide-react'
import type { Dose } from 'module-medications/domain/course'
import { doseText, unitFor, formatAmount } from 'module-medications/domain/format'
import { NOTE_MAX } from 'module-medications/domain/medication'
import { useId, type ChangeEvent } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { Dialog, DialogClose, DialogContent, DialogTitle } from 'widget-sdk/ui/dialog'

import { doseRef, MOVE_PRESETS, type IntakeForm } from '../model/intake-form'
import { MedTile } from './parts'

import base from './medications.module.css'
import styles from './sheets.module.css'

export type IntakeSheetProps = {
  form: IntakeForm
  open: boolean
  onOpenChange(open: boolean): void
}

const CloseButton = reatomMemo(
  () => (
    <DialogClose asChild>
      <button type="button" className={styles.close} aria-label="Закрыть">
        <X aria-hidden />
      </button>
    </DialogClose>
  ),
  'MedicationsSheetClose',
)

const IntakeRow = reatomMemo<{ form: IntakeForm; dose: Dose }>(({ form, dose }) => {
  const ref = doseRef(dose)
  const checked = !form.unchecked().has(ref)
  const amount = form.amountOf(dose)
  const noteShown = form.noteOpen().has(ref)
  const doseShown = form.doseOpen() === ref
  const noteId = useId()

  return (
    <li className={styles.intakeRow}>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        className={styles.intakeHead}
        onClick={wrap(() => form.toggleChecked(dose))}
      >
        <MedTile dose={dose} />
        <b>{dose.med.name}</b>
        <span className={styles.check} data-on={checked || undefined} aria-hidden>
          {checked && <Check strokeWidth={3} />}
        </span>
      </button>
      <div className={styles.pills}>
        {doseShown ? (
          <span className={styles.stepper}>
            <button
              type="button"
              className={styles.square}
              aria-label={`${dose.med.name}: меньше`}
              onClick={wrap(() => form.stepAmount(dose, -1))}
            >
              <Minus aria-hidden />
            </button>
            <span className={styles.amount} aria-live="polite">
              {`${formatAmount(amount)} ${unitFor(dose.med.form, amount)}`}
            </span>
            <button
              type="button"
              className={styles.square}
              aria-label={`${dose.med.name}: больше`}
              onClick={wrap(() => form.stepAmount(dose, 1))}
            >
              <Plus aria-hidden />
            </button>
          </span>
        ) : (
          <button
            type="button"
            className={styles.pill}
            aria-label={`${dose.med.name}: доза ${doseText(dose.med.form, amount)}, изменить`}
            onClick={wrap(() => form.doseOpen.set(ref))}
          >
            {doseText(dose.med.form, amount)}
          </button>
        )}
        {!noteShown && (
          <button
            type="button"
            className={styles.pill}
            data-dash
            onClick={wrap(() => form.showNote(dose))}
          >
            <NotebookPen aria-hidden />
            Заметка
          </button>
        )}
      </div>
      {noteShown && (
        <label className={styles.note} htmlFor={noteId}>
          <span className={styles.srOnly}>{`Заметка к ${dose.med.name}`}</span>
          <textarea
            id={noteId}
            rows={2}
            maxLength={NOTE_MAX}
            placeholder="Заметка"
            value={form.notes()[ref] ?? ''}
            onChange={wrap((event: ChangeEvent<HTMLTextAreaElement>) =>
              form.setNote(dose, event.target.value),
            )}
          />
        </label>
      )}
    </li>
  )
}, 'MedicationsIntakeRow')

/**
 * Design «приём»: the doses of one time, the checked ones confirmed, skipped or moved together.
 * «Перенести» turns the same sheet into «Перенести на…». Closes once a write is stored.
 */
export const IntakeSheet = reatomMemo<IntakeSheetProps>(({ form, open, onOpenChange }) => {
  const timeId = useId()
  const moveId = useId()
  const doses = form.doses()
  const chosen = form.chosen()
  const n = chosen.length
  const busy = form.busy()
  const step = form.step()
  const isToday = form.isToday()

  const run = (act: () => Promise<unknown>) =>
    wrap(async () => {
      const result = await wrap(act())
      if (result instanceof Error) return
      onOpenChange(false)
    })

  return (
    <Dialog open={open} onOpenChange={wrap(onOpenChange)}>
      <DialogContent
        fullScreenOnPhone
        className={`${styles.sheet} ${base.tokens}`}
        overlayClassName={styles.overlay}
        aria-describedby={undefined}
      >
        {step === 'main' ? (
          <>
            <div className={styles.head}>
              <DialogTitle className={styles.title}>{form.title()}</DialogTitle>
              <CloseButton />
            </div>
            <div className={styles.body}>
              <ul className={styles.intakeList}>
                {doses.map((dose) => (
                  <IntakeRow key={doseRef(dose)} form={form} dose={dose} />
                ))}
              </ul>
              <label className={styles.inline} htmlFor={timeId}>
                <span>Время приёма</span>
                <input
                  id={timeId}
                  type="time"
                  className={styles.timeInput}
                  value={form.takenAt()}
                  onChange={wrap((event: ChangeEvent<HTMLInputElement>) =>
                    form.takenAt.set(event.target.value),
                  )}
                />
              </label>
            </div>
            <div className={styles.foot}>
              <div className={styles.pair} data-single={!isToday || undefined}>
                <button
                  type="button"
                  className={base.secondary}
                  disabled={n === 0 || busy}
                  onClick={run(() => form.skip())}
                >
                  <X aria-hidden />
                  {`Пропустить (${n})`}
                </button>
                {isToday && (
                  <button
                    type="button"
                    className={base.secondary}
                    disabled={n === 0 || busy}
                    onClick={wrap(() => form.step.set('move'))}
                  >
                    <Clock aria-hidden />
                    {`Перенести (${n})`}
                  </button>
                )}
              </div>
              <button
                type="button"
                className={`${base.primary} ${styles.save}`}
                disabled={n === 0 || busy}
                onClick={run(() => form.confirm())}
              >
                <Check aria-hidden />
                {`Подтвердить (${n})`}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className={styles.head}>
              <DialogTitle className={styles.title}>Перенести на…</DialogTitle>
              <CloseButton />
            </div>
            <div className={styles.body}>
              <p className={styles.lead}>
                {`${chosen.map((dose) => dose.med.name).join(', ')} — сегодня`}
              </p>
              <div className={styles.pills} data-flush role="group" aria-label="Насколько">
                {MOVE_PRESETS.map((item) => (
                  <button
                    key={item.minutes}
                    type="button"
                    className={styles.pill}
                    aria-pressed={form.preset() === item.minutes}
                    onClick={wrap(() => form.pickPreset(item.minutes))}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <label className={styles.inline} htmlFor={moveId}>
                <span>Новое время</span>
                <input
                  id={moveId}
                  type="time"
                  className={styles.timeInput}
                  value={form.moveTo()}
                  onChange={wrap((event: ChangeEvent<HTMLInputElement>) =>
                    form.setMoveTo(event.target.value),
                  )}
                />
              </label>
            </div>
            <div className={styles.foot} data-row>
              <button
                type="button"
                className={base.secondary}
                onClick={wrap(() => form.step.set('main'))}
              >
                <ArrowLeft aria-hidden />
                Назад
              </button>
              <button
                type="button"
                className={base.primary}
                disabled={n === 0 || busy || form.moveTo() === ''}
                onClick={run(() => form.move())}
              >
                Перенести
              </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}, 'MedicationsIntakeSheet')

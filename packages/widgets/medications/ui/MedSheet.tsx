import { wrap } from '@reatom/core'
import { Minus, Plus, X } from 'lucide-react'
import {
  FORM_LABELS,
  formatAmount,
  timesPerDayText,
  unitFor,
} from 'module-medications/domain/format'
import { MED_FORMS, MED_NAME_MAX, TIMES_MAX } from 'module-medications/domain/medication'
import { useId, useState, type ChangeEvent, type FormEvent } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { Dialog, DialogClose, DialogContent, DialogTitle } from 'widget-sdk/ui/dialog'

import type { MedFormModel } from '../model/med-form'

import base from './medications.module.css'
import styles from './sheets.module.css'

export type MedSheetProps = {
  form: MedFormModel
  open: boolean
  onOpenChange(open: boolean): void
}

const FieldError = reatomMemo<{ id: string; text: string | null }>(
  ({ id, text }) =>
    text ? (
      <span id={id} className={styles.error}>
        {text}
      </span>
    ) : null,
  'MedicationsFieldError',
)

/**
 * Design «форма лекарства»: adding a med or changing one, with «Приостановить» / «Возобновить»
 * and «Удалить» behind a confirmation drawn over the form. Closes once the server stored it.
 */
export const MedSheet = reatomMemo<MedSheetProps>(({ form, open, onOpenChange }) => {
  const ids = {
    name: useId(),
    nameError: useId(),
    times: useId(),
    timesError: useId(),
    start: useId(),
    end: useId(),
    datesError: useId(),
    stock: useId(),
    stockError: useId(),
    confirm: useId(),
  }
  // The confirmation is this mount's view glue: it lives and dies with the open sheet.
  const [confirming, setConfirming] = useState(false)
  const editing = form.editing()
  const errors = form.visibleErrors()
  const busy = form.busy()
  const kind = form.form()
  const dose = form.dose()
  const times = form.times()

  const close = (result: boolean) => {
    if (result) {
      setConfirming(false)
      onOpenChange(false)
    }
  }

  const onSubmit = wrap(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    close(await wrap(form.save()))
  })

  const onOpen = (next: boolean) => {
    if (!next) setConfirming(false)
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={wrap(onOpen)}>
      <DialogContent
        fullScreenOnPhone
        className={`${styles.sheet} ${base.tokens}`}
        overlayClassName={styles.overlay}
        aria-describedby={undefined}
      >
        <div className={styles.head}>
          <DialogTitle className={styles.title}>{editing?.name ?? 'Новое лекарство'}</DialogTitle>
          <DialogClose asChild>
            <button type="button" className={styles.close} aria-label="Закрыть">
              <X aria-hidden />
            </button>
          </DialogClose>
        </div>
        <form className={styles.form} onSubmit={onSubmit} noValidate>
          <div className={styles.body}>
            <div className={styles.field}>
              <label htmlFor={ids.name}>Название</label>
              <input
                id={ids.name}
                className={styles.input}
                value={form.title()}
                maxLength={MED_NAME_MAX}
                autoComplete="off"
                aria-invalid={errors.name !== null}
                aria-describedby={errors.name ? ids.nameError : undefined}
                onChange={wrap((event: ChangeEvent<HTMLInputElement>) =>
                  form.title.set(event.target.value),
                )}
              />
              <FieldError id={ids.nameError} text={errors.name} />
            </div>
            <div className={styles.field} role="group" aria-label="Форма">
              <span aria-hidden>Форма</span>
              <div className={styles.pills} data-flush>
                {MED_FORMS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={styles.pill}
                    aria-pressed={kind === item}
                    onClick={wrap(() => form.form.set(item))}
                  >
                    {FORM_LABELS[item]}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.field} role="group" aria-label="Доза за приём">
              <span aria-hidden>Доза за приём</span>
              <div className={styles.stepper}>
                <button
                  type="button"
                  className={styles.square}
                  aria-label="Меньше"
                  onClick={wrap(() => form.stepAmount(-1))}
                >
                  <Minus aria-hidden />
                </button>
                <span className={styles.amount} aria-live="polite">
                  {formatAmount(dose)}
                </span>
                <button
                  type="button"
                  className={styles.square}
                  aria-label="Больше"
                  onClick={wrap(() => form.stepAmount(1))}
                >
                  <Plus aria-hidden />
                </button>
                <span className={styles.unit}>{unitFor(kind, dose)}</span>
              </div>
            </div>
            <div
              className={styles.field}
              role="group"
              aria-labelledby={ids.times}
              aria-describedby={errors.times ? ids.timesError : undefined}
            >
              <span id={ids.times}>
                {times.length > 0
                  ? `Время приёма · ${timesPerDayText(times.length)}`
                  : 'Время приёма'}
              </span>
              <div className={styles.pills} data-flush>
                {times.map((time, index) => (
                  // oxlint-disable-next-line react/no-array-index-key -- a time is edited in place, so its value cannot be the key
                  <span key={index} className={styles.timePill}>
                    <input
                      type="time"
                      aria-label={`Время ${index + 1}`}
                      value={time}
                      onChange={wrap((event: ChangeEvent<HTMLInputElement>) =>
                        form.setTime(index, event.target.value),
                      )}
                    />
                    <button
                      type="button"
                      aria-label={`Убрать ${time || 'время'}`}
                      onClick={wrap(() => form.removeTime(index))}
                    >
                      <X aria-hidden />
                    </button>
                  </span>
                ))}
                {times.length < TIMES_MAX && (
                  <button
                    type="button"
                    className={styles.pill}
                    data-dash
                    onClick={wrap(() => form.addTime())}
                  >
                    <Plus aria-hidden />
                    Время
                  </button>
                )}
              </div>
              <FieldError id={ids.timesError} text={errors.times} />
            </div>
            <div className={styles.dates}>
              <div className={styles.field}>
                <label htmlFor={ids.start}>Начало</label>
                <input
                  id={ids.start}
                  type="date"
                  className={styles.input}
                  value={form.startDate()}
                  onChange={wrap((event: ChangeEvent<HTMLInputElement>) =>
                    form.startDate.set(event.target.value),
                  )}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor={ids.end}>Окончание</label>
                <input
                  id={ids.end}
                  type="date"
                  className={styles.input}
                  value={form.endDate()}
                  aria-invalid={errors.dates !== null}
                  aria-describedby={errors.dates ? ids.datesError : undefined}
                  onChange={wrap((event: ChangeEvent<HTMLInputElement>) =>
                    form.endDate.set(event.target.value),
                  )}
                />
              </div>
            </div>
            <FieldError id={ids.datesError} text={errors.dates} />
            <div className={styles.field}>
              <label htmlFor={ids.stock}>{`Запас, ${unitFor(kind, 5)}`}</label>
              <input
                id={ids.stock}
                className={styles.input}
                inputMode="decimal"
                placeholder="не задан"
                value={form.stockText()}
                aria-invalid={errors.stock !== null}
                aria-describedby={errors.stock ? ids.stockError : undefined}
                onChange={wrap((event: ChangeEvent<HTMLInputElement>) =>
                  form.stockText.set(event.target.value),
                )}
              />
              <FieldError id={ids.stockError} text={errors.stock} />
            </div>
          </div>
          <div className={styles.foot}>
            {editing && (
              <div className={styles.pair}>
                <button
                  type="button"
                  className={base.secondary}
                  disabled={busy}
                  onClick={wrap(async () => close(await wrap(form.togglePause())))}
                >
                  {editing.pausedFrom === null ? 'Приостановить' : 'Возобновить'}
                </button>
                <button
                  type="button"
                  className={`${base.secondary} ${styles.danger}`}
                  disabled={busy}
                  onClick={() => setConfirming(true)}
                >
                  Удалить
                </button>
              </div>
            )}
            <button type="submit" className={`${base.primary} ${styles.save}`} disabled={busy}>
              Сохранить
            </button>
          </div>
        </form>
        {confirming && editing && (
          <div className={styles.scrim}>
            <div
              className={styles.confirm}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={ids.confirm}
            >
              <h3 id={ids.confirm}>{`Удалить ${editing.name}?`}</h3>
              <p>
                Лекарство пропадёт из курса и статистики. Отметки о приёмах останутся в истории, но
                видны не будут.
              </p>
              <div className={styles.confirmActions}>
                <button
                  type="button"
                  className={base.secondary}
                  autoFocus
                  onClick={() => setConfirming(false)}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className={`${base.primary} ${styles.dangerFill}`}
                  disabled={busy}
                  onClick={wrap(async () => close(await wrap(form.remove())))}
                >
                  Удалить
                </button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}, 'MedicationsMedSheet')

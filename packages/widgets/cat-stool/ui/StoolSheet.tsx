import { wrap } from '@reatom/core'
import { X } from 'lucide-react'
import { IDEAL_STOOL_SCORE } from 'module-cats/domain/stool'
import type { StoolForm } from 'module-cats/stool-form'
import { STOOL_SCALE, stoolScaleItem } from 'module-cats/stool-format'
import { SegmentedToggle } from 'module-cats/ui/SegmentedToggle'
import { useId, type ChangeEvent, type FormEvent } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { Button } from 'widget-sdk/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from 'widget-sdk/ui/dialog'
import { Input } from 'widget-sdk/ui/input'

import { BloodDrop, StoolSprite } from './parts'

import styles from './StoolSheet.module.css'
import sheet from 'module-cats/ui/sheet.module.css'

export type StoolSheetProps = {
  form: StoolForm
  /** The cat's name, for the title "Стул · Офелия". */
  name: string
  open: boolean
  onOpenChange(open: boolean): void
}

const BLOOD_OPTIONS = [
  { value: 'no', label: 'Крови нет' },
  { value: 'yes', label: 'Есть кровь', icon: <BloodDrop />, tone: 'alarm' as const },
]

const MUCUS_OPTIONS = [
  { value: 'no', label: 'Слизи нет' },
  { value: 'yes', label: 'Есть слизь' },
]

/**
 * The «Стул» sheet (design section 2): the 4 + 3 grid of the Purina scale, the chosen score's
 * description, blood and mucus, and when. The module's sheet chrome, full-screen on the phone.
 * Closes itself once the entry is saved.
 */
export const StoolSheet = reatomMemo<StoolSheetProps>(({ form, name, open, onOpenChange }) => {
  const whenId = useId()
  const whenNoteId = useId()
  const descriptionId = useId()

  const score = form.score()
  const blood = form.blood()
  const mucus = form.mucus()
  const whenText = form.whenText()
  const maxWhen = form.maxWhen()
  const whenError = form.whenError()
  const failure = form.failure()
  const canSend = form.canSend()
  const saving = !form.submit.ready()
  const chosen = score === null ? null : stoolScaleItem(score)

  const onSubmit = wrap(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!form.canSend()) return
    const result = await wrap(form.submit())
    if (result instanceof Error) return
    onOpenChange(false)
  })

  return (
    <Dialog open={open} onOpenChange={wrap(onOpenChange)}>
      <DialogContent
        fullScreenOnPhone
        className={sheet.sheet}
        overlayClassName={sheet.overlay}
        aria-describedby={undefined}
      >
        <div className={sheet.head}>
          <DialogTitle className={sheet.title}>{`Стул · ${name}`}</DialogTitle>
          <DialogClose asChild>
            <button type="button" className={sheet.close} aria-label="Закрыть">
              <X aria-hidden />
            </button>
          </DialogClose>
        </div>
        <form className={sheet.form} onSubmit={onSubmit} noValidate>
          <div className={`${sheet.body} ${styles.body}`}>
            <div>
              <span className={styles.label} id={descriptionId}>
                Консистенция
              </span>
              <div
                className={styles.scale}
                role="radiogroup"
                aria-labelledby={descriptionId}
                data-testid="stool-scale"
              >
                {STOOL_SCALE.map((item) => (
                  <button
                    key={item.score}
                    type="button"
                    role="radio"
                    aria-checked={score === item.score}
                    aria-label={`${item.score} · ${item.label}`}
                    className={styles.option}
                    data-ideal={item.score === IDEAL_STOOL_SCORE}
                    onClick={wrap(() => form.score.set(item.score))}
                  >
                    <StoolSprite score={item.score} className={styles.optionSprite} />
                    <span className={styles.optionScore}>
                      {item.score}
                      {item.score === IDEAL_STOOL_SCORE && (
                        <span className={styles.star} aria-hidden>
                          ★
                        </span>
                      )}
                    </span>
                    <span className={styles.optionLabel}>{item.label}</span>
                  </button>
                ))}
              </div>
              <p className={styles.description} aria-live="polite">
                {chosen === null ? (
                  'Выберите, на что похоже.'
                ) : (
                  <>
                    <b>{`${chosen.score} · ${chosen.label}.`}</b> {chosen.description}
                  </>
                )}
              </p>
            </div>
            <div>
              <span className={styles.label}>Кровь</span>
              <SegmentedToggle
                label="Кровь"
                options={BLOOD_OPTIONS}
                value={blood ? 'yes' : 'no'}
                onChange={(value) => form.blood.set(value === 'yes')}
              />
            </div>
            <div>
              <span className={styles.label}>Слизь</span>
              <SegmentedToggle
                label="Слизь"
                options={MUCUS_OPTIONS}
                value={mucus ? 'yes' : 'no'}
                onChange={(value) => form.mucus.set(value === 'yes')}
              />
            </div>
            <div className={styles.when}>
              <label className={styles.whenLabel} htmlFor={whenId}>
                Когда
              </label>
              <Input
                id={whenId}
                type="datetime-local"
                className={`${sheet.dateInput} ${styles.whenInput}`}
                value={whenText}
                max={maxWhen ?? undefined}
                aria-invalid={whenError !== null}
                aria-describedby={whenError === null ? undefined : whenNoteId}
                onChange={wrap((event: ChangeEvent<HTMLInputElement>) =>
                  form.whenText.set(event.target.value),
                )}
              />
            </div>
            {whenError !== null && (
              <p id={whenNoteId} className={styles.error}>
                {whenError}
              </p>
            )}
          </div>
          <div className={sheet.foot}>
            {failure && (
              <p className={sheet.failure} role="alert">
                {failure}
              </p>
            )}
            <Button type="submit" className={sheet.save} disabled={!canSend || saving}>
              Сохранить
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}, 'StoolSheet')

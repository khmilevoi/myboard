import { action, atom, computed, withAsync, wrap } from '@reatom/core'
import type { AtomLike } from '@reatom/core'
import * as errore from 'errore'
import type { ModuleApiError } from 'widget-runtime'

import { DUTY_TIME_ZONE } from '../domain/roster'
import type { CatModel } from './cat-model'

/** The message under "Когда" while it holds no real date and time. */
export const STOOL_WHEN_ERROR = 'Укажите дату и время'
/** The message under "Когда" for a time after now. */
export const STOOL_FUTURE_ERROR = 'Это время ещё не наступило'
/** The message after `logStool` returned an error; the choices stay for a retry. */
export const STOOL_SAVE_ERROR = 'Не удалось сохранить запись'

const LOCAL_INPUT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

/** An instant as a `datetime-local` value in the duty time zone, to the minute: "2026-12-17T08:40". */
export function toLocalInput(at: number): string {
  return Temporal.Instant.fromEpochMilliseconds(at)
    .toZonedDateTimeISO(DUTY_TIME_ZONE)
    .toPlainDateTime()
    .toString({ smallestUnit: 'minute', roundingMode: 'floor' })
}

/** A `datetime-local` value in the duty time zone as epoch ms; null unless it is a real minute. */
export function parseLocalInput(value: string): number | null {
  if (!LOCAL_INPUT_PATTERN.test(value)) return null
  const parsed = errore.try(() => Temporal.PlainDateTime.from(value, { overflow: 'reject' }))
  if (parsed instanceof Error) return null
  return parsed.toZonedDateTime(DUTY_TIME_ZONE).epochMilliseconds
}

export type StoolForm = ReturnType<typeof makeStoolForm>

/**
 * The "Стул" sheet: a score, the blood and mucus flags and when. `open` starts a fresh entry at the
 * server's current minute; a time in the past may be picked, a later one may not. The form is per
 * card, so a sheet closed mid-way keeps its choices until the next `open`.
 */
export function makeStoolForm(cat: AtomLike<CatModel | null>, name = 'stoolForm') {
  const score = atom<number | null>(null, `${name}.score`)
  const blood = atom(false, `${name}.blood`)
  const mucus = atom(false, `${name}.mucus`)
  /** The server time when the sheet opened: the default "when" and the latest allowed one. */
  const openedAt = atom<number | null>(null, `${name}.openedAt`)
  const whenText = atom('', `${name}.whenText`)
  const failed = atom(false, `${name}.failed`)

  /** The latest minute "Когда" accepts, as a `datetime-local` value. */
  const maxWhen = computed(() => {
    const now = openedAt()
    return now === null ? null : toLocalInput(now)
  }, `${name}.maxWhen`)

  const at = computed(() => parseLocalInput(whenText()), `${name}.at`)

  const whenError = computed(() => {
    const instant = at()
    if (instant === null) return STOOL_WHEN_ERROR
    const max = maxWhen()
    return max !== null && whenText() > max ? STOOL_FUTURE_ERROR : null
  }, `${name}.whenError`)

  const canSend = computed(
    () => score() !== null && whenError() === null && cat() !== null,
    `${name}.canSend`,
  )

  const failure = computed(() => (failed() ? STOOL_SAVE_ERROR : null), `${name}.failure`)

  /** Starts a fresh entry at the server's current time (the device clock before it syncs). */
  const open = action(() => {
    const now = cat()?.readNowMs() ?? Date.now()
    openedAt.set(now)
    whenText.set(toLocalInput(now))
    score.set(null)
    blood.set(false)
    mucus.set(false)
    failed.set(false)
  }, `${name}.open`)

  const submit = action(async (): Promise<ModuleApiError | void> => {
    const model = cat()
    const chosen = score()
    const instant = at()
    if (model === null || chosen === null || instant === null || whenError() !== null) return
    failed.set(false)

    const result = await wrap(
      model.logStool({ at: instant, score: chosen, blood: blood(), mucus: mucus() }),
    )
    if (result instanceof Error) {
      failed.set(true)
      return result
    }
  }, `${name}.submit`).extend(withAsync())

  return {
    score,
    blood,
    mucus,
    whenText,
    maxWhen,
    at,
    whenError,
    canSend,
    failure,
    open,
    submit,
  }
}

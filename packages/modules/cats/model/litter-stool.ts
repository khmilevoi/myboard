import { action, atom, computed, withAsync, withComputed, wrap } from '@reatom/core'
import type { AtomLike } from '@reatom/core'
import type { ModuleApiError } from 'widget-runtime'

import { newestStool } from '../domain/stool'
import type { CatSummary, CatsModel } from './cats-model'
import { STOOL_SAVE_ERROR } from './stool-form'

export type LitterStoolInput = {
  model: AtomLike<CatsModel | null>
  /** The litter's active cats; empty while loading or with no litter. */
  cats: AtomLike<CatSummary[]>
  /** Prefix of the atom names. */
  name: string
}

export type LitterStool = ReturnType<typeof makeLitterStool>

/**
 * The litter card's quick stool entry: pick a score and it is saved at the server's current time
 * with the blood and mucus flags. The litter's only cat is the cat; a shared litter asks which cat
 * first and starts with none picked, so no score can be sent before a cat is.
 *
 * The chosen cat's entry logged today (`today`) shows as the selected score, and the blood and mucus
 * chips start from its flags; a chip toggled by hand only shapes the next entry and writes nothing.
 */
export function makeLitterStool({ model, cats, name }: LitterStoolInput) {
  /** The cat picked in a shared litter; reset by every `open`. */
  const picked = atom<string | null>(null, `${name}.picked`)
  const failed = atom(false, `${name}.failed`)

  const needsChoice = computed(() => cats().length > 1, `${name}.needsChoice`)

  const catId = computed(() => {
    const list = cats()
    if (list.length === 1) return list[0].id
    const id = picked()
    return id !== null && list.some((cat) => cat.id === id) ? id : null
  }, `${name}.catId`)

  const cat = computed(() => {
    const id = catId()
    return id === null ? null : (model()?.cat(id) ?? null)
  }, `${name}.cat`)

  /** The chosen cat's newest entry today; null with no cat chosen or nothing logged today. */
  const today = computed(() => cat()?.todayStool() ?? null, `${name}.today`)

  /**
   * The newest entry today among all the litter's cats, for the litter row's button: the only
   * cat's in a one-cat litter. Null with nothing logged today.
   */
  const litterToday = computed(() => {
    const current = model()
    if (current === null) return null
    const entries = cats().flatMap((summary) => {
      const entry = current.cat(summary.id).todayStool()
      return entry === null ? [] : [entry]
    })
    return newestStool(entries)
  }, `${name}.litterToday`)

  // Booleans, so a re-read of the same entry (a new object) does not reset a toggled chip.
  const todayBlood = computed(() => today()?.blood ?? false, `${name}.todayBlood`)
  const todayMucus = computed(() => today()?.mucus ?? false, `${name}.todayMucus`)

  /** Start from today's entry, and follow it when the cat or the entry changes. */
  const blood = atom(false, `${name}.blood`).extend(withComputed(() => todayBlood()))
  const mucus = atom(false, `${name}.mucus`).extend(withComputed(() => todayMucus()))

  /** False with no active cat in the litter: there is nobody to log for. */
  const available = computed(() => cats().length > 0, `${name}.available`)

  const failure = computed(() => (failed() ? STOOL_SAVE_ERROR : null), `${name}.failure`)

  /** Starts a fresh entry: no cat picked, the chips as today's entry has them (off without one). */
  const open = action(() => {
    picked.set(null)
    blood.set(todayBlood())
    mucus.set(todayMucus())
    failed.set(false)
  }, `${name}.open`)

  /** Saves `score` now for the chosen cat. An error keeps the choices for a retry. */
  const log = action(async (score: number): Promise<ModuleApiError | void> => {
    const chosen = cat()
    if (chosen === null) return
    failed.set(false)
    const at = chosen.readNowMs() ?? Date.now()
    const result = await wrap(chosen.logStool({ at, score, blood: blood(), mucus: mucus() }))
    if (result instanceof Error) {
      failed.set(true)
      return result
    }
  }, `${name}.log`).extend(withAsync())

  return {
    cats,
    picked,
    needsChoice,
    catId,
    available,
    today,
    litterToday,
    blood,
    mucus,
    failure,
    open,
    log,
  }
}

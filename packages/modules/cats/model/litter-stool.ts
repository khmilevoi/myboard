import { action, atom, computed, withAsync, wrap } from '@reatom/core'
import type { AtomLike } from '@reatom/core'
import type { ModuleApiError } from 'widget-runtime'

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
 */
export function makeLitterStool({ model, cats, name }: LitterStoolInput) {
  /** The cat picked in a shared litter; reset by every `open`. */
  const picked = atom<string | null>(null, `${name}.picked`)
  const blood = atom(false, `${name}.blood`)
  const mucus = atom(false, `${name}.mucus`)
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

  /** False with no active cat in the litter: there is nobody to log for. */
  const available = computed(() => cats().length > 0, `${name}.available`)

  const failure = computed(() => (failed() ? STOOL_SAVE_ERROR : null), `${name}.failure`)

  /** Starts a fresh entry: no cat picked, no blood, no mucus. */
  const open = action(() => {
    picked.set(null)
    blood.set(false)
    mucus.set(false)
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

  return { cats, picked, needsChoice, catId, available, blood, mucus, failure, open, log }
}

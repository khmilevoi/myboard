import { action, atom, computed, sleep, withAsync, wrap } from '@reatom/core'
import type { ScaleRefreshOutcome, WidgetHardwareAccess } from 'widget-runtime'

/** How long the outcome line stays before the card shows the reading's date again. */
export const REFRESH_RESULT_MS = 6_000

export type ScaleRefreshPhase =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'done'; outcome: ScaleRefreshOutcome }

/** The one line the card shows about a refresh, and whether it is good news, neutral or a problem. */
export type ScaleRefreshNote = { text: string; tone: 'ok' | 'neutral' | 'problem' }

const RUNNING_NOTE: ScaleRefreshNote = { text: 'Проверяю весы…', tone: 'neutral' }

// Short on purpose: the line stands in for the reading's date in the card header, which keeps
// about 150px at 360px wide.
export function describeRefreshOutcome(outcome: ScaleRefreshOutcome): ScaleRefreshNote {
  if (outcome.kind === 'finished') {
    return outcome.newReadings > 0
      ? { text: 'Новое взвешивание', tone: 'ok' }
      : { text: 'Новых взвешиваний нет', tone: 'neutral' }
  }
  switch (outcome.reason) {
    case 'no_hardware':
      return { text: 'Весы не привязаны', tone: 'problem' }
    case 'gateway_offline':
      return { text: 'Шлюз не в сети', tone: 'problem' }
    case 'rate_limited':
      return { text: 'Подождите полминуты', tone: 'neutral' }
    case 'scale_unreachable':
    case 'timeout':
      return { text: 'Весы не ответили', tone: 'problem' }
    case 'gateway_outdated':
      return { text: 'Обновите шлюз', tone: 'problem' }
    case 'error':
      return { text: 'Не получилось', tone: 'problem' }
  }
}

/**
 * «Проверить весы»: asks the host for a scale session now, instead of the gateway's next timer.
 * A new reading reaches the card through the health module on its own; this model only reports
 * how the session went, for `REFRESH_RESULT_MS`. Unavailable when the host has no hardware
 * (harnesses).
 */
export function makeScaleRefresh(hardware: WidgetHardwareAccess | undefined) {
  const phase = atom<ScaleRefreshPhase>({ kind: 'idle' }, 'weight.refresh.phase')

  const refresh = action(async () => {
    if (hardware === undefined || phase().kind === 'running') return
    phase.set({ kind: 'running' })
    const outcome = await wrap(hardware.refreshScale())
    const shown: ScaleRefreshPhase = { kind: 'done', outcome }
    phase.set(shown)
    await wrap(sleep(REFRESH_RESULT_MS))
    // A newer refresh owns the line by now.
    if (phase() === shown) phase.set({ kind: 'idle' })
  }, 'weight.refresh').extend(withAsync())

  const running = computed(() => phase().kind === 'running', 'weight.refresh.running')

  const note = computed<ScaleRefreshNote | null>(() => {
    const current = phase()
    if (current.kind === 'running') return RUNNING_NOTE
    if (current.kind === 'done') return describeRefreshOutcome(current.outcome)
    return null
  }, 'weight.refresh.note')

  return { available: hardware !== undefined, refresh, running, note }
}

export type ScaleRefresh = ReturnType<typeof makeScaleRefresh>

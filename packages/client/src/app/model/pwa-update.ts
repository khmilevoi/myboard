import { action, atom, computed, withConnectHook, wrap } from '@reatom/core'

/**
 * The app's update flow. The service worker is built in `prompt` mode (vite.config.ts): a new
 * release installs in the background and then *waits* instead of taking over the page, so the user
 * sees that a new version is out and decides when to switch to it. `autoUpdate` swapped versions
 * silently, which left no way to tell whether the board was current.
 */

/** A periodic check for a phone that keeps the app open in the foreground for hours. */
export const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000
/** Focus and visibility events arrive in bursts; one check per burst is enough. */
export const UPDATE_CHECK_MIN_GAP_MS = 60 * 1000

/** A new version is installed and waiting for the user. */
export const updateReady = atom(false, 'pwa.updateReady')
/** The user closed the toast with «Позже»; the account menu keeps offering the update. */
export const updateToastDismissed = atom(false, 'pwa.updateToastDismissed')
/** «Обновить» was pressed; the page reloads as soon as the new worker takes control. */
export const updateApplying = atom(false, 'pwa.updateApplying')

/**
 * Radix turns `pointer-events` off on `<body>` while a modal layer is open — a dialog, a widget's
 * fullscreen view, a phone sheet — so nothing outside that layer takes a tap. Every widget remote
 * bundles its own Radix, and they all signal it the same way, so `<body>` is the one place that
 * knows.
 */
function isModalLayerOpen(): boolean {
  return typeof document !== 'undefined' && document.body.style.pointerEvents === 'none'
}

/** A modal layer is open, and the page outside it ignores input. */
export const modalLayerOpen = atom(false, 'pwa.modalLayerOpen')
modalLayerOpen.extend(
  withConnectHook(() => {
    if (typeof MutationObserver === 'undefined') return
    const sync = wrap(() => modalLayerOpen.set(isModalLayerOpen()))
    sync()
    const observer = new MutationObserver(() => sync())
    observer.observe(document.body, { attributes: true, attributeFilter: ['style'] })
    return () => observer.disconnect()
  }),
)

/**
 * The toast sits outside every dialog and above them (it is fixed to the bottom of the screen), so
 * under an open dialog it covers the dialog's bottom buttons while taking no taps itself. It waits
 * for the dialog to close instead; the account menu offers the update all along.
 */
export const updateToastVisible = computed(
  () => updateReady() && !updateToastDismissed() && !modalLayerOpen(),
  'pwa.updateToastVisible',
)

export const dismissUpdateToast = action(() => {
  updateToastDismissed.set(true)
}, 'pwa.dismissUpdateToast')

let updateServiceWorker: ((reloadPage?: boolean) => Promise<void>) | undefined

/** Wired by pwa.ts once registerSW() returns; tests leave it unset and get a plain reload. */
export function setUpdateServiceWorker(update: typeof updateServiceWorker) {
  updateServiceWorker = update
}

export const applyUpdate = action(() => {
  if (updateApplying()) return
  updateApplying.set(true)
  // registerSW reloads only for an update of its own script URL; a worker installed under another
  // URL (another tab's registration, a changed sw path) activates without a reload. Reloading on any
  // controller change covers both, and a second reload() during unload is a no-op.
  navigator.serviceWorker?.addEventListener('controllerchange', () => window.location.reload(), {
    once: true,
  })
  if (updateServiceWorker) {
    // Sends SKIP_WAITING to the waiting worker; registerSW reloads the page on `controlling`.
    void updateServiceWorker(true)
  } else {
    window.location.reload()
  }
}, 'pwa.applyUpdate')

export const markUpdateReady = action(() => {
  updateReady.set(true)
}, 'pwa.markUpdateReady')

type UpdatableRegistration = { update: () => Promise<unknown> }

export type UpdateCheckOptions = {
  intervalMs?: number
  minGapMs?: number
  now?: () => number
}

/**
 * Asks the browser to re-fetch `sw.js` on a timer and whenever the app comes back to the
 * foreground. Browsers only check on navigation (and at most daily), and an installed PWA on a
 * phone is resumed far more often than it is navigated, so without this a release would go
 * unnoticed until the app happened to be restarted. Returns a cleanup for tests.
 */
export function startUpdateChecks(
  registration: UpdatableRegistration,
  {
    intervalMs = UPDATE_CHECK_INTERVAL_MS,
    minGapMs = UPDATE_CHECK_MIN_GAP_MS,
    now = Date.now,
  }: UpdateCheckOptions = {},
): () => void {
  let lastCheck = now()

  const check = () => {
    if (updateReady()) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const at = now()
    if (at - lastCheck < minGapMs) return
    lastCheck = at
    // Rejects offline or on a flaky network; the next trigger simply tries again.
    registration.update().catch(() => undefined)
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') check()
  }

  const timer = window.setInterval(check, intervalMs)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('focus', check)
  window.addEventListener('online', check)

  return () => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('focus', check)
    window.removeEventListener('online', check)
  }
}

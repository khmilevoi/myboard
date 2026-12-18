import { action, atom } from '@reatom/core'
import type { WidgetInstance } from '@shared/board/types'

import { BOARD_PATH, widgetManifestHref } from '@/app/model/app-route'
import { boards, localBoard } from '@/board/model/board-storage'
import { currentAppEnv } from '@/shared/app-env/current'
import { widgetIconDir } from '@/shared/app-env/widget-icons'

/**
 * Prototype: one placed widget shown as an app of its own at `/w/<widgetId>/<instanceId>/`
 * (see app/model/app-route.ts).
 */

export type WidgetAppLookup =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'found'; instance: WidgetInstance }

/** Finds the instance on any board this device knows: the local one or a shared one. */
export function lookupWidgetAppInstance(instanceId: string): WidgetAppLookup {
  // Read the values first: reading them is what connects the storage-backed atoms and starts
  // their load. Checking isLoading() alone never subscribes and stays `true` forever.
  const local = localBoard()
  const shared = boards()
  if (localBoard.isLoading() || boards.isLoading()) return { status: 'loading' }
  const all = [local, ...(shared ?? [])]
  for (const board of all) {
    const instance = board.instances?.find((item) => item.id === instanceId)
    if (instance) return { status: 'found', instance }
  }
  return { status: 'missing' }
}

/**
 * nginx writes the widget app's manifest link into this page's HTML (packages/client/nginx.conf):
 * Chrome on Android installs from the manifest the page loaded with, and one swapped in later by
 * script lost to the board's — installing took the user to the board. The Vite dev server serves
 * the board's HTML as is, so put the widget's link in place here too; on the stand this is a no-op.
 */
export function ensureWidgetManifest(typeId: string, instanceId: string) {
  const href = widgetManifestHref(typeId, instanceId)
  const links = document.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]')
  if (links.length === 1 && links[0]?.getAttribute('href') === href) return
  links.forEach((link) => link.remove())
  const link = document.createElement('link')
  link.rel = 'manifest'
  link.href = href
  document.head.append(link)
}

const STALE_SHELL_KEY = 'widget-app.stale-shell-reload'

/**
 * Whether this page's HTML came from a service worker older than the `/w/` navigation denylist
 * (vite.config.ts): such a worker answers every navigation with the precached board shell, whose
 * manifest is the board's, so installing from this page installs the board. Call before
 * ensureWidgetManifest, which hides the evidence.
 */
export function servedByStaleWorker(typeId: string, instanceId: string): boolean {
  const initial = document.querySelector('link[rel="manifest"]')?.getAttribute('href')
  return (
    initial !== widgetManifestHref(typeId, instanceId) &&
    navigator.serviceWorker?.controller != null &&
    sessionStorage.getItem(STALE_SHELL_KEY) === null
  )
}

/**
 * Moves this origin to the current service worker and reloads once, so the next navigation reaches
 * nginx and gets the widget's own manifest in its HTML. The board's update banner waits for a tap,
 * which a widget page opened for installing may never get.
 */
export async function replaceStaleWorker() {
  sessionStorage.setItem(STALE_SHELL_KEY, '1')
  const registration = await navigator.serviceWorker.getRegistration()
  if (!registration) return
  await registration.update().catch(() => undefined)
  const worker = registration.waiting ?? registration.installing
  if (!worker) return
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
    once: true,
  })
  const skip = () => worker.postMessage({ type: 'SKIP_WAITING' })
  if (worker.state === 'installed') skip()
  else worker.addEventListener('statechange', () => worker.state === 'installed' && skip())
}

/** The tab and the desktop window show the widget's own icon, not the board's. */
export function applyWidgetIcon(typeId: string) {
  const icon = `${widgetIconDir(currentAppEnv, typeId)}pwa-icon-192.png`
  document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((node) => {
    node.remove()
  })
  for (const rel of ['icon', 'apple-touch-icon']) {
    const node = document.createElement('link')
    node.rel = rel
    node.href = icon
    document.head.append(node)
  }
}

type BeforeInstallPromptEvent = Event & {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

type RelatedApp = { platform: string; url?: string }
type NavigatorWithRelatedApps = Navigator & {
  getInstalledRelatedApps?: () => Promise<RelatedApp[]>
}

/** Chrome's deferred install prompt, once the page is installable. */
export const installPrompt = atom<BeforeInstallPromptEvent | null>(null, 'widgetApp.installPrompt')
/** `appinstalled` fired in this page. */
export const installed = atom(false, 'widgetApp.installed')
/** Chrome says this widget app is already installed (getInstalledRelatedApps, Android). */
export const relatedInstalled = atom(false, 'widgetApp.relatedInstalled')
/** The page was started from the widget app's own icon (its start_url carries `?launch=app`). */
export const launchedAsApp = atom(false, 'widgetApp.launchedAsApp')
export const bannerDismissed = atom(false, 'widgetApp.bannerDismissed')
/** This device has seen the widget app installed before (any hard signal above), remembered. */
export const knownInstalled = atom(false, 'widgetApp.knownInstalled')
/**
 * The page was opened by the board's button inside the board's own window: its referrer is the
 * board. A link Android hands to the installed widget app arrives by intent, without that
 * referrer, so a standalone window with no board referrer is the widget app itself.
 */
export const openedInBoardWindow = atom(false, 'widgetApp.openedInBoardWindow')

const LAUNCH_PARAM = 'launch'
const LAUNCH_SESSION_KEY = 'widget-app.launched-as-app'
const installedKey = (instanceId: string) => `widget-app.installed.${instanceId}`

let currentInstanceId: string | null = null

function rememberInstalled() {
  knownInstalled.set(true)
  if (currentInstanceId) localStorage.setItem(installedKey(currentInstanceId), '1')
}

export function referrerIsBoard(referrer: string, origin: string): boolean {
  if (!referrer) return false
  const url = new URL(referrer, origin)
  return url.origin === origin && url.pathname.startsWith(BOARD_PATH)
}

/** Runs once at load, before render, on a widget route only. */
export function listenForInstallPrompt(instanceId: string) {
  currentInstanceId = instanceId
  knownInstalled.set(localStorage.getItem(installedKey(instanceId)) === '1')
  openedInBoardWindow.set(referrerIsBoard(document.referrer, window.location.origin))

  const url = new URL(window.location.href)
  if (url.searchParams.get(LAUNCH_PARAM) === 'app') {
    sessionStorage.setItem(LAUNCH_SESSION_KEY, '1')
    url.searchParams.delete(LAUNCH_PARAM)
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }
  if (sessionStorage.getItem(LAUNCH_SESSION_KEY) === '1') {
    launchedAsApp.set(true)
    rememberInstalled()
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    installPrompt.set(event as BeforeInstallPromptEvent)
  })
  window.addEventListener('appinstalled', () => {
    installPrompt.set(null)
    installed.set(true)
    rememberInstalled()
  })
}

/**
 * Asks Chrome whether this page's own app is installed (Android; needs the manifest's
 * `related_applications`, which an app installed before it was added gains only when Chrome
 * refreshes it). Chrome reads the manifest the page just linked asynchronously, so ask a few times.
 */
export async function checkRelatedInstalled() {
  const nav = navigator as NavigatorWithRelatedApps
  if (!nav.getInstalledRelatedApps) return
  for (const delay of [0, 1500, 5000]) {
    await new Promise((resolve) => setTimeout(resolve, delay))
    const apps = await nav.getInstalledRelatedApps().catch(() => [])
    if (apps.length > 0) {
      relatedInstalled.set(true)
      rememberInstalled()
      return
    }
  }
}

type WebInstallNavigator = Navigator & { install?: () => Promise<unknown> }

/** Desktop Chrome 158+: the Web Install API can install the current page's app from a click. */
export function canWebInstall(): boolean {
  return typeof (navigator as WebInstallNavigator).install === 'function'
}

export const promptInstall = action(async () => {
  const event = installPrompt()
  if (event) {
    installPrompt.set(null)
    await event.prompt()
    return
  }
  // No awaits before this call: it needs the click's user activation.
  await (navigator as WebInstallNavigator).install?.().catch(() => null)
}, 'widgetApp.promptInstall')

export const dismissInstallBanner = action(() => {
  bannerDismissed.set(true)
}, 'widgetApp.dismissInstallBanner')

/**
 * Opened from the board app, the widget page sits in a Chrome Custom Tab: the board's scope is
 * `/board/`, so `/w/…` is out of scope. Chrome offers no install there and a page cannot hand
 * itself to the browser (an `intent://` URL did not open Chrome on the owner's phone), but the
 * tab's own ⋮ menu has «Открыть в Chrome». The banner points there and keeps a copy-link button
 * for a board installed before the scope moved, whose window has no toolbar at all.
 */
export const linkCopied = atom(false, 'widgetApp.linkCopied')

export const copyWidgetAppLink = action(async () => {
  const url = `${window.location.origin}${window.location.pathname}`
  const result = await navigator.clipboard?.writeText(url).then(
    () => true,
    () => false,
  )
  if (result) linkCopied.set(true)
}, 'widgetApp.copyWidgetAppLink')

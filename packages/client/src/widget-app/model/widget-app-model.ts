import { action, atom } from '@reatom/core'

import { widgetManifestHref } from '@/app/model/app-route'
import { boards, localBoard } from '@/board/model/board-storage'
import type { WidgetInstance } from '@/board/model/types'
import { currentAppEnv } from '@/shared/app-env/current'
import { widgetIconDir } from '@/shared/app-env/widget-icons'

/**
 * Prototype: one placed widget shown as an app of its own at `/w/<instanceId>/`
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

/** The board's manifest must not describe a widget page: its scope is /board/. */
export function removeBoardManifest() {
  document.querySelectorAll('link[rel="manifest"]').forEach((link) => link.remove())
}

/**
 * Points the page at the widget's own manifest. The manifest route sits behind
 * the session gate, and a manifest is fetched without cookies unless asked to.
 */
export function applyWidgetManifest(instanceId: string, name: string, typeId: string) {
  const href = widgetManifestHref(instanceId, name, typeId)
  const existing = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
  if (existing?.getAttribute('href') === href) return
  removeBoardManifest()
  const link = document.createElement('link')
  link.rel = 'manifest'
  link.crossOrigin = 'use-credentials'
  link.href = href
  document.head.append(link)
  // The tab and the desktop window show the widget's own icon, not the board's.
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

const LAUNCH_PARAM = 'launch'
const LAUNCH_SESSION_KEY = 'widget-app.launched-as-app'

/** Runs once at load, before render, on a widget route only. */
export function listenForInstallPrompt() {
  const url = new URL(window.location.href)
  if (url.searchParams.get(LAUNCH_PARAM) === 'app') {
    sessionStorage.setItem(LAUNCH_SESSION_KEY, '1')
    url.searchParams.delete(LAUNCH_PARAM)
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }
  launchedAsApp.set(sessionStorage.getItem(LAUNCH_SESSION_KEY) === '1')

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    installPrompt.set(event as BeforeInstallPromptEvent)
  })
  window.addEventListener('appinstalled', () => {
    installPrompt.set(null)
    installed.set(true)
  })
}

/** Asks Chrome whether this page's own app is installed; call after the manifest link is set. */
export async function checkRelatedInstalled() {
  const nav = navigator as NavigatorWithRelatedApps
  if (!nav.getInstalledRelatedApps) return
  const apps = await nav.getInstalledRelatedApps().catch(() => [])
  if (apps.length > 0) relatedInstalled.set(true)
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
 * Inside another installed app's window (the board's) Chrome offers no install and gives a page
 * no way to hand itself to the browser: an `intent://` URL to Chrome's package did not open
 * Chrome on the owner's phone. What works is the window's own ⋮ menu → «Открыть в
 * Chrome», or pasting the link into Chrome — so the banner says that and copies the link.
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

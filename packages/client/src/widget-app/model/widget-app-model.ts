import { action, atom } from '@reatom/core'

import { boards, localBoard } from '@/board/model/board-storage'
import type { WidgetInstance } from '@/board/model/types'
import { currentAppEnv } from '@/shared/app-env/current'
import { envIconPath } from '@/shared/app-env/icons'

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

export function widgetManifestHref(instanceId: string, name: string): string {
  const query = new URLSearchParams({ name, iconBase: envIconPath(currentAppEnv, '') })
  return `/api/pwa/widgets/${instanceId}/manifest.webmanifest?${query.toString()}`
}

/** The board's manifest must not describe a widget page: its scope is /board/. */
export function removeBoardManifest() {
  document.querySelectorAll('link[rel="manifest"]').forEach((link) => link.remove())
}

/**
 * Points the page at the widget's own manifest. The manifest route sits behind
 * the session gate, and a manifest is fetched without cookies unless asked to.
 */
export function applyWidgetManifest(instanceId: string, name: string) {
  const href = widgetManifestHref(instanceId, name)
  const existing = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
  if (existing?.getAttribute('href') === href) return
  removeBoardManifest()
  const link = document.createElement('link')
  link.rel = 'manifest'
  link.crossOrigin = 'use-credentials'
  link.href = href
  document.head.append(link)
}

type BeforeInstallPromptEvent = Event & {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/** Chrome's deferred install prompt, once the page is installable. */
export const installPrompt = atom<BeforeInstallPromptEvent | null>(null, 'widgetApp.installPrompt')
export const installed = atom(false, 'widgetApp.installed')

export function listenForInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    installPrompt.set(event as BeforeInstallPromptEvent)
  })
  window.addEventListener('appinstalled', () => {
    installPrompt.set(null)
    installed.set(true)
  })
}

export const promptInstall = action(async () => {
  const event = installPrompt()
  if (!event) return
  installPrompt.set(null)
  await event.prompt()
}, 'widgetApp.promptInstall')

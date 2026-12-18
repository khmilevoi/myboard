/**
 * Prototype: the board and every placed widget are separate installable apps
 * with scopes that do not overlap — the board at `/board/`, a widget at
 * `/w/<instanceId>/`. The route is read once at load: moving between them is a
 * full navigation, so that Android can hand the link to the other app.
 */

import { currentAppEnv } from '@/shared/app-env/current'
import { widgetIconDir } from '@/shared/app-env/widget-icons'

export const BOARD_PATH = '/board/'

export type AppRoute = { kind: 'board' } | { kind: 'widget'; instanceId: string }

const WIDGET_APP_PATH = /^\/w\/([A-Za-z0-9_-]{1,64})\/?$/

export function parseAppRoute(pathname: string): AppRoute {
  const match = WIDGET_APP_PATH.exec(pathname)
  if (match) return { kind: 'widget', instanceId: match[1] }
  return { kind: 'board' }
}

export function widgetAppPath(instanceId: string): string {
  return `/w/${instanceId}/`
}

/**
 * The board used to live at `/`, and the activation page, old bookmarks and
 * notifications still land there. nginx keeps answering `/` (its 401 is the
 * deploy healthcheck), so the move to `/board/` happens here, before render.
 */
export function boardUrlFor(location: Pick<Location, 'pathname' | 'search' | 'hash'>) {
  if (location.pathname !== '/') return null
  return `${BOARD_PATH}${location.search}${location.hash}`
}

export const appRoute: AppRoute =
  typeof window === 'undefined' ? { kind: 'board' } : parseAppRoute(window.location.pathname)

/** The widget app's manifest, served by the server (packages/server/src/pwa/widget-manifest.ts). */
export function widgetManifestHref(instanceId: string, name: string, typeId: string): string {
  const query = new URLSearchParams({ name, iconBase: widgetIconDir(currentAppEnv, typeId) })
  return `/api/pwa/widgets/${instanceId}/manifest.webmanifest?${query.toString()}`
}

type WebInstallNavigator = Navigator & {
  install?: (options: { manifest: string; manifestId: string }) => Promise<unknown>
}

/** What the Web Install API needs to install another app of this origin. */
export function webInstallOptions(
  instanceId: string,
  name: string,
  typeId: string,
  origin: string,
) {
  return {
    manifest: new URL(widgetManifestHref(instanceId, name, typeId), origin).href,
    manifestId: new URL(widgetAppPath(instanceId), origin).href,
  }
}

/**
 * Desktop Chrome (158+) has the Web Install API: one click installs the widget app, or opens it
 * when it is already installed. Chrome for Android does not have it yet (BACKLOG.md), so there the
 * button is a plain navigation, which Android hands to the widget app once it is installed. The
 * call must stay synchronous inside the click: awaiting anything first spends the user activation.
 */
export function openWidgetApp(instanceId: string, name: string, typeId: string) {
  const nav = navigator as WebInstallNavigator
  if (typeof nav.install !== 'function') {
    window.location.assign(widgetAppPath(instanceId))
    return
  }
  nav
    .install(webInstallOptions(instanceId, name, typeId, window.location.origin))
    .catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return
      console.warn('Web Install failed, opening the widget page instead:', error)
      window.location.assign(widgetAppPath(instanceId))
    })
}

export function openBoard() {
  window.location.assign(BOARD_PATH)
}

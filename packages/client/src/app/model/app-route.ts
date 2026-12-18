import { BOARD_PATH } from '@shared/app-paths'

/**
 * Prototype: the board and every placed widget are separate installable apps
 * with scopes that do not overlap — the board at `/board/`, a widget at
 * `/w/<widgetId>/<instanceId>/`. The route is read once at load: moving between them is a
 * full navigation, so that Android can hand the link to the other app.
 */

export { BOARD_PATH }

export type AppRoute = { kind: 'board' } | { kind: 'widget'; typeId: string; instanceId: string }

const WIDGET_APP_PATH = /^\/w\/([a-z0-9-]{1,64})\/([A-Za-z0-9_-]{1,64})\/?$/

export function parseAppRoute(pathname: string): AppRoute {
  const match = WIDGET_APP_PATH.exec(pathname)
  if (match) return { kind: 'widget', typeId: match[1], instanceId: match[2] }
  return { kind: 'board' }
}

/** `/w/<widgetId>/<instanceId>/`: the widget id lets the server name the app without board data. */
export function widgetAppPath(typeId: string, instanceId: string): string {
  return `/w/${typeId}/${instanceId}/`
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

/**
 * The widget app's manifest, inside its own scope. nginx writes this link into the page's HTML and
 * proxies the file to the server (packages/server/src/pwa/widget-manifest.ts).
 */
export function widgetManifestHref(typeId: string, instanceId: string): string {
  return `${widgetAppPath(typeId, instanceId)}manifest.webmanifest`
}

type WebInstallNavigator = Navigator & {
  install?: (options: { manifest: string; manifestId: string }) => Promise<unknown>
}

/** What the Web Install API needs to install another app of this origin. */
export function webInstallOptions(typeId: string, instanceId: string, origin: string) {
  return {
    manifest: new URL(widgetManifestHref(typeId, instanceId), origin).href,
    manifestId: new URL(widgetAppPath(typeId, instanceId), origin).href,
  }
}

/**
 * Desktop Chrome (158+) has the Web Install API: one click installs the widget app, or opens it
 * when it is already installed. Chrome for Android does not have it yet (BACKLOG.md), so there the
 * button is a plain navigation, which Android hands to the widget app once it is installed. The
 * call must stay synchronous inside the click: awaiting anything first spends the user activation.
 */
export function openWidgetApp(typeId: string, instanceId: string) {
  const path = widgetAppPath(typeId, instanceId)
  const nav = navigator as WebInstallNavigator
  if (typeof nav.install !== 'function') {
    window.location.assign(path)
    return
  }
  nav
    .install(webInstallOptions(typeId, instanceId, window.location.origin))
    .catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return
      console.warn('Web Install failed, opening the widget page instead:', error)
      window.location.assign(path)
    })
}

export function openBoard() {
  window.location.assign(BOARD_PATH)
}

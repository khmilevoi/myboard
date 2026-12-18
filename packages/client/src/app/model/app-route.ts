/**
 * Prototype: the board and every placed widget are separate installable apps
 * with scopes that do not overlap — the board at `/board/`, a widget at
 * `/w/<instanceId>/`. The route is read once at load: moving between them is a
 * full navigation, so that Android can hand the link to the other app.
 */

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

export function openWidgetApp(instanceId: string) {
  window.location.assign(widgetAppPath(instanceId))
}

export function openBoard() {
  window.location.assign(BOARD_PATH)
}

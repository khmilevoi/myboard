import { z } from 'zod'

import { serverWidgetCatalog } from '../widgets/widget-catalog.generated'

/**
 * The web app manifest of one placed widget installed as an app of its own
 * (prototype). The board lives at `/board/`; a widget app at
 * `/w/<widgetId>/<instanceId>/`, and its manifest inside that scope at
 * `/w/<widgetId>/<instanceId>/manifest.webmanifest`. nginx writes that manifest
 * link into the page's HTML (packages/client/nginx.conf), so Chrome never sees
 * the board's manifest on a widget page. Public: installers fetch manifests
 * without cookies, and it holds only ids, a catalog title and icon paths.
 */

export const WidgetManifestParamsSchema = z.object({
  widgetId: z.string().regex(/^[a-z0-9-]{1,64}$/),
  instanceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
})

export type WidgetManifestInput = {
  widgetId: string
  instanceId: string
  name: string
  /** The build environment the icons are tinted for (`production`, `dev`, …). */
  appEnv: string
  /**
   * This manifest's own absolute URL. Listed as a related `webapp`, it lets the widget page ask
   * Chrome (navigator.getInstalledRelatedApps) whether the app is already installed.
   */
  manifestUrl?: string
}

export function widgetAppPath(widgetId: string, instanceId: string): string {
  return `/w/${widgetId}/${instanceId}/`
}

export function widgetTitle(widgetId: string): string | null {
  return serverWidgetCatalog.find((entry) => entry.typeId === widgetId)?.title ?? null
}

/** `APP_ENV` as compose passes it to the server (`${RPI_ENV:-production}`). */
export function resolveAppEnv(raw: string | undefined): string {
  return raw && /^[a-z]+$/.test(raw) ? raw : 'production'
}

export function makeWidgetManifest({
  widgetId,
  instanceId,
  name,
  appEnv,
  manifestUrl,
}: WidgetManifestInput) {
  const path = widgetAppPath(widgetId, instanceId)
  const iconBase = `/widget-icons/${appEnv}/${widgetId}/`
  return {
    id: path,
    name,
    short_name: name,
    // `?launch=app` tells the page it was started from this app's own icon (widget-app-model.ts).
    start_url: `${path}?launch=app`,
    scope: path,
    display: 'standalone',
    background_color: '#f7f5ef',
    theme_color: '#ffffff',
    ...(manifestUrl ? { related_applications: [{ platform: 'webapp', url: manifestUrl }] } : {}),
    icons: [
      { src: `${iconBase}pwa-icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${iconBase}pwa-icon.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: `${iconBase}pwa-icon-maskable.png`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  }
}

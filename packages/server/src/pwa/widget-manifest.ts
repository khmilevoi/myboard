import { z } from 'zod'

/**
 * The web app manifest of one placed widget installed as an app of its own
 * (prototype). The board lives at `/board/`; a widget app at `/w/<instanceId>/`.
 * The two scopes do not overlap, so a link from one to the other leaves the
 * current app and Android may hand it to the other installed app.
 *
 * The client passes the display name and the icon directory of the build's
 * environment; the server only shapes them into a manifest. Nothing here is
 * secret, the route sits behind the nginx session gate like every /api call.
 */

export const WidgetManifestParamsSchema = z.object({
  instanceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
})

export const WidgetManifestQuerySchema = z.object({
  name: z.string().trim().min(1).max(40),
  /** The widget's own icon directory, `/widget-icons/<env>/<widgetId>/` (generate-widget-icons.ts). */
  iconBase: z.string().regex(/^\/widget-icons\/[a-z]+\/[a-z0-9-]+\/$/),
})

export type WidgetManifestInput = {
  instanceId: string
  name: string
  iconBase: string
  /**
   * This manifest's own absolute URL. Listed as a related `webapp`, it lets the widget page ask
   * Chrome (navigator.getInstalledRelatedApps) whether the app is already installed.
   */
  manifestUrl?: string
}

export function widgetAppPath(instanceId: string): string {
  return `/w/${instanceId}/`
}

export function makeWidgetManifest({
  instanceId,
  name,
  iconBase,
  manifestUrl,
}: WidgetManifestInput) {
  const path = widgetAppPath(instanceId)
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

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
  /** `/` for production, `/env/<name>/` for a branded environment. */
  iconBase: z
    .string()
    .regex(/^\/(env\/[a-z]+\/)?$/)
    .default('/'),
})

export type WidgetManifestInput = {
  instanceId: string
  name: string
  iconBase: string
}

export function widgetAppPath(instanceId: string): string {
  return `/w/${instanceId}/`
}

export function makeWidgetManifest({ instanceId, name, iconBase }: WidgetManifestInput) {
  const path = widgetAppPath(instanceId)
  return {
    id: path,
    name,
    short_name: name,
    start_url: path,
    scope: path,
    display: 'standalone',
    background_color: '#f7f5ef',
    theme_color: '#ffffff',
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

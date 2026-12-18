import { describe, expect, it } from 'vitest'

import {
  makeWidgetManifest,
  resolveAppEnv,
  WidgetManifestParamsSchema,
  widgetTitle,
} from './widget-manifest'

describe('makeWidgetManifest', () => {
  it('scopes the app to the widget path, apart from the board', () => {
    const manifest = makeWidgetManifest({
      widgetId: 'medications',
      instanceId: 'abc-123',
      name: 'Лекарства',
      appEnv: 'branch',
    })

    expect(manifest.id).toBe('/w/medications/abc-123/')
    expect(manifest.start_url).toBe('/w/medications/abc-123/?launch=app')
    expect(manifest.scope).toBe('/w/medications/abc-123/')
    expect(manifest.name).toBe('Лекарства')
    expect(manifest.icons[0]?.src).toBe('/widget-icons/branch/medications/pwa-icon-192.png')
  })

  it('lists itself as the related web app when its URL is known', () => {
    const url = 'https://board.example/w/clock/a/manifest.webmanifest'
    const manifest = makeWidgetManifest({
      widgetId: 'clock',
      instanceId: 'a',
      name: 'Часы',
      appEnv: 'dev',
      manifestUrl: url,
    })
    expect(manifest.related_applications).toEqual([{ platform: 'webapp', url }])
  })
})

describe('widget manifest input', () => {
  it('rejects ids that could escape the path', () => {
    expect(
      WidgetManifestParamsSchema.safeParse({ widgetId: 'clock', instanceId: '../x' }).success,
    ).toBe(false)
    expect(WidgetManifestParamsSchema.safeParse({ widgetId: '..', instanceId: 'a' }).success).toBe(
      false,
    )
  })

  it('names a catalog widget and nothing else', () => {
    expect(widgetTitle('medications')).toBe('Лекарства')
    expect(widgetTitle('nope')).toBeNull()
  })

  it('falls back to production for a missing or odd APP_ENV', () => {
    expect(resolveAppEnv('branch')).toBe('branch')
    expect(resolveAppEnv(undefined)).toBe('production')
    expect(resolveAppEnv('../x')).toBe('production')
  })
})

import { describe, expect, it } from 'vitest'

import {
  makeWidgetManifest,
  WidgetManifestParamsSchema,
  WidgetManifestQuerySchema,
} from './widget-manifest'

describe('makeWidgetManifest', () => {
  it('scopes the app to the widget path, apart from the board', () => {
    const manifest = makeWidgetManifest({
      instanceId: 'abc-123',
      name: 'Лекарства',
      iconBase: '/env/branch/',
    })

    expect(manifest.id).toBe('/w/abc-123/')
    expect(manifest.start_url).toBe('/w/abc-123/')
    expect(manifest.scope).toBe('/w/abc-123/')
    expect(manifest.name).toBe('Лекарства')
    expect(manifest.icons[0]?.src).toBe('/env/branch/pwa-icon-192.png')
  })
})

describe('widget manifest input', () => {
  it('rejects an instance id that could escape the path', () => {
    expect(WidgetManifestParamsSchema.safeParse({ instanceId: '../x' }).success).toBe(false)
  })

  it('accepts only the production root or an env icon directory', () => {
    expect(WidgetManifestQuerySchema.safeParse({ name: 'a', iconBase: '/' }).success).toBe(true)
    expect(WidgetManifestQuerySchema.safeParse({ name: 'a', iconBase: '/env/dev/' }).success).toBe(
      true,
    )
    expect(
      WidgetManifestQuerySchema.safeParse({ name: 'a', iconBase: 'https://evil/' }).success,
    ).toBe(false)
  })
})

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
      iconBase: '/widget-icons/branch/medications/',
    })

    expect(manifest.id).toBe('/w/abc-123/')
    expect(manifest.start_url).toBe('/w/abc-123/?launch=app')
    expect(manifest.scope).toBe('/w/abc-123/')
    expect(manifest.name).toBe('Лекарства')
    expect(manifest.icons[0]?.src).toBe('/widget-icons/branch/medications/pwa-icon-192.png')
  })

  it('lists itself as the related web app when its URL is known', () => {
    const url = 'https://board.example/api/pwa/widgets/a/manifest.webmanifest?name=x'
    const manifest = makeWidgetManifest({
      instanceId: 'a',
      name: 'x',
      iconBase: '/',
      manifestUrl: url,
    })
    expect(manifest.related_applications).toEqual([{ platform: 'webapp', url }])
  })
})

describe('widget manifest input', () => {
  it('rejects an instance id that could escape the path', () => {
    expect(WidgetManifestParamsSchema.safeParse({ instanceId: '../x' }).success).toBe(false)
  })

  it('accepts only a widget icon directory', () => {
    const parse = (iconBase: string) => WidgetManifestQuerySchema.safeParse({ name: 'a', iconBase })
    expect(parse('/widget-icons/production/medications/').success).toBe(true)
    expect(parse('/widget-icons/dev/../x/').success).toBe(false)
    expect(parse('https://evil/').success).toBe(false)
  })
})

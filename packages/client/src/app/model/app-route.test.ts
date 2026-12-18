import { describe, expect, it } from 'vitest'

import {
  boardUrlFor,
  parseAppRoute,
  webInstallOptions,
  widgetAppPath,
  widgetManifestHref,
} from './app-route'

describe('parseAppRoute', () => {
  it('reads a widget app path', () => {
    const route = { kind: 'widget', typeId: 'medications', instanceId: 'abc-1' }
    expect(parseAppRoute('/w/medications/abc-1/')).toEqual(route)
    expect(parseAppRoute('/w/medications/abc-1')).toEqual(route)
  })

  it('treats everything else as the board', () => {
    expect(parseAppRoute('/')).toEqual({ kind: 'board' })
    expect(parseAppRoute('/board/')).toEqual({ kind: 'board' })
    expect(parseAppRoute('/w/abc-1/')).toEqual({ kind: 'board' })
    expect(parseAppRoute('/w/../x/')).toEqual({ kind: 'board' })
  })

  it('round-trips the widget path', () => {
    expect(parseAppRoute(widgetAppPath('clock', 'x_1'))).toEqual({
      kind: 'widget',
      typeId: 'clock',
      instanceId: 'x_1',
    })
  })
})

describe('boardUrlFor', () => {
  it('moves the root to /board/, keeping query and hash', () => {
    expect(boardUrlFor({ pathname: '/', search: '?a=1', hash: '#h' })).toBe('/board/?a=1#h')
  })

  it('leaves any other path alone', () => {
    expect(boardUrlFor({ pathname: '/board/', search: '', hash: '' })).toBeNull()
  })
})

describe('widget app manifest', () => {
  it('sits inside the widget app scope', () => {
    expect(widgetManifestHref('clock', 'abc')).toBe('/w/clock/abc/manifest.webmanifest')
  })

  it('gives the Web Install API absolute URLs on this origin', () => {
    expect(webInstallOptions('clock', 'abc', 'https://board.example')).toEqual({
      manifest: 'https://board.example/w/clock/abc/manifest.webmanifest',
      manifestId: 'https://board.example/w/clock/abc/',
    })
  })
})

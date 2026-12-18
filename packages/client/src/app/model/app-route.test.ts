import { describe, expect, it } from 'vitest'

import { boardUrlFor, parseAppRoute, webInstallOptions, widgetAppPath } from './app-route'

describe('parseAppRoute', () => {
  it('reads a widget app path', () => {
    expect(parseAppRoute('/w/abc-1/')).toEqual({ kind: 'widget', instanceId: 'abc-1' })
    expect(parseAppRoute('/w/abc-1')).toEqual({ kind: 'widget', instanceId: 'abc-1' })
  })

  it('treats everything else as the board', () => {
    expect(parseAppRoute('/')).toEqual({ kind: 'board' })
    expect(parseAppRoute('/board/')).toEqual({ kind: 'board' })
    expect(parseAppRoute('/w/../x/')).toEqual({ kind: 'board' })
  })

  it('round-trips the widget path', () => {
    expect(parseAppRoute(widgetAppPath('x_1'))).toEqual({ kind: 'widget', instanceId: 'x_1' })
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

describe('webInstallOptions', () => {
  it('names the widget manifest and its absolute id on this origin', () => {
    const options = webInstallOptions('abc', 'Лекарства', 'medications', 'https://board.example')
    expect(options.manifestId).toBe('https://board.example/w/abc/')
    expect(options.manifest).toMatch(
      /^https:\/\/board\.example\/api\/pwa\/widgets\/abc\/manifest\.webmanifest\?name=/,
    )
  })
})

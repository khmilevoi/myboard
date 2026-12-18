import { afterEach, describe, expect, it } from 'vitest'

import { servedByStaleWorker } from './widget-app-model'

function setManifest(href: string) {
  document.head.querySelectorAll('link[rel="manifest"]').forEach((node) => node.remove())
  const link = document.createElement('link')
  link.rel = 'manifest'
  link.href = href
  document.head.append(link)
}

function setController(controller: object | null) {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { controller },
  })
}

describe('servedByStaleWorker', () => {
  afterEach(() => {
    sessionStorage.clear()
    setController(null)
  })

  it('spots the board shell answered by a service worker on a widget page', () => {
    setManifest('/manifest.webmanifest')
    setController({})
    expect(servedByStaleWorker('clock', 'abc')).toBe(true)
  })

  it('trusts HTML that already names the widget manifest', () => {
    setManifest('/w/clock/abc/manifest.webmanifest')
    setController({})
    expect(servedByStaleWorker('clock', 'abc')).toBe(false)
  })

  it('ignores a page no worker controls, such as the Vite dev server', () => {
    setManifest('/manifest.webmanifest')
    expect(servedByStaleWorker('clock', 'abc')).toBe(false)
  })

  it('tries only once per tab, so a stubborn worker cannot loop reloads', () => {
    setManifest('/manifest.webmanifest')
    setController({})
    sessionStorage.setItem('widget-app.stale-shell-reload', '1')
    expect(servedByStaleWorker('clock', 'abc')).toBe(false)
  })
})

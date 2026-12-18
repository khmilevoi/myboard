import { describe, expect, it } from 'vitest'

import { resolveInstallBanner, type InstallBannerInput } from './install-banner'
import { referrerIsBoard } from './widget-app-model'

const base: InstallBannerInput = {
  dismissed: false,
  installed: false,
  relatedInstalled: false,
  launchedAsApp: false,
  knownInstalled: false,
  openedInBoardWindow: false,
  canPrompt: false,
  standalone: false,
  android: true,
}

describe('resolveInstallBanner', () => {
  it('offers the install when Chrome sent the prompt', () => {
    expect(resolveInstallBanner({ ...base, canPrompt: true })).toEqual({ kind: 'prompt' })
  })

  it('offers the link in the board window, where the board button opened the page', () => {
    expect(resolveInstallBanner({ ...base, standalone: true, openedInBoardWindow: true })).toEqual({
      kind: 'open-in-chrome',
    })
  })

  it('treats any other standalone window as the installed widget app', () => {
    expect(resolveInstallBanner({ ...base, standalone: true })).toEqual({ kind: 'hidden' })
  })

  it('stays hidden on a device that has seen the app installed', () => {
    expect(resolveInstallBanner({ ...base, knownInstalled: true })).toEqual({ kind: 'hidden' })
  })

  it('points at the Chrome menu in a tab without the prompt', () => {
    expect(resolveInstallBanner(base)).toEqual({ kind: 'manual' })
  })

  it('stays hidden once the widget app is installed or running', () => {
    expect(resolveInstallBanner({ ...base, relatedInstalled: true, canPrompt: true })).toEqual({
      kind: 'hidden',
    })
    expect(resolveInstallBanner({ ...base, launchedAsApp: true, standalone: true })).toEqual({
      kind: 'hidden',
    })
    expect(resolveInstallBanner({ ...base, installed: true })).toEqual({ kind: 'hidden' })
    expect(resolveInstallBanner({ ...base, dismissed: true, canPrompt: true })).toEqual({
      kind: 'hidden',
    })
  })

  it('shows nothing off Android without a prompt', () => {
    expect(resolveInstallBanner({ ...base, android: false, standalone: true })).toEqual({
      kind: 'hidden',
    })
  })
})

describe('referrerIsBoard', () => {
  const origin = 'https://board.example'
  it('recognises the board as the referrer', () => {
    expect(referrerIsBoard('https://board.example/board/', origin)).toBe(true)
  })
  it('rejects no referrer, another page and another origin', () => {
    expect(referrerIsBoard('', origin)).toBe(false)
    expect(referrerIsBoard('https://board.example/w/abc/', origin)).toBe(false)
    expect(referrerIsBoard('https://evil.example/board/', origin)).toBe(false)
  })
})

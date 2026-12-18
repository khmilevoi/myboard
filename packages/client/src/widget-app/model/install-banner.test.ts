import { describe, expect, it } from 'vitest'

import { resolveInstallBanner, type InstallBannerInput } from './install-banner'
import { chromeIntentUrl } from './widget-app-model'

const base: InstallBannerInput = {
  dismissed: false,
  installed: false,
  relatedInstalled: false,
  launchedAsApp: false,
  canPrompt: false,
  standalone: false,
  android: true,
}

describe('resolveInstallBanner', () => {
  it('offers the install when Chrome sent the prompt', () => {
    expect(resolveInstallBanner({ ...base, canPrompt: true })).toEqual({ kind: 'prompt' })
  })

  it('sends a page opened inside the board window to Chrome', () => {
    expect(resolveInstallBanner({ ...base, standalone: true })).toEqual({ kind: 'open-in-chrome' })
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

describe('chromeIntentUrl', () => {
  it('hands the same page to Chrome', () => {
    expect(chromeIntentUrl('https://board.example/w/abc/?x=1')).toBe(
      'intent://board.example/w/abc/?x=1#Intent;scheme=https;package=com.android.chrome;end',
    )
  })
})

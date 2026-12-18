/**
 * Which install banner a widget app page shows (prototype). Chrome only lets a page start the
 * install itself with a `beforeinstallprompt` event it chose to send; when it sends none, the
 * banner says how to get there instead of staying silent.
 */
export type InstallBanner =
  | { kind: 'hidden' }
  /** Chrome sent the event: the button starts the install. */
  | { kind: 'prompt' }
  /** Opened inside another installed app (the board's window): no install there; explain how to
   *  reach Chrome and offer to copy the link. */
  | { kind: 'open-in-chrome' }
  /** In the browser, no event (yet): point at Chrome's own menu item. */
  | { kind: 'manual' }

export type InstallBannerInput = {
  dismissed: boolean
  installed: boolean
  relatedInstalled: boolean
  launchedAsApp: boolean
  canPrompt: boolean
  standalone: boolean
  android: boolean
}

export function resolveInstallBanner(input: InstallBannerInput): InstallBanner {
  if (input.dismissed || input.installed || input.launchedAsApp) return { kind: 'hidden' }
  if (input.relatedInstalled) return { kind: 'hidden' }
  if (input.canPrompt) return { kind: 'prompt' }
  if (!input.android) return { kind: 'hidden' }
  if (input.standalone) return { kind: 'open-in-chrome' }
  return { kind: 'manual' }
}

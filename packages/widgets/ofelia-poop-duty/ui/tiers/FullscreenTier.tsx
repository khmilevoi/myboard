import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import type { WidgetChrome } from 'widget-sdk/ui/WidgetControls'

import { RichLayout } from '../parts/RichLayout'

export type FullscreenTierProps = {
  chrome: WidgetChrome
}

// The whole chrome, like every other tier: fullscreen gets ⋯ + «Закрыть», a widget app «Доска».
export const FullscreenTier = reatomMemo<FullscreenTierProps>(({ chrome }) => {
  return <RichLayout chrome={chrome} />
}, 'FullscreenTier')

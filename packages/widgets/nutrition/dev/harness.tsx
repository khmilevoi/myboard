import { addDays, mondayOf, type NutritionWeek } from 'module-health/domain/nutrition'
import { makeTestHealthModel } from 'module-health/testing'
import { lazy, Suspense } from 'react'
import {
  makeHostRuntime,
  WidgetRuntimeContext,
  type WidgetModules,
  type WidgetTier,
} from 'widget-runtime'
import type { WidgetRuntimeProps } from 'widget-runtime'
import { reatomMemo } from 'widget-sdk'

import client from '../client'

const Widget = lazy(client.loadComponent)

const DEV_ID = 'nutrition'
const DAY = 86_400_000

const runtime = makeHostRuntime() // bare: no auth anywhere in a harness

// Invented values only, as in the design: Monday 2 140, Tuesday missing, Wednesday 2 310,
// Thursday 1 240 so far; the days are laid onto the current week so "today" is meaningful.
const KCAL = [2140, null, 2310, 1240, null, null, null]
const SPENT = [2520, 2400, 2260, null, null, null, null]

function makeWeek(weekStart: string, updatedAt: number, targetKcal: number | null): NutritionWeek {
  return {
    version: 1,
    updatedAt: new Date(updatedAt).toISOString(),
    weekStart,
    targetKcal,
    days: KCAL.map((kcal, index) => ({
      date: addDays(weekStart, index),
      kcal,
      estimated: index === 2,
      complete: index < 3,
      expenditureKcal: SPENT[index],
    })),
    workouts: 2,
    workoutGoal: 4,
  }
}

// `?week=none|old|stale|notarget` previews the empty, last-week, stale and no-target states.
function weekFor(variant: string | null): NutritionWeek | undefined {
  const now = Date.now()
  const monday = mondayOf(now)
  if (variant === 'none') return undefined
  if (variant === 'old') return makeWeek(addDays(monday, -7), now - 5 * DAY, 14000)
  if (variant === 'stale') return makeWeek(monday, now - 2 * DAY, 14000)
  if (variant === 'notarget') return makeWeek(monday, now - 60_000, null)
  return makeWeek(monday, now - 60_000, 14000)
}

const params = new URLSearchParams(window.location.search)
const TIERS: WidgetTier[] = ['tiny', 'compact', 'standard', 'large', 'fullscreen']
const requestedTier = params.get('tier') as WidgetTier | null
const tier: WidgetTier =
  requestedTier && TIERS.includes(requestedTier) ? requestedTier : 'fullscreen'
const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.dataset.theme = theme

// The week is seeded into in-memory storage under the real key, so the harness needs no server.
// An import in the harness is accepted but not stored.
const health = makeTestHealthModel({
  nutrition: weekFor(params.get('week')),
  invoke: async () => ({ stored: true }),
})
const modules = {
  get: async () => {
    const seeded = await health.ready
    if (seeded instanceof Error) console.warn('[harness] seeding failed', seeded)
    return health.model
  },
} as unknown as WidgetModules

export function harnessProps(): WidgetRuntimeProps {
  return {
    instanceId: `dev:${DEV_ID}`,
    typeId: DEV_ID,
    mode: tier === 'fullscreen' ? 'large' : 'small',
    tier,
    theme,
    requestFullscreen: () => {},
    requestClose: () => {},
    requestDelete: () => {},
    reportError: (error) => console.warn('[harness]', error),
    storage: runtime.makeWidgetStorage({ instanceId: `dev:${DEV_ID}`, typeId: DEV_ID }),
    api: runtime.makeWidgetApi({ instanceId: `dev:${DEV_ID}`, typeId: DEV_ID }),
    identity: runtime.identity,
    modules,
  }
}

// The design's card sizes per tier; fullscreen fills the window.
const FRAMES: Record<WidgetTier, { width: string; height: string }> = {
  tiny: { width: '152px', height: '200px' },
  compact: { width: '268px', height: '236px' },
  standard: { width: '400px', height: '360px' },
  large: { width: '1040px', height: '600px' },
  fullscreen: { width: 'calc(100% - 48px)', height: 'calc(100% - 48px)' },
}

// The owner's phone (360 × 728 viewport): the card fills it, less the frame's own margin.
const PHONE = { width: 'calc(100vw - 48px)', height: 'calc(100vh - 48px)' }

export const HarnessApp = reatomMemo(
  () => (
    // `?frame=phone` is the owner's phone: the standard card at 360 × 728.
    <div className="harness-frame" style={params.get('frame') === 'phone' ? PHONE : FRAMES[tier]}>
      <Suspense fallback={null}>
        <WidgetRuntimeContext.Provider value={harnessProps()}>
          <Widget />
        </WidgetRuntimeContext.Provider>
      </Suspense>
    </div>
  ),
  'NutritionHarness',
)

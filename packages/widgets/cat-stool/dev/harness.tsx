import { defaultCatProfile } from 'module-cats/domain/cat'
import { CATS_REGISTRY_KEY, catStoolKey } from 'module-cats/domain/keys'
import type { StoolEvent } from 'module-cats/domain/stool'
import { makeTestCatsModel } from 'module-cats/testing'
import { lazy, Suspense } from 'react'
import {
  makeHostRuntime,
  makeStaticWidgetIdentity,
  WidgetRuntimeContext,
  type WidgetModules,
  type WidgetTier,
} from 'widget-runtime'
import type { WidgetRuntimeProps } from 'widget-runtime'
import { createFakeStorage } from 'widget-runtime/storage/test/fakes'
import { reatomMemo } from 'widget-sdk'

import client from '../client'

const Widget = lazy(client.loadComponent)

const DEV_ID = 'cat-stool'
const HOUR = 3_600_000
const KARINA = { accountId: 'karina', name: 'Карина' }
const LESHA = { accountId: 'lesha', name: 'Леша' }

const runtime = makeHostRuntime() // bare: no auth anywhere in a harness

const params = new URLSearchParams(window.location.search)
const TIERS: WidgetTier[] = ['tiny', 'compact', 'standard', 'large', 'fullscreen']
const requestedTier = params.get('tier') as WidgetTier | null
const tier: WidgetTier = requestedTier && TIERS.includes(requestedTier) ? requestedTier : 'standard'
const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.dataset.theme = theme

// Invented entries only, laid out relative to now: the design's week (a bloody 5 three days ago,
// a soft 4, two entries yesterday) so the strip, the alert and the history all show.
function seedEvents(variant: string | null): StoolEvent[] {
  if (variant === 'empty') return []
  const now = Date.now()
  let seq = 0
  const log = (hoursAgo: number, score: number, extra: Partial<StoolEvent> = {}): StoolEvent => {
    seq += 1
    const at = now - hoursAgo * HOUR
    return {
      id: `dev-${seq}`,
      ts: at,
      op: 'log',
      at,
      score,
      blood: false,
      mucus: false,
      createdBy: seq % 2 === 0 ? LESHA : KARINA,
      ...extra,
    } as StoolEvent
  }
  if (variant === 'stale') return [log(60, 3)]
  return [
    log(150, 2),
    log(126, 3),
    log(80, 5, { blood: true }),
    log(52, 4, { mucus: true }),
    log(30, 2),
    log(20, 3),
    log(2, 2),
    ...(variant === 'blood' ? [log(1, 5, { blood: true, mucus: true })] : []),
  ]
}

const storage = createFakeStorage()
if (params.get('data') !== 'nocat') {
  void storage.set(CATS_REGISTRY_KEY, [
    { id: 'r1', ts: 1, catId: 'ofelia', op: 'add' },
    { id: 'r2', ts: 2, catId: 'busya', op: 'add' },
  ])
  void storage.set(catStoolKey('ofelia'), seedEvents(params.get('data')))
}

let written = 0
const cats = makeTestCatsModel({
  storage,
  nowMs: Date.now(),
  profiles: {
    ofelia: defaultCatProfile('Офелия', 'ofelia'),
    busya: defaultCatProfile('Буся', 'ofelia'),
  },
  // The two stool actions write as the server would, so the sheet and removal work offline.
  invoke: async (action, payload) => {
    const { catId, ...rest } = payload as { catId: string } & Record<string, unknown>
    written += 1
    const stamp = { id: `new-${written}`, ts: Date.now(), createdBy: KARINA }
    const event = { ...stamp, op: action === 'logStool' ? 'log' : 'remove', ...rest }
    // A fresh array, not the fake's in-place `append`: the subscription only sees a new value.
    const current = await storage.get(catStoolKey(catId))
    await storage.set(catStoolKey(catId), [...(Array.isArray(current) ? current : []), event])
    return { ok: true }
  },
})
const modules = { get: async () => cats.model } as unknown as WidgetModules

const identity = makeStaticWidgetIdentity({
  members: [KARINA, LESHA],
  viewerAccountId: KARINA.accountId,
})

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
    identity,
    modules,
  }
}

// The design's card sizes per tier; fullscreen fills the window.
const FRAMES: Record<WidgetTier, { width: string; height: string }> = {
  tiny: { width: '152px', height: '200px' },
  compact: { width: '268px', height: '236px' },
  standard: { width: '330px', height: '420px' },
  large: { width: '1040px', height: '600px' },
  fullscreen: { width: 'calc(100% - 48px)', height: 'calc(100% - 48px)' },
}

// The owner's phone (360 × 728 viewport): the card as wide as the board's single column.
const PHONE = {
  width: 'calc(100vw - 48px)',
  height: tier === 'fullscreen' ? 'calc(100vh - 48px)' : '440px',
}

export const HarnessApp = reatomMemo(
  () => (
    // `?frame=phone` is the owner's phone.
    <div className="harness-frame" style={params.get('frame') === 'phone' ? PHONE : FRAMES[tier]}>
      <Suspense fallback={null}>
        <WidgetRuntimeContext.Provider value={harnessProps()}>
          <Widget />
        </WidgetRuntimeContext.Provider>
      </Suspense>
    </div>
  ),
  'CatStoolHarness',
)

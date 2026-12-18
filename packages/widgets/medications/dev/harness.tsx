import type { IntakeEvent, Medication } from 'module-medications/domain/medication'
import { GARDIMAX, IMURPET, MULTILAC, NASONEX, SINUPRET } from 'module-medications/domain/testing'
import { addDays, localMoment } from 'module-medications/domain/time'
import { makeTestMedicationsModel } from 'module-medications/testing'
import { lazy, Suspense } from 'react'
import {
  makeHostRuntime,
  makeStaticWidgetIdentity,
  WidgetRuntimeContext,
  type WidgetModules,
  type WidgetPushAccess,
  type WidgetPushStatus,
  type WidgetTier,
} from 'widget-runtime'
import type { WidgetRuntimeProps } from 'widget-runtime'
import { reatomMemo } from 'widget-sdk'

import client from '../client'

const Widget = lazy(client.loadComponent)

const DEV_ID = 'medications'
const ZONE = 'Europe/Warsaw'

const runtime = makeHostRuntime() // bare: no auth anywhere in a harness

const params = new URLSearchParams(window.location.search)
const TIERS: WidgetTier[] = ['tiny', 'compact', 'standard', 'large', 'fullscreen']
const requestedTier = params.get('tier') as WidgetTier | null
const tier: WidgetTier = requestedTier && TIERS.includes(requestedTier) ? requestedTier : 'standard'
const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.dataset.theme = theme

// The design's sample course laid out around today: the morning doses taken (Multilac skipped),
// a missed evening spray four days ago and an unmarked one three days ago, Sinupret running low.
function seedCourse(today: string, nowTime: string) {
  const meds: Medication[] = [
    { ...GARDIMAX, startDate: addDays(today, -30) },
    { ...NASONEX, startDate: addDays(today, -30) },
    { ...SINUPRET, startDate: addDays(today, -10), endDate: addDays(today, 13) },
    { ...MULTILAC, startDate: addDays(today, -5) },
    { ...IMURPET, startDate: addDays(today, -30), pausedFrom: addDays(today, -8) },
  ]
  const events: IntakeEvent[] = []
  const mark = (date: string, med: Medication, slot: string, status: IntakeEvent['status']) =>
    events.push({
      date,
      medId: med.id,
      slot,
      status,
      movedTo: null,
      takenAt: status === 'taken' ? slot : null,
      dose: status === 'taken' ? med.dose : null,
      note: null,
    })
  for (let back = 6; back >= 1; back -= 1) {
    const date = addDays(today, -back)
    for (const med of meds.slice(0, 4)) {
      if (date < med.startDate) continue
      for (const slot of med.times) {
        if (back === 4 && med.id === 'gardimax' && slot === '16:00')
          mark(date, med, slot, 'skipped')
        else if (back === 3 && med.id === 'gardimax' && slot === '22:00') continue
        else if (back === 4 && med.id === 'nasonex' && slot === '22:00') continue
        else mark(date, med, slot, 'taken')
      }
    }
  }
  if (nowTime >= '10:05') {
    for (const med of meds.slice(0, 3)) mark(today, med, '10:00', 'taken')
    mark(today, meds[3], '10:00', 'skipped')
  }
  return { meds, events, stocks: { sinupret: 8, nasonex: 104 } }
}

const moment = localMoment(Date.now(), ZONE)
const { model } = makeTestMedicationsModel({
  seed: params.get('data') === 'empty' ? {} : seedCourse(moment.date, moment.time),
})
const modules = { get: async () => model } as unknown as WidgetModules

// `?push=on|off|denied|unsupported|unconfigured` — this device's Web Push state; on by default.
const PUSH_STATES: WidgetPushStatus[] = ['on', 'off', 'denied', 'unsupported', 'unconfigured']
const requestedPush = params.get('push') as WidgetPushStatus | null
let pushState: WidgetPushStatus =
  requestedPush && PUSH_STATES.includes(requestedPush) ? requestedPush : 'on'
const push: WidgetPushAccess = {
  status: async () => pushState,
  enable: async () => (pushState = 'on'),
  disable: async () => (pushState = 'off'),
}

const identity = makeStaticWidgetIdentity()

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
    push,
  }
}

// The design's card sizes per tier; fullscreen fills the window.
const FRAMES: Record<WidgetTier, { width: string; height: string }> = {
  tiny: { width: '152px', height: '200px' },
  compact: { width: '268px', height: '236px' },
  standard: { width: '330px', height: '440px' },
  large: { width: '1040px', height: '600px' },
  fullscreen: { width: 'calc(100% - 48px)', height: 'calc(100% - 48px)' },
}

// The owner's phone (360 × 728 viewport): the card as wide as the board's single column, and the
// fullscreen view edge to edge, as the board's overlay draws it there.
const PHONE =
  tier === 'fullscreen'
    ? { width: '100vw', height: '100vh', margin: 0, border: 0, borderRadius: 0 }
    : { width: 'calc(100vw - 48px)', height: '440px' }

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
  'MedicationsHarness',
)

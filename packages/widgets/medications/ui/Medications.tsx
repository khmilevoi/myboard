import { wrap } from '@reatom/core'
import { Pill, Plus } from 'lucide-react'
import type { Dose } from 'module-medications/domain/course'
import type { Medication } from 'module-medications/domain/medication'
import { useMemo, useState, type ReactNode } from 'react'
import { type WidgetTier, useWidgetContext } from 'widget-runtime'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { useAtomValue } from 'widget-sdk/reatom/use-atom-value'
import {
  WidgetControls,
  notReadyChrome,
  useWidgetChrome,
  type WidgetChrome,
} from 'widget-sdk/ui/WidgetControls'

import { deviceTimeZone, makeMedicationsCard, medicationsCardStore } from '../model/card'
import { mountContext, type MedicationsMount } from './context'
import { IntakeSheet } from './IntakeSheet'
import { MedSheet } from './MedSheet'
import { CompactTier } from './tiers/CompactTier'
import { FullscreenTier } from './tiers/FullscreenTier'
import { StandardTier } from './tiers/StandardTier'
import { TinyTier } from './tiers/TinyTier'

import styles from './medications.module.css'

// A state that is not ready has no header row: the controls float in the corner.
const NotReadyFrame = reatomMemo<{ tier: WidgetTier; chrome: WidgetChrome; children: ReactNode }>(
  ({ tier, chrome, children }) => (
    <div className={`${styles.widget} ${styles.tokens}`} data-tier={tier}>
      <WidgetControls placement="overlay" {...notReadyChrome(chrome)} />
      {children}
    </div>
  ),
  'MedicationsNotReadyFrame',
)

/** Design state A: the card's skeleton. */
const Skeleton = reatomMemo(
  () => (
    <div className={styles.skeleton} aria-busy="true" role="status" aria-label="Загрузка">
      <span className={styles.sk} style={{ inlineSize: '50%', blockSize: 12 }} />
      <span className={styles.sk} style={{ blockSize: 5 }} />
      <span className={styles.sk} style={{ inlineSize: 50, blockSize: 14, marginBlockStart: 6 }} />
      <span className={styles.sk} style={{ blockSize: 40, borderRadius: 10 }} />
      <span className={styles.sk} style={{ blockSize: 40, borderRadius: 10 }} />
    </div>
  ),
  'MedicationsSkeleton',
)

/** The «Лекарства» widget: the owner's own course of medication, per board account. */
export const Medications = reatomMemo(() => {
  const { tier, instanceId, modules, push } = useWidgetContext()
  // Up here, before any early return: the loading, error and empty states draw the controls too.
  const { onExpand, onDelete, onClose, onOpenApp, onOpenBoard } = useWidgetChrome()
  const chrome = useMemo<WidgetChrome>(
    () => ({ onExpand, onDelete, onClose, onOpenApp, onOpenBoard }),
    [onExpand, onDelete, onClose, onOpenApp, onOpenBoard],
  )
  // One card per instance, shared with the other mount of it (board tile and fullscreen).
  const card = medicationsCardStore(instanceId, () =>
    makeMedicationsCard({
      modules,
      push,
      now: Date.now,
      deviceTimeZone: deviceTimeZone(),
      name: `medicationsCard#${instanceId}`,
    }),
  )()

  // Each mount owns its sheets, so the board tile and the fullscreen overlay never both open one.
  const [intakeOpen, setIntakeOpen] = useState(false)
  const [medOpen, setMedOpen] = useState(false)
  const mount = useMemo<MedicationsMount>(
    () => ({
      card,
      chrome,
      openIntake: wrap((date: string, time: string, doses: readonly Dose[]) => {
        card.intake.open(date, time, doses)
        setIntakeOpen(true)
      }),
      openMed: wrap((med: Medication | null) => {
        card.medForm.open(med)
        setMedOpen(true)
      }),
    }),
    [card, chrome],
  )

  // Read race-free and unconditionally, so the hook set stays fixed whichever branch returns.
  const status = useAtomValue(card.view.status)

  const sheets = (
    <>
      <IntakeSheet form={card.intake} open={intakeOpen} onOpenChange={setIntakeOpen} />
      <MedSheet form={card.medForm} open={medOpen} onOpenChange={setMedOpen} />
    </>
  )

  if (status === 'loading') {
    return (
      <NotReadyFrame tier={tier} chrome={chrome}>
        {tier === 'tiny' ? (
          <div className={styles.center}>
            <p className={styles.note} role="status">
              Загрузка…
            </p>
          </div>
        ) : (
          <Skeleton />
        )}
      </NotReadyFrame>
    )
  }

  if (status === 'error') {
    return (
      <NotReadyFrame tier={tier} chrome={chrome}>
        <div className={styles.center} role="alert">
          <p className={styles.emptyTitle}>Не удалось загрузить лекарства</p>
          <button
            type="button"
            className={styles.secondary}
            onClick={wrap(() => card.view.retry())}
          >
            Повторить
          </button>
        </div>
      </NotReadyFrame>
    )
  }

  if (status === 'empty') {
    return (
      <mountContext.Provider value={mount}>
        <NotReadyFrame tier={tier} chrome={chrome}>
          <div className={styles.center}>
            {tier !== 'tiny' && (
              <span className={styles.emptyIcon}>
                <Pill aria-hidden />
              </span>
            )}
            <p className={styles.emptyTitle}>Курс лечения пуст</p>
            {tier !== 'tiny' && tier !== 'compact' && (
              <p className={styles.note}>
                Добавьте лекарство и время приёма — приёмы появятся здесь.
              </p>
            )}
            <button type="button" className={styles.primary} onClick={() => mount.openMed(null)}>
              <Plus aria-hidden />
              {tier === 'tiny' ? 'Добавить' : 'Добавить лекарство'}
            </button>
          </div>
          {sheets}
        </NotReadyFrame>
      </mountContext.Provider>
    )
  }

  const content =
    tier === 'tiny' ? (
      <TinyTier />
    ) : tier === 'compact' ? (
      <CompactTier />
    ) : tier === 'standard' ? (
      <StandardTier />
    ) : (
      <FullscreenTier />
    )

  return (
    <mountContext.Provider value={mount}>
      <div className={`${styles.widget} ${styles.tokens}`} data-tier={tier}>
        {content}
        {sheets}
      </div>
    </mountContext.Provider>
  )
}, 'Medications')

import { wrap } from '@reatom/core'
import { Plus } from 'lucide-react'
import { medState } from 'module-medications/domain/course'
import { doseText, scheduleText, shortDate } from 'module-medications/domain/format'
import { stockTagText } from 'module-medications/domain/stock'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import type { CourseItem } from '@/model/medications-view'

import { useMount } from '../context'
import { FormIcon } from '../icons'
import { Failure } from '../parts'
import { RemindersCard } from '../RemindersCard'

import base from '../medications.module.css'
import styles from './fullscreen.module.css'

const MedCard = reatomMemo<{ item: CourseItem }>(({ item }) => {
  const { card, openMed } = useMount()
  const { med, stock } = item
  const state = medState(med, card.view.today())
  const inactive = state === 'paused' || state === 'ended'
  return (
    <button
      type="button"
      className={styles.med}
      data-inactive={inactive || undefined}
      onClick={wrap(() => openMed(med))}
    >
      <span className={base.tile}>
        <FormIcon form={med.form} />
      </span>
      <span className={styles.medText}>
        <b>{med.name}</b>
        <span className={styles.medSchedule}>{scheduleText(med)}</span>
        <span className={styles.medTags}>
          {state === 'paused' ? (
            <span className={base.tag}>приостановлено</span>
          ) : state === 'ended' ? (
            <span className={base.tag}>курс окончен</span>
          ) : (
            <>
              <span className={base.tag}>{doseText(med.form, med.dose)}</span>
              {state === 'upcoming' && (
                <span className={base.tag}>{`с ${shortDate(med.startDate)}`}</span>
              )}
              <span className={stock?.low ? base.tagWarn : base.tag}>
                {stockTagText(med, stock?.amount ?? null)}
              </span>
            </>
          )}
        </span>
      </span>
    </button>
  )
}, 'MedicationsMedCard')

// «Лечение»: the reminders on this phone, the course, and «Добавить лекарство».
export const CourseTab = reatomMemo(() => {
  const { card, openMed } = useMount()
  const course = card.view.course()
  return (
    <>
      <div className={styles.scroll}>
        <RemindersCard />
        {course.map((item) => (
          <MedCard key={item.med.id} item={item} />
        ))}
        <Failure />
      </div>
      <div className={styles.foot}>
        <button type="button" className={base.primary} onClick={wrap(() => openMed(null))}>
          <Plus aria-hidden />
          Добавить лекарство
        </button>
      </div>
    </>
  )
}, 'MedicationsCourseTab')

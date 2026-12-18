import { wrap } from '@reatom/core'
import { Bell } from 'lucide-react'
import { REPEAT_MINUTES } from 'module-medications/domain/medication'
import { useId } from 'react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'

import type { TestOutcome } from '../model/reminders'
import { useMount } from './context'

import base from './medications.module.css'
import styles from './reminders.module.css'

const TEST_TEXT: Record<TestOutcome, string> = {
  sent: 'Отправлено — проверьте телефон',
  none: 'Нет телефона с включёнными напоминаниями',
  error: 'Не удалось отправить',
}

/** Why push cannot be switched on here, in place of the button. */
const BLOCKED = {
  denied: {
    title: 'Уведомления запрещены',
    text: 'Разрешите уведомления для борды в настройках браузера, затем вернитесь сюда.',
  },
  unsupported: {
    title: 'Нужна установленная борда',
    text: 'На iPhone пуш работает только у борды, добавленной на экран «Домой».',
  },
  unconfigured: {
    title: 'Пуш не настроен на сервере',
    text: 'Напоминания появятся, когда администратор добавит ключи.',
  },
} as const

const Icon = reatomMemo(
  () => (
    <span className={styles.icon}>
      <Bell aria-hidden />
    </span>
  ),
  'MedicationsReminderIcon',
)

// Design «Напоминания»: the settings card over the course — on, off, or why it cannot be on.
export const RemindersCard = reatomMemo(() => {
  const { card } = useMount()
  const { reminders } = card
  const repeatId = useId()
  const status = reminders.status()
  const busy = reminders.busy()
  const failed = reminders.failed()

  if (status === null) return null

  if (status === 'denied' || status === 'unsupported' || status === 'unconfigured') {
    const blocked = BLOCKED[status]
    return (
      <section className={styles.card} aria-label="Напоминания" data-testid="reminders">
        <b className={styles.title}>{blocked.title}</b>
        <p className={styles.text}>{blocked.text}</p>
      </section>
    )
  }

  if (!reminders.active()) {
    return (
      <section className={styles.card} aria-label="Напоминания" data-testid="reminders">
        <div className={styles.row}>
          <Icon />
          <span className={styles.what}>
            <b className={styles.title}>Напоминания</b>
            <span className={styles.sub}>пуш на этот телефон</span>
          </span>
          <button
            type="button"
            className={base.primary}
            disabled={busy}
            onClick={wrap(() => void reminders.enable())}
          >
            Включить
          </button>
        </div>
        {failed && <p className={base.failure}>Не удалось включить. Попробуйте ещё раз.</p>}
      </section>
    )
  }

  const repeat = card.view.settings().repeatMinutes
  const test = reminders.test()
  return (
    <section className={styles.card} aria-label="Напоминания" data-testid="reminders">
      <div className={styles.row}>
        <Icon />
        <span className={styles.what}>
          <b className={styles.title}>Напоминания включены</b>
          <span className={styles.sub}>на этом телефоне</span>
        </span>
        <button
          type="button"
          className={base.link}
          disabled={busy}
          onClick={wrap(() => void reminders.disable())}
        >
          Выключить
        </button>
      </div>
      <span className={styles.caption} id={repeatId}>
        Повторять, пока не отмечу
      </span>
      <div className={styles.seg} role="group" aria-labelledby={repeatId}>
        {REPEAT_MINUTES.map((minutes) => (
          <button
            key={minutes}
            type="button"
            aria-pressed={repeat === minutes}
            onClick={wrap(() => void reminders.setRepeat(minutes))}
          >
            {`${minutes} мин`}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={`${base.secondary} ${styles.test}`}
        disabled={reminders.sendTest.pending() > 0}
        onClick={wrap(() => void reminders.sendTest())}
      >
        Прислать проверочное
      </button>
      {test && (
        <p className={styles.text} role="status">
          {TEST_TEXT[test]}
        </p>
      )}
      {failed && <p className={base.failure}>Не удалось выключить. Попробуйте ещё раз.</p>}
    </section>
  )
}, 'MedicationsRemindersCard')

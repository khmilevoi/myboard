import { MONTHS_GENITIVE, MONTHS_SHORT, pluralRu } from '@shared/format/ru'

import type { MedForm, Medication } from './medication'
import { weekdayIndex } from './time'

/** The form picker's labels, in the design's order. */
export const FORM_LABELS: Record<MedForm, string> = {
  tablet: 'Таблетка',
  capsule: 'Капсула',
  spray: 'Спрей',
  drops: 'Капли',
  injection: 'Укол',
  liquid: 'мл',
  other: 'Другое',
}

const UNITS: Record<MedForm, readonly [string, string, string]> = {
  tablet: ['таблетка', 'таблетки', 'таблеток'],
  capsule: ['капсула', 'капсулы', 'капсул'],
  spray: ['пшик', 'пшика', 'пшиков'],
  drops: ['капля', 'капли', 'капель'],
  injection: ['укол', 'укола', 'уколов'],
  liquid: ['мл', 'мл', 'мл'],
  other: ['доза', 'дозы', 'доз'],
}

/** "2", "0,5", "1,25": the Russian decimal comma, no trailing zeros. */
export function formatAmount(value: number): string {
  const rounded = Math.round(value * 100) / 100
  return String(rounded).replace('.', ',')
}

/** The unit after an amount: 1 таблетка, 2 таблетки, 5 таблеток; a fraction takes «таблетки». */
export function unitFor(form: MedForm, amount: number): string {
  const [one, few, many] = UNITS[form]
  if (!Number.isInteger(amount)) return few
  return pluralRu(amount, one, few, many)
}

/** "2 таблетки", "1 пшик", "0,5 мл". */
export function doseText(form: MedForm, amount: number): string {
  return `${formatAmount(amount)} ${unitFor(form, amount)}`
}

/** "1 раз в день", "3 раза в день", "5 раз в день". */
export function timesPerDayText(count: number): string {
  return `${count} ${pluralRu(count, 'раз', 'раза', 'раз')} в день`
}

/** "31 дек." — a short date for course ends. */
export function shortDate(date: string): string {
  const [, month, day] = date.split('-').map(Number)
  return `${day} ${MONTHS_SHORT[month - 1]}.`
}

/** "3 раза в день · 10:00, 16:00, 22:00 · до 31 дек." */
export function scheduleText(med: Medication): string {
  const parts = [timesPerDayText(med.times.length), med.times.join(', ')]
  if (med.endDate !== null) parts.push(`до ${shortDate(med.endDate)}`)
  return parts.join(' · ')
}

export const WEEKDAYS_SHORT = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'] as const

const WEEKDAYS = [
  'понедельник',
  'вторник',
  'среда',
  'четверг',
  'пятница',
  'суббота',
  'воскресенье',
] as const

const WEEKDAYS_GENITIVE = [
  'понедельника',
  'вторника',
  'среды',
  'четверга',
  'пятницы',
  'субботы',
  'воскресенья',
] as const

export function weekdayShort(date: string): string {
  return WEEKDAYS_SHORT[weekdayIndex(date)]
}

/** "пятница". */
export function weekdayName(date: string): string {
  return WEEKDAYS[weekdayIndex(date)]
}

/** "Пятница, 18 декабря". */
export function dayTitle(date: string): string {
  const [, month, day] = date.split('-').map(Number)
  const name = weekdayName(date)
  return `${name[0].toUpperCase()}${name.slice(1)}, ${day} ${MONTHS_GENITIVE[month - 1]}`
}

/** "с воскресенья": a course that started inside the 7-day window. */
export function sinceText(date: string): string {
  return `с ${WEEKDAYS_GENITIVE[weekdayIndex(date)]}`
}

/** "2 дня". */
export function daysText(count: number): string {
  return `${count} ${pluralRu(count, 'день', 'дня', 'дней')}`
}

/** "2 лекарства". */
export function medsCountText(count: number): string {
  return `${count} ${pluralRu(count, 'лекарство', 'лекарства', 'лекарств')}`
}

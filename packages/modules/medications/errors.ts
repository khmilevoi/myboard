import { definePublicError } from '@shared/widgets/public-error'

import { HISTORY_MAX_DAYS } from './domain/actions'

/** The public errors of the medications actions; each one's code, status and message is a wire contract. */

export class UnknownMedError extends definePublicError({
  name: 'UnknownMedError',
  code: 'unknown_med',
  status: 404,
  publicMessage: 'No such medication in the course',
}) {}

export class UnknownDoseError extends definePublicError({
  name: 'UnknownDoseError',
  code: 'unknown_dose',
  status: 404,
  publicMessage: 'That medication is not scheduled at that date and time',
}) {}

export class FutureDateError extends definePublicError({
  name: 'FutureDateError',
  code: 'future_date',
  status: 422,
  publicMessage: 'A future day cannot be marked yet',
}) {}

export class NotTodayError extends definePublicError({
  name: 'NotTodayError',
  code: 'not_today',
  status: 422,
  publicMessage: 'Only a dose of today can be moved',
}) {}

export class RangeTooLongError extends definePublicError({
  name: 'RangeTooLongError',
  code: 'range_too_long',
  status: 422,
  publicMessage: `At most ${HISTORY_MAX_DAYS} days at once`,
}) {}

export class InvalidCourseError extends definePublicError({
  name: 'InvalidCourseError',
  code: 'invalid_course',
  status: 422,
  publicMessage: 'The course cannot end before it starts',
}) {}

export class SignInRequiredError extends definePublicError({
  name: 'SignInRequiredError',
  code: 'account_required',
  status: 401,
  publicMessage: 'Sign in to send a test reminder',
}) {}

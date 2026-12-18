import { definePublicError } from '@shared/widgets/public-error'

/** The public errors of the cats actions; each one's code, status and message is a wire contract. */

export class UnknownCatError extends definePublicError<{ catId: string }>({
  name: 'UnknownCatError',
  code: 'unknown_cat',
  status: 404,
  publicMessage: 'Unknown cat',
}) {}

export class UnknownLitterError extends definePublicError<{ litterId: string }>({
  name: 'UnknownLitterError',
  code: 'unknown_litter',
  status: 404,
  publicMessage: 'Unknown litter',
}) {}

export class InvalidDateError extends definePublicError<{ date: string }>({
  name: 'InvalidDateError',
  code: 'invalid_date',
  status: 422,
  publicMessage: 'Expected an ISO YYYY-MM-DD calendar day',
}) {}

export class LastActiveCatError extends definePublicError<{ catId: string }>({
  name: 'LastActiveCatError',
  code: 'last_active_cat',
  status: 409,
  publicMessage: 'The last active cat cannot be archived',
}) {}

export class FutureWeighingError extends definePublicError<{ catId: string; at: string }>({
  name: 'FutureWeighingError',
  code: 'future_weighing',
  status: 422,
  publicMessage: 'A weighing cannot be dated after today',
}) {}

export class FutureStoolError extends definePublicError<{ catId: string; at: number }>({
  name: 'FutureStoolError',
  code: 'future_stool',
  status: 422,
  publicMessage: 'A stool cannot be logged in the future',
}) {}

export class UnknownStoolError extends definePublicError<{ catId: string; entryId: string }>({
  name: 'UnknownStoolError',
  code: 'unknown_stool',
  status: 404,
  publicMessage: 'Unknown stool entry',
}) {}

export class NotStoolAuthorError extends definePublicError<{ catId: string; entryId: string }>({
  name: 'NotStoolAuthorError',
  code: 'not_stool_author',
  status: 403,
  publicMessage: 'Only the author can remove a stool entry',
}) {}

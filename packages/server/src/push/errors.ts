import * as errore from 'errore'

/** A Valkey read/write for the subscription store failed; never carries record contents. */
export class PushStoreError extends errore.createTaggedError({
  name: 'PushStoreError',
  message: 'Push subscription store $operation failed',
}) {}

/** A stored subscription record no longer parses; it is skipped, never sent to. */
export class PushRecordInvalidError extends errore.createTaggedError({
  name: 'PushRecordInvalidError',
  message: 'Push subscription record $key is invalid',
}) {}

/** A widget built a notification outside `PushNotificationSchema`. */
export class PushNotificationInvalidError extends errore.createTaggedError({
  name: 'PushNotificationInvalidError',
  message: 'Push notification is invalid: $issue',
}) {}

/**
 * The push service refused or could not be reached. `statusCode` is the push service's HTTP
 * status, or 0 when no response arrived. 404 and 410 mean the subscription is gone for good.
 */
export class PushDeliveryError extends errore.createTaggedError({
  name: 'PushDeliveryError',
  message: 'Push delivery failed with status $statusCode',
}) {}

export function isSubscriptionGone(error: PushDeliveryError): boolean {
  return error.statusCode === 404 || error.statusCode === 410
}

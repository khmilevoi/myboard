import { z } from 'zod'

/**
 * Web Push between the server and the board's service worker.
 *
 * A widget's server code builds a `PushNotification`; the server sends it, encrypted, to every
 * device the account subscribed; the service worker (`packages/client/public/push-sw.js`) renders
 * it. A click on the body opens or focuses `url`. A click on an action button posts
 * `{ instanceId: 'push', payload: { ...onAction.payload, action: <action id> } }` to the widget
 * dispatch route `POST /api/widgets/<onAction.typeId>/<onAction.event>` with the device's own
 * session cookie, so the handler runs as that account; when that request fails the worker opens
 * `url` instead, so the owner can act in the app.
 *
 * `onAction.typeId` names either a widget type (`medications`) or a module as
 * `module:<moduleId>` (`module:medications`). A module target is posted to the module action route
 * `POST /api/modules/<moduleId>/actions/<onAction.event>` with
 * `{ payload: { ...onAction.payload, action: <action id> } }` instead (module actions have no
 * instance), with the same session cookie and the same fallback to `url`.
 */

export const PUSH_ACTION_ID_PATTERN = /^[a-z][A-Za-z0-9]{0,31}$/

/** A widget type id, or `module:<moduleId>` for a module action. */
export const PUSH_ACTION_TARGET_PATTERN = /^(?:module:)?[a-z0-9][a-z0-9-]{0,63}$/

/** The prefix that turns `onAction.typeId` into a module target. */
export const PUSH_MODULE_TARGET_PREFIX = 'module:'

export const PushActionSchema = z.object({
  id: z.string().regex(PUSH_ACTION_ID_PATTERN),
  title: z.string().min(1).max(40),
})
export type PushAction = z.infer<typeof PushActionSchema>

export const PushNotificationSchema = z.object({
  title: z.string().min(1).max(120),
  body: z.string().max(400),
  /** A notification with the same tag replaces the earlier one on the device. */
  tag: z.string().min(1).max(128),
  /** Vibrate and sound again when replacing a notification with the same tag. */
  renotify: z.boolean(),
  /** Keep it on screen until the owner acts (where the platform honours it). */
  requireInteraction: z.boolean(),
  /**
   * Same-origin path opened or focused on a click on the body, inside an installed app's scope:
   * `BOARD_PATH` (`@shared/app-paths`) or a widget app's `/w/…/`. The worker maps a bare `/`
   * to the board, but a path outside every scope opens in the browser, not in an app.
   */
  url: z.string().startsWith('/').max(512),
  actions: z.array(PushActionSchema).max(2),
  onAction: z
    .object({
      typeId: z.string().regex(PUSH_ACTION_TARGET_PATTERN),
      event: z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,63}$/),
      payload: z.record(z.string(), z.unknown()),
    })
    .nullable(),
})
export type PushNotification = z.infer<typeof PushNotificationSchema>

/** `PushSubscription.toJSON()` as the browser produces it; what a device registers. */
export const PushSubscriptionBodySchema = z.object({
  endpoint: z.string().url().startsWith('https://').max(2048),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(1).max(256),
    auth: z.string().min(1).max(64),
  }),
})
export type PushSubscriptionBody = z.infer<typeof PushSubscriptionBodySchema>

export const PushUnsubscribeBodySchema = z.object({
  endpoint: z.string().url().max(2048),
})

/** `GET /api/push/config`: the VAPID public key, or null when the server has no keys. */
export const PushConfigSchema = z.object({ publicKey: z.string().min(1).nullable() })
export type PushConfig = z.infer<typeof PushConfigSchema>

/** The instanceId the service worker sends with an action click. */
export const PUSH_ACTION_INSTANCE_ID = 'push'

/**
 * Temporary (2026-12-19): what a device reports about its own push path, so a notification that
 * the push service accepted but the phone never showed can be traced from the server log. The
 * worker reports each push it receives and whether showing it worked; the board page reports its
 * service worker registrations at startup. Endpoints are never sent whole: they are bearer
 * capabilities, so only their last characters identify a subscription.
 */
export const PushDiagnosticSchema = z.object({
  source: z.enum(['worker', 'page']),
  event: z.string().min(1).max(40),
  detail: z
    .record(z.string().max(40), z.union([z.string().max(400), z.number(), z.boolean(), z.null()]))
    .refine((detail) => Object.keys(detail).length <= 24)
    .optional(),
})
export type PushDiagnostic = z.infer<typeof PushDiagnosticSchema>

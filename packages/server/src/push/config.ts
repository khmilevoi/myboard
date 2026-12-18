import * as errore from 'errore'
import { z } from 'zod'

/**
 * VAPID identity of this server: the application server key pair every subscription is bound to
 * and the contact the push services may reach. Generate a pair once with
 * `npx web-push generate-vapid-keys`; rotating it orphans every existing subscription (each
 * device has to enable notifications again).
 */
export type PushVapidConfig = {
  publicKey: string
  privateKey: string
  subject: string
}

export class PushConfigError extends errore.createTaggedError({
  name: 'PushConfigError',
  message: 'Web Push is disabled: invalid $field',
}) {}

const base64UrlBytes = (length: number, firstByte?: number) =>
  z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]+$/)
    .refine((value) => {
      const bytes = Buffer.from(value, 'base64url')
      return bytes.length === length && (firstByte === undefined || bytes[0] === firstByte)
    })

const VapidEnvSchema = z.object({
  // An uncompressed P-256 point (0x04 || X || Y) and its 32-byte private scalar.
  VAPID_PUBLIC_KEY: base64UrlBytes(65, 0x04),
  VAPID_PRIVATE_KEY: base64UrlBytes(32),
  VAPID_SUBJECT: z
    .string()
    .trim()
    .refine((value) => /^mailto:.+@.+/.test(value) || /^https:\/\/.+/.test(value)),
})

const VAPID_FIELDS = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as const

/**
 * `null` when none of the three variables is set (push is simply off); a `PushConfigError` when
 * only some are set or one is malformed — the server still boots with push off, and the caller
 * logs why.
 */
export function loadPushConfig(env: NodeJS.ProcessEnv): PushConfigError | PushVapidConfig | null {
  const present = VAPID_FIELDS.filter((field) => (env[field] ?? '').trim() !== '')
  if (present.length === 0) return null
  const missing = VAPID_FIELDS.find((field) => !present.includes(field))
  if (missing !== undefined) return new PushConfigError({ field: missing })

  const parsed = VapidEnvSchema.safeParse(env)
  if (!parsed.success) {
    return new PushConfigError({ field: String(parsed.error.issues[0]?.path[0] ?? 'VAPID') })
  }
  return {
    publicKey: parsed.data.VAPID_PUBLIC_KEY,
    privateKey: parsed.data.VAPID_PRIVATE_KEY,
    subject: parsed.data.VAPID_SUBJECT,
  }
}

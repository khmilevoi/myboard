import { z } from 'zod'

import { BleAddressSchema, HardwareModelSchema } from './models'
import {
  ConsentCodeSchema,
  PairingPinSchema,
  ScaleUserIndexSchema,
  ScaleUserInitialsSchema,
} from './spike-assumptions'

/** How long a pairing lives before the server forgets it. */
export const PAIRING_TTL_MS = 3 * 60_000

export const HardwareErrorCodeSchema = z.enum([
  'internal_error',
  'gateway_code_invalid',
  'gateway_unauthorized',
  'gateway_not_found',
  'gateway_offline',
  'hardware_not_found',
  'hardware_exists',
  'scan_result_unknown',
  'bond_unknown',
  'pairing_not_found',
  'pairing_not_waiting_pin',
  'health_profile_missing',
  'scale_profile_bound',
  'scale_profile_unknown',
  'binding_not_found',
  'not_binding_owner',
  'no_hardware_bound',
  'refresh_rate_limited',
  'refresh_not_found',
])
export type HardwareErrorCode = z.infer<typeof HardwareErrorCodeSchema>

export const HardwareErrorBodySchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
})
export type HardwareErrorBody = z.infer<typeof HardwareErrorBodySchema>

/** The SSE frame key for hardware events; never a stored key. */
export const HARDWARE_EVENTS_KEY = 'hw:events'

export const ScanResultSchema = z.object({
  address: BleAddressSchema,
  name: z.string(),
  rssi: z.number().int(),
  model: HardwareModelSchema,
})
export type ScanResult = z.infer<typeof ScanResultSchema>

export const HardwareSnapshotSchema = z.object({
  gateways: z.array(
    z
      .object({
        id: z.string(),
        label: z.string(),
        online: z.boolean(),
        lastSeenAt: z.number(),
        connectedAt: z.number().nullable(),
        adapterPowered: z.boolean().nullable(),
        scan: z
          .object({
            active: z.boolean(),
            startedAt: z.number(),
            results: z.array(ScanResultSchema),
          })
          .nullable(),
        bondedNotAdopted: z.array(
          z.object({ address: BleAddressSchema, model: HardwareModelSchema }),
        ),
      })
      .strict(),
  ),
  hardware: z.array(
    z
      .object({
        id: z.string(),
        gatewayId: z.string().nullable(),
        model: HardwareModelSchema,
        address: BleAddressSchema,
        battery: z.number().nullable(),
        lastReadingAt: z.number().nullable(),
        profiles: z.array(
          z.object({
            index: ScaleUserIndexSchema,
            binding: z.enum(['mine', 'other', 'none']),
            /** What the scale displays for the slot, when the gateway could read it. */
            initials: ScaleUserInitialsSchema.optional(),
            /** The bound account's name; absent for an unbound slot or a deleted account. */
            accountName: z.string().optional(),
          }),
        ),
      })
      .strict(),
  ),
})
export type HardwareSnapshot = z.infer<typeof HardwareSnapshotSchema>

export const PairingStageSchema = z.enum([
  'connecting',
  'pin_required',
  'pin_rejected',
  'bonded',
  'failed',
])
export type PairingStage = z.infer<typeof PairingStageSchema>

export const HardwareBoardEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('changed') }),
  z.object({ type: z.literal('scan.result'), gatewayId: z.string(), result: ScanResultSchema }),
  z.object({ type: z.literal('scan.finished'), gatewayId: z.string() }),
  z.object({
    type: z.literal('pairing'),
    pairingId: z.string(),
    stage: PairingStageSchema,
    hardwareId: z.string().nullable(),
    reason: z.string().nullable(),
  }),
  z.object({
    type: z.literal('command'),
    commandId: z.string(),
    ok: z.boolean(),
    reason: z.string().nullable(),
  }),
])
export type HardwareBoardEvent = z.infer<typeof HardwareBoardEventSchema>

export const MintCodeResponseSchema = z.object({ code: z.string(), expiresAt: z.number() })
export type MintCodeResponse = z.infer<typeof MintCodeResponseSchema>

export const ScanBodySchema = z.object({ action: z.enum(['start', 'stop']) })
export type ScanBody = z.infer<typeof ScanBodySchema>

export const PairBodySchema = z.object({ address: BleAddressSchema })
export type PairBody = z.infer<typeof PairBodySchema>

export const PairResponseSchema = z.object({ pairingId: z.string() })
export type PairResponse = z.infer<typeof PairResponseSchema>

export const PinBodySchema = z.object({ pin: PairingPinSchema })
export type PinBody = z.infer<typeof PinBodySchema>

export const AdoptBodySchema = z.object({ address: BleAddressSchema })
export type AdoptBody = z.infer<typeof AdoptBodySchema>

export const AdoptResponseSchema = z.object({ hardwareId: z.string() })
export type AdoptResponse = z.infer<typeof AdoptResponseSchema>

export const ProfileBodySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('create') }),
  z.object({
    mode: z.literal('attach'),
    index: ScaleUserIndexSchema,
    consentCode: ConsentCodeSchema,
  }),
])
export type ProfileBody = z.infer<typeof ProfileBodySchema>

export const CommandAcceptedSchema = z.object({ commandId: z.string() })
export type CommandAccepted = z.infer<typeof CommandAcceptedSchema>

export const ConsentCodeResponseSchema = z.object({ consentCode: ConsentCodeSchema })
export type ConsentCodeResponse = z.infer<typeof ConsentCodeResponseSchema>

/** The least time between two manual scale refreshes of one scale; a session takes about 10 s. */
export const SCALE_REFRESH_GAP_MS = 30_000
/** A refresh nobody answered within this long is reported as `timeout`. */
export const SCALE_REFRESH_TIMEOUT_MS = 90_000

export const ScaleRefreshAcceptedSchema = z.object({ refreshId: z.string() })
export type ScaleRefreshAccepted = z.infer<typeof ScaleRefreshAcceptedSchema>

export const ScaleRefreshStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  /** `newReadings`: readings of the requester's own profiles that the session collected. */
  z.object({ status: z.literal('finished'), newReadings: z.number().int().min(0) }),
  /** `reason`: `scale_unreachable`, `timeout`, or another gateway failure reason. */
  z.object({ status: z.literal('failed'), reason: z.string() }),
])
export type ScaleRefreshStatus = z.infer<typeof ScaleRefreshStatusSchema>

import * as errore from 'errore'

// Every gateway error carries a snake_case `reasonCode` (<= 64 chars) that is reported to the board.

export class GatewayConfigError extends errore.createTaggedError({
  name: 'GatewayConfigError',
  message: 'Gateway configuration is invalid: $reason',
}) {
  reasonCode = 'config_invalid'
}

export class StateFileError extends errore.createTaggedError({
  name: 'StateFileError',
  message: 'State file operation failed: $path',
}) {
  reasonCode = 'state_file'
}

export class RegistrationCodeMissingError extends errore.createTaggedError({
  name: 'RegistrationCodeMissingError',
  message: 'No registration code is configured',
}) {
  reasonCode = 'registration_code_missing'
}

export class RegistrationCodeInvalidError extends errore.createTaggedError({
  name: 'RegistrationCodeInvalidError',
  message: 'Registration code is invalid or expired',
}) {
  reasonCode = 'registration_code_invalid'
}

export class GatewayRevokedError extends errore.createTaggedError({
  name: 'GatewayRevokedError',
  message: 'Gateway token was rejected or revoked',
}) {
  reasonCode = 'gateway_revoked'
}

export class ServerUnreachableError extends errore.createTaggedError({
  name: 'ServerUnreachableError',
  message: 'Board server is unreachable',
}) {
  reasonCode = 'server_unreachable'
}

export class ServerResponseError extends errore.createTaggedError({
  name: 'ServerResponseError',
  message: 'Board server answered with status $status',
}) {
  reasonCode = 'server_response'
  declare status: number
}

export class TransportUnavailableError extends errore.createTaggedError({
  name: 'TransportUnavailableError',
  message: 'BLE transport is unavailable: $reason',
}) {
  reasonCode = 'transport_unavailable'
}

export class BleOperationError extends errore.createTaggedError({
  name: 'BleOperationError',
  message: 'BLE operation failed: $operation',
}) {
  reasonCode = 'ble_failed'
}

export class PairingAuthFailedError extends errore.createTaggedError({
  name: 'PairingAuthFailedError',
  message: 'Pairing PIN was rejected',
}) {
  reasonCode = 'pin_rejected'
}

export class PairingTimeoutError extends errore.createTaggedError({
  name: 'PairingTimeoutError',
  message: 'Pairing timed out',
}) {
  reasonCode = 'pairing_timeout'
}

export class PairingCancelledError extends errore.createTaggedError({
  name: 'PairingCancelledError',
  message: 'Pairing was cancelled',
}) {
  reasonCode = 'pairing_cancelled'
}

export class ScaleUnreachableError extends errore.createTaggedError({
  name: 'ScaleUnreachableError',
  message: 'Scale is unreachable',
}) {
  reasonCode = 'scale_unreachable'
}

export class BondRejectedError extends errore.createTaggedError({
  name: 'BondRejectedError',
  message: 'Hardware rejected the stored bond',
}) {
  reasonCode = 'bond_rejected'
}

export class DriverNotImplementedError extends errore.createTaggedError({
  name: 'DriverNotImplementedError',
  message: 'Driver does not implement $operation',
}) {
  reasonCode = 'driver_not_implemented'
}

export class ConsentRejectedError extends errore.createTaggedError({
  name: 'ConsentRejectedError',
  message: 'Scale rejected the consent code',
}) {
  reasonCode = 'consent_rejected'
}

export class ScaleUserSlotsFullError extends errore.createTaggedError({
  name: 'ScaleUserSlotsFullError',
  message: 'Scale has no free user slots',
}) {
  reasonCode = 'scale_user_slots_full'
}

export class DriverProtocolError extends errore.createTaggedError({
  name: 'DriverProtocolError',
  message: 'Driver protocol error: $reason',
}) {
  reasonCode = 'driver_protocol'
}

export class UnknownHardwareError extends errore.createTaggedError({
  name: 'UnknownHardwareError',
  message: 'Hardware is not known to the gateway',
}) {
  reasonCode = 'unknown_hardware'
}

export function failureReason(error: Error): string {
  const code = (error as { reasonCode?: unknown }).reasonCode
  return typeof code === 'string' && code.length > 0 ? code : 'internal_error'
}

import type { BleAddress } from '@shared/hardware/models'
import type { PairingPin } from '@shared/hardware/spike-assumptions'

import type { PairingCancelledError, PairingTimeoutError } from '../errors'

export type PairingAgent = {
  requestPasskey(
    address: BleAddress,
    signal: AbortSignal,
  ): Promise<PairingPin | PairingTimeoutError | PairingCancelledError>
}

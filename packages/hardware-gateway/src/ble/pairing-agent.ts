import type { BleAddress } from '@shared/hardware/models'
import type { PairingPin } from '@shared/hardware/spike-assumptions'
import * as errore from 'errore'

import { PairingCancelledError, PairingTimeoutError } from '../errors'

export type PairingAgent = {
  requestPasskey(
    address: BleAddress,
    signal: AbortSignal,
  ): Promise<PairingPin | PairingTimeoutError | PairingCancelledError>
}

export const PIN_WAIT_MS = 120_000

export type PinBroker = {
  agent: PairingAgent
  begin(pairingId: string, address: BleAddress): void
  supplyPin(pairingId: string, pin: PairingPin): boolean
  end(pairingId: string): void
}

type PinOutcome = PairingPin | PairingTimeoutError | PairingCancelledError

type ActivePairing = {
  address: BleAddress
  heldPin: PairingPin | null
  timedOut: boolean
  settle: ((outcome: PinOutcome) => void) | null
}

export function makePinBroker(deps: {
  onPinRequired: (pairingId: string) => void
  pinWaitMs?: number
}): PinBroker {
  const pinWaitMs = deps.pinWaitMs ?? PIN_WAIT_MS
  const pairings = new Map<string, ActivePairing>()

  const findByAddress = (address: BleAddress) => {
    for (const [pairingId, pairing] of pairings) {
      if (pairing.address === address) return { pairingId, pairing }
    }
    return null
  }

  const endPairing = (pairingId: string) => {
    const pairing = pairings.get(pairingId)
    if (!pairing) return
    pairings.delete(pairingId)
    pairing.settle?.(new PairingCancelledError())
  }

  return {
    agent: {
      async requestPasskey(address, signal) {
        const found = findByAddress(address)
        if (!found) return new PairingCancelledError()
        const { pairingId, pairing } = found
        if (signal.aborted) return new PairingCancelledError()
        if (pairing.heldPin !== null) {
          const pin = pairing.heldPin
          pairing.heldPin = null
          return pin
        }
        // A second request while one is waiting replaces the first.
        pairing.settle?.(new PairingCancelledError())
        pairing.timedOut = false

        return new Promise<PinOutcome>((resolve) => {
          const finish = (outcome: PinOutcome) => {
            clearTimeout(timer)
            signal.removeEventListener('abort', onAbort)
            if (pairing.settle === finish) pairing.settle = null
            resolve(outcome)
          }
          const onAbort = () => finish(new PairingCancelledError())
          const timer = setTimeout(() => {
            pairing.timedOut = true
            finish(new PairingTimeoutError())
          }, pinWaitMs)
          signal.addEventListener('abort', onAbort, { once: true })
          pairing.settle = finish
          const notified = errore.try({
            try: () => deps.onPinRequired(pairingId),
            catch: (e) => new PairingCancelledError({ cause: e }),
          })
          if (notified instanceof Error) finish(notified)
        })
      },
    },
    begin(pairingId, address) {
      endPairing(pairingId)
      pairings.set(pairingId, { address, heldPin: null, timedOut: false, settle: null })
    },
    supplyPin(pairingId, pin) {
      const pairing = pairings.get(pairingId)
      if (!pairing || pairing.timedOut) return false
      if (pairing.settle) pairing.settle(pin)
      else pairing.heldPin = pin
      return true
    },
    end: endPairing,
  }
}

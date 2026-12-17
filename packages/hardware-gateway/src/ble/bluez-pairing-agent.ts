// SEAM for the next plan: the real BlueZ pairing agent. Nothing here talks to dbus yet.
//
// The next plan registers a dbus `org.bluez.Agent1` as the default agent with capability
// `KeyboardDisplay`. Just Works models such as the BF 950 (IO capability NoInputNoOutput, LE Legacy,
// "Bonding, No MITM") bond without any agent call; passkey models get `RequestPasskey`, answered by
// `PairingAgent.requestPasskey`. `RequestConfirmation` / `RequestAuthorization` auto-accept only for
// an address that is being paired by the gateway.
import { TransportUnavailableError } from '../errors'
import type { PairingAgent } from './pairing-agent'

export async function registerBluezPairingAgent(
  _agent: PairingAgent,
): Promise<(() => Promise<void>) | TransportUnavailableError> {
  return new TransportUnavailableError({ reason: 'BlueZ pairing agent not implemented yet' })
}

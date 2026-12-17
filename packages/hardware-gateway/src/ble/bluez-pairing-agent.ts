// The gateway's org.bluez.Agent1, registered with capability KeyboardDisplay.
//
// It is deliberately NOT requested as the default agent: BlueZ asks the agent of the D-Bus client
// that called Device1.Pair, and the transport calls Pair on this same bus connection, so the agent
// only ever sees pairings the gateway started and never hijacks pairing for the rest of the host.
//
// Just Works models such as the BF 950 (IO capability NoInputNoOutput, LE Legacy, "Bonding, No
// MITM") bond without any agent call. A passkey model gets RequestPasskey, answered by
// PairingAgent.requestPasskey (the board's pairing.pin step). RequestConfirmation and
// RequestAuthorization are accepted because only gateway-started pairings reach this agent;
// AuthorizeService and the BR/EDR PIN-code requests are refused.
import type { BleAddress } from '@shared/hardware/models'

import { TransportUnavailableError } from '../errors'
import { BLUEZ, type DbusPort } from './dbus'
import type { PairingAgent } from './pairing-agent'

export const AGENT_PATH = '/org/myboard/hardware_gateway/agent'
const AGENT1 = 'org.bluez.Agent1'
const AGENT_MANAGER1 = 'org.bluez.AgentManager1'

const addressOf = (devicePath: unknown): BleAddress | null => {
  const match = /dev_([0-9A-Fa-f]{2}(?:_[0-9A-Fa-f]{2}){5})$/.exec(String(devicePath))
  return match ? (match[1]!.replace(/_/g, ':').toUpperCase() as BleAddress) : null
}

const rejected = (text: string) => ({ error: 'org.bluez.Error.Rejected', text })
const ok = (signature = '', body: unknown[] = []) => ({ signature, body })

export function makeBluezPairingAgentRegistrar(
  port: DbusPort,
): (agent: PairingAgent) => Promise<(() => Promise<void>) | TransportUnavailableError> {
  return async (agent) => {
    // Cancel aborts the request in flight; BlueZ runs one pairing request per agent at a time.
    let inFlight: AbortController | null = null

    const unexport = port.exportObject(AGENT_PATH, AGENT1, async (member, body) => {
      switch (member) {
        case 'RequestPasskey': {
          const address = addressOf(body[0])
          if (!address) return rejected('unknown device')
          inFlight?.abort()
          const controller = new AbortController()
          inFlight = controller
          const pin = await agent.requestPasskey(address, controller.signal)
          if (inFlight === controller) inFlight = null
          if (pin instanceof Error) {
            return { error: 'org.bluez.Error.Canceled', text: pin.message }
          }
          return ok('u', [Number.parseInt(pin, 10)])
        }
        case 'Cancel':
          inFlight?.abort()
          inFlight = null
          return ok()
        case 'RequestConfirmation':
        case 'RequestAuthorization':
        case 'DisplayPasskey':
        case 'DisplayPinCode':
        case 'Release':
          return ok()
        case 'RequestPinCode':
          return rejected('PIN codes are not supported')
        case 'AuthorizeService':
          return rejected('the gateway accepts no incoming services')
        default:
          return { error: 'org.freedesktop.DBus.Error.UnknownMethod', text: member }
      }
    })

    const registered = await port.call({
      destination: BLUEZ,
      path: '/org/bluez',
      interface: AGENT_MANAGER1,
      member: 'RegisterAgent',
      signature: 'os',
      body: [AGENT_PATH, 'KeyboardDisplay'],
    })
    if (registered instanceof Error && registered.errorName !== 'org.bluez.Error.AlreadyExists') {
      unexport()
      return new TransportUnavailableError({
        reason: `register pairing agent: ${registered.message}`,
        cause: registered,
      })
    }

    return async () => {
      inFlight?.abort()
      await port.call({
        destination: BLUEZ,
        path: '/org/bluez',
        interface: AGENT_MANAGER1,
        member: 'UnregisterAgent',
        signature: 'o',
        body: [AGENT_PATH],
      })
      unexport()
    }
  }
}

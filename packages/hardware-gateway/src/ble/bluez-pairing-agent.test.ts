import { describe, expect, it } from 'vitest'

import { PairingCancelledError, TransportUnavailableError } from '../errors'
import { makeFakeBluez } from '../testing/fake-bluez'
import { AGENT_PATH, makeBluezPairingAgentRegistrar } from './bluez-pairing-agent'
import type { PairingAgent } from './pairing-agent'

const DEVICE = '/org/bluez/hci0/dev_AA_BB_CC_DD_EE_01'
const AGENT1 = 'org.bluez.Agent1'

describe('BlueZ pairing agent', () => {
  it('registers as a KeyboardDisplay agent without becoming the default agent', async () => {
    const bus = makeFakeBluez()
    const unregister = await makeBluezPairingAgentRegistrar(bus)({
      requestPasskey: async () => '123456',
    })
    expect(unregister).toBeTypeOf('function')
    expect(bus.callsTo('RegisterAgent')[0]?.body).toEqual([AGENT_PATH, 'KeyboardDisplay'])
    expect(bus.callsTo('RequestDefaultAgent')).toHaveLength(0)

    await (unregister as () => Promise<void>)()
    expect(bus.callsTo('UnregisterAgent')[0]?.body).toEqual([AGENT_PATH])
    expect(await bus.invoke(AGENT_PATH, AGENT1, 'RequestPasskey', [DEVICE])).toMatchObject({
      error: 'org.freedesktop.DBus.Error.UnknownObject',
    })
  })

  it('answers RequestPasskey from the PairingAgent with the address', async () => {
    const bus = makeFakeBluez()
    const asked: string[] = []
    await makeBluezPairingAgentRegistrar(bus)({
      requestPasskey: async (address) => {
        asked.push(address)
        return '012345'
      },
    })
    expect(await bus.invoke(AGENT_PATH, AGENT1, 'RequestPasskey', [DEVICE])).toEqual({
      signature: 'u',
      body: [12345],
    })
    expect(asked).toEqual(['AA:BB:CC:DD:EE:01'])
  })

  it('aborts the pending passkey request on Cancel', async () => {
    const bus = makeFakeBluez()
    const agent: PairingAgent = {
      requestPasskey: (_address, signal) =>
        new Promise((resolve) =>
          signal.addEventListener('abort', () => resolve(new PairingCancelledError()), {
            once: true,
          }),
        ),
    }
    await makeBluezPairingAgentRegistrar(bus)(agent)
    const pending = bus.invoke(AGENT_PATH, AGENT1, 'RequestPasskey', [DEVICE])
    expect(await bus.invoke(AGENT_PATH, AGENT1, 'Cancel', [])).toEqual({ signature: '', body: [] })
    expect(await pending).toMatchObject({ error: 'org.bluez.Error.Canceled' })
  })

  it('accepts confirmations and refuses services and PIN codes', async () => {
    const bus = makeFakeBluez()
    await makeBluezPairingAgentRegistrar(bus)({ requestPasskey: async () => '123456' })
    expect(await bus.invoke(AGENT_PATH, AGENT1, 'RequestConfirmation', [DEVICE, 1])).toEqual({
      signature: '',
      body: [],
    })
    expect(await bus.invoke(AGENT_PATH, AGENT1, 'AuthorizeService', [DEVICE, 'x'])).toMatchObject({
      error: 'org.bluez.Error.Rejected',
    })
    expect(await bus.invoke(AGENT_PATH, AGENT1, 'RequestPinCode', [DEVICE])).toMatchObject({
      error: 'org.bluez.Error.Rejected',
    })
  })

  it('reports an unreachable BlueZ as TransportUnavailableError', async () => {
    const bus = makeFakeBluez()
    bus.unavailable = true
    const result = await makeBluezPairingAgentRegistrar(bus)({
      requestPasskey: async () => '123456',
    })
    expect(result).toBeInstanceOf(TransportUnavailableError)
  })
})

// The real DbusPort over @jellybrick/dbus-next (a maintained fork of dbus-next: pure JS, no native
// build, typed, low-level Message API). Only this file imports the library.
import { Message, MessageType, Variant, systemBus, type MessageBus } from '@jellybrick/dbus-next'
import * as errore from 'errore'

import { DbusCallError, isVariant, type DbusPort, type DbusSignal } from './dbus'

function toWire(value: unknown): unknown {
  if (isVariant(value)) return new Variant(value.signature, toWire(value.value))
  if (value instanceof Uint8Array) return Buffer.from(value)
  if (Array.isArray(value)) return value.map(toWire)
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toWire(v)]))
  }
  return value
}

function fromWire(value: unknown): unknown {
  if (value instanceof Variant) return fromWire(value.value)
  if (value instanceof Uint8Array) return value
  if (Array.isArray(value)) return value.map(fromWire)
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fromWire(v)]))
  }
  return value
}

const toCallError = (e: unknown) => {
  const err = e as { type?: unknown; text?: unknown; message?: unknown }
  return new DbusCallError({
    errorName: typeof err.type === 'string' ? err.type : 'org.freedesktop.DBus.Error.Failed',
    text: typeof err.text === 'string' ? err.text : String(err.message ?? e),
    cause: e,
  })
}

/**
 * The system bus at DBUS_SYSTEM_BUS_ADDRESS (default /run/dbus/system_bus_socket). `onClosed`
 * fires once when the connection dies; the port is unusable afterwards.
 */
export function makeSystemDbusPort(opts: { onClosed?: (reason: string) => void } = {}): DbusPort {
  let bus: MessageBus | null = null
  let closedReason: string | null = null
  const signalListeners = new Set<(signal: DbusSignal) => void>()

  const close = (reason: string) => {
    if (closedReason !== null) return
    closedReason = reason
    opts.onClosed?.(reason)
  }

  const getBus = (): MessageBus | DbusCallError => {
    if (closedReason !== null) {
      return new DbusCallError({
        errorName: 'org.freedesktop.DBus.Error.Disconnected',
        text: closedReason,
      })
    }
    if (bus) return bus
    const created = errore.try({ try: () => systemBus(), catch: toCallError })
    if (created instanceof Error) return created
    bus = created
    bus.on('error', (e: unknown) => close(e instanceof Error ? e.message : String(e)))
    bus.on('message', (msg: Message) => {
      if (msg.type !== MessageType.SIGNAL) return
      const signal: DbusSignal = {
        path: msg.path,
        interface: msg.interface,
        member: msg.member,
        body: msg.body.map(fromWire),
      }
      for (const listener of signalListeners) listener(signal)
    })
    return bus
  }

  return {
    async call(call) {
      const b = getBus()
      if (b instanceof Error) return b
      const message = new Message({
        destination: call.destination,
        path: call.path,
        interface: call.interface,
        member: call.member,
        signature: call.signature ?? '',
        body: (call.body ?? []).map(toWire),
      })
      const reply = await b.call(message).catch(toCallError)
      if (reply instanceof Error) return reply
      return (reply?.body ?? []).map(fromWire)
    },
    async addMatch(rule) {
      const b = getBus()
      if (b instanceof Error) return b
      const reply = await b
        .call(
          new Message({
            destination: 'org.freedesktop.DBus',
            path: '/org/freedesktop/DBus',
            interface: 'org.freedesktop.DBus',
            member: 'AddMatch',
            signature: 's',
            body: [rule],
          }),
        )
        .catch(toCallError)
      if (reply instanceof Error) return reply
    },
    onSignal(listener) {
      signalListeners.add(listener)
      return () => signalListeners.delete(listener)
    },
    exportObject(path, iface, handler) {
      const b = getBus()
      if (b instanceof Error) return () => undefined
      const onCall = (msg: Message) => {
        if (msg.type !== MessageType.METHOD_CALL || msg.path !== path || msg.interface !== iface)
          return false
        void handler(msg.member, msg.body.map(fromWire)).then(
          (result) => {
            if ('error' in result) b.send(Message.newError(msg, result.error, result.text))
            else b.send(Message.newMethodReturn(msg, result.signature, result.body.map(toWire)))
          },
          (e: unknown) => b.send(Message.newError(msg, 'org.bluez.Error.Failed', String(e))),
        )
        return true
      }
      b.addMethodHandler(onCall)
      return () => b.removeMethodHandler(onCall)
    },
    close() {
      close('closed')
      bus?.disconnect()
    },
  }
}

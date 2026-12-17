import * as errore from 'errore'

// The slice of D-Bus the BlueZ transport and agent need. The real adapter (dbus-next.ts) speaks to
// the system bus; tests use src/testing/fake-bluez.ts. Values are plain JS: received variants are
// unwrapped, `ay` arrives as a Uint8Array (a Node Buffer), and outgoing variants are built with
// `variant()`.

export class DbusCallError extends errore.createTaggedError({
  name: 'DbusCallError',
  message: 'D-Bus call failed: $errorName $text',
}) {
  reasonCode = 'dbus_call'
  declare errorName: string
  declare text: string
}

export type DbusVariant = {
  readonly __variant: true
  readonly signature: string
  readonly value: unknown
}
export const variant = (signature: string, value: unknown): DbusVariant => ({
  __variant: true,
  signature,
  value,
})
export const isVariant = (value: unknown): value is DbusVariant =>
  typeof value === 'object' &&
  value !== null &&
  (value as { __variant?: unknown }).__variant === true

export type DbusCall = {
  destination: string
  path: string
  interface: string
  member: string
  signature?: string
  body?: unknown[]
}

export type DbusSignal = { path: string; interface: string; member: string; body: unknown[] }

/** An incoming method call on an exported object. Resolve with the reply body, or an error name. */
export type DbusMethodHandler = (
  member: string,
  body: unknown[],
) => Promise<{ signature: string; body: unknown[] } | { error: string; text: string }>

export type DbusPort = {
  call(call: DbusCall): Promise<unknown[] | DbusCallError>
  /** Adds a match rule (`type='signal',...`) so the bus routes those signals here. */
  addMatch(rule: string): Promise<void | DbusCallError>
  onSignal(listener: (signal: DbusSignal) => void): () => void
  /** Serves `iface` at `path` until the returned function is called. */
  exportObject(path: string, iface: string, handler: DbusMethodHandler): () => void
  close(): void
}

export type ManagedObjects = Record<string, Record<string, Record<string, unknown>>>

export const BLUEZ = 'org.bluez'
export const PROPERTIES = 'org.freedesktop.DBus.Properties'
export const OBJECT_MANAGER = 'org.freedesktop.DBus.ObjectManager'

export async function getManagedObjects(port: DbusPort): Promise<ManagedObjects | DbusCallError> {
  const reply = await port.call({
    destination: BLUEZ,
    path: '/',
    interface: OBJECT_MANAGER,
    member: 'GetManagedObjects',
  })
  if (reply instanceof Error) return reply
  return (reply[0] ?? {}) as ManagedObjects
}

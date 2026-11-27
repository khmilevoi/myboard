import type { GatewayConfig } from '../config'
import { RegistrationCodeMissingError } from '../errors'
import type { Logger } from '../log'
import type { StoredToken, makeTokenStore } from '../state/token-store'
import type { ServerClient } from './server-client'

export type TokenStore = ReturnType<typeof makeTokenStore>

export async function ensureRegistered(deps: {
  config: GatewayConfig
  store: TokenStore
  client: ServerClient
  log: Logger
}) {
  const { config, store, client, log } = deps

  const stored = await store.load()
  if (stored instanceof Error) return stored
  if (stored !== null && stored.serverUrl === config.serverUrl) {
    if (config.registrationCode !== null) log.info('registration code ignored: token present')
    return stored
  }

  if (config.registrationCode === null) return new RegistrationCodeMissingError()

  const registered = await client.register({ code: config.registrationCode, label: config.label })
  if (registered instanceof Error) return registered

  const token: StoredToken = {
    serverUrl: config.serverUrl,
    gatewayId: registered.gatewayId,
    token: registered.token,
  }
  const saved = await store.save(token)
  if (saved instanceof Error) return saved
  log.info('gateway registered', { gatewayId: token.gatewayId })
  return token
}

export async function forgetRevokedToken(store: TokenStore, log: Logger) {
  const cleared = await store.clear()
  if (cleared instanceof Error) return cleared
  log.warn('gateway token revoked')
}

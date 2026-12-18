import { loginWithAddCode } from '../auth/add-code'
import { loginWithInvite } from '../auth/invite'
import { signInWithCredential } from '../auth/sign-in'
import { NotSignedInError } from '../errors'
import { writeData } from '../output'
import type { CommandHandler } from '../run'

const DEFAULT_ACCOUNT_NAME = 'agent'

/**
 * `myboard login`: `--code` adds this CLI as a device of the owner's account (approved on the
 * phone), `--invite` registers a new account on an invite, and no flag signs in again with the
 * saved passkey.
 */
export const loginCommand: CommandHandler<'login'> = async (command, context) => {
  const { io, target, store, http } = context
  const credentialId = await (async () => {
    const { mode } = command
    if (mode.kind === 'code') {
      const result = await loginWithAddCode({
        http,
        store,
        target,
        code: mode.code,
        hostname: io.hostname,
        now: io.now,
        sleep: io.sleep,
        // stderr: stdout carries only the command's JSON result.
        onPending: (label) => io.stderr(`Open Устройства on your phone and approve “${label}”.\n`),
        warn: (text) => io.stderr(`${text}\n`),
        persist: context.persist,
      })
      if (result instanceof Error) return result
      return result.credentialId
    }

    if (mode.kind === 'invite') {
      const result = await loginWithInvite({
        http,
        store,
        target,
        inviteUrl: mode.url,
        accountName: mode.accountName ?? DEFAULT_ACCOUNT_NAME,
        now: io.now,
        persist: context.persist,
      })
      if (result instanceof Error) return result
      return result.credentialId
    }

    const credential = await store.readCredential()
    if (credential instanceof Error) return credential
    if (credential === null) {
      return new NotSignedInError({
        message: `No saved passkey for ${target.name}: run \`myboard login --code <ADD-CODE>\``,
      })
    }
    const signedIn = await signInWithCredential({ http, credential, origin: target.origin })
    if (signedIn instanceof Error) return signedIn
    return credential.credentialId
  })()
  if (credentialId instanceof Error) return credentialId

  writeData(io, { board: target.name, url: target.url, credentialId })
}

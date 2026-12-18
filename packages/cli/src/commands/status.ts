import { NotSignedInError } from '../errors'
import { writeData } from '../output'
import type { CommandHandler } from '../run'

const ACCOUNT_PATH = '/api/auth/account'

function readAccount(body: unknown) {
  if (typeof body !== 'object' || body === null) return null
  const { id, name } = body as Record<string, unknown>
  if (typeof id !== 'string' || typeof name !== 'string') return null
  return { id, name }
}

/**
 * `myboard status`: which board, whether the session works (signing in again with the saved
 * passkey when it expired) and whether a passkey is saved. Signed out still prints the status
 * object on stdout, then answers `NotSignedInError` so the exit code is 3.
 */
export const statusCommand: CommandHandler<'status'> = async (_command, context) => {
  const res = await context.api.request('GET', ACCOUNT_PATH)
  if (res instanceof Error && !(res instanceof NotSignedInError)) return res

  const credential = await context.store.readCredential()
  if (credential instanceof Error) return credential

  const base = { board: context.target.name, url: context.target.url }
  if (res instanceof NotSignedInError) {
    writeData(context.io, {
      ...base,
      signedIn: false,
      account: null,
      credential: credential !== null,
    })
    return res
  }

  writeData(context.io, {
    ...base,
    signedIn: true,
    account: readAccount(res.body),
    credential: credential !== null,
  })
}

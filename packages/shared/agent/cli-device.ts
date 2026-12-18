/**
 * How the `myboard` CLI names itself to the board. The CLI sends `MyBoardCLI/<version> (<host>)` as
 * its User-Agent; the server turns that into the device label the owner approves in «Устройства»,
 * and the CLI prints the same label while it waits, so both sides use this one rule.
 */
export const CLI_USER_AGENT_PRODUCT = 'MyBoardCLI'

const CLI_USER_AGENT_RE = /^MyBoardCLI\/\S+ \(([^)]*)\)/
const UNSAFE_HOST_CHARS = /[^\p{L}\p{N}._-]/gu
const MAX_HOST_LENGTH = 32

export function cliUserAgent(version: string, hostname: string) {
  return `${CLI_USER_AGENT_PRODUCT}/${version} (${hostname})`
}

/** `CLI · <host>`, the host reduced to letters, digits, `.`, `_`, `-` and cut to 32 characters. */
export function cliDeviceLabel(hostname: string) {
  const host = hostname.replace(UNSAFE_HOST_CHARS, '').slice(0, MAX_HOST_LENGTH)
  return host === '' ? 'CLI' : `CLI · ${host}`
}

/** The device label for a CLI User-Agent, or `null` when the User-Agent is not the CLI's. */
export function cliDeviceLabelFromUa(ua: string) {
  const match = CLI_USER_AGENT_RE.exec(ua)
  if (match === null) return null
  return cliDeviceLabel(match[1] ?? '')
}

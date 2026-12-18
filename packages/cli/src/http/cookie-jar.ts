/**
 * The session cookies of one board. One jar per board origin, so the cookie attributes (`Path`,
 * `Secure`, `HttpOnly`, the `__Host-` prefix) carry no information and are ignored: only
 * `name=value` is kept, and a cookie is dropped on `Max-Age<=0` or a past `Expires`.
 */
export class CookieJar {
  readonly #cookies = new Map<string, string>()
  #changed = false

  constructor(entries: Record<string, string> = {}) {
    for (const [name, value] of Object.entries(entries)) this.#cookies.set(name, value)
  }

  get changed() {
    return this.#changed
  }

  header(): string | null {
    if (this.#cookies.size === 0) return null
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ')
  }

  absorb(setCookieHeaders: readonly string[]) {
    for (const raw of setCookieHeaders) {
      const [pair = '', ...attributes] = raw.split(';')
      const eq = pair.indexOf('=')
      if (eq <= 0) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      if (name === '') continue

      if (isExpired(attributes)) {
        if (this.#cookies.delete(name)) this.#changed = true
        continue
      }
      if (this.#cookies.get(name) === value) continue
      this.#cookies.set(name, value)
      this.#changed = true
    }
  }

  toJSON(): Record<string, string> {
    return Object.fromEntries(this.#cookies)
  }
}

function isExpired(attributes: readonly string[]) {
  for (const attribute of attributes) {
    const eq = attribute.indexOf('=')
    if (eq < 0) continue
    const key = attribute.slice(0, eq).trim().toLowerCase()
    const value = attribute.slice(eq + 1).trim()
    if (key === 'max-age') {
      const seconds = Number(value)
      if (Number.isFinite(seconds) && seconds <= 0) return true
    } else if (key === 'expires') {
      const at = Date.parse(value)
      if (!Number.isNaN(at) && at < Date.now()) return true
    }
  }
  return false
}

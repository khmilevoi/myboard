export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export type Backoff = { next(): number; reset(): void }

export function makeBackoff(
  opts: {
    initialMs?: number
    maxMs?: number
    factor?: number
    jitter?: number
    random?: () => number
  } = {},
): Backoff {
  const { initialMs = 1000, maxMs = 60_000, factor = 2, jitter = 0.2, random = Math.random } = opts
  let attempt = 0
  return {
    next() {
      const base = Math.min(maxMs, initialMs * factor ** attempt)
      attempt += 1
      return Math.round(base * (1 + jitter * (2 * random() - 1)))
    },
    reset() {
      attempt = 0
    },
  }
}

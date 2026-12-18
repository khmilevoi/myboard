/** Proxy config so a widget dev server (own port) reaches the storage API same-origin. */
type GlobalWithProcess = typeof globalThis & {
  process?: {
    env?: Record<string, string | undefined>
  }
}

export function apiProxy(
  target = (globalThis as GlobalWithProcess).process?.env?.VITE_API_PROXY ??
    'http://localhost:8787',
) {
  return {
    // Vite only proxies an upgrade when `ws` is set, and the generic /api entry
    // must stay non-ws so SSE and plain requests are untouched.
    '/api/browser/recovery/socket': {
      target,
      changeOrigin: true,
      ws: true,
    },
    '/api': {
      target,
      changeOrigin: true,
    },
    // A widget app's manifest (prototype): nginx proxies it to the server in production.
    '^/w/[a-z0-9-]+/[A-Za-z0-9_-]+/manifest\\.webmanifest$': {
      target,
      changeOrigin: true,
    },
    // File bytes (`/files/<blobId>`): nginx serves them in production; in dev, preview and the
    // host-run e2e the server's Node fallback does, behind the same session check.
    '^/files/': {
      target,
      changeOrigin: true,
    },
  }
}

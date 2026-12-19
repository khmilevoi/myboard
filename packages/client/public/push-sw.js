/*
 * Web Push handlers for the board's service worker. The generated /sw.js pulls this file in with
 * workbox `importScripts`, so it is plain script: no imports, no build step.
 *
 * The payload is a `PushNotification` (packages/shared/push/contract.ts, whose header comment is
 * the authority on the click behaviour implemented here):
 * - a click on the body focuses a window of the app `url` belongs to (the board, or a widget app),
 *   or opens `url`;
 * - a click on an action button posts the action to the widget or module that sent it, as the
 *   device's own session, and closes the notification; when that request fails, `url` is opened
 *   so the owner can act in the app instead.
 */
'use strict'

var PUSH_ACTION_INSTANCE_ID = 'push'
var PUSH_MODULE_TARGET_PREFIX = 'module:'
var CSRF_HEADER = 'x-requested-with'
var CSRF_HEADER_VALUE = 'MyBoard'
var FALLBACK_ICON = '/pwa-icon-192.png'
// Mirrors BOARD_PATH (packages/shared/app-paths.ts): this file has no build step to import it.
var BOARD_PATH = '/board/'
var WIDGET_APP_SCOPE = /^\/w\/[^/]+\/[^/]+\//

var iconPromise = null

/** The environment's own 192px icon, read from the web app manifest once per worker life. */
function notificationIcon() {
  if (iconPromise === null) {
    var url = '/manifest.webmanifest'
    iconPromise = caches
      .match(url, { ignoreSearch: true })
      .then(function (cached) {
        return cached || fetch(url, { credentials: 'same-origin' })
      })
      .then(function (response) {
        if (!response || !response.ok) throw new Error('manifest unavailable')
        return response.json()
      })
      .then(function (manifest) {
        var icons = (manifest && manifest.icons) || []
        var best = null
        for (var i = 0; i < icons.length; i += 1) {
          var icon = icons[i]
          if (!icon || typeof icon.src !== 'string') continue
          if (icon.purpose && icon.purpose !== 'any') continue
          if (icon.sizes === '192x192') return icon.src
          if (best === null && icon.type === 'image/png') best = icon.src
        }
        return best || FALLBACK_ICON
      })
      .catch(function () {
        iconPromise = null
        return FALLBACK_ICON
      })
  }
  return iconPromise
}

function isString(value, max) {
  return typeof value === 'string' && value.length <= max
}

/**
 * `/` belongs to no installed app (the board moved to `/board/`), so Android would open it in the
 * browser. Notifications sent before the move, and any sender still naming `/`, go to the board.
 */
function inAppScope(url) {
  if (url === '/' || url.charAt(1) === '?' || url.charAt(1) === '#') {
    return BOARD_PATH + url.slice(1)
  }
  return url
}

/** The scope of the installed app a same-origin path belongs to: a widget app's, or the board's. */
function appScopeOf(pathname) {
  var widget = WIDGET_APP_SCOPE.exec(pathname)
  return widget ? widget[0] : BOARD_PATH
}

/** Minimal shape check: the server validated the payload; this only keeps a bad one harmless. */
function readNotification(data) {
  var raw = null
  try {
    raw = data ? data.json() : null
  } catch {
    raw = null
  }
  if (!raw || typeof raw !== 'object' || !isString(raw.title, 200) || raw.title === '') return null

  var url = isString(raw.url, 512) && raw.url.charAt(0) === '/' && raw.url.charAt(1) !== '/'
  var actions = Array.isArray(raw.actions)
    ? raw.actions
        .filter(function (action) {
          return action && isString(action.id, 32) && isString(action.title, 40)
        })
        .slice(0, 2)
        .map(function (action) {
          return { action: action.id, title: action.title }
        })
    : []
  var onAction = raw.onAction
  var validTarget =
    onAction &&
    typeof onAction === 'object' &&
    isString(onAction.typeId, 80) &&
    /^(?:module:)?[a-z0-9][a-z0-9-]{0,63}$/.test(onAction.typeId) &&
    isString(onAction.event, 64) &&
    /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(onAction.event) &&
    onAction.payload &&
    typeof onAction.payload === 'object'

  return {
    title: raw.title,
    body: isString(raw.body, 400) ? raw.body : '',
    tag: isString(raw.tag, 128) && raw.tag !== '' ? raw.tag : 'myboard',
    renotify: raw.renotify === true,
    requireInteraction: raw.requireInteraction === true,
    url: url ? inAppScope(raw.url) : BOARD_PATH,
    actions: actions,
    onAction: validTarget ? onAction : null,
  }
}

/**
 * Temporary (2026-12-19): reports this push's path to the server log (PushDiagnosticSchema in
 * packages/shared/push/contract.ts). Best effort, never throws, never delays the notification.
 */
function report(event, detail) {
  var headers = { 'content-type': 'application/json' }
  headers[CSRF_HEADER] = CSRF_HEADER_VALUE
  var permission =
    typeof Notification !== 'undefined' && Notification ? String(Notification.permission) : null
  var body = Object.assign(
    { scope: self.registration && self.registration.scope ? self.registration.scope : null },
    { permission: permission },
    detail || {},
  )
  return fetch('/api/push/diagnostics', {
    method: 'POST',
    credentials: 'same-origin',
    headers: headers,
    body: JSON.stringify({ source: 'worker', event: event, detail: body }),
  }).catch(function () {
    return undefined
  })
}

self.addEventListener('push', function (event) {
  var notification = readNotification(event.data)
  if (notification === null) {
    event.waitUntil(report('invalid-payload', { hasData: Boolean(event.data) }))
    return
  }
  event.waitUntil(
    Promise.all([
      report('received', { tag: notification.tag }),
      notificationIcon()
        .then(function (icon) {
          return self.registration.showNotification(notification.title, {
            body: notification.body,
            tag: notification.tag,
            renotify: notification.renotify,
            requireInteraction: notification.requireInteraction,
            actions: notification.actions,
            data: notification,
            icon: icon,
          })
        })
        .then(
          function () {
            return report('shown', { tag: notification.tag })
          },
          function (error) {
            return report('show-failed', {
              tag: notification.tag,
              error:
                String((error && error.name) || '') +
                ': ' +
                String((error && error.message) || error),
            })
          },
        ),
    ]),
  )
})

/**
 * Focuses a window of the app `url` belongs to (navigating it to `url`), or opens a new one. Only
 * a window inside that app's scope will do: a widget app's window navigated to the board would
 * show the board out of scope, under the browser toolbar, in the wrong app.
 */
function openInApp(url) {
  var target = new URL(url, self.location.origin)
  var scope = appScopeOf(target.pathname)
  var href = target.href
  return self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(function (windows) {
      for (var i = 0; i < windows.length; i += 1) {
        var client = windows[i]
        var at = new URL(client.url)
        if (at.origin !== self.location.origin || !('focus' in client)) continue
        if (at.pathname.indexOf(scope) !== 0) continue
        return client.focus().then(function (focused) {
          if (focused && focused.url !== href && 'navigate' in focused) {
            return focused.navigate(href).catch(function () {
              return focused
            })
          }
          return focused
        })
      }
      return self.clients.openWindow(href)
    })
}

/** The dispatch route and body for an action click: a module action or a widget event. */
function actionRequest(onAction, actionId) {
  var payload = Object.assign({}, onAction.payload, { action: actionId })
  var enc = encodeURIComponent
  if (onAction.typeId.indexOf(PUSH_MODULE_TARGET_PREFIX) === 0) {
    var moduleId = onAction.typeId.slice(PUSH_MODULE_TARGET_PREFIX.length)
    return {
      url: '/api/modules/' + enc(moduleId) + '/actions/' + enc(onAction.event),
      body: { payload: payload },
    }
  }
  return {
    url: '/api/widgets/' + enc(onAction.typeId) + '/' + enc(onAction.event),
    body: { instanceId: PUSH_ACTION_INSTANCE_ID, payload: payload },
  }
}

function runAction(notification, actionId) {
  var request = actionRequest(notification.onAction, actionId)
  var headers = { 'content-type': 'application/json' }
  headers[CSRF_HEADER] = CSRF_HEADER_VALUE
  return fetch(request.url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: headers,
    body: JSON.stringify(request.body),
  }).then(
    function (response) {
      return response.ok
    },
    function () {
      return false
    },
  )
}

self.addEventListener('notificationclick', function (event) {
  var shown = event.notification
  var notification = shown.data || {}
  var url = typeof notification.url === 'string' ? notification.url : BOARD_PATH
  var actionId = event.action
  var known =
    actionId &&
    notification.onAction &&
    (notification.actions || []).some(function (action) {
      return action.action === actionId
    })

  if (!known) {
    shown.close()
    event.waitUntil(openInApp(url))
    return
  }

  event.waitUntil(
    runAction(notification, actionId).then(function (ok) {
      if (ok) {
        shown.close()
        return undefined
      }
      return openInApp(url)
    }),
  )
})

function urlBase64ToBytes(value) {
  var base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  var padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  var binary = atob(padded)
  var bytes = new Uint8Array(binary.length)
  for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Best effort: the push service rotated the subscription, so register the new one. */
function resubscribe(event) {
  var headers = { 'content-type': 'application/json' }
  headers[CSRF_HEADER] = CSRF_HEADER_VALUE
  var current = event.newSubscription
    ? Promise.resolve(event.newSubscription)
    : fetch('/api/push/config', { credentials: 'same-origin' })
        .then(function (response) {
          return response.ok ? response.json() : null
        })
        .then(function (config) {
          if (!config || typeof config.publicKey !== 'string') return null
          return self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToBytes(config.publicKey),
          })
        })
  return current
    .then(function (subscription) {
      if (!subscription) return undefined
      return fetch('/api/push/subscriptions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers,
        body: JSON.stringify(subscription.toJSON()),
      })
    })
    .catch(function () {
      return undefined
    })
}

self.addEventListener('pushsubscriptionchange', function (event) {
  event.waitUntil(resubscribe(event))
})

import {
  BrowserAutomationDeadlineError,
  BrowserAutomationProtocolError,
  BrowserAutomationUnavailableError,
  BrowserTaskRejectedError,
  type BrowserGatewayError,
} from '@shared/widgets/browser-errors'
import { defineWidgetServer } from '@shared/widgets/contracts'
import { PublicWidgetError } from '@shared/widgets/public-error'

import {
  PASSPORT_ID_CARD_LAST_RESULT_V2_KEY,
  PASSPORT_INTERNATIONAL_PASSPORT_LAST_RESULT_V2_KEY,
  PASSPORT_LEGACY_LAST_RESULT_KEY,
  legacyStoredResultSchema,
  passportCheckPayloadSchema,
  passportCheckerBrowserSchemas,
  passportCheckerBrowserTasks,
  passportLastResultsSchema,
  storedDocumentResultSchema,
} from './types'

// docker-compose.yml maps the noVNC container port to a per-stack host port
// via NOVNC_HOST_PORT (default 6080). The recovery error meta carries the
// real value so the client's SSH-tunnel hint never hardcodes 6080 — a
// hardcoded value would tunnel an operator on dev/branch straight into
// production's browser session whenever the stacks disagree. 6080 here is
// only a fallback for a browser-automation build that hasn't started
// sending `novncPort` yet, matching NOVNC_HOST_PORT's own default.
const DEFAULT_NOVNC_PORT = 6080

export function mapRejectedTask(error: BrowserTaskRejectedError): PublicWidgetError {
  if (error.code === 'browser_session_required') {
    const sshTarget = error.meta?.sshTarget
    const novncPort = error.meta?.novncPort
    return new PublicWidgetError({
      status: 409,
      code: 'browser_session_required',
      publicMessage: error.publicMessage,
      // sshTarget mirrors the upstream meta exactly (present only when it's a
      // string); novncPort always travels, falling back to the stack default
      // so the client can build the SSH tunnel hint even when the upstream
      // meta is missing or malformed.
      meta: {
        ...(typeof sshTarget === 'string' ? { sshTarget } : {}),
        novncPort:
          typeof novncPort === 'number' && Number.isInteger(novncPort) && novncPort > 0
            ? novncPort
            : DEFAULT_NOVNC_PORT,
      },
      cause: error,
    })
  }
  if (error.code === 'browser_configuration') {
    return new PublicWidgetError({
      status: 500,
      code: 'browser_configuration',
      publicMessage: error.publicMessage,
      cause: error,
    })
  }
  return new PublicWidgetError({
    status: 502,
    // errore's tagged-error factory types every $variable in the message
    // template (including $code) as `string | number`, even though
    // BrowserTaskRejectedErrorOptions.code is always a string at
    // construction time; normalize back to `string` for PublicWidgetError.
    code: String(error.code),
    publicMessage: error.publicMessage,
    cause: error,
  })
}

function isBrowserGatewayError(value: unknown): value is BrowserGatewayError {
  return (
    value instanceof BrowserTaskRejectedError ||
    value instanceof BrowserAutomationUnavailableError ||
    value instanceof BrowserAutomationDeadlineError ||
    value instanceof BrowserAutomationProtocolError
  )
}

function mapBrowserError(error: BrowserGatewayError): PublicWidgetError {
  if (error instanceof BrowserTaskRejectedError) return mapRejectedTask(error)
  if (error instanceof BrowserAutomationUnavailableError) {
    return new PublicWidgetError({
      status: 503,
      code: 'browser_unavailable',
      publicMessage: 'Browser automation is unavailable',
      cause: error,
    })
  }
  if (error instanceof BrowserAutomationDeadlineError) {
    return new PublicWidgetError({
      status: 504,
      code: 'automation_timeout',
      publicMessage: 'The passport check timed out',
      cause: error,
    })
  }
  return new PublicWidgetError({
    status: 502,
    code: 'automation_protocol',
    publicMessage: 'Browser automation returned an unexpected response',
    cause: error,
  })
}

const BROWSER_FAILURES =
  'Runs browser automation against the passport status service, so it is slow (tens of seconds) and can ' +
  'fail with `browser_session_required` (409, an operator must clear a captcha over noVNC), ' +
  '`browser_unavailable` (503), `automation_timeout` (504), `automation_protocol` (502) or ' +
  '`browser_configuration` (500).'

// The agent metadata lives here, not in `passportCheckerBrowserSchemas`: that object also
// defines the browser tasks, which carry no agent-facing description.
const passportCheckerServerSchemas = {
  check: {
    ...passportCheckerBrowserSchemas.check,
    kind: 'command',
    description:
      'Legacy check of the ID-card application status only; prefer `checkV2`. Takes an empty ' +
      'payload and returns the raw service response (`status`, `send_status_msg`, …). ' +
      BROWSER_FAILURES,
  },
  checkV2: {
    ...passportCheckerBrowserSchemas.checkV2,
    kind: 'command',
    description:
      'Checks the status of both document applications and returns `{ idCard, ' +
      'internationalPassport }`, each `{ kind: "success", status, send_status_msg }` or ' +
      '`{ kind: "error", code }`. Takes an empty payload. Does NOT update the result stored on the ' +
      "board's passport-checker card. " +
      BROWSER_FAILURES,
  },
  lastResults: {
    payload: passportCheckPayloadSchema,
    result: passportLastResultsSchema,
    kind: 'query',
    description:
      "Reads the last results stored on the board's passport-checker card, without running a " +
      'check: `{ idCard, internationalPassport }`, each `{ status, message, checkedAt }` ' +
      '(`checkedAt` epoch ms) or null when that document was never checked from the card. ' +
      'Checks run with `checkV2` are not stored, so they never show up here.',
  },
} as const

export function makePassportCheckerServer() {
  return defineWidgetServer({
    schemas: passportCheckerServerSchemas,
    handlers: {
      async check(_payload, context) {
        const result = await context.api.browser.invoke(passportCheckerBrowserTasks.check, {})
        if (isBrowserGatewayError(result)) return mapBrowserError(result)
        return result
      },
      async checkV2(_payload, context) {
        const result = await context.api.browser.invoke(passportCheckerBrowserTasks.checkV2, {})
        if (isBrowserGatewayError(result)) return mapBrowserError(result)
        return result
      },
      // Mirrors the card: the ID card falls back to the legacy ID-only key while no V2 result exists.
      async lastResults(_payload, context) {
        const storage = context.api.storage.shared
        const [idCard, internationalPassport, legacy] = await Promise.all([
          storage.get(PASSPORT_ID_CARD_LAST_RESULT_V2_KEY, storedDocumentResultSchema),
          storage.get(
            PASSPORT_INTERNATIONAL_PASSPORT_LAST_RESULT_V2_KEY,
            storedDocumentResultSchema,
          ),
          storage.get(PASSPORT_LEGACY_LAST_RESULT_KEY, legacyStoredResultSchema),
        ])
        if (idCard instanceof Error) return idCard
        if (internationalPassport instanceof Error) return internationalPassport
        if (legacy instanceof Error) return legacy
        return { idCard: idCard ?? legacy, internationalPassport }
      },
    },
  })
}

export default makePassportCheckerServer()

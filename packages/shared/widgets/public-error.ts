export type PublicWidgetErrorOptions = {
  code: string
  publicMessage: string
  status?: number
  meta?: Record<string, unknown>
  cause?: unknown
}

/**
 * A handler-returned error that crosses widget dispatch verbatim: dispatch
 * returns it unwrapped and the HTTP envelope carries its code/message/meta to
 * the client. Anything else a handler returns or throws still collapses to the
 * internal_error envelope. `meta` must only ever contain already-public values.
 */
export class PublicWidgetError extends Error {
  readonly status: number
  readonly code: string
  readonly publicMessage: string
  readonly meta: Record<string, unknown> | undefined

  constructor({ code, publicMessage, status = 400, meta, cause }: PublicWidgetErrorOptions) {
    super(`Public widget error: ${code}`, cause === undefined ? undefined : { cause })
    this.name = 'PublicWidgetError'
    this.status = status
    this.code = code
    this.publicMessage = publicMessage
    this.meta = meta
  }
}

export type PublicErrorSpec = {
  /** The class name, as `Error.name` shows it in logs. */
  name: string
  code: string
  status: number
  publicMessage: string
}

/**
 * The base of a named public error with a fixed code, status and message. `Meta` is the only
 * per-instance part (omit it for an error without one) and must only hold already-public values:
 *
 * ```ts
 * class UnknownCatError extends definePublicError<{ catId: string }>({
 *   name: 'UnknownCatError',
 *   code: 'unknown_cat',
 *   status: 404,
 *   publicMessage: 'Unknown cat',
 * }) {}
 *
 * return new UnknownCatError({ catId })
 * ```
 */
export function definePublicError<Meta extends Record<string, unknown> | void = void>(
  spec: PublicErrorSpec,
) {
  return class extends PublicWidgetError {
    constructor(meta: Meta, options: { cause?: unknown } = {}) {
      super({
        code: spec.code,
        status: spec.status,
        publicMessage: spec.publicMessage,
        meta: (meta ?? undefined) as Record<string, unknown> | undefined,
        cause: options.cause,
      })
      this.name = spec.name
    }
  }
}

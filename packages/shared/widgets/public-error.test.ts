import { describe, expect, it } from 'vitest'

import { PublicWidgetError, definePublicError } from './public-error'

class UnknownThingError extends definePublicError<{ thingId: string }>({
  name: 'UnknownThingError',
  code: 'unknown_thing',
  status: 404,
  publicMessage: 'Unknown thing',
}) {}

class ClosedError extends definePublicError({
  name: 'ClosedError',
  code: 'closed',
  status: 409,
  publicMessage: 'It is closed',
}) {}

describe('definePublicError', () => {
  it('builds a named PublicWidgetError with the fixed code, status, message and the meta', () => {
    const error = new UnknownThingError({ thingId: 't1' })
    expect(error).toBeInstanceOf(PublicWidgetError)
    expect(error).toBeInstanceOf(UnknownThingError)
    expect(error.name).toBe('UnknownThingError')
    expect(error.code).toBe('unknown_thing')
    expect(error.status).toBe(404)
    expect(error.publicMessage).toBe('Unknown thing')
    expect(error.meta).toEqual({ thingId: 't1' })
    expect(error.cause).toBeUndefined()
  })

  it('leaves meta undefined for an error without one and keeps a cause', () => {
    const cause = new Error('boom')
    const error = new ClosedError(undefined, { cause })
    expect(new ClosedError().meta).toBeUndefined()
    expect(error.cause).toBe(cause)
    expect(error).not.toBeInstanceOf(UnknownThingError)
  })
})

import { HttpTransportError } from '@shared/http/client'
import { describe, expect, it } from 'vitest'

import { ApiError, TransportError } from '../errors'
import { toApiError, toTransportError } from './normalize-error'

describe('toApiError', () => {
  it('keeps the code and message of an { error: { code, message } } answer', () => {
    const error = toApiError(422, { error: { code: 'litter_closed', message: 'Litter is closed' } })
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 422, code: 'litter_closed', message: 'Litter is closed' })
  })

  it('uses the code of an auth route answer as its message too', () => {
    expect(toApiError(403, { code: 'device_disabled' })).toMatchObject({
      status: 403,
      code: 'device_disabled',
      message: 'device_disabled',
    })
  })

  it('turns a formatZodError body into validation_failed with path: message lines', () => {
    const error = toApiError(422, {
      errors: [
        { path: ['catId'], message: 'Required' },
        { path: ['items', 0, 'grams'], message: 'Expected number' },
        { path: [], message: 'Unrecognized key' },
      ],
    })
    expect(error).toMatchObject({
      status: 422,
      code: 'validation_failed',
      message: 'catId: Required; items.0.grams: Expected number; (root): Unrecognized key',
    })
  })

  it('falls back to http_<status> for anything else', () => {
    expect(toApiError(502, null)).toMatchObject({ code: 'http_502', message: 'HTTP 502' })
    expect(toApiError(500, { nope: true })).toMatchObject({ code: 'http_500', message: 'HTTP 500' })
    expect(toApiError(404, 'Not found')).toMatchObject({ code: 'http_404', message: 'HTTP 404' })
  })
})

describe('toTransportError', () => {
  it('keeps a CLI TransportError and wraps the shared client one', () => {
    const own = new TransportError({ message: 'Cannot reach x' })
    expect(toTransportError(own)).toBe(own)

    const shared = new HttpTransportError({ reason: 'offline' })
    const mapped = toTransportError(shared)
    expect(mapped).toBeInstanceOf(TransportError)
    expect(mapped.code).toBe('network')
    expect(mapped.cause).toBe(shared)
  })
})

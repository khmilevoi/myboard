import { describe, expect, it } from 'vitest'

import { failureReason, ServerResponseError } from './errors'

describe('failureReason', () => {
  it('returns reasonCode, else internal_error', () => {
    const err = new ServerResponseError({ status: 503 })
    const status: number = err.status
    expect(status).toBe(503)
    expect(failureReason(err)).toBe('server_response')
    expect(failureReason(new Error('x'))).toBe('internal_error')
  })
})

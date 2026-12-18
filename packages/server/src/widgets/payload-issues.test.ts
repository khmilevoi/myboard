import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { withPayloadIssues } from './payload-issues'

function issuesOf(schema: z.ZodType, value: unknown): z.ZodError {
  const parsed = schema.safeParse(value)
  if (parsed.success) throw new Error('expected a failing parse')
  return parsed.error
}

describe('withPayloadIssues', () => {
  it('names each invalid field by its path', () => {
    const error = issuesOf(z.object({ litterId: z.string(), date: z.iso.date() }), {
      litterId: 1,
      date: 'bad',
    })
    const message = withPayloadIssues('Module action payload is invalid', error)
    expect(message).toMatch(/^Module action payload is invalid: litterId: .+; date: .+$/)
  })

  it('reports a root-level issue without a path', () => {
    const error = issuesOf(z.object({}), 'not an object')
    expect(withPayloadIssues('Invalid', error)).toBe(`Invalid: ${error.issues[0]?.message}`)
  })

  it('caps the list at five issues', () => {
    const shape = Object.fromEntries(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((key) => [key, z.string()]),
    )
    const message = withPayloadIssues('Invalid', issuesOf(z.object(shape), {}))
    expect(message).toContain('e: ')
    expect(message).not.toContain('f: ')
    expect(message.endsWith('(+2 more)')).toBe(true)
  })
})

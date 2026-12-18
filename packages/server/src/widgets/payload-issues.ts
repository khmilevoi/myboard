import type { z } from 'zod'

const MAX_ISSUES = 5

/**
 * Appends the invalid fields to a payload error's public message, so an API client (the agent CLI
 * in particular) can fix its payload without guessing. Zod issue messages describe the expected
 * shape and do not echo the submitted value.
 */
export function withPayloadIssues(publicMessage: string, error: z.ZodError): string {
  const issues = error.issues.slice(0, MAX_ISSUES).map((issue) => {
    const path = issue.path.map(String).join('.')
    return path === '' ? issue.message : `${path}: ${issue.message}`
  })
  if (issues.length === 0) return publicMessage
  const more =
    error.issues.length > MAX_ISSUES ? ` (+${error.issues.length - MAX_ISSUES} more)` : ''
  return `${publicMessage}: ${issues.join('; ')}${more}`
}

import { describe, expect, it } from 'vitest'

import { toCommentThread } from './comment-thread'
import type { Comment } from './comments'

const acct = (id: string, name: string) => ({ accountId: id, name })

describe('toCommentThread', () => {
  it('sorts comments ascending by ts', () => {
    const comments: Comment[] = [
      { id: 'b', ts: 20, text: 'second', createdBy: acct('a1', 'Ann') },
      { id: 'a', ts: 10, text: 'first', createdBy: acct('a1', 'Ann') },
    ]
    expect(toCommentThread(comments, new Map(), null).map((c) => c.id)).toEqual(['a', 'b'])
  })

  it('marks the viewer own comments', () => {
    const comments: Comment[] = [
      { id: 'a', ts: 1, text: 'x', createdBy: acct('me', 'Me') },
      { id: 'b', ts: 2, text: 'y', createdBy: acct('other', 'Other') },
    ]
    const thread = toCommentThread(comments, new Map(), 'me')
    expect(thread.map((c) => c.isViewerComment)).toEqual([true, false])
  })

  it('falls back to createdBy.name with an empty member map', () => {
    const thread = toCommentThread(
      [{ id: 'a', ts: 1, text: 'x', createdBy: acct('a1', 'Frozen') }],
      new Map(),
      null,
    )
    expect(thread[0]?.author).toEqual({ kind: 'account', accountId: 'a1', name: 'Frozen' })
  })

  it('resolves a legacy author-only comment to a person', () => {
    const thread = toCommentThread(
      [{ id: 'a', ts: 1, text: 'x', author: 'Карина' }],
      new Map(),
      'me',
    )
    expect(thread[0]?.author).toEqual({ kind: 'person', person: 'Карина' })
    expect(thread[0]?.isViewerComment).toBe(false)
  })
})

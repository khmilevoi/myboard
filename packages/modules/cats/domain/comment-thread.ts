import { resolveEntryAuthor, type EntryAuthor, type MemberLookup } from './author'
import type { Comment } from './comments'

export type CommentView = {
  id: string
  text: string
  author: EntryAuthor
  createdAt: number
  isViewerComment: boolean
}

/** A week's comments oldest first, each with its resolved author. */
export function toCommentThread(
  comments: readonly Comment[],
  members: MemberLookup,
  viewerAccountId: string | null,
): CommentView[] {
  return comments
    .toSorted((left, right) => left.ts - right.ts)
    .map((comment) => {
      const author = resolveEntryAuthor(comment.createdBy, comment.author, members)
      return {
        id: comment.id,
        text: comment.text,
        author,
        createdAt: comment.ts,
        isViewerComment:
          author.kind === 'account' &&
          viewerAccountId !== null &&
          author.accountId === viewerAccountId,
      }
    })
}

import { z } from 'zod'

import { CatProfileSchema } from './cat'
import { EntityIdSchema } from './ids'
import { CreatedBySchema, LedgerTypeSchema } from './ledger'
import { IsoDateSchema, LitterSettingsSchema, PersonSchema } from './roster'
import { StoolScoreSchema } from './stool'

/**
 * Result schemas of the cats read queries. The dispatcher validates every handler result against
 * them, so a handler returns plain JSON: dates as ISO `YYYY-MM-DD` strings, instants as epoch ms.
 */

const CatStatusSchema = z.enum(['active', 'archived'])

const LatestWeighingSchema = z
  .object({ at: IsoDateSchema, kg: z.number() })
  .nullable()
  .describe('The most recent weighing (by day, then write time), or null when never weighed.')

export const CatListItemSchema = z.object({
  id: EntityIdSchema,
  name: z.string(),
  status: CatStatusSchema,
  archivedAt: z
    .number()
    .nullable()
    .describe('When the cat was archived, epoch ms; null if active.'),
  litterId: EntityIdSchema,
  sex: CatProfileSchema.shape.sex,
  birthDate: IsoDateSchema.nullable(),
  goalKcalToday: z.number().nullable().describe('The daily kcal goal in force today, or null.'),
  latestWeighing: LatestWeighingSchema,
})
export type CatListItem = z.infer<typeof CatListItemSchema>

export const ListCatsResultSchema = z.object({
  today: IsoDateSchema.describe('Today in Europe/Warsaw.'),
  cats: z.array(CatListItemSchema),
})
export type ListCatsResult = z.infer<typeof ListCatsResultSchema>

export const LitterListItemSchema = z.object({
  id: EntityIdSchema,
  title: z.string(),
  catIds: z.array(EntityIdSchema).describe('The active cats that use this litter.'),
  settings: LitterSettingsSchema,
})
export type LitterListItem = z.infer<typeof LitterListItemSchema>

export const ListLittersResultSchema = z.object({ litters: z.array(LitterListItemSchema) })
export type ListLittersResult = z.infer<typeof ListLittersResultSchema>

export const StoolViewSchema = z.object({
  id: z.string(),
  at: z.number().describe('When the stool happened, epoch ms.'),
  score: StoolScoreSchema,
  blood: z.boolean(),
  mucus: z.boolean(),
  by: CreatedBySchema.nullable().describe('The account that logged it; only it can remove it.'),
})
export type StoolView = z.infer<typeof StoolViewSchema>

export const StoolDaySchema = z.object({
  date: IsoDateSchema,
  worst: z.number().nullable(),
  count: z.number(),
  blood: z.boolean(),
  mucus: z.boolean(),
})

export const StoolSummarySchema = z.object({
  count: z.number(),
  average: z.number().nullable(),
  normalShare: z.number().nullable(),
  bloodDays: z.number(),
})

export const StoolAlertSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('blood'), level: z.literal('alarm'), at: z.number() }),
  z.object({ kind: z.literal('looseStreak'), level: z.literal('alarm') }),
  z.object({ kind: z.literal('mucus'), level: z.literal('warn'), at: z.number() }),
  z.object({
    kind: z.literal('noStool'),
    level: z.literal('warn'),
    at: z.number(),
    hours: z.number(),
  }),
])

export const CatDetailsSchema = z.object({
  id: EntityIdSchema,
  status: CatStatusSchema,
  archivedAt: z.number().nullable(),
  profile: CatProfileSchema,
  today: IsoDateSchema.describe('Today in Europe/Warsaw.'),
  goalKcalToday: z.number().nullable(),
  goals: z
    .array(z.object({ since: IsoDateSchema, kcal: z.number() }))
    .describe('The whole goal history, `since` ascending; each is in force until the next.'),
  latestWeighing: LatestWeighingSchema,
  weightTrend30dGrams: z
    .number()
    .nullable()
    .describe('Grams gained since the latest weighing at least 30 days older; null without one.'),
  daysSinceWeighing: z.number().nullable(),
  weighings: z
    .array(
      z.object({
        id: z.string(),
        at: IsoDateSchema,
        kg: z.number(),
        by: z.string().nullable().describe('Display name of the account that weighed.'),
      }),
    )
    .describe('Weighings dated within the last `days` days, newest first.'),
  stools: z.array(StoolViewSchema).describe('Stools of the last `days` days, newest first.'),
  stoolToday: StoolViewSchema.nullable().describe("Today's newest stool, or null."),
  stoolWeek: z.array(StoolDaySchema).describe('One row per day of the last 7, oldest first.'),
  stoolSummary: StoolSummarySchema.describe('The last 14 days: count, mean score, share of 2-3.'),
  stoolAlerts: z.array(StoolAlertSchema).describe('What the card warns about, most urgent first.'),
})
export type CatDetails = z.infer<typeof CatDetailsSchema>

/** Who recorded an entry: an account (name as stamped), a legacy member signature, or the server. */
export const EntryAuthorSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('account'),
    accountId: z.string(),
    name: z.string(),
    avatarUrl: z.string().optional(),
  }),
  z.object({ kind: z.literal('person'), person: PersonSchema }),
  z.object({ kind: z.literal('system') }),
  z.object({ kind: z.literal('unknown') }),
])

export const DayResolutionSchema = z.object({
  status: z.enum(['closed', 'pending']).describe('`pending` after an undo (`reset`).'),
  type: LedgerTypeSchema,
  actor: PersonSchema.describe('Who cleaned (or, for a reset, who reopened the day).'),
  onBehalfOf: PersonSchema.optional().describe('Whose turn or debt the outcome concerns.'),
})

export const HistoryEntryViewSchema = z.object({
  id: z.string(),
  type: LedgerTypeSchema,
  actor: PersonSchema,
  onBehalfOf: PersonSchema.optional(),
  dutyDate: IsoDateSchema,
  recordedAt: z.number().describe('When the entry was written, epoch ms.'),
  recordedBy: EntryAuthorSchema,
  isViewerRecord: z.boolean().describe('Written by the signed-in account.'),
  recordedLate: z.boolean().describe('Written on a later Warsaw day than the duty day.'),
  debtDelta: z
    .object({ person: PersonSchema, amount: z.union([z.literal(1), z.literal(-1)]) })
    .nullable()
    .describe("How the entry moves that person's debt, or null."),
})

export const HistoryDayGroupSchema = z.object({
  dutyDate: IsoDateSchema,
  current: HistoryEntryViewSchema.describe("The day's live outcome."),
  superseded: z
    .array(HistoryEntryViewSchema)
    .describe('Earlier entries for the day that the live outcome overrides, newest first.'),
})

export const LitterMemberStatsSchema = z.object({
  person: PersonSchema,
  cleanings: z.number().describe('Days this member cleaned in the last 30, today included.'),
  debt: z.number().describe("The member's current debt in days."),
})

export const LitterDaySchema = z.object({
  date: IsoDateSchema,
  isToday: z.boolean(),
  duty: PersonSchema.describe('Who the rotation puts on duty that day.'),
  debtor: PersonSchema.nullable().describe(
    'Who repays a debt by cleaning that day instead, or null when it is not a debt day.',
  ),
  resolution: DayResolutionSchema.nullable().describe(
    "The day's live ledger outcome, or null when nothing was recorded.",
  ),
})

export const LitterStatusSchema = z.object({
  litterId: EntityIdSchema,
  title: z.string(),
  today: IsoDateSchema.describe('Today in Europe/Warsaw.'),
  weekStart: IsoDateSchema.describe('The Monday of the week `days` and `history` cover.'),
  debts: z
    .record(PersonSchema, z.int().nonnegative())
    .describe('Days each member owes the other, normalized so the smaller balance is 0.'),
  debtDays: z
    .array(z.object({ date: IsoDateSchema, person: PersonSchema }))
    .describe('Upcoming open days, from today, on which a debtor cleans to repay.'),
  days: z.array(LitterDaySchema).describe('The 7 days of the week, Monday first.'),
  memberStats: z.array(LitterMemberStatsSchema).describe('One row per member, rotation order.'),
  history: z
    .array(HistoryDayGroupSchema)
    .describe('Ledger entries of the week grouped by duty day, newest day first.'),
})
export type LitterStatus = z.infer<typeof LitterStatusSchema>

export const CommentViewSchema = z.object({
  id: z.string(),
  text: z.string(),
  author: EntryAuthorSchema,
  createdAt: z.number().describe('When the comment was posted, epoch ms.'),
  isViewerComment: z.boolean().describe('Posted by the signed-in account.'),
})

export const WeekCommentsSchema = z.object({
  weekStart: IsoDateSchema.describe('The Monday of the week the thread belongs to.'),
  comments: z.array(CommentViewSchema).describe('Oldest first.'),
})
export type WeekComments = z.infer<typeof WeekCommentsSchema>

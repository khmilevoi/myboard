import type { InferWidgetEvents } from '@shared/widgets/contracts'
import { z } from 'zod'

import {
  CatProfileFieldsSchema,
  CatProfileSchema,
  GoalEntrySchema,
  LitterChoiceSchema,
  WeighingSchema,
} from './cat'
import { EntityIdSchema } from './ids'
import {
  CatDetailsSchema,
  ListCatsResultSchema,
  ListLittersResultSchema,
  LitterStatusSchema,
  WeekCommentsSchema,
} from './query-schemas'
import { CalendarDateSchema, IsoDateSchema } from './roster'
import { StoolEntrySchema } from './stool'

const OkSchema = z.object({ ok: z.literal(true) })

const LitterIdSchema = EntityIdSchema.describe('Litter id, from `cats.listLitters`.')
const CatIdSchema = EntityIdSchema.describe('Cat id, from `cats.listCats`.')
const DayDateSchema = IsoDateSchema.describe(
  'ISO YYYY-MM-DD duty day in Europe/Warsaw; today is in `cats.litterStatus`.',
)
// Any day of the week addresses that week: the server normalizes it to the Monday. A calendar day
// (not just the shape), because the server parses it to find that Monday.
const WeekDateSchema = CalendarDateSchema.describe(
  "Any ISO YYYY-MM-DD day (Europe/Warsaw) of the week; it is normalized to that week's Monday.",
)
const LitterChoiceFieldSchema = LitterChoiceSchema.describe(
  'The litter the cat uses: `{ kind: "existing", litterId }` (litterId from `cats.listLitters`) ' +
    'or `{ kind: "new" }` to create a new litter with default duty settings.',
)

// The litter id becomes a storage-key segment on the server, so its schema is
// the guard against a forged id reaching another key.
const DayPayloadSchema = z.object({ litterId: LitterIdSchema, date: DayDateSchema })
// Likewise every cat id becomes a `cat/<id>/…` segment, and an `existing` litter choice a
// `litter/<id>/…` one, so both are `EntityIdSchema` values here.
const CatPayloadSchema = z.object({ catId: CatIdSchema })

const DAY_IDS =
  '`litterId` from `cats.listLitters`, `date` ISO YYYY-MM-DD (Europe/Warsaw; today is in `cats.litterStatus`).'
const UNKNOWN_CAT = 'Fails with `unknown_cat` (404) when `catId` is neither active nor archived.'

export const catsActionSchemas = {
  listCats: {
    payload: z.object({}),
    result: ListCatsResultSchema,
    kind: 'query',
    description:
      'Lists every cat: active ones in add order, then archived ones. Each has its `id` (the ' +
      '`catId` of `catDetails`, `weigh`, `setGoal`, `logStool`, `removeStool`, `saveProfile`, ' +
      '`archiveCat`, `restoreCat`), name, status, `archivedAt` (epoch ms), `litterId` (see ' +
      '`listLitters`), sex, ISO birth date, the kcal goal in force today and the latest weighing. ' +
      '`today` is the current ISO YYYY-MM-DD day in Europe/Warsaw; copy dates from it.',
  },
  listLitters: {
    payload: z.object({}),
    result: ListLittersResultSchema,
    kind: 'query',
    description:
      'Lists the litters at least one active cat uses, in add order: `id` (the `litterId` of ' +
      '`clean`, `debt`, `forgive`, `undo`, `comment` and of `{ kind: "existing", litterId }` in ' +
      '`addCat` / `saveProfile`), the card title, the active `catIds` (from `listCats`) and the ' +
      'duty settings: `rotation` (members in duty order) and `baseDate` (ISO YYYY-MM-DD day the ' +
      'first member is on duty).',
  },
  catDetails: {
    payload: CatPayloadSchema.extend({
      days: z
        .number()
        .int()
        .min(1)
        .max(365)
        .default(30)
        .describe('How many recent days of weighings and stools to return, 1-365; default 30.'),
    }),
    result: CatDetailsSchema,
    kind: 'query',
    description:
      'Describes one cat, active or archived: its full profile (send it back edited to ' +
      '`saveProfile`), today (ISO YYYY-MM-DD, Europe/Warsaw), the kcal goal today and the goal ' +
      'history, the latest weighing, the 30-day weight trend in grams, the weighings and stool ' +
      'entries of the last `days` days newest first (stool `id` is the `entryId` of ' +
      '`removeStool`; stool `at` is epoch ms), the 7-day stool strip, the 14-day stool summary ' +
      'and the alerts the card shows. `catId` from `cats.listCats`. ' +
      UNKNOWN_CAT,
  },
  litterStatus: {
    payload: z.object({
      litterId: LitterIdSchema,
      weekStart: WeekDateSchema.optional().describe(
        'Any ISO YYYY-MM-DD day (Europe/Warsaw) of the week to show; normalized to its Monday. ' +
          'Default: the current week.',
      ),
    }),
    result: LitterStatusSchema,
    kind: 'query',
    description:
      "Shows one litter's duty state as the card does: `today` (ISO YYYY-MM-DD, Europe/Warsaw; " +
      'copy dates from it), the debt balance per member, the upcoming debt days, the 7 days of ' +
      'the week (who is on duty, who repays a debt, the recorded outcome), 30-day member stats ' +
      "and the week's ledger history with author names. Page weeks with `weekStart`; the " +
      'returned `weekStart` (a Monday) is what `weekComments` and `comment` take. The `date` of ' +
      '`clean`, `debt`, `forgive` and `undo` is a `days[].date`. `litterId` from ' +
      '`cats.listLitters`. Fails with `unknown_litter` (404) when the litter is not registered.',
  },
  weekComments: {
    payload: z.object({ litterId: LitterIdSchema, weekStart: WeekDateSchema }),
    result: WeekCommentsSchema,
    kind: 'query',
    description:
      "Returns a litter's comment thread for one week, oldest first, each with its author's " +
      'stamped name and whether the signed-in account wrote it. Any day of the week addresses ' +
      'that week; the returned `weekStart` is its Monday. `litterId` from `cats.listLitters`. ' +
      'Fails with `unknown_litter` (404) when the litter is not registered.',
  },
  clean: {
    payload: DayPayloadSchema,
    result: OkSchema,
    kind: 'command',
    description:
      "Marks `date` as cleaned in the litter's duty ledger by the signed-in account; on a debt day it " +
      'repays that debt (the debtor is recorded as the cleaner, on behalf of the scheduled person). ' +
      'Writes an append-only ledger entry stamped with the signed-in account; reversible with `undo`. ' +
      DAY_IDS,
  },
  debt: {
    payload: DayPayloadSchema,
    result: OkSchema,
    kind: 'command',
    description:
      'Records that the other rotation member cleaned `date` in place of the scheduled person, who ' +
      'now owes them a day (the debt is repaid on a later scheduled day). Writes an append-only ledger ' +
      'entry stamped with the signed-in account; reversible with `undo`. ' +
      DAY_IDS,
  },
  forgive: {
    payload: DayPayloadSchema,
    result: OkSchema,
    kind: 'command',
    description:
      "Forgives the debt due on `date`: the day's scheduled person closes the debtor's repayment day " +
      'without it being cleaned. A silent no-op (still `ok`) when `date` is not a debt day. Writes an ' +
      'append-only ledger entry stamped with the signed-in account; reversible with `undo`. ' +
      DAY_IDS,
  },
  undo: {
    payload: DayPayloadSchema,
    result: OkSchema,
    kind: 'command',
    description:
      'Reopens a closed day (cleaned, debt, forgiven or auto-approved) by appending a reset entry to ' +
      'the litter ledger, stamped with the signed-in account. A silent no-op (still `ok`) when `date` ' +
      'is already open. ' +
      DAY_IDS,
  },
  comment: {
    payload: z.object({
      litterId: LitterIdSchema,
      weekStart: WeekDateSchema.describe(
        'Any ISO YYYY-MM-DD day (Europe/Warsaw) of the week whose comment thread to post to; ' +
          "normalized to that week's Monday.",
      ),
      text: z.string().min(1).max(2000),
    }),
    result: OkSchema,
    kind: 'command',
    description:
      "Appends a comment to a litter's weekly comment thread, authored by the signed-in account. " +
      "Any date in the week addresses that week's thread: `weekStart` is normalized to its " +
      'Monday, so a Wednesday posts to the same thread `weekComments` returns for that week. ' +
      'The text is trimmed; whitespace-only text is a silent no-op. Comments cannot be edited or ' +
      'removed. `litterId` from `cats.listLitters`.',
  },
  addCat: {
    payload: z.object({
      name: CatProfileSchema.shape.name,
      litter: LitterChoiceFieldSchema,
      birthDate: CatProfileSchema.shape.birthDate
        .optional()
        .describe('ISO YYYY-MM-DD birth date, or null when unknown.'),
      sex: CatProfileSchema.shape.sex.optional(),
    }),
    result: z.object({ ok: z.literal(true), catId: EntityIdSchema }),
    kind: 'command',
    description:
      'Adds a new active cat with a default profile (name, litter, optional birth date and sex) and ' +
      'returns its new `catId`. With `litter: { kind: "new" }` it also creates a litter with default ' +
      'duty settings. Fails with `unknown_litter` (404) when an existing `litterId` is not registered.',
  },
  archiveCat: {
    payload: CatPayloadSchema,
    result: OkSchema,
    kind: 'command',
    description:
      'Archives an active cat: it leaves the board but keeps its history; reversible with ' +
      '`restoreCat`. A no-op when already archived. Fails with `last_active_cat` (409) for the only ' +
      'active cat. `catId` from `cats.listCats`. ' +
      UNKNOWN_CAT,
  },
  restoreCat: {
    payload: CatPayloadSchema,
    result: OkSchema,
    kind: 'command',
    description:
      'Restores an archived cat to the active list. A no-op when it is already active. `catId` from ' +
      '`cats.listCats` (archived cats included). ' +
      UNKNOWN_CAT,
  },
  saveProfile: {
    payload: CatPayloadSchema.extend({
      profile: CatProfileFieldsSchema.describe(
        'The full profile, replacing the stored one: name, breed, birthDate (ISO YYYY-MM-DD), sex, ' +
          'sterilized, bodyCondition (1-9 body condition score), avatar; null clears a field.',
      ),
      litter: LitterChoiceFieldSchema,
    }),
    result: OkSchema,
    kind: 'command',
    description:
      "Overwrites a cat's whole profile and its litter (send every field; read the current one from " +
      '`cats.catDetails` first). `litter: { kind: "new" }` creates a new litter. Fails with ' +
      '`unknown_litter` (404) for an unregistered existing litter. `catId` from `cats.listCats`. ' +
      UNKNOWN_CAT,
  },
  setGoal: {
    payload: CatPayloadSchema.extend({
      kcal: GoalEntrySchema.shape.kcal.describe('Daily calorie goal in kcal, 50-1000.'),
      since: GoalEntrySchema.shape.since.describe(
        'ISO YYYY-MM-DD day (Europe/Warsaw) from which the goal is in force.',
      ),
    }),
    result: OkSchema,
    kind: 'command',
    description:
      "Appends a daily kcal goal to the cat's goal history; it is in force from `since` until a later " +
      'goal. Earlier goals stay in the history. `catId` from `cats.listCats`. ' +
      UNKNOWN_CAT,
  },
  weigh: {
    payload: CatPayloadSchema.extend({
      kg: WeighingSchema.shape.kg.describe('Weight in kilograms, above 0 and at most 30.'),
      at: WeighingSchema.shape.at.describe(
        'ISO YYYY-MM-DD day of the weighing (Europe/Warsaw); not after today.',
      ),
    }),
    result: OkSchema,
    kind: 'command',
    description:
      "Appends a weighing to the cat's append-only weight history, stamped with the signed-in account. " +
      'Fails with `future_weighing` (422) when `at` is after today in Europe/Warsaw. `catId` from ' +
      '`cats.listCats`. ' +
      UNKNOWN_CAT,
  },
  logStool: {
    payload: CatPayloadSchema.extend({
      at: StoolEntrySchema.shape.at.describe('When the stool happened, epoch milliseconds.'),
      score: StoolEntrySchema.shape.score.describe(
        'Purina fecal score: 1 hard dry pellets … 7 watery; 2 is ideal.',
      ),
      blood: StoolEntrySchema.shape.blood,
      mucus: StoolEntrySchema.shape.mucus,
    }),
    result: OkSchema,
    kind: 'command',
    description:
      "Appends a stool entry (score, blood and mucus flags) to the cat's stool log, stamped with the " +
      'signed-in account; only its author can remove it with `removeStool`. Fails with `future_stool` ' +
      '(422) when `at` is more than 5 minutes past the server clock. `catId` from `cats.listCats`. ' +
      UNKNOWN_CAT,
  },
  removeStool: {
    payload: CatPayloadSchema.extend({
      entryId: z
        .string()
        .min(1)
        .max(100)
        .describe('Id of the stool entry to remove, from `cats.catDetails`.'),
    }),
    result: OkSchema,
    kind: 'command',
    description:
      'Removes a stool entry the signed-in account logged, by appending a removal event to the log. ' +
      'Fails with `unknown_stool` (404) when no active entry has `entryId`, and `not_stool_author` ' +
      "(403) when the entry is someone else's. `catId` from `cats.listCats`. " +
      UNKNOWN_CAT,
  },
} as const

export type CatsActions = InferWidgetEvents<typeof catsActionSchemas>

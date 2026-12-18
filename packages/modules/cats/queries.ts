import type { WidgetServerStorage } from '@shared/widgets/contracts'
import { PublicWidgetError } from '@shared/widgets/public-error'
import * as errore from 'errore'

import {
  GoalEntriesSchema,
  WeighingsSchema,
  daysSinceWeighing,
  goalOn,
  latestWeighing,
  litterTitle,
  weightTrend,
  type CatProfile,
  type GoalEntry,
  type Weighing,
} from './domain/cat'
import { toCommentThread } from './domain/comment-thread'
import { CommentsSchema } from './domain/comments'
import { foldDebt, getDebtDays } from './domain/debt'
import { toHistoryGroups } from './domain/history'
import { catGoalKey, catStoolKey, catWeightKey, commentsKey, ledgerKey } from './domain/keys'
import { LedgerEntriesSchema, resolveDays } from './domain/ledger'
import type {
  CatDetails,
  CatListItem,
  ListCatsResult,
  ListLittersResult,
  LitterStatus,
  StoolView,
  WeekComments,
} from './domain/query-schemas'
import type { CatRegistry } from './domain/registry'
import {
  DUTY_TIME_ZONE,
  MEMBERS,
  dutyByDate,
  getStartOfWeek,
  plainDateIn,
  weekStartISO,
  type Person,
} from './domain/roster'
import { STATS_WINDOW_DAYS, memberStats } from './domain/stats'
import {
  STOOL_WEEK_DAYS,
  StoolEventsSchema,
  activeStools,
  stoolAlerts,
  stoolDays,
  stoolSummary,
  stoolsWithin,
  todayLatestStool,
  type StoolEntry,
} from './domain/stool'
import { readLitterSettings } from './litter-settings'
import {
  readCatRegistry,
  readEvents,
  readLitterIds,
  readProfile,
  readRegistryWith,
  unknownCat,
  unknownLitter,
} from './storage-read'

/**
 * The cats read queries. Each one reads the same keys and runs the same `domain/` derivations the
 * client model does, so an agent sees what the cards show. "Today" is always the duty-time-zone
 * day of the server clock. Only a storage failure is an Error; junk values read as absent, as in
 * the model.
 */

const WEIGHT_TREND_DAYS = 30

type CatStatus = { status: 'active' | 'archived'; archivedAt: number | null }

/** Every known cat id with its status: active cats in registry order, then archived ones. */
function catsInListOrder(registry: CatRegistry): ({ catId: string } & CatStatus)[] {
  return [
    ...registry.active.map((catId) => ({ catId, status: 'active' as const, archivedAt: null })),
    ...registry.archived.map(({ catId, archivedAt }) => ({
      catId,
      status: 'archived' as const,
      archivedAt,
    })),
  ]
}

function statusIn(registry: CatRegistry, catId: string): CatStatus {
  const archived = registry.archived.find((cat) => cat.catId === catId)
  if (archived === undefined) return { status: 'active', archivedAt: null }
  return { status: 'archived', archivedAt: archived.archivedAt }
}

type CatFacts = { profile: CatProfile | null; goals: GoalEntry[]; weighings: Weighing[] }

async function readCatFacts(
  storage: WidgetServerStorage,
  catId: string,
): Promise<Error | CatFacts> {
  const [profile, goals, weighings] = await Promise.all([
    readProfile(storage, catId),
    readEvents(storage, catGoalKey(catId), GoalEntriesSchema),
    readEvents(storage, catWeightKey(catId), WeighingsSchema),
  ])
  if (profile instanceof Error) return profile
  if (goals instanceof Error) return goals
  if (weighings instanceof Error) return weighings
  return { profile, goals, weighings }
}

function latestView(weighings: readonly Weighing[]): { at: string; kg: number } | null {
  const latest = latestWeighing(weighings)
  return latest === null ? null : { at: latest.at, kg: latest.kg }
}

function toStoolView(entry: StoolEntry): StoolView {
  return {
    id: entry.id,
    at: entry.at,
    score: entry.score,
    blood: entry.blood,
    mucus: entry.mucus,
    by: entry.createdBy
      ? { accountId: entry.createdBy.accountId, name: entry.createdBy.name }
      : null,
  }
}

/** Active cats in registry order, then archived ones; a cat without a parseable profile is skipped. */
export async function listCats(
  storage: WidgetServerStorage,
  now: number,
): Promise<Error | ListCatsResult> {
  const registry = await readCatRegistry(storage)
  if (registry instanceof Error) return registry
  const today = plainDateIn(DUTY_TIME_ZONE, now)

  const listed = catsInListOrder(registry)
  const facts = await Promise.all(listed.map(({ catId }) => readCatFacts(storage, catId)))

  const cats: CatListItem[] = []
  for (const [index, { catId, status, archivedAt }] of listed.entries()) {
    const cat = facts[index]
    if (cat === undefined) continue
    if (cat instanceof Error) return cat
    if (cat.profile === null) continue
    cats.push({
      id: catId,
      name: cat.profile.name,
      status,
      archivedAt,
      litterId: cat.profile.litterId,
      sex: cat.profile.sex,
      birthDate: cat.profile.birthDate,
      goalKcalToday: goalOn(cat.goals, today),
      latestWeighing: latestView(cat.weighings),
    })
  }
  return { today: today.toString(), cats }
}

type LitterUser = { catId: string; name: string; litterId: string }

/** The active cats with a parseable profile, in registry order, with the litter each uses. */
async function readLitterUsers(storage: WidgetServerStorage): Promise<Error | LitterUser[]> {
  const registry = await readCatRegistry(storage)
  if (registry instanceof Error) return registry

  const profiles = await Promise.all(registry.active.map((catId) => readProfile(storage, catId)))
  const users: LitterUser[] = []
  for (const [index, catId] of registry.active.entries()) {
    const profile = profiles[index]
    if (profile instanceof Error) return profile
    if (profile === null || profile === undefined) continue
    users.push({ catId, name: profile.name, litterId: profile.litterId })
  }
  return users
}

/** Litters an active cat uses, in litter-registry order, titled and grouped as `CatsModel.litters`. */
export async function listLitters(
  storage: WidgetServerStorage,
): Promise<Error | ListLittersResult> {
  const users = await readLitterUsers(storage)
  if (users instanceof Error) return users
  const litterIds = await readLitterIds(storage)
  if (litterIds instanceof Error) return litterIds

  const litters: ListLittersResult['litters'] = []
  for (const litterId of litterIds) {
    const litterUsers = users.filter((user) => user.litterId === litterId)
    if (litterUsers.length === 0) continue
    const settings = await readLitterSettings(storage, litterId)
    if (settings instanceof Error) return settings
    litters.push({
      id: litterId,
      title: litterTitle(litterUsers.map((user) => user.name)),
      catIds: litterUsers.map((user) => user.catId),
      settings,
    })
  }
  return { litters }
}

/** One cat, active or archived: profile, goal history, recent weighings and stools. */
export async function catDetails(
  storage: WidgetServerStorage,
  { catId, days }: { catId: string; days: number },
  now: number,
): Promise<Error | CatDetails> {
  const registry = await readRegistryWith(storage, catId)
  if (registry instanceof Error) return registry

  const facts = await readCatFacts(storage, catId)
  if (facts instanceof Error) return facts
  // Registered, but the model would not show it: answer as for any cat the agent cannot see.
  if (facts.profile === null) return unknownCat(catId)

  const events = await readEvents(storage, catStoolKey(catId), StoolEventsSchema)
  if (events instanceof Error) return events
  const stools = activeStools(events)

  const today = plainDateIn(DUTY_TIME_ZONE, now)
  const since = today.subtract({ days }).toString()
  const weighings = facts.weighings
    .filter((weighing) => weighing.at >= since)
    .toSorted((a, b) => (a.at === b.at ? b.ts - a.ts : a.at < b.at ? 1 : -1))
  const goals = facts.goals.toSorted((a, b) =>
    a.since === b.since ? a.ts - b.ts : a.since < b.since ? -1 : 1,
  )
  const stoolToday = todayLatestStool(stools, today, DUTY_TIME_ZONE)

  return {
    id: catId,
    ...statusIn(registry, catId),
    profile: facts.profile,
    today: today.toString(),
    goalKcalToday: goalOn(facts.goals, today),
    goals: goals.map(({ since: from, kcal }) => ({ since: from, kcal })),
    latestWeighing: latestView(facts.weighings),
    weightTrend30dGrams: weightTrend(facts.weighings, WEIGHT_TREND_DAYS),
    daysSinceWeighing: daysSinceWeighing(facts.weighings, today),
    weighings: weighings.map((weighing) => ({
      id: weighing.id,
      at: weighing.at,
      kg: weighing.kg,
      by: weighing.createdBy?.name ?? null,
    })),
    stools: stoolsWithin(stools, today, days, DUTY_TIME_ZONE).map(toStoolView),
    stoolToday: stoolToday === null ? null : toStoolView(stoolToday),
    stoolWeek: stoolDays(stools, today, STOOL_WEEK_DAYS, DUTY_TIME_ZONE),
    stoolSummary: stoolSummary(stools, today, DUTY_TIME_ZONE),
    stoolAlerts: stoolAlerts(stools, now, DUTY_TIME_ZONE),
  }
}

/**
 * The Monday of the week `isoDate` falls in, as an ISO date: any day of a week addresses that
 * week. The payload schemas already require a calendar day; a string Temporal cannot parse still
 * answers 422 rather than throwing.
 */
export function normalizeWeekStart(isoDate: string): PublicWidgetError | string {
  return errore.try({
    try: () => weekStartISO(Temporal.PlainDate.from(isoDate)),
    catch: (cause) =>
      new PublicWidgetError({
        code: 'invalid_date',
        status: 422,
        publicMessage: 'Expected an ISO YYYY-MM-DD calendar day',
        meta: { date: isoDate },
        cause,
      }),
  })
}

/** The litter's title, once `litterId` is known to be in the litter registry. */
async function readKnownLitterTitle(
  storage: WidgetServerStorage,
  litterId: string,
): Promise<Error | string> {
  const litterIds = await readLitterIds(storage)
  if (litterIds instanceof Error) return litterIds
  if (!litterIds.includes(litterId)) return unknownLitter(litterId)

  const users = await readLitterUsers(storage)
  if (users instanceof Error) return users
  return litterTitle(users.filter((user) => user.litterId === litterId).map((user) => user.name))
}

/**
 * One litter's duty state for one week, derived exactly as `LitterModel` and the duty card's
 * `currentWeek` derive it. Author names are the stamped ones: the server has no members directory.
 */
export async function litterStatus(
  storage: WidgetServerStorage,
  { litterId, weekStart }: { litterId: string; weekStart?: string },
  now: number,
  viewerAccountId: string | null,
): Promise<Error | LitterStatus> {
  const title = await readKnownLitterTitle(storage, litterId)
  if (title instanceof Error) return title

  const today = plainDateIn(DUTY_TIME_ZONE, now)
  const week = weekStart === undefined ? weekStartISO(today) : normalizeWeekStart(weekStart)
  if (week instanceof Error) return week

  const [entries, settings] = await Promise.all([
    readEvents(storage, ledgerKey(litterId), LedgerEntriesSchema),
    readLitterSettings(storage, litterId),
  ])
  if (entries instanceof Error) return entries
  if (settings instanceof Error) return settings

  const debts = foldDebt(settings, entries)
  // `foldDebt` normalizes, so every member is present; spelled out for the exhaustive record type.
  const balance = Object.fromEntries(
    MEMBERS.map((person) => [person, debts[person] ?? 0]),
  ) as Record<Person, number>
  const resolution = resolveDays(entries)
  const debtDays = getDebtDays(settings, debts, today, resolution).map(({ date, person }) => ({
    date: date.toString(),
    person,
  }))
  const debtors = new Map(debtDays.map(({ date, person }) => [date, person]))

  const monday = getStartOfWeek(Temporal.PlainDate.from(week))
  const days = Array.from({ length: 7 }, (_, offset) => {
    const date = monday.add({ days: offset })
    const iso = date.toString()
    return {
      date: iso,
      isToday: date.equals(today),
      duty: dutyByDate(settings, date),
      debtor: debtors.get(iso) ?? null,
      resolution: resolution.get(iso) ?? null,
    }
  })

  return {
    litterId,
    title,
    today: today.toString(),
    weekStart: week,
    debts: balance,
    debtDays,
    days,
    memberStats: memberStats({ settings, entries, today, windowDays: STATS_WINDOW_DAYS }),
    history: toHistoryGroups({
      settings,
      entries,
      weekStartIso: week,
      members: new Map(),
      viewerAccountId,
    }),
  }
}

/** One week's comment thread of a litter, oldest first, as the card's comment panel shows it. */
export async function weekComments(
  storage: WidgetServerStorage,
  { litterId, weekStart }: { litterId: string; weekStart: string },
  viewerAccountId: string | null,
): Promise<Error | WeekComments> {
  const litterIds = await readLitterIds(storage)
  if (litterIds instanceof Error) return litterIds
  if (!litterIds.includes(litterId)) return unknownLitter(litterId)

  const week = normalizeWeekStart(weekStart)
  if (week instanceof Error) return week

  const comments = await readEvents(storage, commentsKey(litterId, week), CommentsSchema)
  if (comments instanceof Error) return comments
  return { weekStart: week, comments: toCommentThread(comments, new Map(), viewerAccountId) }
}

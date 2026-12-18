import type { WidgetServerStorage } from '@shared/widgets/contracts'
import { PublicWidgetError } from '@shared/widgets/public-error'
import type { z } from 'zod'

import { CatProfileSchema, type CatProfile } from './domain/cat'
import { CATS_REGISTRY_KEY, LITTERS_REGISTRY_KEY, catProfileKey } from './domain/keys'
import {
  CatRegistryEventsSchema,
  LitterRegistryEventsSchema,
  foldCatRegistry,
  foldLitterRegistry,
  type CatRegistry,
} from './domain/registry'

/**
 * Reads an append-only registry key. The raw value is parsed here, not through `get`'s schema
 * argument, so a hand-written junk value reads as an empty log rather than as a storage failure;
 * only a storage failure is an Error.
 */
export async function readEvents<T>(
  storage: WidgetServerStorage,
  key: string,
  schema: z.ZodType<T[], unknown>,
): Promise<Error | T[]> {
  const raw = await storage.get(key)
  if (raw instanceof Error) return raw
  const parsed = schema.safeParse(raw)
  return parsed.success ? parsed.data : []
}

export async function readCatRegistry(storage: WidgetServerStorage): Promise<Error | CatRegistry> {
  const events = await readEvents(storage, CATS_REGISTRY_KEY, CatRegistryEventsSchema)
  if (events instanceof Error) return events
  return foldCatRegistry(events)
}

/** The registry, once `catId` is known to be in it, active or archived. */
export async function readRegistryWith(
  storage: WidgetServerStorage,
  catId: string,
): Promise<Error | CatRegistry> {
  const registry = await readCatRegistry(storage)
  if (registry instanceof Error) return registry
  const known =
    registry.active.includes(catId) || registry.archived.some((cat) => cat.catId === catId)
  if (known) return registry
  return unknownCat(catId)
}

export function unknownCat(catId: string): PublicWidgetError {
  return new PublicWidgetError({
    code: 'unknown_cat',
    status: 404,
    publicMessage: 'Unknown cat',
    meta: { catId },
  })
}

/** The litter ids in the litter registry, in add order. */
export async function readLitterIds(storage: WidgetServerStorage): Promise<Error | string[]> {
  const events = await readEvents(storage, LITTERS_REGISTRY_KEY, LitterRegistryEventsSchema)
  if (events instanceof Error) return events
  return foldLitterRegistry(events)
}

export function unknownLitter(litterId: string): PublicWidgetError {
  return new PublicWidgetError({
    code: 'unknown_litter',
    status: 404,
    publicMessage: 'Unknown litter',
    meta: { litterId },
  })
}

/** A cat's profile; null when absent or unparseable (the model skips such a cat). */
export async function readProfile(
  storage: WidgetServerStorage,
  catId: string,
): Promise<Error | CatProfile | null> {
  const raw = await storage.get(catProfileKey(catId))
  if (raw instanceof Error) return raw
  const parsed = CatProfileSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

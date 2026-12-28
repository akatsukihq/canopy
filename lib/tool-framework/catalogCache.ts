import { InMemoryCache } from "../cache/inMemoryCache.ts";
import type { CatalogTool, PublicTool } from "./catalog.ts";
import type { ResolvedTool } from "../tool-catalog/index.ts";

type CatalogCache = InMemoryCache<
  string,
  {
    tools: readonly CatalogTool[];
    paperworkTools: Array<ResolvedTool & { slug: string }>;
    publicTools: readonly PublicTool[];
  }
>;

// Like db/runtime.ts, share state across separately bundled server modules.
const cacheKey = Symbol.for("canopy.public-catalog");
const runtime = globalThis as typeof globalThis & { [cacheKey]?: CatalogCache };

// ponytail: process-local; use shared invalidation if edits must reach every instance before TTL expiry.
export const catalogCache = (runtime[cacheKey] ??= new InMemoryCache());

type ListingCache = InMemoryCache<string, readonly unknown[]>;
const listingKey = Symbol.for("canopy.tool-listings");
const listingRuntime = globalThis as typeof globalThis & { [listingKey]?: ListingCache };

/** Built tool listings per (kind, locale, app); shared across requests. Skipped when CACHE_ENABLED is off. */
// ponytail: per-instance memory; admin edits clear only the instance that handled them, others wait out the TTL. Use a shared store if several instances run.
export const listingCache = (listingRuntime[listingKey] ??= new InMemoryCache());
const LISTING_TTL_SECONDS = 300;

/** Concurrent misses share one load; failures are not cached. */
export function rememberListings<T>(key: string, load: () => Promise<T[]>): Promise<T[]> {
  return listingCache.remember(key, load, LISTING_TTL_SECONDS) as unknown as Promise<T[]>;
}

/** Call after any write to managed_tools, tool_content or tool translations. */
export function invalidateToolCatalogCache(): void {
  catalogCache.clear();
  listingCache.clear();
}

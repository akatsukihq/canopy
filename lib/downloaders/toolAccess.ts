import { db, eq, isDatabaseConfigured, managedToolsTable } from "../../db/index.ts";

const AVAILABILITY_TTL_MS = 60_000;

// ponytail: per-instance in-memory cache, so an admin disable takes up to 60s to reach the APIs on each instance;
// move to the shared cache (lib/cache) if that lag matters.
const availabilityCache = new Map<string, { expiresAt: number; value: Promise<boolean> }>();

async function queryAvailability(toolId: string): Promise<boolean> {
  const rows = await db
    .select({ enabled: managedToolsTable.enabled, archived: managedToolsTable.archived })
    .from(managedToolsTable)
    .where(eq(managedToolsTable.toolId, toolId))
    .limit(1);
  return rows.length === 1 && rows[0]!.enabled && !rows[0]!.archived;
}

/**
 * Whether a downloader's streaming endpoints may serve: its managed_tools row exists, is enabled,
 * and is not archived. Keyed by the stable tool ID, never the admin-editable slug. A single
 * targeted query cached for 60s, because media segment requests hit it per chunk. Concurrent
 * callers share the in-flight query; a failed query is not cached. Fails closed without a database.
 */
export function isDownloaderToolAvailable(toolId: string, now: number = Date.now()): Promise<boolean> {
  if (!isDatabaseConfigured()) return Promise.resolve(false);
  const cached = availabilityCache.get(toolId);
  if (cached && cached.expiresAt > now) return cached.value;

  const value = queryAvailability(toolId);
  availabilityCache.set(toolId, { expiresAt: now + AVAILABILITY_TTL_MS, value });
  value.catch(() => {
    if (availabilityCache.get(toolId)?.value === value) availabilityCache.delete(toolId);
  });
  return value;
}

export function downloaderUnavailableResponse(): Response {
  return Response.json(
    { code: "TOOL_UNAVAILABLE", error: "This tool is not available." },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  );
}

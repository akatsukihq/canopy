import { cache } from "react";

import { db, isDatabaseConfigured, systemLimitsTable } from "../../db/index.ts";
import {
  clampSpecLimits,
  limitExceedances,
  limitViolations,
  RUNTIME_LIMIT_KEYS,
  runtimeLimitsFromRows,
  type RuntimeLimits,
  type SystemLimits,
} from "./limits.ts";

export { clampSpecLimits, limitExceedances, limitViolations, type SystemLimits };

/**
 * Every limit the runtime reads from the database and Admin may edit. Each is
 * capped by its constant in `./limits.ts` and falls back to it when the row is
 * missing or invalid.
 */
export const DATABASE_SYSTEM_LIMITS: readonly string[] = Object.values(RUNTIME_LIMIT_KEYS);

/** One database read per request; admin edits apply on the next request. */
export const loadSystemLimits = cache(async (): Promise<SystemLimits> => {
  if (!isDatabaseConfigured()) return {};
  const rows = await db.select({ key: systemLimitsTable.key, value: systemLimitsTable.value }).from(systemLimitsTable);
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
});

/** Limits for the page and its worker: database values within their ceilings, else the code constants. */
export const loadRuntimeLimits = cache(
  async (): Promise<RuntimeLimits> => runtimeLimitsFromRows(await loadSystemLimits()),
);

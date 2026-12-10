import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import {
  auditEventsTable,
  authUser,
  db,
  managedToolsTable,
  toolSaveReportsTable,
  toolSavesTable,
  type ToolSavePayload,
  type ToolSaveReportReason,
  type ToolSaveStatus,
  type ToolSaveVisibility,
} from "../../db/index.ts";
import {
  ANON_SAVE_LIMIT,
  ANON_TTL_MS,
  AUTO_FLAG_REPORT_THRESHOLD,
  SIGNED_IN_SAVE_LIMIT,
  SOFT_DELETE_RETENTION_DAYS,
  TOUCH_THROTTLE_MS,
} from "./constants.ts";
import type { SaveActor } from "./session.ts";
import { generateSaveSlug } from "./slug.ts";

export class ToolSaveQuotaError extends Error {
  readonly status = 409;
  readonly code = "quota-exceeded";
  readonly used: number;
  readonly limit: number;
  readonly isAuthenticated: boolean;

  constructor(used: number, limit: number, isAuthenticated: boolean) {
    super(
      isAuthenticated
        ? `You have reached your limit of ${limit} saved snapshots. Delete an existing save to create a new one.`
        : `Anonymous sessions can store up to ${limit} saved snapshots. Delete an existing save or sign in for up to ${SIGNED_IN_SAVE_LIMIT} permanent saves.`,
    );
    this.name = "ToolSaveQuotaError";
    this.used = used;
    this.limit = limit;
    this.isAuthenticated = isAuthenticated;
  }
}

export class ToolSaveNotFoundError extends Error {
  readonly status = 404;
  readonly code = "not-found";

  constructor(message = "This saved snapshot does not exist or has expired.") {
    super(message);
    this.name = "ToolSaveNotFoundError";
  }
}

export class ToolSaveForbiddenError extends Error {
  readonly status = 403;
  readonly code = "forbidden";

  constructor(message = "You do not have permission to modify this save.") {
    super(message);
    this.name = "ToolSaveForbiddenError";
  }
}

export type ToolSaveRecord = {
  id: string;
  slug: string;
  toolId: string;
  definitionKey: string;
  toolSlug: string | null;
  toolName: string | null;
  title: string;
  description: string;
  tags: string[];
  visibility: ToolSaveVisibility;
  payload: ToolSavePayload;
  byteSize: number;
  isOwner: boolean;
  isAnonymous: boolean;
  expiresAt: string | null;
  lastTouchedAt: string;
  createdAt: string;
  updatedAt: string;
};

export type OwnedToolSaveSummary = Omit<ToolSaveRecord, "payload">;

function isUniqueSlugViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; constraint?: unknown; cause?: unknown };
  if (record.code === "23505" && String(record.constraint ?? "").includes("slug")) return true;
  if (record.cause && record.cause !== error) return isUniqueSlugViolation(record.cause);
  return false;
}

function ownerCondition(userId: string | null, anonHash: string | null) {
  if (userId) return eq(toolSavesTable.userId, userId);
  if (anonHash) return and(isNull(toolSavesTable.userId), eq(toolSavesTable.anonHash, anonHash));
  return sql`false`;
}

function activeNonExpiredCondition(now: Date) {
  return and(
    eq(toolSavesTable.status, "active"),
    or(isNull(toolSavesTable.expiresAt), gt(toolSavesTable.expiresAt, now)),
  );
}

function isActorOwner(row: { userId: string | null; anonHash: string | null }, actor: SaveActor): boolean {
  if (row.userId) return actor.userId === row.userId;
  if (row.anonHash) return actor.anonHash === row.anonHash;
  return false;
}

function toToolSaveRecord(
  row: typeof toolSavesTable.$inferSelect,
  meta: { toolSlug: string | null; toolName: string | null },
  actor: SaveActor,
  expiresAtOverride?: Date | null,
): ToolSaveRecord {
  const effectiveExpires = expiresAtOverride !== undefined ? expiresAtOverride : row.expiresAt;
  return {
    id: row.id,
    slug: row.slug,
    toolId: row.toolId,
    definitionKey: row.definitionKey,
    toolSlug: meta.toolSlug,
    toolName: meta.toolName,
    title: row.title,
    description: row.description,
    tags: Array.isArray(row.tags) ? row.tags : [],
    visibility: row.visibility,
    payload: row.payload,
    byteSize: row.byteSize,
    isOwner: isActorOwner(row, actor),
    isAnonymous: row.userId === null,
    expiresAt: effectiveExpires ? effectiveExpires.toISOString() : null,
    lastTouchedAt: row.lastTouchedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function createToolSave(input: {
  actor: SaveActor;
  toolId: string;
  definitionKey: string;
  toolSlug: string | null;
  toolName: string | null;
  title: string;
  description: string;
  tags: string[];
  visibility: ToolSaveVisibility;
  payload: ToolSavePayload;
  byteSize: number;
  now?: Date;
}): Promise<{ save: ToolSaveRecord; used: number; limit: number }> {
  const now = input.now ?? new Date();
  const isAuthenticated = Boolean(input.actor.userId);
  const limit = isAuthenticated ? SIGNED_IN_SAVE_LIMIT : ANON_SAVE_LIMIT;
  const ownerKey = isAuthenticated ? `tool-save:user:${input.actor.userId}` : `tool-save:anon:${input.actor.anonHash}`;

  if (!isAuthenticated && !input.actor.anonHash) {
    throw new Error("Anonymous session hash is required to create an anonymous save.");
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${ownerKey}, 0))`);

    const countRows = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(toolSavesTable)
      .where(
        and(
          ownerCondition(input.actor.userId, isAuthenticated ? null : input.actor.anonHash),
          activeNonExpiredCondition(now),
        ),
      );
    const activeCount = Number(countRows[0]?.count ?? 0);
    if (activeCount >= limit) {
      throw new ToolSaveQuotaError(activeCount, limit, isAuthenticated);
    }

    const expiresAt = isAuthenticated ? null : new Date(now.getTime() + ANON_TTL_MS);

    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = generateSaveSlug();
      const id = randomUUID();
      try {
        const [inserted] = await tx
          .insert(toolSavesTable)
          .values({
            id,
            slug,
            toolId: input.toolId,
            definitionKey: input.definitionKey,
            userId: isAuthenticated ? input.actor.userId : null,
            anonHash: isAuthenticated ? null : input.actor.anonHash,
            title: input.title,
            description: input.description,
            tags: input.tags,
            visibility: input.visibility,
            payload: input.payload,
            byteSize: input.byteSize,
            status: "active",
            expiresAt,
            lastTouchedAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        if (!inserted) throw new Error("Failed to insert tool save.");
        return {
          save: toToolSaveRecord(inserted, { toolSlug: input.toolSlug, toolName: input.toolName }, input.actor),
          used: activeCount + 1,
          limit,
        };
      } catch (error) {
        if (isUniqueSlugViolation(error) && attempt < 4) continue;
        throw error;
      }
    }

    throw new Error("Could not generate a unique save slug.");
  });
}

export async function listOwnedToolSaves(
  actor: SaveActor,
  now = new Date(),
): Promise<{
  saves: OwnedToolSaveSummary[];
  used: number;
  limit: number;
  isAuthenticated: boolean;
  unclaimedAnonCount: number;
}> {
  const isAuthenticated = Boolean(actor.userId);
  const limit = isAuthenticated ? SIGNED_IN_SAVE_LIMIT : ANON_SAVE_LIMIT;

  if (!actor.userId && !actor.anonHash) {
    return { saves: [], used: 0, limit, isAuthenticated, unclaimedAnonCount: 0 };
  }

  const rows = await db
    .select({
      save: toolSavesTable,
      toolSlug: managedToolsTable.slug,
      toolName: managedToolsTable.name,
    })
    .from(toolSavesTable)
    .leftJoin(managedToolsTable, eq(managedToolsTable.toolId, toolSavesTable.toolId))
    .where(and(ownerCondition(actor.userId, isAuthenticated ? null : actor.anonHash), activeNonExpiredCondition(now)))
    .orderBy(desc(toolSavesTable.updatedAt));

  let unclaimedAnonCount = 0;
  if (isAuthenticated && actor.anonHash) {
    const anonCountRows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(toolSavesTable)
      .where(
        and(isNull(toolSavesTable.userId), eq(toolSavesTable.anonHash, actor.anonHash), activeNonExpiredCondition(now)),
      );
    unclaimedAnonCount = Number(anonCountRows[0]?.count ?? 0);
  }

  const saves: OwnedToolSaveSummary[] = rows.map(({ save, toolSlug, toolName }) => {
    const record = toToolSaveRecord(save, { toolSlug: toolSlug ?? save.definitionKey, toolName }, actor);
    const { payload: _payload, ...summary } = record;
    return summary;
  });

  return {
    saves,
    used: saves.length,
    limit,
    isAuthenticated,
    unclaimedAnonCount,
  };
}

export async function getToolSaveBySlug(
  slug: string,
  actor: SaveActor,
  options?: { toolId?: string; now?: Date; touch?: boolean },
): Promise<ToolSaveRecord | null> {
  const now = options?.now ?? new Date();
  const rows = await db
    .select({
      save: toolSavesTable,
      toolSlug: managedToolsTable.slug,
      toolName: managedToolsTable.name,
    })
    .from(toolSavesTable)
    .leftJoin(managedToolsTable, eq(managedToolsTable.toolId, toolSavesTable.toolId))
    .where(
      and(
        eq(toolSavesTable.slug, slug),
        ...(options?.toolId ? [eq(toolSavesTable.toolId, options.toolId)] : []),
        activeNonExpiredCondition(now),
      ),
    )
    .limit(1);

  const match = rows[0];
  if (!match) return null;

  const isOwner = isActorOwner(match.save, actor);
  if (match.save.visibility === "private" && !isOwner) {
    return null;
  }

  let effectiveExpiresAt = match.save.expiresAt;
  const shouldTouch = options?.touch !== false;
  if (
    shouldTouch &&
    match.save.userId === null &&
    now.getTime() - match.save.lastTouchedAt.getTime() >= TOUCH_THROTTLE_MS
  ) {
    const nextExpires = new Date(now.getTime() + ANON_TTL_MS);
    const threshold = new Date(now.getTime() - TOUCH_THROTTLE_MS);
    await db
      .update(toolSavesTable)
      .set({ lastTouchedAt: now, expiresAt: nextExpires })
      .where(
        and(
          eq(toolSavesTable.id, match.save.id),
          isNull(toolSavesTable.userId),
          lt(toolSavesTable.lastTouchedAt, threshold),
        ),
      );
    effectiveExpiresAt = nextExpires;
  }

  return toToolSaveRecord(
    match.save,
    { toolSlug: match.toolSlug ?? match.save.definitionKey, toolName: match.toolName },
    actor,
    effectiveExpiresAt,
  );
}

export async function updateToolSave(input: {
  slug: string;
  actor: SaveActor;
  title?: string;
  description?: string;
  tags?: string[];
  visibility?: ToolSaveVisibility;
  payload?: ToolSavePayload;
  byteSize?: number;
  now?: Date;
}): Promise<ToolSaveRecord> {
  const now = input.now ?? new Date();
  const rows = await db
    .select({
      save: toolSavesTable,
      toolSlug: managedToolsTable.slug,
      toolName: managedToolsTable.name,
    })
    .from(toolSavesTable)
    .leftJoin(managedToolsTable, eq(managedToolsTable.toolId, toolSavesTable.toolId))
    .where(and(eq(toolSavesTable.slug, input.slug), activeNonExpiredCondition(now)))
    .limit(1);

  const match = rows[0];
  if (!match) throw new ToolSaveNotFoundError();

  const isOwner = isActorOwner(match.save, input.actor);
  if (!isOwner) {
    if (match.save.visibility === "private") throw new ToolSaveNotFoundError();
    throw new ToolSaveForbiddenError();
  }

  const nextExpiresAt = match.save.userId === null ? new Date(now.getTime() + ANON_TTL_MS) : null;
  const [updated] = await db
    .update(toolSavesTable)
    .set({
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
      ...(input.byteSize !== undefined ? { byteSize: input.byteSize } : {}),
      expiresAt: nextExpiresAt,
      lastTouchedAt: now,
      updatedAt: now,
    })
    .where(eq(toolSavesTable.id, match.save.id))
    .returning();

  if (!updated) throw new ToolSaveNotFoundError();
  return toToolSaveRecord(
    updated,
    { toolSlug: match.toolSlug ?? updated.definitionKey, toolName: match.toolName },
    input.actor,
  );
}

export async function softDeleteToolSave(slug: string, actor: SaveActor, now = new Date()): Promise<void> {
  const rows = await db
    .select()
    .from(toolSavesTable)
    .where(and(eq(toolSavesTable.slug, slug), activeNonExpiredCondition(now)))
    .limit(1);

  const row = rows[0];
  if (!row) throw new ToolSaveNotFoundError();

  const isOwner = isActorOwner(row, actor);
  if (!isOwner) {
    if (row.visibility === "private") throw new ToolSaveNotFoundError();
    throw new ToolSaveForbiddenError();
  }

  await db.update(toolSavesTable).set({ status: "deleted", updatedAt: now }).where(eq(toolSavesTable.id, row.id));
}

export async function claimAnonymousSaves(
  userId: string,
  anonHash: string | null,
  now = new Date(),
): Promise<{ claimedCount: number; overflowCount: number; used: number; limit: number }> {
  if (!anonHash) {
    const existingRows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(toolSavesTable)
      .where(and(eq(toolSavesTable.userId, userId), activeNonExpiredCondition(now)));
    return {
      claimedCount: 0,
      overflowCount: 0,
      used: Number(existingRows[0]?.count ?? 0),
      limit: SIGNED_IN_SAVE_LIMIT,
    };
  }

  return db.transaction(async (tx) => {
    const locks = [`tool-save:user:${userId}`, `tool-save:anon:${anonHash}`].sort();
    for (const lockKey of locks) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
    }

    const existingRows = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(toolSavesTable)
      .where(and(eq(toolSavesTable.userId, userId), activeNonExpiredCondition(now)));
    const existing = Number(existingRows[0]?.count ?? 0);
    const capacity = Math.max(0, SIGNED_IN_SAVE_LIMIT - existing);

    const anonRows = await tx
      .select({ id: toolSavesTable.id })
      .from(toolSavesTable)
      .where(and(isNull(toolSavesTable.userId), eq(toolSavesTable.anonHash, anonHash), activeNonExpiredCondition(now)))
      .orderBy(desc(toolSavesTable.updatedAt));

    const toClaim = anonRows.slice(0, capacity).map((row) => row.id);
    const overflowCount = Math.max(0, anonRows.length - toClaim.length);

    if (toClaim.length > 0) {
      await tx
        .update(toolSavesTable)
        .set({
          userId,
          anonHash: null,
          expiresAt: null,
          updatedAt: now,
        })
        .where(inArray(toolSavesTable.id, toClaim));
    }

    return {
      claimedCount: toClaim.length,
      overflowCount,
      used: existing + toClaim.length,
      limit: SIGNED_IN_SAVE_LIMIT,
    };
  });
}

export async function reportToolSave(input: {
  slug: string;
  reporterHash: string;
  reason: ToolSaveReportReason;
  note: string;
  now?: Date;
}): Promise<{ reported: boolean; flagged: boolean }> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: toolSavesTable.id, visibility: toolSavesTable.visibility })
      .from(toolSavesTable)
      .where(and(eq(toolSavesTable.slug, input.slug), activeNonExpiredCondition(now)))
      .limit(1);

    const save = rows[0];
    if (!save || save.visibility === "private") {
      throw new ToolSaveNotFoundError();
    }

    await tx
      .insert(toolSaveReportsTable)
      .values({
        id: randomUUID(),
        saveId: save.id,
        reporterHash: input.reporterHash,
        reason: input.reason,
        note: input.note,
        createdAt: now,
      })
      .onConflictDoNothing({ target: [toolSaveReportsTable.saveId, toolSaveReportsTable.reporterHash] });

    const countRows = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(toolSaveReportsTable)
      .where(eq(toolSaveReportsTable.saveId, save.id));
    const reportCount = Number(countRows[0]?.count ?? 0);

    let flagged = false;
    if (reportCount >= AUTO_FLAG_REPORT_THRESHOLD) {
      await tx
        .update(toolSavesTable)
        .set({ status: "flagged", updatedAt: now })
        .where(and(eq(toolSavesTable.id, save.id), eq(toolSavesTable.status, "active")));
      flagged = true;
    }

    return { reported: true, flagged };
  });
}

export async function purgeExpiredAndDeletedSaves(
  now = new Date(),
  options?: { batchSize?: number; maxBatches?: number },
): Promise<{ expiredDeleted: number; softDeletedPurged: number }> {
  const batchSize = Math.max(1, Math.min(options?.batchSize ?? 500, 1000));
  const maxBatches = Math.max(1, Math.min(options?.maxBatches ?? 20, 100));
  const deletedCutoff = new Date(now.getTime() - SOFT_DELETE_RETENTION_DAYS * 24 * 60 * 60 * 1000);

  let expiredDeleted = 0;
  for (let i = 0; i < maxBatches; i++) {
    const batch = await db
      .select({ id: toolSavesTable.id })
      .from(toolSavesTable)
      .where(
        and(isNull(toolSavesTable.userId), isNotNull(toolSavesTable.expiresAt), lte(toolSavesTable.expiresAt, now)),
      )
      .limit(batchSize);
    if (batch.length === 0) break;
    await db.delete(toolSavesTable).where(
      inArray(
        toolSavesTable.id,
        batch.map((row) => row.id),
      ),
    );
    expiredDeleted += batch.length;
    if (batch.length < batchSize) break;
  }

  let softDeletedPurged = 0;
  for (let i = 0; i < maxBatches; i++) {
    const batch = await db
      .select({ id: toolSavesTable.id })
      .from(toolSavesTable)
      .where(and(eq(toolSavesTable.status, "deleted"), lte(toolSavesTable.updatedAt, deletedCutoff)))
      .limit(batchSize);
    if (batch.length === 0) break;
    await db.delete(toolSavesTable).where(
      inArray(
        toolSavesTable.id,
        batch.map((row) => row.id),
      ),
    );
    softDeletedPurged += batch.length;
    if (batch.length < batchSize) break;
  }

  return { expiredDeleted, softDeletedPurged };
}

export type AdminToolSaveFilter = "flagged" | "reported" | "active" | "deleted" | "all";

export type AdminToolSaveItem = {
  id: string;
  slug: string;
  toolId: string;
  toolName: string;
  toolSlug: string;
  title: string;
  description: string;
  tags: string[];
  visibility: ToolSaveVisibility;
  status: ToolSaveStatus;
  byteSize: number;
  isAnonymous: boolean;
  ownerEmail: string | null;
  ownerName: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  payload: ToolSavePayload;
  reports: Array<{
    id: string;
    reason: ToolSaveReportReason;
    note: string;
    createdAt: string;
  }>;
};

export async function listAdminToolSaves(options: {
  filter?: AdminToolSaveFilter;
  search?: string;
  limit?: number;
}): Promise<{
  items: AdminToolSaveItem[];
  counts: { flagged: number; reported: number; active: number; deleted: number };
}> {
  const filter = options.filter ?? "flagged";
  const limit = Math.max(1, Math.min(options.limit ?? 50, 100));
  const search = options.search?.trim() ?? "";

  const reportedSubquery = db
    .select({ saveId: toolSaveReportsTable.saveId })
    .from(toolSaveReportsTable)
    .groupBy(toolSaveReportsTable.saveId);

  const conditions = [];
  if (filter === "flagged") {
    conditions.push(eq(toolSavesTable.status, "flagged"));
  } else if (filter === "reported") {
    conditions.push(inArray(toolSavesTable.id, reportedSubquery));
  } else if (filter === "active") {
    conditions.push(eq(toolSavesTable.status, "active"));
  } else if (filter === "deleted") {
    conditions.push(eq(toolSavesTable.status, "deleted"));
  }

  if (search) {
    const pattern = `%${search}%`;
    conditions.push(
      or(
        ilike(toolSavesTable.slug, pattern),
        ilike(toolSavesTable.title, pattern),
        ilike(toolSavesTable.toolId, pattern),
        ilike(toolSavesTable.definitionKey, pattern),
      ),
    );
  }

  const [rows, statusCounts, reportedCountRows] = await Promise.all([
    db
      .select({
        save: toolSavesTable,
        toolName: managedToolsTable.name,
        toolSlug: managedToolsTable.slug,
        ownerEmail: authUser.email,
        ownerName: authUser.name,
      })
      .from(toolSavesTable)
      .leftJoin(managedToolsTable, eq(managedToolsTable.toolId, toolSavesTable.toolId))
      .leftJoin(authUser, eq(authUser.id, toolSavesTable.userId))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(toolSavesTable.updatedAt))
      .limit(limit),
    db
      .select({ status: toolSavesTable.status, count: sql<number>`count(*)::int` })
      .from(toolSavesTable)
      .groupBy(toolSavesTable.status),
    db.select({ count: sql<number>`count(distinct ${toolSaveReportsTable.saveId})::int` }).from(toolSaveReportsTable),
  ]);

  const saveIds = rows.map((row) => row.save.id);
  const reportRows =
    saveIds.length > 0
      ? await db
          .select()
          .from(toolSaveReportsTable)
          .where(inArray(toolSaveReportsTable.saveId, saveIds))
          .orderBy(desc(toolSaveReportsTable.createdAt))
      : [];

  const reportsBySave = new Map<string, AdminToolSaveItem["reports"]>();
  for (const report of reportRows) {
    const list = reportsBySave.get(report.saveId) ?? [];
    list.push({
      id: report.id,
      reason: report.reason,
      note: report.note,
      createdAt: report.createdAt.toISOString(),
    });
    reportsBySave.set(report.saveId, list);
  }

  const counts = { flagged: 0, reported: Number(reportedCountRows[0]?.count ?? 0), active: 0, deleted: 0 };
  for (const entry of statusCounts) {
    if (entry.status === "flagged") counts.flagged = Number(entry.count);
    if (entry.status === "active") counts.active = Number(entry.count);
    if (entry.status === "deleted") counts.deleted = Number(entry.count);
  }

  const items: AdminToolSaveItem[] = rows.map(({ save, toolName, toolSlug, ownerEmail, ownerName }) => ({
    id: save.id,
    slug: save.slug,
    toolId: save.toolId,
    toolName: toolName ?? save.definitionKey,
    toolSlug: toolSlug ?? save.definitionKey,
    title: save.title,
    description: save.description,
    tags: Array.isArray(save.tags) ? save.tags : [],
    visibility: save.visibility,
    status: save.status,
    byteSize: save.byteSize,
    isAnonymous: save.userId === null,
    ownerEmail: ownerEmail ?? null,
    ownerName: ownerName ?? null,
    expiresAt: save.expiresAt ? save.expiresAt.toISOString() : null,
    createdAt: save.createdAt.toISOString(),
    updatedAt: save.updatedAt.toISOString(),
    payload: save.payload,
    reports: reportsBySave.get(save.id) ?? [],
  }));

  return { items, counts };
}

export async function moderateToolSave(input: {
  saveId: string;
  action: "restore" | "delete";
  actorUserId: string;
  now?: Date;
}): Promise<{ id: string; slug: string; status: ToolSaveStatus }> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(toolSavesTable).where(eq(toolSavesTable.id, input.saveId)).limit(1);

    if (!existing) throw new ToolSaveNotFoundError("Saved snapshot not found.");

    if (input.action === "restore") {
      const nextExpiresAt =
        existing.userId === null
          ? new Date(Math.max(existing.expiresAt?.getTime() ?? 0, now.getTime() + ANON_TTL_MS))
          : null;
      await tx
        .update(toolSavesTable)
        .set({
          status: "active",
          expiresAt: nextExpiresAt,
          lastTouchedAt: now,
          updatedAt: now,
        })
        .where(eq(toolSavesTable.id, existing.id));
      await tx.delete(toolSaveReportsTable).where(eq(toolSaveReportsTable.saveId, existing.id));
      await tx.insert(auditEventsTable).values({
        id: randomUUID(),
        actorUserId: input.actorUserId,
        action: "tool_save.restore",
        targetType: "tool_save",
        targetId: existing.id,
        metadata: { slug: existing.slug, toolId: existing.toolId, previousStatus: existing.status },
      });
      return { id: existing.id, slug: existing.slug, status: "active" };
    }

    await tx
      .update(toolSavesTable)
      .set({ status: "deleted", updatedAt: now })
      .where(eq(toolSavesTable.id, existing.id));
    await tx.insert(auditEventsTable).values({
      id: randomUUID(),
      actorUserId: input.actorUserId,
      action: "tool_save.delete",
      targetType: "tool_save",
      targetId: existing.id,
      metadata: { slug: existing.slug, toolId: existing.toolId, previousStatus: existing.status },
    });
    return { id: existing.id, slug: existing.slug, status: "deleted" };
  });
}

import "dotenv/config";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { eq, inArray } from "drizzle-orm";
import {
  auditEventsTable,
  authUser,
  db,
  isDatabaseConfigured,
  managedToolsTable,
  toolSaveReportsTable,
  toolSavesTable,
} from "../db/index.ts";
import { ANON_SAVE_LIMIT, ANON_TTL_MS, SIGNED_IN_SAVE_LIMIT } from "../lib/tool-saves/constants.ts";
import { checkCreateSaveRateLimit } from "../lib/tool-saves/rateLimit.ts";
import {
  claimAnonymousSaves,
  createToolSave,
  getToolSaveBySlug,
  listAdminToolSaves,
  listOwnedToolSaves,
  moderateToolSave,
  purgeExpiredAndDeletedSaves,
  reportToolSave,
  softDeleteToolSave,
  ToolSaveForbiddenError,
  ToolSaveNotFoundError,
  ToolSaveQuotaError,
  updateToolSave,
} from "../lib/tool-saves/repository.ts";
import { mintAnonSession } from "../lib/tool-saves/session.ts";
import { POST as maintenancePost } from "../app/api/internal/saves/maintenance/route.ts";

const hasDb = isDatabaseConfigured();
const describeDb = hasDb ? describe : describe.skip;

const testPrefix = `test-save-${randomUUID().slice(0, 8)}`;
const createdSaveIds = [];
const createdUserIds = [];
const createdAuditIds = [];
let fixtureToolId = "";
let fixtureToolSlug = "";

const samplePayload = { v: 1, input: { text: 'print("hello canopy")' }, settings: {} };
const sampleBytes = new TextEncoder().encode(JSON.stringify(samplePayload)).byteLength;

describeDb("tool-saves database lifecycle, quotas, TTL, claiming, reporting, and moderation", () => {
  beforeAll(async () => {
    const [tool] = await db
      .select({ toolId: managedToolsTable.toolId, slug: managedToolsTable.slug })
      .from(managedToolsTable)
      .where(eq(managedToolsTable.app, "devtools"))
      .limit(1);
    if (!tool) throw new Error("Expected at least one devtools row in managed_tools for lifecycle tests.");
    fixtureToolId = tool.toolId;
    fixtureToolSlug = tool.slug ?? tool.toolId.split(".")[1] ?? "tool";
  });

  afterAll(async () => {
    if (createdSaveIds.length > 0) {
      await db.delete(toolSavesTable).where(inArray(toolSavesTable.id, createdSaveIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(auditEventsTable).where(inArray(auditEventsTable.actorUserId, createdUserIds));
      await db.delete(authUser).where(inArray(authUser.id, createdUserIds));
    }
    if (createdAuditIds.length > 0) {
      await db.delete(auditEventsTable).where(inArray(auditEventsTable.id, createdAuditIds));
    }
  });

  async function createFixtureUser(suffix) {
    const id = `${testPrefix}-user-${suffix}`;
    await db.insert(authUser).values({
      id,
      name: `Test User ${suffix}`,
      email: `${id}@example.test`,
      emailVerified: true,
      status: "active",
    });
    createdUserIds.push(id);
    return id;
  }

  test("enforces concurrent 5-save anonymous quota and frees slot on delete", async () => {
    const anon = mintAnonSession();
    const actor = { userId: null, anonToken: anon.token, anonHash: anon.anonHash };

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, index) =>
        createToolSave({
          actor,
          toolId: fixtureToolId,
          definitionKey: fixtureToolSlug,
          toolSlug: fixtureToolSlug,
          toolName: "Fixture Tool",
          title: `Anon parallel ${index}`,
          description: "",
          tags: ["test"],
          visibility: "public",
          payload: samplePayload,
          byteSize: sampleBytes,
        }),
      ),
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    for (const item of fulfilled) createdSaveIds.push(item.value.save.id);

    expect(fulfilled).toHaveLength(ANON_SAVE_LIMIT);
    expect(rejected).toHaveLength(3);
    for (const item of rejected) {
      expect(item.reason).toBeInstanceOf(ToolSaveQuotaError);
    }

    // Deleting one save immediately frees a quota slot.
    await softDeleteToolSave(fulfilled[0].value.save.slug, actor);
    const replacement = await createToolSave({
      actor,
      toolId: fixtureToolId,
      definitionKey: fixtureToolSlug,
      toolSlug: fixtureToolSlug,
      toolName: "Fixture Tool",
      title: "Anon replacement",
      description: "",
      tags: [],
      visibility: "unlisted",
      payload: samplePayload,
      byteSize: sampleBytes,
    });
    createdSaveIds.push(replacement.save.id);
    expect(replacement.used).toBe(ANON_SAVE_LIMIT);
  });

  test("enforces session-private isolation and owner-only update/delete", async () => {
    const ownerAnon = mintAnonSession();
    const strangerAnon = mintAnonSession();
    const ownerActor = { userId: null, anonToken: ownerAnon.token, anonHash: ownerAnon.anonHash };
    const strangerActor = { userId: null, anonToken: strangerAnon.token, anonHash: strangerAnon.anonHash };

    const created = await createToolSave({
      actor: ownerActor,
      toolId: fixtureToolId,
      definitionKey: fixtureToolSlug,
      toolSlug: fixtureToolSlug,
      toolName: "Fixture Tool",
      title: "Session secret",
      description: "Browser only",
      tags: [],
      visibility: "private",
      payload: samplePayload,
      byteSize: sampleBytes,
    });
    createdSaveIds.push(created.save.id);

    // Owner reads it; stranger gets null (404).
    const ownerRead = await getToolSaveBySlug(created.save.slug, ownerActor);
    expect(ownerRead?.isOwner).toBe(true);
    expect(ownerRead?.title).toBe("Session secret");
    expect(await getToolSaveBySlug(created.save.slug, strangerActor)).toBeNull();

    // Stranger cannot mutate private save (404 — does not leak existence).
    await expect(
      updateToolSave({ slug: created.save.slug, actor: strangerActor, title: "Hacked" }),
    ).rejects.toBeInstanceOf(ToolSaveNotFoundError);

    // Owner switches to public; stranger can read, still cannot mutate (403).
    const updated = await updateToolSave({ slug: created.save.slug, actor: ownerActor, visibility: "public" });
    expect(updated.visibility).toBe("public");
    const strangerPublicRead = await getToolSaveBySlug(created.save.slug, strangerActor);
    expect(strangerPublicRead?.isOwner).toBe(false);
    await expect(
      updateToolSave({ slug: created.save.slug, actor: strangerActor, title: "Hacked" }),
    ).rejects.toBeInstanceOf(ToolSaveForbiddenError);
  });

  test("handles 30-day sliding TTL, 24h throttled view touch, and expiry purge", async () => {
    const anon = mintAnonSession();
    const actor = { userId: null, anonToken: anon.token, anonHash: anon.anonHash };
    const createdAt = new Date("2026-01-01T00:00:00.000Z");

    const created = await createToolSave({
      actor,
      toolId: fixtureToolId,
      definitionKey: fixtureToolSlug,
      toolSlug: fixtureToolSlug,
      toolName: "Fixture Tool",
      title: "TTL check",
      description: "",
      tags: [],
      visibility: "public",
      payload: samplePayload,
      byteSize: sampleBytes,
      now: createdAt,
    });
    createdSaveIds.push(created.save.id);

    // View 2 hours later: within 24h throttle -> expiresAt unchanged.
    const twoHoursLater = new Date(createdAt.getTime() + 2 * 60 * 60 * 1000);
    const earlyRead = await getToolSaveBySlug(created.save.slug, actor, { now: twoHoursLater });
    expect(earlyRead?.expiresAt).toBe(new Date(createdAt.getTime() + ANON_TTL_MS).toISOString());

    // View 25 hours later: exceeds 24h throttle -> expiresAt slides forward 30d.
    const twentyFiveHoursLater = new Date(createdAt.getTime() + 25 * 60 * 60 * 1000);
    const touchedRead = await getToolSaveBySlug(created.save.slug, actor, { now: twentyFiveHoursLater });
    expect(touchedRead?.expiresAt).toBe(new Date(twentyFiveHoursLater.getTime() + ANON_TTL_MS).toISOString());

    // After 31 days without touch -> unavailable (null) and removed by purge.
    const pastExpiry = new Date(twentyFiveHoursLater.getTime() + ANON_TTL_MS + 60_000);
    expect(await getToolSaveBySlug(created.save.slug, actor, { now: pastExpiry })).toBeNull();
    const purgeResult = await purgeExpiredAndDeletedSaves(pastExpiry);
    expect(purgeResult.expiredDeleted).toBeGreaterThanOrEqual(1);
  });

  test("enforces 10-save signed-in quota and handles full + overflow claim-on-login", async () => {
    const userId = await createFixtureUser("claim");
    const userActor = { userId, anonToken: null, anonHash: null };

    // Create 8 signed-in saves.
    for (let i = 0; i < 8; i++) {
      const res = await createToolSave({
        actor: userActor,
        toolId: fixtureToolId,
        definitionKey: fixtureToolSlug,
        toolSlug: fixtureToolSlug,
        toolName: "Fixture Tool",
        title: `Account save ${i}`,
        description: "",
        tags: [],
        visibility: "private",
        payload: samplePayload,
        byteSize: sampleBytes,
      });
      createdSaveIds.push(res.save.id);
      expect(res.save.expiresAt).toBeNull();
    }

    // Create 4 anonymous saves.
    const anon = mintAnonSession();
    const anonActor = { userId: null, anonToken: anon.token, anonHash: anon.anonHash };
    for (let i = 0; i < 4; i++) {
      const res = await createToolSave({
        actor: anonActor,
        toolId: fixtureToolId,
        definitionKey: fixtureToolSlug,
        toolSlug: fixtureToolSlug,
        toolName: "Fixture Tool",
        title: `Anon to claim ${i}`,
        description: "",
        tags: [],
        visibility: "public",
        payload: samplePayload,
        byteSize: sampleBytes,
        now: new Date(Date.now() + i * 1000),
      });
      createdSaveIds.push(res.save.id);
    }

    // Listing while logged in with anon cookie reports 4 unclaimed saves.
    const listedBefore = await listOwnedToolSaves({ userId, anonToken: anon.token, anonHash: anon.anonHash });
    expect(listedBefore.used).toBe(8);
    expect(listedBefore.limit).toBe(SIGNED_IN_SAVE_LIMIT);
    expect(listedBefore.unclaimedAnonCount).toBe(4);

    // Claim transfers 2 newest (reaching 10) and leaves 2 as overflow.
    const claimed = await claimAnonymousSaves(userId, anon.anonHash);
    expect(claimed).toEqual({ claimedCount: 2, overflowCount: 2, used: 10, limit: 10 });

    // 11th save is rejected by signed-in quota.
    await expect(
      createToolSave({
        actor: userActor,
        toolId: fixtureToolId,
        definitionKey: fixtureToolSlug,
        toolSlug: fixtureToolSlug,
        toolName: "Fixture Tool",
        title: "Eleventh save",
        description: "",
        tags: [],
        visibility: "public",
        payload: samplePayload,
        byteSize: sampleBytes,
      }),
    ).rejects.toBeInstanceOf(ToolSaveQuotaError);
  });

  test("deduplicates abuse reports, auto-flags at 3 reporters, and supports admin restore/delete with audit log", async () => {
    const adminUserId = await createFixtureUser("admin-mod");
    const anon = mintAnonSession();
    const actor = { userId: null, anonToken: anon.token, anonHash: anon.anonHash };

    const created = await createToolSave({
      actor,
      toolId: fixtureToolId,
      definitionKey: fixtureToolSlug,
      toolSlug: fixtureToolSlug,
      toolName: "Fixture Tool",
      title: "Report target",
      description: "",
      tags: [],
      visibility: "public",
      payload: samplePayload,
      byteSize: sampleBytes,
    });
    createdSaveIds.push(created.save.id);

    // Same reporter twice does not double-count.
    expect(
      await reportToolSave({ slug: created.save.slug, reporterHash: "rep-1", reason: "spam", note: "Spam" }),
    ).toEqual({ reported: true, flagged: false });
    expect(
      await reportToolSave({ slug: created.save.slug, reporterHash: "rep-1", reason: "spam", note: "Duplicate" }),
    ).toEqual({ reported: true, flagged: false });
    expect(
      await reportToolSave({ slug: created.save.slug, reporterHash: "rep-2", reason: "phishing", note: "Phish" }),
    ).toEqual({ reported: true, flagged: false });

    // 3rd distinct reporter auto-flags and hides from public reads.
    expect(
      await reportToolSave({ slug: created.save.slug, reporterHash: "rep-3", reason: "malware", note: "Malware" }),
    ).toEqual({ reported: true, flagged: true });
    expect(await getToolSaveBySlug(created.save.slug, actor)).toBeNull();

    // Appears in Admin flagged queue with 3 reports.
    const adminQueue = await listAdminToolSaves({ filter: "flagged", search: created.save.slug });
    expect(adminQueue.items.some((item) => item.id === created.save.id && item.reports.length === 3)).toBe(true);

    // Admin restores -> active again, reports cleared, audit event written.
    const restored = await moderateToolSave({ saveId: created.save.id, action: "restore", actorUserId: adminUserId });
    expect(restored.status).toBe("active");
    expect(await getToolSaveBySlug(created.save.slug, actor)).not.toBeNull();
    const remainingReports = await db
      .select()
      .from(toolSaveReportsTable)
      .where(eq(toolSaveReportsTable.saveId, created.save.id));
    expect(remainingReports).toHaveLength(0);

    // Admin deletes -> hidden again, audit log has both events.
    const deleted = await moderateToolSave({ saveId: created.save.id, action: "delete", actorUserId: adminUserId });
    expect(deleted.status).toBe("deleted");
    expect(await getToolSaveBySlug(created.save.slug, actor)).toBeNull();

    const audits = await db.select().from(auditEventsTable).where(eq(auditEventsTable.targetId, created.save.id));
    expect(audits.map((a) => a.action).sort()).toEqual(["tool_save.delete", "tool_save.restore"]);
  });

  test("enforces burst create rate limit (5 / 10 min) and maintenance endpoint auth", async () => {
    const ipHash = `${testPrefix}-ip`;
    const ownerKey = `anon:${testPrefix}`;
    for (let i = 0; i < 5; i++) {
      const res = await checkCreateSaveRateLimit({ ipHash, ownerKey });
      expect(res.allowed).toBe(true);
    }
    const blocked = await checkCreateSaveRateLimit({ ipHash, ownerKey });
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    }

    const previousSecret = process.env.SCHEDULER_SECRET;
    process.env.SCHEDULER_SECRET = "test-scheduler-secret-token";
    try {
      const unauth = await maintenancePost(
        new Request("http://localhost:5000/api/internal/saves/maintenance", {
          method: "POST",
          headers: { authorization: "Bearer wrong-token" },
        }),
      );
      expect(unauth.status).toBe(401);

      const ok = await maintenancePost(
        new Request("http://localhost:5000/api/internal/saves/maintenance", {
          method: "POST",
          headers: { authorization: "Bearer test-scheduler-secret-token" },
        }),
      );
      expect(ok.status).toBe(200);
      const body = await ok.json();
      expect(typeof body.expiredDeleted).toBe("number");
      expect(typeof body.softDeletedPurged).toBe("number");
    } finally {
      if (previousSecret === undefined) delete process.env.SCHEDULER_SECRET;
      else process.env.SCHEDULER_SECRET = previousSecret;
    }
  });
});

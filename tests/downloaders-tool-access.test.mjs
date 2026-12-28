import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ configured: true, rows: [], queries: 0, failure: false }));

vi.mock("@/db/index.ts", async () => {
  const { managedToolsTable } = await vi.importActual("../db/schema.ts");
  const { eq } = await vi.importActual("drizzle-orm");
  return {
    eq,
    managedToolsTable,
    isDatabaseConfigured: () => state.configured,
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => {
              state.queries++;
              if (state.failure) throw new Error("Database unavailable");
              return state.rows;
            },
          }),
        }),
      }),
    },
  };
});

const { downloaderUnavailableResponse, isDownloaderToolAvailable } = await import("@/lib/downloaders/toolAccess.ts");

const TTL_MS = 60_000;
// The availability cache is module-level; each test moves past every earlier entry's expiry.
let clock = 0;
const freshTime = () => (clock += 10 * TTL_MS);

beforeEach(() => {
  state.configured = true;
  state.rows = [];
  state.queries = 0;
  state.failure = false;
});

test("a downloaders tool is available only when its row is enabled and not archived", async () => {
  state.rows = [{ enabled: true, archived: false }];
  expect(await isDownloaderToolAvailable("downloaders.terabox", freshTime())).toBe(true);

  for (const rows of [[], [{ enabled: false, archived: false }], [{ enabled: true, archived: true }]]) {
    state.rows = rows;
    expect(await isDownloaderToolAvailable("downloaders.terabox", freshTime())).toBe(false);
  }
});

test("availability is cached for 60s, shared by concurrent callers, then re-read", async () => {
  const start = freshTime();
  state.rows = [{ enabled: true, archived: false }];
  const [first, concurrent] = await Promise.all([
    isDownloaderToolAvailable("downloaders.terabox", start),
    isDownloaderToolAvailable("downloaders.terabox", start),
  ]);
  expect([first, concurrent]).toEqual([true, true]);
  state.rows = [];
  expect(await isDownloaderToolAvailable("downloaders.terabox", start + TTL_MS - 1)).toBe(true);
  expect(state.queries).toBe(1);

  expect(await isDownloaderToolAvailable("downloaders.terabox", start + TTL_MS)).toBe(false);
  expect(state.queries).toBe(2);
});

test("a failed lookup is not cached", async () => {
  const start = freshTime();
  state.failure = true;
  await expect(isDownloaderToolAvailable("downloaders.terabox", start)).rejects.toThrow("Database unavailable");
  state.failure = false;
  state.rows = [{ enabled: true, archived: false }];
  expect(await isDownloaderToolAvailable("downloaders.terabox", start + 1)).toBe(true);
  expect(state.queries).toBe(2);
});

test("a missing database fails closed without querying", async () => {
  state.rows = [{ enabled: true, archived: false }];
  state.configured = false;
  expect(await isDownloaderToolAvailable("downloaders.terabox", freshTime())).toBe(false);
  expect(state.queries).toBe(0);
});

test("the unavailable response is an uncached 404 in the TeraBox error shape", async () => {
  const response = downloaderUnavailableResponse();
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ code: "TOOL_UNAVAILABLE", error: "This tool is not available." });
});

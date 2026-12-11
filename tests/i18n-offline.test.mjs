import { afterAll, expect, test, vi } from "vitest";
import { locales, localizeHref } from "@/lib/i18n/config.ts";
import { appendOfflineFallbacks } from "@/scripts/build-sw.mjs";

const state = vi.hoisted(() => {
  const previousSelf = globalThis.self;
  globalThis.self = { __SW_MANIFEST: [{ url: "/asset.js", revision: "asset-revision" }] };
  return { previousSelf, workerOptions: null };
});
vi.mock("@serwist/next/worker", () => ({ defaultCache: [] }));
vi.mock("serwist", () => ({
  NetworkOnly: class {},
  Serwist: class {
    constructor(options) {
      state.workerOptions = options;
    }
    addEventListeners() {}
  },
}));
await import("@/app/sw.ts");
afterAll(() => {
  globalThis.self = state.previousSelf;
});

test("offline navigation selects exactly its URL locale and never handles data requests", () => {
  const entries = state.workerOptions.fallbacks.entries;
  for (const locale of locales) {
    const request = {
      destination: "document",
      url: `https://example.test${localizeHref("/devtools/json-formatter?x=1", locale)}`,
    };
    expect(entries.filter(({ matcher }) => matcher({ request })).map(({ url }) => url)).toEqual([
      localizeHref("/offline", locale),
    ]);
    expect(entries.some(({ matcher }) => matcher({ request: { ...request, destination: "script" } }))).toBe(false);
  }
  const unknown = { destination: "document", url: "https://example.test/unknown/path" };
  expect(entries.filter(({ matcher }) => matcher({ request: unknown })).map(({ url }) => url)).toEqual(["/offline"]);
  expect(state.workerOptions.precacheOptions.fetchOptions.credentials).toBe("omit");
});

test("build precaches all locale fallbacks, retains assets and refreshes HTML with bundle revisions", () => {
  const assets = [{ url: "/_next/static/app.js", revision: "one" }];
  const first = appendOfflineFallbacks(assets);
  expect(first[0]).toEqual(assets[0]);
  expect(first.slice(1).map(({ url }) => url)).toEqual(locales.map((locale) => localizeHref("/offline", locale)));
  expect(new Set(first.slice(1).map(({ revision }) => revision)).size).toBe(1);
  const unchanged = appendOfflineFallbacks(assets);
  expect(unchanged).toEqual(first);
  const changed = appendOfflineFallbacks([{ ...assets[0], revision: "two" }]);
  expect(changed[1].revision).not.toBe(first[1].revision);
});

import { readFile } from "node:fs/promises";
import { beforeEach, expect, test, vi } from "vitest";

import { resetIpRateLimiter } from "../../lib/downloaders/terabox/rateLimit.ts";
import { parseToolSpec } from "../../lib/tool-framework/specSchema.ts";

const resolver = vi.hoisted(() => ({ resolve: null }));
vi.mock("../../lib/downloaders/terabox/resolver.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  resolveTeraBoxShare: (options) => resolver.resolve(options),
}));

const { TeraBoxResolverError } = await import("../../lib/downloaders/terabox/resolver.ts");
const { run } = await import("./run.server.ts");
const { readTeraBoxShare } = await import("./result.ts");

const migration = JSON.parse(await readFile(new URL("./migrations/20261228_01_create_terabox.json", import.meta.url)));
const SHARE_URL = "https://1024terabox.com/s/1abcdEFG";
const share = {
  shareKey: "abcdEFG",
  expiresAt: "2026-12-28T12:00:00.000Z",
  fileCount: 1,
  files: [
    {
      id: "1",
      name: "clip.mkv",
      path: "/clip.mkv",
      sizeBytes: 2048,
      mime: "video/x-matroska",
      kind: "video",
      extension: "mkv",
      playableInline: false,
      inlineHint: null,
      thumbnailUrl: null,
      streamUrl: null,
      downloadUrl: "/api/downloads/terabox/media/download-token",
      hlsUrl: "/api/downloads/terabox/media/hls-token",
    },
  ],
};

const context = (text, extra = {}) => ({
  input: { text, files: [] },
  settings: {},
  signal: new AbortController().signal,
  progress() {},
  async writeArtifact() {
    throw new Error("unused");
  },
  clientIp: "203.0.113.7",
  ...extra,
});

beforeEach(() => {
  resetIpRateLimiter();
  resolver.resolve = vi.fn(async () => share);
});

test("the migration creates the row with a valid downloaders spec and a message for every error it can raise", () => {
  const [create] = migration.operations;
  expect(create).toMatchObject({ op: "create", on: "managed_tools", data: { app: "downloaders", slug: "terabox" } });
  const parsed = parseToolSpec(create.data.spec);
  expect(parsed.ok, parsed.ok ? "" : parsed.issues.join("\n")).toBe(true);
  expect(parsed.spec).toMatchObject({
    toolId: migration.tool_id,
    app: "downloaders",
    category: "cloud-storage-downloaders",
  });
  const codes = [
    "invalid-url",
    "invalid-password",
    "rate-limited",
    "not-configured",
    "password-required",
    "verification-required",
    "share-not-found",
    "no-files",
    "upstream-failed",
    "missing-client",
  ];
  for (const code of codes) expect(parsed.spec.messages, code).toHaveProperty(`errors.${code}`);
});

test("refuses to mint links without the client IP the streaming routes bind them to", async () => {
  await expect(run(context(SHARE_URL, { clientIp: undefined }))).rejects.toMatchObject({ code: "missing-client" });
  expect(resolver.resolve).not.toHaveBeenCalled();
});

test("rejects non-TeraBox links and oversized passwords before contacting TeraBox", async () => {
  await expect(run(context("https://example.com/s/1abc"))).rejects.toMatchObject({ code: "invalid-url" });
  const longPassword = context(SHARE_URL);
  await expect(
    run({ ...longPassword, input: { ...longPassword.input, secondary: "x".repeat(33) } }),
  ).rejects.toMatchObject({ code: "invalid-password" });
  expect(resolver.resolve).not.toHaveBeenCalled();
});

test("resolves the share bound to the client IP and returns links the workspace accepts", async () => {
  const ctx = context(` ${SHARE_URL} `);
  const result = await run({ ...ctx, input: { ...ctx.input, secondary: " ab12 " } });
  expect(resolver.resolve).toHaveBeenCalledWith({
    url: SHARE_URL,
    password: "ab12",
    clientIp: "203.0.113.7",
    signal: ctx.signal,
  });
  expect(result).toEqual({ render: "none", teraBox: share });
  expect(readTeraBoxShare(result)).toEqual(share);
});

test("the workspace reader keeps media on the signed proxy and thumbnails on HTTPS TeraBox hosts", () => {
  const withFile = (patch) => ({ render: "none", teraBox: { ...share, files: [{ ...share.files[0], ...patch }] } });
  const teraBoxThumb = "https://data.terabox.app/thumbnail/abc?size=c360_u270";
  for (const field of ["streamUrl", "downloadUrl", "hlsUrl"]) {
    // Only the signed proxy may feed a player or download link, even a TeraBox CDN URL may not.
    expect(readTeraBoxShare(withFile({ [field]: teraBoxThumb }))).toBeNull();
  }
  expect(readTeraBoxShare(withFile({ thumbnailUrl: teraBoxThumb }))).not.toBeNull();
  expect(readTeraBoxShare(withFile({ thumbnailUrl: "https://evil.example/t.jpg" }))).toBeNull();
  expect(readTeraBoxShare(withFile({ thumbnailUrl: "http://data.terabox.app/thumbnail/abc" }))).toBeNull();
  expect(readTeraBoxShare(withFile({ thumbnailUrl: "/api/downloads/terabox/media/x" }))).toBeNull();
  expect(readTeraBoxShare({ render: "text", text: "", teraBox: share })).toBeNull();
});

test("maps resolver failures to tool errors with a retry hint only when retrying can help", async () => {
  resolver.resolve = async () => {
    throw new TeraBoxResolverError("PASSWORD_REQUIRED", "Password needed.", 401, false);
  };
  await expect(run(context(SHARE_URL))).rejects.toMatchObject({
    name: "ToolError",
    code: "password-required",
    message: "Password needed.",
    recovery: undefined,
  });

  resolver.resolve = async () => {
    throw new TeraBoxResolverError("UPSTREAM_FAILED", "TeraBox is down.", 502, true);
  };
  await expect(run(context(SHARE_URL))).rejects.toMatchObject({
    code: "upstream-failed",
    recovery: "Try again in a moment.",
    details: { recoveryMessage: { key: "recovery.tryAgain" } },
  });
});

test("rate limits each client IP and reports the wait in the message values", async () => {
  for (let index = 0; index < 15; index++) await run(context(SHARE_URL));
  const error = await run(context(SHARE_URL)).catch((caught) => caught);
  expect(error).toMatchObject({ code: "rate-limited" });
  expect(error.details.values.seconds).toBeGreaterThan(0);
  await expect(run(context(SHARE_URL, { clientIp: "198.51.100.4" }))).resolves.toMatchObject({ render: "none" });
});

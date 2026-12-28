import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { describe, test } = await import(process.env.VITEST ? "vitest" : "node:test");

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const { HarParseError, SAMPLE_HAR_JSON, decodeBase64Utf8, encodeBase64Utf8, formatDuration, parseHar } =
  await import("../tools/har-analyzer/parser.ts");
const { formatBytes } = await import("../utils/bytes.ts");
const { DEFAULT_SANITIZER_OPTIONS, maskSecretPreview, sanitizeHar } =
  await import("../tools/har-analyzer/sanitizer.ts");
const { generateCurl, generateFetch } = await import("../tools/har-analyzer/curl.ts");
const { run } = await import("../tools/har-analyzer/run.ts");
const { ToolError } = await import("../lib/tool-framework/run.ts");
const { parseToolSpec } = await import("../lib/tool-framework/specSchema.ts");
const { parseToolJsonMigration } = await import("../lib/tool-migrations/schema.ts");

function makeMinimalHar(entries, extraLog = {}) {
  return JSON.stringify({
    log: {
      version: "1.2",
      creator: { name: "TestBrowser", version: "1.0" },
      entries,
      ...extraLog,
    },
  });
}

describe("HAR parser (parser.ts)", () => {
  test("normalizes -1 timings, negative sizes, missing pages, and W3C ssl-inside-connect", () => {
    const raw = makeMinimalHar([
      {
        startedDateTime: "2026-12-14T12:00:00.000Z",
        time: -1,
        request: {
          method: "get",
          url: "https://api.example.com/v1/items?page=2&sort=asc",
          httpVersion: "h2",
          headers: [{ name: "Accept", value: "application/json" }],
          headersSize: -1,
          bodySize: -1,
        },
        response: {
          status: 200,
          statusText: "OK",
          headers: [{ name: "Content-Type", value: "application/json; charset=utf-8" }],
          content: {
            size: -1,
            mimeType: "application/json",
            text: '{"ok":true}',
          },
          headersSize: -1,
          bodySize: -1,
        },
        timings: {
          blocked: -1,
          dns: 12,
          connect: 50,
          ssl: 30,
          send: 2,
          wait: 100,
          receive: 16,
        },
      },
      {
        startedDateTime: "2026-12-14T12:00:00.250Z",
        time: 90,
        request: {
          method: "GET",
          url: "https://cdn.example.com/logo.png",
          headers: [],
        },
        response: {
          status: 200,
          statusText: "OK",
          headers: [{ name: "Content-Type", value: "image/png" }],
          content: {
            size: 4,
            mimeType: "image/png",
            encoding: "base64",
            text: "iVBORw0KGgo=",
          },
          bodySize: 4,
        },
        timings: {
          blocked: 0,
          dns: -1,
          connect: -1,
          ssl: -1,
          send: 1,
          wait: 70,
          receive: 19,
        },
      },
    ]);

    const parsed = parseHar(raw);
    assert.equal(parsed.entries.length, 2);
    assert.ok(parsed.warnings.some((w) => w.includes("no pages metadata")));
    assert.ok(parsed.warnings.some((w) => w.includes("Normalized negative")));

    const first = parsed.entries[0];
    assert.equal(first.method, "GET");
    assert.equal(first.host, "api.example.com");
    assert.equal(first.pathname, "/v1/items");
    assert.equal(first.queryString.length, 2);
    assert.equal(first.timings.blocked, 0);
    assert.equal(first.timings.dns, 12);
    assert.equal(first.timings.connect, 50);
    assert.equal(first.timings.ssl, 30);
    assert.equal(first.timings.tcpConnect, 20); // 50 - 30 non-overlapping TCP
    assert.equal(first.timings.total, 180); // fallback phase sum when time === -1
    assert.equal(first.startOffsetMs, 0);
    assert.equal(first.requestBodySize, 0);
    assert.ok(first.responseBodySize > 0);
    assert.equal(first.resourceType, "fetch");

    const second = parsed.entries[1];
    assert.equal(second.startOffsetMs, 250);
    assert.equal(second.resourceType, "img");
    assert.equal(second.responseBody?.isBase64, true);
    assert.equal(second.responseBody?.isBinary, true);
    assert.equal(second.responseBody?.decodedText, null);
    assert.equal(parsed.summary.captureSpanMs, 340); // 250 + 90
  });

  test("decodes base64-encoded JSON/text response bodies", () => {
    const payload = '{"hello":"world","count":42}';
    const raw = makeMinimalHar([
      {
        startedDateTime: "2026-12-14T12:00:00.000Z",
        time: 40,
        request: { method: "GET", url: "https://api.example.com/encoded" },
        response: {
          status: 200,
          statusText: "OK",
          headers: [{ name: "Content-Type", value: "application/json" }],
          content: {
            size: payload.length,
            mimeType: "application/json",
            encoding: "base64",
            text: encodeBase64Utf8(payload),
          },
        },
        timings: { wait: 30, receive: 10 },
      },
    ]);

    const parsed = parseHar(raw);
    assert.equal(parsed.entries[0].responseBody?.isBase64, true);
    assert.equal(parsed.entries[0].responseBody?.isBinary, false);
    assert.equal(parsed.entries[0].responseBody?.decodedText, payload);
  });

  test("throws structured HarParseError for empty, invalid JSON, and non-HAR objects", () => {
    assert.throws(
      () => parseHar("   "),
      (err) => err instanceof HarParseError && err.code === "EMPTY_INPUT",
    );
    assert.throws(
      () => parseHar("{not-json"),
      (err) => err instanceof HarParseError && err.code === "INVALID_JSON",
    );
    assert.throws(
      () => parseHar('{"hello":"world"}'),
      (err) => err instanceof HarParseError && err.code === "INVALID_HAR_STRUCTURE",
    );
  });

  test("computes diagnostics and summary KPIs accurately on built-in SAMPLE_HAR_JSON", () => {
    const parsed = parseHar(SAMPLE_HAR_JSON);
    assert.equal(parsed.summary.totalRequests, 10);
    assert.equal(parsed.summary.failedRequests, 2); // 401 and 500
    assert.ok(parsed.summary.totalTransferBytes > 150_000);
    assert.ok(parsed.summary.slowestRequest && parsed.summary.slowestRequest.totalMs >= 1600);
    assert.ok(parsed.summary.slowestTtfb && parsed.summary.slowestTtfb.ttfbMs >= 1400);
    assert.ok(parsed.summary.domains.length >= 3);

    const kinds = new Set(parsed.summary.diagnostics.map((d) => d.kind));
    assert.ok(kinds.has("failed-request"));
    assert.ok(kinds.has("slow-ttfb"));
    assert.ok(kinds.has("large-uncompressed"));
    assert.ok(kinds.has("duplicate-get"));
  });

  test("formats bytes and durations cleanly", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(2048), "2 KB");
    assert.equal(formatBytes(2 * 1024 * 1024), "2 MB");
    assert.equal(formatDuration(0), "0 ms");
    assert.equal(formatDuration(245), "245 ms");
    assert.equal(formatDuration(1450), "1.45 s");
  });
});

describe("HAR secret sanitizer (sanitizer.ts)", () => {
  const RAW_JWT =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfOTk5IiwiYWRtaW4iOnRydWV9.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const RAW_OPENAI = "sk-proj-secretKeyAlphaBetaGammaDelta123456";
  const RAW_GITHUB = "ghp_1234567890abcdefghijklmnopqrstuvwx";
  const RAW_AWS = "AKIAIOSFODNN7EXAMPLE";
  const RAW_COOKIE = "sess_super_secret_cookie_value_9911";
  const RAW_QUERY_KEY = "ns_live_query_secret_88776655";
  const RAW_PASSWORD = "MyUltraSecretPassword!42";
  const RAW_CUSTOM_HDR = "custom_internal_token_xyz987";

  const secretHar = JSON.parse(
    makeMinimalHar([
      {
        startedDateTime: "2026-12-14T12:00:00.000Z",
        time: 120,
        request: {
          method: "POST",
          url: `https://api.example.com/v1/auth?org=acme&api_key=${RAW_QUERY_KEY}&sig=abcdef1234567890`,
          headers: [
            { name: "Authorization", value: `Bearer ${RAW_JWT}` },
            { name: "X-Api-Key", value: RAW_OPENAI },
            { name: "Cookie", value: `sid=${RAW_COOKIE}` },
            { name: "X-Internal-Secret", value: RAW_CUSTOM_HDR },
            { name: "Referer", value: `https://app.example.com/cb?token=${RAW_QUERY_KEY}` },
            { name: "Content-Type", value: "application/json" },
          ],
          cookies: [{ name: "sid", value: RAW_COOKIE }],
          queryString: [
            { name: "org", value: "acme" },
            { name: "api_key", value: RAW_QUERY_KEY },
            { name: "sig", value: "abcdef1234567890" },
          ],
          postData: {
            mimeType: "application/json",
            text: JSON.stringify({
              email: "dev@acme.example",
              password: RAW_PASSWORD,
              nested: {
                github: RAW_GITHUB,
                aws: RAW_AWS,
                note: `using Bearer ${RAW_JWT}`,
              },
            }),
          },
        },
        response: {
          status: 200,
          statusText: "OK",
          headers: [
            { name: "Content-Type", value: "application/json" },
            { name: "Set-Cookie", value: `sid=${RAW_COOKIE}; HttpOnly` },
          ],
          cookies: [{ name: "sid", value: RAW_COOKIE }],
          content: {
            size: 120,
            mimeType: "application/json",
            encoding: "base64",
            text: encodeBase64Utf8(
              JSON.stringify({
                ok: true,
                access_token: RAW_JWT,
                ownerEmail: "dev@acme.example",
              }),
            ),
          },
        },
        timings: { wait: 100, receive: 20 },
      },
    ]),
  );

  test("redacts every secret across headers, cookies, query, JSON bodies, base64 responses, and custom headers with zero leakage", () => {
    const originalSnapshot = JSON.stringify(secretHar);
    const result = sanitizeHar(secretHar, {
      ...DEFAULT_SANITIZER_OPTIONS,
      maskEmails: true,
      customHeaderNames: "X-Internal-Secret",
    });

    // Input must never be mutated
    assert.equal(JSON.stringify(secretHar), originalSnapshot);

    const sanitizedText = JSON.stringify(result.sanitizedHar);

    // Zero raw secrets may survive in sanitized output
    for (const secret of [
      RAW_JWT,
      RAW_OPENAI,
      RAW_GITHUB,
      RAW_AWS,
      RAW_COOKIE,
      RAW_QUERY_KEY,
      RAW_PASSWORD,
      RAW_CUSTOM_HDR,
      "dev@acme.example",
    ]) {
      assert.equal(sanitizedText.includes(secret), false, `Raw secret leaked into sanitized HAR: ${secret}`);
    }

    // Also verify decoded base64 response body has zero raw secrets
    const encodedRes = result.sanitizedHar.log.entries[0].response.content?.text ?? "";
    const decodedRes = decodeBase64Utf8(encodedRes) ?? "";
    assert.equal(decodedRes.includes(RAW_JWT), false);
    assert.equal(decodedRes.includes("dev@acme.example"), false);
    assert.ok(decodedRes.includes("[REDACTED]"));

    // Verify non-secret data was preserved
    assert.ok(result.sanitizedHar.log.entries[0].request.url.includes("org=acme"));
    assert.equal(result.summary.affectedEntries, 1);
    assert.ok(result.summary.totalFindings >= 10);
    assert.ok(result.summary.byLocation.header >= 3);
    assert.ok(result.summary.byLocation.cookie >= 4);
    assert.ok(result.summary.byLocation.query >= 3);
    assert.ok(result.summary.byLocation["request-body"] >= 4);
    assert.ok(result.summary.byLocation["response-body"] >= 2);

    // Findings previews never expose raw secret values
    for (const finding of result.findings) {
      assert.equal(finding.url.includes(RAW_QUERY_KEY), false);
      assert.ok(finding.maskedPreview.length > 0);
      assert.notEqual(finding.maskedPreview, RAW_JWT);
      assert.notEqual(finding.maskedPreview, RAW_PASSWORD);
    }
  });

  test("honors individual rule toggles", () => {
    const result = sanitizeHar(secretHar, {
      stripAuthHeaders: false,
      stripCookies: false,
      maskQuerySecrets: false,
      scrubBodySecrets: false,
      maskEmails: false,
      customHeaderNames: "",
    });
    assert.equal(result.findings.length, 0);
    assert.equal(result.summary.totalFindings, 0);
    const out = JSON.stringify(result.sanitizedHar);
    assert.ok(out.includes(RAW_JWT));
    assert.ok(out.includes(RAW_COOKIE));
  });

  test("redacts all sample HAR secrets cleanly", () => {
    const parsed = parseHar(SAMPLE_HAR_JSON);
    const { sanitizedHar, findings } = sanitizeHar(parsed.raw);
    assert.ok(findings.length >= 10);
    const serialized = JSON.stringify(sanitizedHar);
    assert.equal(serialized.includes("SuperSecretPassword!2026"), false);
    assert.equal(serialized.includes("sess_9f8a7c6b5d4e3f2a1b0c9d8e"), false);
    assert.equal(serialized.includes("ns_live_49a8c7e6f5b4a3d2c1e0"), false);
    assert.equal(serialized.includes("sk-proj-abc123def456ghi789jkl012mno345pqr678"), false);
    assert.equal(serialized.includes("SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"), false);
  });

  test("maskSecretPreview hides short values and abbreviates long tokens", () => {
    assert.equal(maskSecretPreview("123456"), "••••");
    assert.equal(maskSecretPreview("abcdefghijkl"), "ab…kl");
    assert.equal(maskSecretPreview("Bearer abcdef1234569f2a"), "Bear…9f2a");
  });
});

describe("cURL and fetch snippet generator (curl.ts)", () => {
  test("generates clean cURL and fetch snippets with optional secret redaction", () => {
    const parsed = parseHar(SAMPLE_HAR_JSON);
    const webhookEntry = parsed.entries[8]; // POST /v1/webhooks/dispatch with Bearer sk-proj-... and JSON secrets

    const redactedCurl = generateCurl(webhookEntry, { redactSecrets: true });
    assert.ok(redactedCurl.startsWith("curl -X POST "));
    assert.ok(redactedCurl.includes("Authorization: [REDACTED]"));
    assert.equal(redactedCurl.includes("sk-proj-abc123def456ghi789jkl012mno345pqr678"), false);
    assert.equal(redactedCurl.includes("whsec_live_4829abcdef0123456789"), false);

    const rawCurl = generateCurl(webhookEntry, { redactSecrets: false });
    assert.ok(rawCurl.includes("sk-proj-abc123def456ghi789jkl012mno345pqr678"));

    const redactedFetch = generateFetch(webhookEntry, { redactSecrets: true });
    assert.ok(redactedFetch.includes("await fetch("));
    assert.ok(redactedFetch.includes("JSON.stringify("));
    assert.equal(redactedFetch.includes("sk-proj-abc123def456ghi789jkl012mno345pqr678"), false);
    assert.equal(redactedFetch.includes("whsec_live_4829abcdef0123456789"), false);
  });

  test("skips HTTP/2 pseudo-headers and host/content-length headers", () => {
    const parsed = parseHar(
      makeMinimalHar([
        {
          startedDateTime: "2026-12-14T12:00:00.000Z",
          time: 10,
          request: {
            method: "GET",
            url: "https://api.example.com/ping",
            headers: [
              { name: ":method", value: "GET" },
              { name: ":path", value: "/ping" },
              { name: "Host", value: "api.example.com" },
              { name: "Content-Length", value: "0" },
              { name: "Accept", value: "application/json" },
            ],
          },
          response: { status: 200, statusText: "OK" },
          timings: { wait: 10 },
        },
      ]),
    );

    const curl = generateCurl(parsed.entries[0]);
    assert.equal(curl.includes(":method"), false);
    assert.equal(curl.includes("Host:"), false);
    assert.equal(curl.includes("Content-Length"), false);
    assert.ok(curl.includes("Accept: application/json"));
  });
});

describe("ToolRun execution (run.ts) and migration spec", () => {
  test("run() parses HAR, redacts secrets, and returns stats, verdict, and sanitized JSON", () => {
    const result = run({
      input: { text: SAMPLE_HAR_JSON, files: [] },
      settings: {},
      signal: new AbortController().signal,
      progress: () => {},
      writeArtifact: async () => {
        throw new Error("not used");
      },
    });

    assert.equal(result.render, "code");
    assert.equal(result.language, "json");
    assert.equal(result.downloadName, "sanitized.har");
    assert.ok(result.verdict);
    assert.equal(result.verdict.level, "error");
    assert.ok(result.stats && result.stats.length >= 5);
    assert.equal(result.code.includes("SuperSecretPassword!2026"), false);
    assert.equal(result.code.includes("ns_live_49a8c7e6f5b4a3d2c1e0"), false);
  });

  test("run() throws ToolError on invalid JSON and respects AbortSignal", () => {
    assert.throws(
      () =>
        run({
          input: { text: "{broken", files: [] },
          settings: {},
          signal: new AbortController().signal,
          progress: () => {},
          writeArtifact: async () => {
            throw new Error("not used");
          },
        }),
      (err) => err instanceof ToolError && err.code === "INVALID_JSON",
    );

    const controller = new AbortController();
    controller.abort();
    assert.throws(() =>
      run({
        input: { text: SAMPLE_HAR_JSON, files: [] },
        settings: {},
        signal: controller.signal,
        progress: () => {},
        writeArtifact: async () => {
          throw new Error("not used");
        },
      }),
    );
  });

  test("migration JSON validates cleanly against migration and spec schemas", async () => {
    const migrationPath = path.join(root, "tools/har-analyzer/migrations/20261214_01_create_har_analyzer.json");
    const raw = JSON.parse(await readFile(migrationPath, "utf-8"));
    const migration = parseToolJsonMigration(raw);
    assert.equal(migration.ok, true, migration.ok ? "" : migration.issues.join("; "));
    const createOp = raw.operations[0];
    const specCheck = parseToolSpec(createOp.data.spec);
    assert.equal(specCheck.ok, true, specCheck.ok ? "" : specCheck.issues.join("; "));
    assert.equal(createOp.data.spec.toolId, "devtools.har-analyzer");
    assert.equal(createOp.data.spec.category, "jwt-api-tools");
  });
});

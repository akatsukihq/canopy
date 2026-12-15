import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gzipSync, zlibSync } from "fflate";
import { describe, expect, test } from "vitest";

import { bytesToBase64 } from "../lib/devtools/shared/encoding.ts";
import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import { detectValueSummary, STARTER_RECIPES, suggestNextOperations } from "../tools/data-pipeline/detect.ts";
import { createRecipeStep, parseRecipeJson, runPipeline, serializeRecipe } from "../tools/data-pipeline/engine.ts";
import {
  bytesValue,
  formatHexDump,
  OPERATION_GROUPS,
  OPERATIONS,
  textValue,
} from "../tools/data-pipeline/operations.ts";
import { run } from "../tools/data-pipeline/run.ts";

async function executeToolRun(text, recipeJson, files = []) {
  const writes = [];
  const result = await run({
    input: { text, files },
    settings: { recipeJson },
    signal: new AbortController().signal,
    progress() {},
    async writeArtifact(input) {
      writes.push(input);
      const blob = new Blob([input.source], { type: input.mime });
      return {
        id: "pipeline-artifact",
        jobId: "pipeline-test",
        name: input.name,
        mime: input.mime,
        size: blob.size,
        createdAt: 0,
        storage: "blob",
        blob,
      };
    },
  });
  return { result, writes };
}

describe("Data Transformation Pipeline — catalog & binary-safe chaining", () => {
  test("catalog provides 35+ operations across all 6 groups", () => {
    expect(OPERATIONS.length).toBeGreaterThanOrEqual(35);
    const groupsPresent = new Set(OPERATIONS.map((op) => op.group));
    for (const group of OPERATION_GROUPS) {
      expect(groupsPresent.has(group)).toBe(true);
    }
  });

  test("binary-safe chaining: URL Decode -> Base64 Decode (bytes) -> Gunzip -> UTF-8 -> JSON Format -> JSON Extract", async () => {
    const originalObj = { data: { items: [{ id: "ord_7742", status: "paid" }] }, ok: true };
    const compressed = gzipSync(new TextEncoder().encode(JSON.stringify(originalObj)));
    const encoded = encodeURIComponent(bytesToBase64(compressed));

    const steps = [
      createRecipeStep("url-decode", { plusAsSpace: false }, { id: "s1" }),
      createRecipeStep("base64-decode", { outputAs: "bytes", stripDataUri: true }, { id: "s2" }),
      createRecipeStep("gunzip", { outputAs: "bytes" }, { id: "s3" }),
      createRecipeStep("utf8-decode", { fatal: true }, { id: "s4" }),
      createRecipeStep("json-format", { indent: "2" }, { id: "s5" }),
      createRecipeStep("json-extract", { path: "data.items[0].id", rawPrimitives: true }, { id: "s6" }),
    ];

    const trace = await runPipeline(textValue(encoded), steps);

    expect(trace.failedStepId).toBeNull();
    expect(trace.executedCount).toBe(6);
    expect(trace.steps[1].outputKind).toBe("bytes");
    expect(trace.steps[2].outputKind).toBe("bytes");
    expect(trace.steps[3].outputKind).toBe("text");
    expect(trace.finalValue).toEqual({ kind: "text", text: "ord_7742" });
  });

  test("Encode / Decode operations round-trip cleanly", async () => {
    const sample = "Hello 🌍 & <script> \"quoted\" 'ok' %20";

    const b64Trace = await runPipeline(textValue(sample), [
      createRecipeStep("base64-encode", { urlSafe: true, stripPadding: true }),
      createRecipeStep("base64-decode", { outputAs: "text" }),
    ]);
    expect(b64Trace.finalValue).toEqual({ kind: "text", text: sample });

    const hexTrace = await runPipeline(textValue("Canopy!"), [
      createRecipeStep("hex-encode", { uppercase: true, delimiter: "colon" }),
      createRecipeStep("hex-decode", { outputAs: "text" }),
    ]);
    expect(hexTrace.steps[0].value).toEqual({ kind: "text", text: "43:61:6E:6F:70:79:21" });
    expect(hexTrace.finalValue).toEqual({ kind: "text", text: "Canopy!" });

    const htmlTrace = await runPipeline(textValue('<a href="x">A & B</a>'), [
      createRecipeStep("html-encode"),
      createRecipeStep("html-decode"),
    ]);
    expect(htmlTrace.steps[0].value).toEqual({
      kind: "text",
      text: "&lt;a href=&quot;x&quot;&gt;A &amp; B&lt;/a&gt;",
    });
    expect(htmlTrace.finalValue).toEqual({ kind: "text", text: '<a href="x">A & B</a>' });

    const unicodeTrace = await runPipeline(textValue("Café 🚀"), [
      createRecipeStep("unicode-escape", { escapeAll: false }),
      createRecipeStep("unicode-unescape"),
    ]);
    expect(unicodeTrace.steps[0].value?.kind).toBe("text");
    expect(unicodeTrace.finalValue).toEqual({ kind: "text", text: "Café 🚀" });

    const utf8Trace = await runPipeline(textValue("UTF-8 bytes"), [
      createRecipeStep("utf8-encode"),
      createRecipeStep("utf8-decode", { fatal: true }),
    ]);
    expect(utf8Trace.steps[0].outputKind).toBe("bytes");
    expect(utf8Trace.finalValue).toEqual({ kind: "text", text: "UTF-8 bytes" });
  });

  test("Compression operations round-trip gzip, deflate, and zlib", async () => {
    const payload = "Repeated payload data ".repeat(20);
    for (const [compressOp, decompressOp] of [
      ["gzip", "gunzip"],
      ["deflate", "inflate"],
      ["zlib-compress", "zlib-decompress"],
    ]) {
      const trace = await runPipeline(textValue(payload), [
        createRecipeStep(compressOp, { level: 6 }),
        createRecipeStep(decompressOp, { outputAs: "text" }),
      ]);
      expect(trace.failedStepId).toBeNull();
      expect(trace.steps[0].outputKind).toBe("bytes");
      expect(trace.steps[0].outputBytes).toBeLessThan(trace.inputBytes);
      expect(trace.finalValue).toEqual({ kind: "text", text: payload });
    }
  });

  test("Structured Data operations: JSON, YAML, CSV, escape/unescape, sort, extract", async () => {
    const csv = "name,role\nAlice,admin\nBob,editor";
    const csvYamlJson = await runPipeline(textValue(csv), [
      createRecipeStep("csv-to-json", { delimiter: "," }),
      createRecipeStep("json-to-yaml", { indent: "2" }),
      createRecipeStep("yaml-to-json", { indent: "2" }),
      createRecipeStep("json-to-csv", { delimiter: "," }),
    ]);
    expect(csvYamlJson.failedStepId).toBeNull();
    expect(csvYamlJson.finalValue).toEqual({ kind: "text", text: csv });

    const sortMinify = await runPipeline(textValue('{"z":1,"a":{"d":4,"b":2}}'), [
      createRecipeStep("json-sort-keys", { order: "asc", deep: true }),
      createRecipeStep("json-minify"),
    ]);
    expect(sortMinify.finalValue).toEqual({ kind: "text", text: '{"a":{"b":2,"d":4},"z":1}' });

    const escTrace = await runPipeline(textValue('line1\n"line2"'), [
      createRecipeStep("json-escape", { stripQuotes: false }),
      createRecipeStep("json-unescape"),
    ]);
    expect(escTrace.finalValue).toEqual({ kind: "text", text: 'line1\n"line2"' });

    const wildcardTrace = await runPipeline(
      textValue(JSON.stringify({ users: [{ email: "a@x.io" }, { email: "b@x.io" }] })),
      [createRecipeStep("json-extract", { path: "users[*].email" })],
    );
    expect(wildcardTrace.finalValue).toEqual({ kind: "text", text: '[\n  "a@x.io",\n  "b@x.io"\n]' });
  });

  test("Tokens & Web operations: JWT, Query String, Strip ANSI, HTTP Headers", async () => {
    const jwt = STARTER_RECIPES.find((r) => r.id === "jwt-inspector").sampleInput;
    const jwtTrace = await runPipeline(textValue(`Bearer ${jwt}`), [
      createRecipeStep("jwt-decode", { section: "payload" }),
      createRecipeStep("json-extract", { path: "email", rawPrimitives: true }),
    ]);
    expect(jwtTrace.finalValue).toEqual({ kind: "text", text: "alice.chen@acme.example" });

    const queryTrace = await runPipeline(textValue("https://example.com/search?q=pipe&tag=a&tag=b#top"), [
      createRecipeStep("query-to-json"),
    ]);
    expect(JSON.parse(queryTrace.finalValue.kind === "text" ? queryTrace.finalValue.text : "{}")).toEqual({
      q: "pipe",
      tag: ["a", "b"],
    });

    const ansiTrace = await runPipeline(textValue("\u001b[31mFAIL\u001b[0m: timeout"), [
      createRecipeStep("strip-ansi"),
    ]);
    expect(ansiTrace.finalValue).toEqual({ kind: "text", text: "FAIL: timeout" });

    const headersTrace = await runPipeline(
      textValue("HTTP/1.1 200 OK\nContent-Type: application/json\nSet-Cookie: a=1\nSet-Cookie: b=2"),
      [createRecipeStep("http-headers-to-json", { lowercaseKeys: true })],
    );
    expect(JSON.parse(headersTrace.finalValue.kind === "text" ? headersTrace.finalValue.text : "{}")).toEqual({
      "content-type": "application/json",
      "set-cookie": ["a=1", "b=2"],
    });
  });

  test("Text & Regex operations: extract, replace, split-join, sort, dedupe, trim, case", async () => {
    const extractTrace = await runPipeline(textValue("hosts: 10.0.0.2, 10.0.0.10, 10.0.0.2, 10.0.0.1"), [
      createRecipeStep("regex-extract", { preset: "ipv4", flags: "g", unique: true }),
      createRecipeStep("sort-lines", { direction: "asc", numeric: true }),
    ]);
    expect(extractTrace.finalValue).toEqual({ kind: "text", text: "10.0.0.1\n10.0.0.2\n10.0.0.10" });

    const replaceSplitTrace = await runPipeline(textValue("  foo_bar ,  baz_qux , foo_bar "), [
      createRecipeStep("split-join", { splitBy: ",", joinBy: "\\n", trimItems: true, dropEmpty: true }),
      createRecipeStep("dedupe-lines", { caseSensitive: true }),
      createRecipeStep("case-transform", { style: "camel", perLine: true }),
      createRecipeStep("regex-replace", { pattern: "Bar", replacement: "BAR", flags: "g" }),
      createRecipeStep("trim-lines", { dropEmpty: true }),
    ]);
    expect(replaceSplitTrace.finalValue).toEqual({ kind: "text", text: "fooBAR\nbazQux" });
  });

  test("Crypto & Hash operations: SHA-256, SHA-512, SHA-1, MD5, HMAC-SHA256, XOR, ROT13", async () => {
    const sha256Trace = await runPipeline(textValue("hello"), [createRecipeStep("sha256")]);
    expect(sha256Trace.finalValue).toEqual({
      kind: "text",
      text: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    });

    const sha1Trace = await runPipeline(textValue("hello"), [createRecipeStep("sha1")]);
    expect(sha1Trace.finalValue).toEqual({
      kind: "text",
      text: "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d",
    });

    const sha512Trace = await runPipeline(textValue("hello"), [createRecipeStep("sha512")]);
    expect(sha512Trace.finalValue.kind === "text" && sha512Trace.finalValue.text.length).toBe(128);

    const md5Trace = await runPipeline(textValue("hello"), [createRecipeStep("md5")]);
    expect(md5Trace.finalValue).toEqual({ kind: "text", text: "5d41402abc4b2a76b9719d911017c592" });

    const hmacTrace = await runPipeline(textValue("message"), [
      createRecipeStep("hmac-sha256", { secret: "topsecret", encoding: "hex" }),
    ]);
    expect(hmacTrace.failedStepId).toBeNull();
    expect(hmacTrace.finalValue.kind === "text" && hmacTrace.finalValue.text.length).toBe(64);

    const xorTrace = await runPipeline(textValue("Secret Payload"), [
      createRecipeStep("xor", { key: "2a3f", keyFormat: "hex", outputAs: "bytes" }),
      createRecipeStep("xor", { key: "2a3f", keyFormat: "hex", outputAs: "text" }),
    ]);
    expect(xorTrace.finalValue).toEqual({ kind: "text", text: "Secret Payload" });

    const rot13Trace = await runPipeline(textValue("Hello World 123"), [
      createRecipeStep("rot13"),
      createRecipeStep("rot13"),
    ]);
    expect(rot13Trace.steps[0].value).toEqual({ kind: "text", text: "Uryyb Jbeyq 123" });
    expect(rot13Trace.finalValue).toEqual({ kind: "text", text: "Hello World 123" });
  });

  test("formatHexDump formats offsets, hex columns, ASCII column, and truncation notice", () => {
    const sample = new TextEncoder().encode("Hello, Canopy! 0123456789ABCDEF");
    const dump = formatHexDump(sample, 16);
    expect(dump).toContain("00000000  48 65 6c 6c 6f 2c 20 43  61 6e 6f 70 79 21 20 30  |Hello, Canopy! 0|");
    expect(dump).toContain("15 more bytes not shown");
  });
});

describe("Data Transformation Pipeline — engine error isolation, disabled steps & breakpoints", () => {
  test("error in step N preserves steps 1..N-1 snapshots and marks N+1..end as skipped", async () => {
    const steps = [
      createRecipeStep("url-decode", {}, { id: "step-1" }),
      createRecipeStep("json-format", {}, { id: "step-2" }),
      createRecipeStep("sha256", {}, { id: "step-3" }),
    ];

    const trace = await runPipeline(textValue("not%20valid%20json"), steps);

    expect(trace.failedStepId).toBe("step-2");
    expect(trace.steps[0].status).toBe("ok");
    expect(trace.steps[0].value).toEqual({ kind: "text", text: "not valid json" });
    expect(trace.steps[1].status).toBe("error");
    expect(trace.steps[1].error?.message).toBeTruthy();
    expect(trace.steps[1].error?.recovery).toBeTruthy();
    expect(trace.steps[2].status).toBe("skipped");
    // Final value preserves the last valid snapshot (Step 1)
    expect(trace.finalValue).toEqual({ kind: "text", text: "not valid json" });
  });

  test("disabled steps pass data through unchanged", async () => {
    const steps = [
      createRecipeStep("case-transform", { style: "upper" }, { id: "s1" }),
      createRecipeStep("rot13", {}, { id: "s2", disabled: true }),
      createRecipeStep("base64-encode", {}, { id: "s3" }),
    ];

    const trace = await runPipeline(textValue("canopy"), steps);

    expect(trace.failedStepId).toBeNull();
    expect(trace.executedCount).toBe(2);
    expect(trace.steps[1].status).toBe("disabled");
    expect(trace.steps[1].value).toEqual({ kind: "text", text: "CANOPY" });
    expect(trace.finalValue).toEqual({ kind: "text", text: bytesToBase64(new TextEncoder().encode("CANOPY")) });
  });

  test("breakpoint stops after the marked step and skips remaining steps", async () => {
    const steps = [
      createRecipeStep("case-transform", { style: "upper" }, { id: "s1", breakpoint: true }),
      createRecipeStep("base64-encode", {}, { id: "s2" }),
      createRecipeStep("sha256", {}, { id: "s3" }),
    ];

    const trace = await runPipeline(textValue("hello"), steps);

    expect(trace.failedStepId).toBeNull();
    expect(trace.stoppedAtBreakpointStepId).toBe("s1");
    expect(trace.executedCount).toBe(1);
    expect(trace.steps[0].status).toBe("ok");
    expect(trace.steps[0].hitBreakpoint).toBe(true);
    expect(trace.steps[1].status).toBe("skipped");
    expect(trace.steps[2].status).toBe("skipped");
    expect(trace.finalValue).toEqual({ kind: "text", text: "HELLO" });
  });

  test("recipe serialization round-trips and rejects malformed recipe JSON", () => {
    const steps = [
      createRecipeStep("url-decode", { plusAsSpace: true }, { id: "r1" }),
      createRecipeStep("gunzip", { outputAs: "bytes" }, { id: "r2", breakpoint: true }),
    ];
    const json = serializeRecipe(steps);
    const parsed = parseRecipeJson(json);
    assert.equal(parsed.ok, true);
    expect(parsed.steps).toHaveLength(2);
    expect(parsed.steps[0].params.plusAsSpace).toBe(true);
    expect(parsed.steps[1].breakpoint).toBe(true);

    const invalid = parseRecipeJson("{bad json");
    expect(invalid.ok).toBe(false);
  });
});

describe("Data Transformation Pipeline — Smart Next-Step Recommender & Starter Recipes", () => {
  test("detects Gzip magic bytes (1f 8b) and recommends Gunzip", () => {
    const gz = gzipSync(new TextEncoder().encode("hello gzip"));
    const suggestions = suggestNextOperations(bytesValue(gz));
    expect(suggestions[0]?.opId).toBe("gunzip");
    expect(suggestions[0]?.reason).toMatch(/1f 8b/i);
    expect(detectValueSummary(bytesValue(gz)).label).toBe("Gzip binary");
  });

  test("detects Zlib magic bytes (78 9c) and recommends Zlib Decompress", () => {
    const zl = zlibSync(new TextEncoder().encode("hello zlib"));
    const suggestions = suggestNextOperations(bytesValue(zl));
    expect(suggestions[0]?.opId).toBe("zlib-decompress");
  });

  test("detects JWT, URL-encoded, Base64 (gzip & text), compact JSON, and HTML entities", () => {
    const jwt = STARTER_RECIPES.find((r) => r.id === "jwt-inspector").sampleInput;
    expect(suggestNextOperations(textValue(jwt))[0]?.opId).toBe("jwt-decode");

    expect(suggestNextOperations(textValue("hello%20world%21%3F"))[0]?.opId).toBe("url-decode");

    const gzB64 = bytesToBase64(gzipSync(new TextEncoder().encode('{"ok":true}')));
    const gzB64Suggestions = suggestNextOperations(textValue(gzB64));
    expect(gzB64Suggestions[0]?.opId).toBe("base64-decode");
    expect(gzB64Suggestions[0]?.params?.outputAs).toBe("bytes");

    const textB64 = bytesToBase64(new TextEncoder().encode("hello decoded world"));
    const textB64Suggestions = suggestNextOperations(textValue(textB64));
    expect(textB64Suggestions[0]?.opId).toBe("base64-decode");
    expect(textB64Suggestions[0]?.params?.outputAs).toBe("text");

    expect(suggestNextOperations(textValue('{"a":1,"b":2}'))[0]?.opId).toBe("json-format");
    expect(suggestNextOperations(textValue("&lt;div&gt;A &amp; B&lt;/div&gt;"))[0]?.opId).toBe("html-decode");
    expect(suggestNextOperations(bytesValue(new TextEncoder().encode("utf8 text")))[0]?.opId).toBe("utf8-decode");
  });

  test("all 5 built-in starter recipes execute without error", async () => {
    expect(STARTER_RECIPES).toHaveLength(5);
    for (const starter of STARTER_RECIPES) {
      const trace = await runPipeline(textValue(starter.sampleInput), starter.steps);
      expect(trace.failedStepId, `Starter recipe "${starter.name}" failed`).toBeNull();
      expect(trace.executedCount).toBe(starter.steps.length);
      expect(trace.finalBytes).toBeGreaterThan(0);
    }
  });
});

describe("Data Transformation Pipeline — run.ts & migration schema", () => {
  test("run.ts returns text result with required stats", async () => {
    const starter = STARTER_RECIPES[0];
    const { result, writes } = await executeToolRun(starter.sampleInput, serializeRecipe(starter.steps));
    expect(result.render).toBe("text");
    expect(result.language).toBe("json");
    expect(writes).toHaveLength(0);
    expect(result.stats?.map((s) => s.label)).toEqual(["Steps run", "Input size", "Output size", "Duration"]);
    expect(result.stats?.[0].value).toBe(`${starter.steps.length} / ${starter.steps.length}`);
  });

  test("run.ts writes downloadable binary artifact and hex preview when final output is bytes", async () => {
    const steps = [createRecipeStep("gzip", { level: 6 })];
    const { result, writes } = await executeToolRun("compress me into binary", serializeRecipe(steps));
    expect(result.render).toBe("files");
    expect(writes).toHaveLength(1);
    expect(writes[0].name).toBe("pipeline-output.bin");
    expect(result.sections?.[0]?.title).toBe("Hex dump preview");
    expect(result.stats?.map((s) => s.label)).toEqual(["Steps run", "Input size", "Output size", "Duration"]);
  });

  test("run.ts rejects invalid recipe JSON and failed pipeline steps with ToolError", async () => {
    await assert.rejects(executeToolRun("hello", "{broken"), { code: "invalid-recipe" });
    await assert.rejects(executeToolRun("not json", serializeRecipe([createRecipeStep("json-format")])), {
      code: "pipeline-step-failed",
    });
  });

  test("migration spec conforms strictly to parseToolSpec", async () => {
    const raw = await readFile(
      new URL("../tools/data-pipeline/migrations/20261214_01_create_data_pipeline.json", import.meta.url),
      "utf8",
    );
    const migration = JSON.parse(raw);
    expect(migration.tool_id).toBe("devtools.data-pipeline");
    const spec = migration.operations[0].data.spec;
    const parsed = parseToolSpec(spec);
    expect(parsed.ok, parsed.ok ? "" : parsed.issues.join("; ")).toBe(true);
  });
});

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

import {
  arePortsCompatible,
  autoLayoutWorkflow,
  detectFilePortKind,
  parseWorkflowJson,
  serializeWorkflow,
  topologicalSort,
  wouldCreateCycle,
} from "../tools/data-pipeline/workflowTypes.ts";
import {
  createWorkflowNode,
  getCompatibleNextNodes,
  getNodeDefinition,
  WORKFLOW_NODE_DEFINITIONS,
} from "../tools/data-pipeline/nodeCatalog.ts";
import { WORKFLOW_TEMPLATES } from "../tools/data-pipeline/templates.ts";
import { buildBundleZip, runWorkflow } from "../tools/data-pipeline/workflowEngine.ts";

describe("Workflow Studio — DAG graph, typed ports, caching & multi-branch execution", () => {
  test("node catalog covers Inputs, Image, PDF, Video & Audio, Data & Text, and Outputs", () => {
    expect(WORKFLOW_NODE_DEFINITIONS.length).toBeGreaterThanOrEqual(75);
    const families = new Set(WORKFLOW_NODE_DEFINITIONS.map((d) => d.family));
    expect([...families].sort()).toEqual(["data", "image", "input", "output", "pdf", "video-audio"]);
    expect(getNodeDefinition("image.resize")).toBeTruthy();
    expect(getNodeDefinition("pdf.merge")).toBeTruthy();
    expect(getNodeDefinition("video.extract-audio")).toBeTruthy();
    expect(getNodeDefinition("data.json-format")).toBeTruthy();
    expect(getNodeDefinition("output.zip")).toBeTruthy();
  });

  test("port compatibility blocks invalid pairings and filters compatible next nodes", () => {
    expect(arePortsCompatible("image", "image")).toBe(true);
    expect(arePortsCompatible("image", "any-file")).toBe(true);
    expect(arePortsCompatible("image", "any")).toBe(true);
    expect(arePortsCompatible("any-file", "pdf")).toBe(true);
    expect(arePortsCompatible("video", "text")).toBe(false);
    expect(arePortsCompatible("image", "audio")).toBe(false);
    expect(arePortsCompatible("text", "pdf")).toBe(false);

    const afterVideo = getCompatibleNextNodes("video").map((d) => d.typeId);
    expect(afterVideo).toContain("video.trim");
    expect(afterVideo).toContain("video.extract-audio");
    expect(afterVideo).toContain("output.zip");
    expect(afterVideo).not.toContain("data.json-format");
    expect(afterVideo).not.toContain("pdf.merge");

    expect(detectFilePortKind({ name: "photo.webp", type: "image/webp" })).toBe("image");
    expect(detectFilePortKind({ name: "invoice.pdf", type: "application/pdf" })).toBe("pdf");
    expect(detectFilePortKind({ name: "clip.mp4", type: "video/mp4" })).toBe("video");
    expect(detectFilePortKind({ name: "track.mp3", type: "audio/mpeg" })).toBe("audio");
  });

  test("wouldCreateCycle and topologicalSort enforce strict DAG ordering", () => {
    const nodes = [
      createWorkflowNode("input.text", { x: 0, y: 0 }, {}, { id: "a" }),
      createWorkflowNode("data.json-format", { x: 300, y: 0 }, {}, { id: "b" }),
      createWorkflowNode("output.preview", { x: 600, y: 0 }, {}, { id: "c" }),
    ];
    const edges = [
      { id: "e1", source: "a", sourceHandle: "out", target: "b", targetHandle: "in" },
      { id: "e2", source: "b", sourceHandle: "out", target: "c", targetHandle: "in" },
    ];
    expect(wouldCreateCycle(nodes, edges, "c", "a")).toBe(true);
    expect(wouldCreateCycle(nodes, edges, "b", "b")).toBe(true);
    expect(wouldCreateCycle(nodes, edges, "a", "c")).toBe(false);

    const sorted = topologicalSort(nodes, edges);
    assert.equal(sorted.ok, true);
    expect(sorted.order).toEqual(["a", "b", "c"]);

    const cyclic = topologicalSort(nodes, [
      ...edges,
      { id: "e3", source: "c", sourceHandle: "out", target: "a", targetHandle: "in" },
    ]);
    expect(cyclic.ok).toBe(false);
  });

  test("parseWorkflowJson round-trips v2 graphs and auto-migrates legacy v1 recipeJson", () => {
    const template = WORKFLOW_TEMPLATES[0];
    const serialized = serializeWorkflow(template.graph);
    const parsedV2 = parseWorkflowJson(serialized);
    assert.equal(parsedV2.ok, true);
    expect(parsedV2.graph.nodes).toHaveLength(template.graph.nodes.length);
    expect(parsedV2.graph.edges).toHaveLength(template.graph.edges.length);

    const legacyJson = serializeRecipe([
      createRecipeStep("url-decode", {}, { id: "s1" }),
      createRecipeStep("json-format", { indent: "2" }, { id: "s2" }),
    ]);
    const migrated = parseWorkflowJson(legacyJson, '{"ok":true}');
    assert.equal(migrated.ok, true);
    expect(migrated.migratedFromLegacy).toBe(true);
    expect(migrated.graph.nodes.map((n) => n.typeId)).toEqual([
      "input.text",
      "data.url-decode",
      "data.json-format",
      "output.preview",
    ]);
    expect(migrated.graph.edges).toHaveLength(3);
  });

  test("executes branching CSV -> JSON + YAML template and reuses per-node cache", async () => {
    const template = WORKFLOW_TEMPLATES.find((t) => t.id === "csv-fanout");
    assert.ok(template);

    const cache = new Map();
    const firstRun = await runWorkflow({
      graph: template.graph,
      fileInputs: {},
      cache,
    });
    expect(firstRun.status).toBe("done");
    expect(firstRun.failedNodeId).toBeNull();
    const jsonOut = firstRun.results["csv-out-json"]?.outputPayload;
    const yamlOut = firstRun.results["csv-out-yaml"]?.outputPayload;
    assert.ok(jsonOut && jsonOut.kind === "text" && jsonOut.value.kind === "text");
    assert.ok(yamlOut && yamlOut.kind === "text" && yamlOut.value.kind === "text");
    expect(JSON.parse(jsonOut.value.text)).toHaveLength(4);
    expect(yamlOut.value.text).toContain("api-gateway");

    // Re-running with identical inputs/settings hits cache for every node
    const cachedRun = await runWorkflow({
      graph: template.graph,
      fileInputs: {},
      cache,
    });
    expect(cachedRun.status).toBe("done");
    expect(cachedRun.results["csv-to-json"]?.status).toBe("cached");
    expect(cachedRun.results["csv-out-json"]?.status).toBe("cached");

    // Re-running from YAML branch invalidates only downstream of that branch
    const partialRun = await runWorkflow({
      graph: template.graph,
      fileInputs: {},
      cache,
      startFromNodeId: "csv-yaml-conv",
    });
    expect(partialRun.results["csv-to-json"]?.status).toBe("cached");
    expect(partialRun.results["csv-out-json"]?.status).toBe("cached");
    expect(partialRun.results["csv-yaml-conv"]?.status).toBe("done");
    expect(partialRun.results["csv-out-yaml"]?.status).toBe("done");
  });

  test("branch isolation: failing Branch A still lets independent Branch B succeed", async () => {
    const graph = autoLayoutWorkflow({
      version: 2,
      nodes: [
        createWorkflowNode("input.text", { x: 0, y: 0 }, { text: "not valid json" }, { id: "in" }),
        createWorkflowNode("data.json-format", { x: 300, y: 0 }, {}, { id: "bad-json" }),
        createWorkflowNode("output.preview", { x: 600, y: 0 }, {}, { id: "bad-out" }),
        createWorkflowNode("data.case-transform", { x: 300, y: 160 }, { style: "upper" }, { id: "good-upper" }),
        createWorkflowNode("output.preview", { x: 600, y: 160 }, {}, { id: "good-out" }),
      ],
      edges: [
        { id: "e1", source: "in", sourceHandle: "out", target: "bad-json", targetHandle: "in" },
        { id: "e2", source: "bad-json", sourceHandle: "out", target: "bad-out", targetHandle: "in" },
        { id: "e3", source: "in", sourceHandle: "out", target: "good-upper", targetHandle: "in" },
        { id: "e4", source: "good-upper", sourceHandle: "out", target: "good-out", targetHandle: "in" },
      ],
    });

    const snapshot = await runWorkflow({ graph, fileInputs: {} });
    expect(snapshot.status).toBe("error");
    expect(snapshot.results["bad-json"]?.status).toBe("error");
    expect(snapshot.results["bad-out"]?.status).toBe("skipped");
    expect(snapshot.results["good-upper"]?.status).toBe("done");
    expect(snapshot.results["good-out"]?.status).toBe("done");
    const goodPayload = snapshot.results["good-out"]?.outputPayload;
    assert.ok(goodPayload && goodPayload.kind === "text" && goodPayload.value.kind === "text");
    expect(goodPayload.value.text).toBe("NOT VALID JSON");
  });

  test("output.zip collects files from multiple parallel branches with deduplicated names", async () => {
    const f1 = new File([new Uint8Array([1, 2, 3])], "asset.png", { type: "image/png" });
    const f2 = new File([new Uint8Array([4, 5, 6])], "asset.png", { type: "image/png" });
    const zip = await buildBundleZip([f1, f2], "kit.zip");
    expect(zip.name).toBe("kit.zip");
    expect(zip.type).toBe("application/zip");
    expect(zip.size).toBeGreaterThan(20);
  });

  test("run.ts executes v2 WorkflowGraph JSON cleanly", async () => {
    const template = WORKFLOW_TEMPLATES.find((t) => t.id === "webhook-decode");
    assert.ok(template);
    const { result } = await executeToolRun("", serializeWorkflow(template.graph));
    expect(result.render).toBe("text");
    expect(result.language).toBe("json");
    expect(result.text).toContain("inv_90482");
  });

  test("autoLayoutWorkflow keeps single-parent branch continuation aligned so sibling edges do not cross", () => {
    const imageKit = WORKFLOW_TEMPLATES.find((t) => t.id === "image-asset-kit");
    assert.ok(imageKit);
    const byId = new Map(imageKit.graph.nodes.map((n) => [n.id, n]));
    expect(byId.get("img-card-avif")?.position.y).toBe(byId.get("img-card-resize")?.position.y);
    expect(byId.get("img-hero-webp")?.position.y).not.toBe(byId.get("img-card-avif")?.position.y);
  });

  test("expanded catalog has 171 unique nodes with valid settings specs and summaries", async () => {
    const { parseSettings } = await import("../lib/tool-framework/settings.ts");
    expect(WORKFLOW_NODE_DEFINITIONS.length).toBeGreaterThanOrEqual(171);
    const ids = new Set();
    for (const def of WORKFLOW_NODE_DEFINITIONS) {
      expect(ids.has(def.typeId)).toBe(false);
      ids.add(def.typeId);
      const parsed = parseSettings(def.settingsSpec, def.defaultSettings);
      expect(parsed).toBeTypeOf("object");
      if (def.summarize) {
        expect(def.summarize(def.defaultSettings)).toBeTypeOf("string");
      }
    }
  });

  test("executes generator source and text-tool runner chain end-to-end", async () => {
    const graph = {
      version: 2,
      nodes: [
        createWorkflowNode("input.uuid", { x: 0, y: 0 }, { count: 2 }, { id: "gen" }),
        createWorkflowNode("data.reverse-text", { x: 300, y: 0 }, { mode: "lines" }, { id: "rev" }),
        createWorkflowNode("output.preview", { x: 600, y: 0 }, {}, { id: "out" }),
      ],
      edges: [
        { id: "e1", source: "gen", sourceHandle: "out", target: "rev", targetHandle: "in" },
        { id: "e2", source: "rev", sourceHandle: "out", target: "out", targetHandle: "in" },
      ],
    };
    const snapshot = await runWorkflow({ graph, fileInputs: {} });
    expect(snapshot.status).toBe("done");
    const genOut = snapshot.results.gen?.outputPayload;
    const revOut = snapshot.results.out?.outputPayload;
    assert.ok(genOut?.kind === "text" && genOut.value.kind === "text");
    assert.ok(revOut?.kind === "text" && revOut.value.kind === "text");
    const genLines = genOut.value.text.trim().split("\n");
    const revLines = revOut.value.text.trim().split("\n");
    expect(genLines).toHaveLength(2);
    expect(revLines).toEqual([...genLines].reverse());
  });

  test("executes XML -> JSON -> TypeScript and Text -> QR PNG cross-family bridge", async () => {
    const graph = {
      version: 2,
      nodes: [
        createWorkflowNode(
          "input.text",
          { x: 0, y: 0 },
          { text: "<user><id>42</id><name>Canopy</name></user>" },
          { id: "in" },
        ),
        createWorkflowNode("data.xml-to-json", { x: 300, y: 0 }, {}, { id: "x2j" }),
        createWorkflowNode("data.json-to-typescript", { x: 600, y: 0 }, {}, { id: "j2ts" }),
        createWorkflowNode("image.qr-code", { x: 300, y: 180 }, { size: 180 }, { id: "qr" }),
        createWorkflowNode("data.robots-txt", { x: 0, y: 340 }, {}, { id: "robots" }),
      ],
      edges: [
        { id: "e1", source: "in", sourceHandle: "out", target: "x2j", targetHandle: "in" },
        { id: "e2", source: "x2j", sourceHandle: "out", target: "j2ts", targetHandle: "in" },
        { id: "e3", source: "in", sourceHandle: "out", target: "qr", targetHandle: "in" },
      ],
    };
    const snapshot = await runWorkflow({ graph, fileInputs: {} });
    expect(snapshot.status).toBe("done");

    const tsPayload = snapshot.results.j2ts?.outputPayload;
    assert.ok(tsPayload?.kind === "text" && tsPayload.value.kind === "text");
    expect(tsPayload.value.text).toContain("interface");

    const qrPayload = snapshot.results.qr?.outputPayload;
    assert.ok(qrPayload?.kind === "files" && qrPayload.fileKind === "image");
    expect(qrPayload.files).toHaveLength(1);
    expect(qrPayload.files[0].type).toBe("image/png");
    expect(qrPayload.files[0].size).toBeGreaterThan(100);

    const robotsPayload = snapshot.results.robots?.outputPayload;
    assert.ok(robotsPayload?.kind === "text" && robotsPayload.value.kind === "text");
    expect(robotsPayload.value.text).toContain("User-agent:");
  });

  test("executes Group A calculators, JSONPath, palette, and UTM -> QR chain end-to-end", async () => {
    const graph = {
      version: 2,
      nodes: [
        createWorkflowNode(
          "input.text",
          { x: 0, y: 0 },
          { text: JSON.stringify({ users: [{ email: "a@canopy.dev" }, { email: "b@canopy.dev" }] }) },
          { id: "json-in" },
        ),
        createWorkflowNode("data.json-path", { x: 300, y: 0 }, { path: "$.users[*].email" }, { id: "jpath" }),
        createWorkflowNode("input.text", { x: 0, y: 160 }, { text: "10.0.0.0/24" }, { id: "cidr-in" }),
        createWorkflowNode(
          "data.cidr-calc",
          { x: 300, y: 160 },
          { checkIp: "10.0.0.42", splitPrefix: 25 },
          { id: "cidr" },
        ),
        createWorkflowNode("data.contrast-check", { x: 0, y: 320 }, {}, { id: "contrast" }),
        createWorkflowNode("data.chmod-calc", { x: 0, y: 460 }, {}, { id: "chmod" }),
        createWorkflowNode("input.palette", { x: 0, y: 600 }, { format: "css" }, { id: "pal" }),
        createWorkflowNode("data.css-minify", { x: 300, y: 600 }, {}, { id: "pal-min" }),
        createWorkflowNode(
          "input.utm-link",
          { x: 0, y: 740 },
          { url: "https://canopy.dev/docs", source: "newsletter", medium: "email", campaign: "launch" },
          { id: "utm" },
        ),
        createWorkflowNode("image.qr-code", { x: 300, y: 740 }, { size: 160 }, { id: "utm-qr" }),
      ],
      edges: [
        { id: "e1", source: "json-in", sourceHandle: "out", target: "jpath", targetHandle: "in" },
        { id: "e2", source: "cidr-in", sourceHandle: "out", target: "cidr", targetHandle: "in" },
        { id: "e3", source: "pal", sourceHandle: "out", target: "pal-min", targetHandle: "in" },
        { id: "e4", source: "utm", sourceHandle: "out", target: "utm-qr", targetHandle: "in" },
      ],
    };

    const snapshot = await runWorkflow({ graph, fileInputs: {} });
    expect(snapshot.status).toBe("done");

    const jpathOut = snapshot.results.jpath?.outputPayload;
    assert.ok(jpathOut?.kind === "text" && jpathOut.value.kind === "text");
    expect(jpathOut.value.text).toContain("a@canopy.dev");
    expect(jpathOut.value.text).toContain("b@canopy.dev");

    const cidrOut = snapshot.results.cidr?.outputPayload;
    assert.ok(cidrOut?.kind === "text" && cidrOut.value.kind === "text");
    expect(cidrOut.value.text).toContain("10.0.0.255");
    expect(cidrOut.value.text).toContain("10.0.0.0/25");

    const contrastOut = snapshot.results.contrast?.outputPayload;
    assert.ok(contrastOut?.kind === "text" && contrastOut.value.kind === "text");
    expect(contrastOut.value.text.length).toBeGreaterThan(10);

    const chmodOut = snapshot.results.chmod?.outputPayload;
    assert.ok(chmodOut?.kind === "text" && chmodOut.value.kind === "text");
    expect(chmodOut.value.text).toContain("755");

    const palMinOut = snapshot.results["pal-min"]?.outputPayload;
    assert.ok(palMinOut?.kind === "text" && palMinOut.value.kind === "text");
    expect(palMinOut.value.text).toContain("--color-1:");

    const utmQrOut = snapshot.results["utm-qr"]?.outputPayload;
    assert.ok(utmQrOut?.kind === "files" && utmQrOut.fileKind === "image");
    expect(utmQrOut.files[0].type).toBe("image/png");
  });

  test("executes Group B two-input pair nodes via wired ports and inline secondaryText fallback", async () => {
    const graph = {
      version: 2,
      nodes: [
        createWorkflowNode("input.text", { x: 0, y: 0 }, { text: "2026-01-01" }, { id: "d1" }),
        createWorkflowNode("input.text", { x: 0, y: 120 }, { text: "2026-01-11" }, { id: "d2" }),
        createWorkflowNode("data.date-diff", { x: 300, y: 60 }, {}, { id: "ddiff" }),

        createWorkflowNode("input.text", { x: 0, y: 260 }, { text: '{"a":1,"b":2}' }, { id: "j1" }),
        createWorkflowNode("input.text", { x: 0, y: 380 }, { text: '{"a":1,"b":3}' }, { id: "j2" }),
        createWorkflowNode("data.json-diff", { x: 300, y: 320 }, {}, { id: "jdiff" }),

        // Inline secondaryText fallback (no secondary wire)
        createWorkflowNode(
          "data.json-schema-validate",
          { x: 300, y: 480 },
          {
            secondaryText: JSON.stringify({
              type: "object",
              required: ["a", "b"],
              properties: { a: { type: "number" }, b: { type: "number" } },
            }),
          },
          { id: "schema" },
        ),

        createWorkflowNode("input.text", { x: 0, y: 620 }, { text: "([a-z]+)@canopy\\.dev" }, { id: "pat" }),
        createWorkflowNode(
          "input.text",
          { x: 0, y: 740 },
          { text: "hi dev@canopy.dev and ops@canopy.dev" },
          { id: "subj" },
        ),
        createWorkflowNode("data.regex-match", { x: 300, y: 680 }, { flags: "g" }, { id: "rx" }),

        createWorkflowNode("input.text", { x: 0, y: 880 }, { text: "alice" }, { id: "user" }),
        createWorkflowNode(
          "data.basic-auth",
          { x: 300, y: 880 },
          { secondaryText: "s3cr3t", format: "header" },
          { id: "auth" },
        ),
      ],
      edges: [
        { id: "e1", source: "d1", sourceHandle: "out", target: "ddiff", targetHandle: "in" },
        { id: "e2", source: "d2", sourceHandle: "out", target: "ddiff", targetHandle: "secondary" },
        { id: "e3", source: "j1", sourceHandle: "out", target: "jdiff", targetHandle: "in" },
        { id: "e4", source: "j2", sourceHandle: "out", target: "jdiff", targetHandle: "secondary" },
        { id: "e5", source: "j1", sourceHandle: "out", target: "schema", targetHandle: "in" },
        { id: "e6", source: "pat", sourceHandle: "out", target: "rx", targetHandle: "in" },
        { id: "e7", source: "subj", sourceHandle: "out", target: "rx", targetHandle: "secondary" },
        { id: "e8", source: "user", sourceHandle: "out", target: "auth", targetHandle: "in" },
      ],
    };

    const snapshot = await runWorkflow({ graph, fileInputs: {} });
    expect(snapshot.status).toBe("done");

    const ddiffOut = snapshot.results.ddiff?.outputPayload;
    assert.ok(ddiffOut?.kind === "text" && ddiffOut.value.kind === "text");
    expect(ddiffOut.value.text).toContain("10 days");

    const jdiffOut = snapshot.results.jdiff?.outputPayload;
    assert.ok(jdiffOut?.kind === "text" && jdiffOut.value.kind === "text");
    expect(jdiffOut.value.text).toContain("- ");
    expect(jdiffOut.value.text).toContain("+ ");

    const schemaOut = snapshot.results.schema?.outputPayload;
    assert.ok(schemaOut?.kind === "text" && schemaOut.value.kind === "text");
    expect(schemaOut.value.text.toLowerCase()).toContain("valid");

    const rxOut = snapshot.results.rx?.outputPayload;
    assert.ok(rxOut?.kind === "text" && rxOut.value.kind === "text");
    expect(rxOut.value.text).toContain("dev@canopy.dev");
    expect(rxOut.value.text).toContain("ops@canopy.dev");

    const authOut = snapshot.results.auth?.outputPayload;
    assert.ok(authOut?.kind === "text" && authOut.value.kind === "text");
    expect(authOut.value.text).toContain("Authorization: Basic ");
  });

  test("executes Group C flow glue nodes: File->Text->JSON->Text->File->Rename->ZIP, Template, Merge, and Filter", async () => {
    const csvFile = new File(["name,role\nAlice,Admin\nBob,Viewer"], "team.csv", { type: "text/csv" });
    const ignoredPdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "ignore.pdf", {
      type: "application/pdf",
    });

    const graph = {
      version: 2,
      nodes: [
        createWorkflowNode("input.files", { x: 0, y: 0 }, {}, { id: "files-in" }),
        createWorkflowNode("flow.filter", { x: 250, y: 0 }, { mode: "extension", pattern: "csv" }, { id: "only-csv" }),
        createWorkflowNode("flow.file-to-text", { x: 500, y: 0 }, {}, { id: "f2t" }),
        createWorkflowNode("data.csv-to-json", { x: 750, y: 0 }, {}, { id: "c2j" }),
        createWorkflowNode(
          "flow.template",
          { x: 1000, y: 0 },
          { template: "# Export ({{secondary}})\n\n```json\n{{input}}\n```", secondaryFallback: "v1" },
          { id: "tpl" },
        ),
        createWorkflowNode("flow.text-to-file", { x: 1250, y: 0 }, { fileName: "Team Report.md" }, { id: "t2f" }),
        createWorkflowNode(
          "flow.rename-files",
          { x: 1500, y: 0 },
          { pattern: "{name}-{index}.{ext}", caseMode: "slug", startIndex: 1, padWidth: 2 },
          { id: "rename" },
        ),
        createWorkflowNode("output.zip", { x: 1750, y: 0 }, { archiveName: "bundle.zip" }, { id: "zip" }),

        // Parallel merge test
        createWorkflowNode("input.text", { x: 0, y: 260 }, { text: "alpha" }, { id: "m1" }),
        createWorkflowNode("input.text", { x: 0, y: 360 }, { text: "beta" }, { id: "m2" }),
        createWorkflowNode(
          "flow.merge-text",
          { x: 300, y: 310 },
          { separator: "custom", customSeparator: " :: " },
          { id: "merged" },
        ),
      ],
      edges: [
        { id: "e1", source: "files-in", sourceHandle: "out", target: "only-csv", targetHandle: "in" },
        { id: "e2", source: "only-csv", sourceHandle: "out", target: "f2t", targetHandle: "in" },
        { id: "e3", source: "f2t", sourceHandle: "out", target: "c2j", targetHandle: "in" },
        { id: "e4", source: "c2j", sourceHandle: "out", target: "tpl", targetHandle: "in" },
        { id: "e5", source: "tpl", sourceHandle: "out", target: "t2f", targetHandle: "in" },
        { id: "e6", source: "t2f", sourceHandle: "out", target: "rename", targetHandle: "in" },
        { id: "e7", source: "rename", sourceHandle: "out", target: "zip", targetHandle: "in" },
        { id: "e8", source: "m1", sourceHandle: "out", target: "merged", targetHandle: "in" },
        { id: "e9", source: "m2", sourceHandle: "out", target: "merged", targetHandle: "in" },
      ],
    };

    const snapshot = await runWorkflow({
      graph,
      fileInputs: { "files-in": [csvFile, ignoredPdf] },
    });
    expect(snapshot.status).toBe("done");

    const filteredOut = snapshot.results["only-csv"]?.outputPayload;
    assert.ok(filteredOut?.kind === "files");
    expect(filteredOut.files).toHaveLength(1);
    expect(filteredOut.files[0].name).toBe("team.csv");

    const renamedOut = snapshot.results.rename?.outputPayload;
    assert.ok(renamedOut?.kind === "files");
    expect(renamedOut.files[0].name).toBe("team-report-01.md");
    expect(renamedOut.files[0].type).toBe("text/markdown");
    const mdContent = await renamedOut.files[0].text();
    expect(mdContent).toContain("# Export (v1)");
    expect(mdContent).toContain("Alice");

    const zipOut = snapshot.results.zip?.outputPayload;
    assert.ok(zipOut?.kind === "files");
    expect(zipOut.files[0].name).toBe("bundle.zip");

    const mergedOut = snapshot.results.merged?.outputPayload;
    assert.ok(mergedOut?.kind === "text" && mergedOut.value.kind === "text");
    expect(mergedOut.value.text).toBe("alpha :: beta");
  });
});

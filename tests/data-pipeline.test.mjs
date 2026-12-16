import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gzipSync, zipSync, zlibSync } from "fflate";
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
import { ToolError } from "../lib/tool-framework/run.ts";
import { formatNodeError } from "../tools/data-pipeline/nodeErrors.ts";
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

describe("Workflow Studio — descriptive node errors & recovery hints", () => {
  test("Favicon Generator reports received filename, detected format, accepted formats, and actionable fix for unsupported files", async () => {
    const svgFile = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], "logo.svg", {
      type: "image/svg+xml",
    });
    const heicFile = new File(
      [new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])],
      "photo.heic",
      {
        type: "image/heic",
      },
    );
    const pdfFile = new File(["%PDF-1.7\n"], "brochure.pdf", { type: "application/pdf" });

    const buildGraph = () => ({
      version: 2,
      nodes: [
        createWorkflowNode("input.files", { x: 0, y: 0 }, {}, { id: "in" }),
        createWorkflowNode("image.favicon", { x: 300, y: 0 }, {}, { id: "fav" }),
      ],
      edges: [{ id: "e1", source: "in", sourceHandle: "out", target: "fav", targetHandle: "in" }],
    });

    const svgSnap = await runWorkflow({ graph: buildGraph(), fileInputs: { in: [svgFile] } });
    expect(svgSnap.status).toBe("error");
    const svgErr = svgSnap.results.fav?.error;
    assert.ok(svgErr);
    expect(svgErr.message).toContain("Favicon Generator");
    expect(svgErr.message).toContain("SVG (.svg)");
    expect(svgErr.message).toContain("logo.svg");
    expect(svgErr.message).toContain("PNG, JPG, or WebP");
    expect(svgErr.recovery).toContain("PNG");

    const heicSnap = await runWorkflow({ graph: buildGraph(), fileInputs: { in: [heicFile] } });
    const heicErr = heicSnap.results.fav?.error;
    assert.ok(heicErr);
    expect(heicErr.message).toContain("HEIC (.heic)");
    expect(heicErr.message).toContain("photo.heic");
    expect(heicErr.message).toContain("PNG, JPG, or WebP");
    expect(heicErr.recovery).toContain("HEIC to PNG");

    const pdfSnap = await runWorkflow({ graph: buildGraph(), fileInputs: { in: [pdfFile] } });
    const pdfErr = pdfSnap.results.fav?.error;
    assert.ok(pdfErr);
    expect(pdfErr.message).toContain("PDF (.pdf)");
    expect(pdfErr.message).toContain("brochure.pdf");
    expect(pdfErr.recovery).toContain("PDF to PNG");
  });

  test("file signature & MIME mismatch errors name the file, declared type, and actual detected format", async () => {
    const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const mislabeledPng = new File([jpegBytes], "hero.png", { type: "image/png" });
    const corruptPng = new File(["not real image bytes"], "broken.png", { type: "image/png" });

    const buildGraph = () => ({
      version: 2,
      nodes: [
        createWorkflowNode("input.files", { x: 0, y: 0 }, {}, { id: "in" }),
        createWorkflowNode("image.favicon", { x: 300, y: 0 }, {}, { id: "fav" }),
      ],
      edges: [{ id: "e1", source: "in", sourceHandle: "out", target: "fav", targetHandle: "in" }],
    });

    const mismatchSnap = await runWorkflow({ graph: buildGraph(), fileInputs: { in: [mislabeledPng] } });
    const mismatchErr = mismatchSnap.results.fav?.error;
    assert.ok(mismatchErr);
    expect(mismatchErr.message).toContain("hero.png");
    expect(mismatchErr.message).toContain("PNG (.png)");
    expect(mismatchErr.message).toContain("JPG");
    expect(mismatchErr.recovery).toContain("hero.png");

    const corruptSnap = await runWorkflow({ graph: buildGraph(), fileInputs: { in: [corruptPng] } });
    const corruptErr = corruptSnap.results.fav?.error;
    assert.ok(corruptErr);
    expect(corruptErr.message).toContain("broken.png");
    expect(corruptErr.message).toContain("PNG, JPG, or WebP");
    expect(corruptErr.recovery).toContain("corrupted");
  });

  test("unconnected / missing input ports name the exact node, port label, and expected input type", async () => {
    const graph = {
      version: 2,
      nodes: [
        createWorkflowNode("image.favicon", { x: 0, y: 0 }, {}, { id: "fav" }),
        createWorkflowNode("data.json-format", { x: 0, y: 120 }, {}, { id: "jfmt" }),
        createWorkflowNode("data.xml-to-json", { x: 0, y: 240 }, {}, { id: "x2j" }),
        createWorkflowNode("data.json-diff", { x: 0, y: 360 }, {}, { id: "jdiff" }),
      ],
      edges: [],
    };

    const snapshot = await runWorkflow({ graph, fileInputs: {} });
    expect(snapshot.status).toBe("error");

    expect(snapshot.results.fav?.error?.message).toContain('"Favicon Generator"');
    expect(snapshot.results.fav?.error?.message).toContain('"Image"');
    expect(snapshot.results.fav?.error?.message).toContain("PNG, JPG, or WebP");

    expect(snapshot.results.jfmt?.error?.message).toContain('"JSON Format"');
    expect(snapshot.results.jfmt?.error?.message).toContain('"Input"');

    expect(snapshot.results.x2j?.error?.message).toContain('"XML to JSON"');
    expect(snapshot.results.x2j?.error?.message).toContain('"Text"');

    expect(snapshot.results.jdiff?.error?.message).toContain('"JSON Diff"');
    expect(snapshot.results.jdiff?.error?.message).toContain('"JSON A"');
  });

  test("wrong data kind (text -> image/file and binary image/PDF -> JSON/XML/Text) states received vs expected kind and suggests a bridge node", async () => {
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const pngFile = new File([pngBytes], "diagram.png", { type: "image/png" });
    const pdfFile = new File(["%PDF-1.7\n"], "invoice.pdf", { type: "application/pdf" });

    const graph = {
      version: 2,
      nodes: [
        createWorkflowNode("input.text", { x: 0, y: 0 }, { text: "plain hello" }, { id: "txt-in" }),
        createWorkflowNode("image.favicon", { x: 300, y: 0 }, {}, { id: "fav-from-text" }),
        createWorkflowNode("image.blur", { x: 300, y: 120 }, {}, { id: "blur-from-text" }),

        createWorkflowNode("input.files", { x: 0, y: 260 }, {}, { id: "png-in" }),
        createWorkflowNode("data.json-format", { x: 300, y: 260 }, {}, { id: "json-from-png" }),
        createWorkflowNode("data.xml-to-json", { x: 300, y: 380 }, {}, { id: "xml-from-png" }),

        createWorkflowNode("input.files", { x: 0, y: 500 }, {}, { id: "pdf-in" }),
        createWorkflowNode("flow.text-to-file", { x: 300, y: 500 }, {}, { id: "t2f-from-pdf" }),
      ],
      edges: [
        { id: "e1", source: "txt-in", sourceHandle: "out", target: "fav-from-text", targetHandle: "in" },
        { id: "e2", source: "txt-in", sourceHandle: "out", target: "blur-from-text", targetHandle: "in" },
        { id: "e3", source: "png-in", sourceHandle: "out", target: "json-from-png", targetHandle: "in" },
        { id: "e4", source: "png-in", sourceHandle: "out", target: "xml-from-png", targetHandle: "in" },
        { id: "e5", source: "pdf-in", sourceHandle: "out", target: "t2f-from-pdf", targetHandle: "in" },
      ],
    };

    const snapshot = await runWorkflow({
      graph,
      fileInputs: { "png-in": [pngFile], "pdf-in": [pdfFile] },
    });

    const favErr = snapshot.results["fav-from-text"]?.error;
    assert.ok(favErr);
    expect(favErr.message).toContain("PNG, JPG, or WebP");
    expect(favErr.message).toContain("plain text");
    expect(favErr.recovery).toContain("Base64 to Image");

    const blurErr = snapshot.results["blur-from-text"]?.error;
    assert.ok(blurErr);
    expect(blurErr.message).toContain("Blur Image");
    expect(blurErr.message).toContain("plain text");

    const jsonErr = snapshot.results["json-from-png"]?.error;
    assert.ok(jsonErr);
    expect(jsonErr.message).toContain("JSON Format");
    expect(jsonErr.message).toContain("PNG (.png)");
    expect(jsonErr.message).toContain("diagram.png");
    expect(jsonErr.recovery).toContain("PDF / Image OCR");

    const xmlErr = snapshot.results["xml-from-png"]?.error;
    assert.ok(xmlErr);
    expect(xmlErr.message).toContain("XML to JSON");
    expect(xmlErr.message).toContain("diagram.png");

    const t2fErr = snapshot.results["t2f-from-pdf"]?.error;
    assert.ok(t2fErr);
    expect(t2fErr.message).toContain("PDF (.pdf)");
    expect(t2fErr.message).toContain("invoice.pdf");
    expect(t2fErr.recovery).toContain("PDF to Text");
  });

  test("parse, syntax, setting, and filter errors preserve parser locations, available keys, and Configure tab hints", async () => {
    const csvFile = new File(["a,b\n1,2"], "report.csv", { type: "text/csv" });
    const graph = {
      version: 2,
      nodes: [
        createWorkflowNode("input.text", { x: 0, y: 0 }, { text: '{\n  "a": 1\n  "b": 2\n}' }, { id: "bad-json-in" }),
        createWorkflowNode("data.json-sort-keys", { x: 300, y: 0 }, {}, { id: "sort-bad" }),
        createWorkflowNode("data.json-to-yaml", { x: 300, y: 100 }, {}, { id: "yaml-bad" }),

        createWorkflowNode(
          "input.text",
          { x: 0, y: 220 },
          { text: '{"user":"Ada","role":"admin"}' },
          { id: "good-json-in" },
        ),
        createWorkflowNode("data.json-extract", { x: 300, y: 220 }, { path: "missingKey" }, { id: "extract-miss" }),

        createWorkflowNode("input.text", { x: 0, y: 340 }, { text: "payload" }, { id: "hmac-in" }),
        createWorkflowNode("data.hmac-sha256", { x: 300, y: 340 }, { secret: "" }, { id: "hmac" }),

        createWorkflowNode("input.files", { x: 0, y: 460 }, {}, { id: "filter-in" }),
        createWorkflowNode(
          "flow.filter",
          { x: 300, y: 460 },
          { mode: "extension", pattern: "png" },
          { id: "filter-miss" },
        ),

        createWorkflowNode("input.text", { x: 0, y: 580 }, { text: "[unclosed" }, { id: "rx-pat" }),
        createWorkflowNode("data.regex-match", { x: 300, y: 580 }, { secondaryText: "hello" }, { id: "rx-bad" }),
      ],
      edges: [
        { id: "e1", source: "bad-json-in", sourceHandle: "out", target: "sort-bad", targetHandle: "in" },
        { id: "e2", source: "bad-json-in", sourceHandle: "out", target: "yaml-bad", targetHandle: "in" },
        { id: "e3", source: "good-json-in", sourceHandle: "out", target: "extract-miss", targetHandle: "in" },
        { id: "e4", source: "hmac-in", sourceHandle: "out", target: "hmac", targetHandle: "in" },
        { id: "e5", source: "filter-in", sourceHandle: "out", target: "filter-miss", targetHandle: "in" },
        { id: "e6", source: "rx-pat", sourceHandle: "out", target: "rx-bad", targetHandle: "in" },
      ],
    };

    const snapshot = await runWorkflow({ graph, fileInputs: { "filter-in": [csvFile] } });

    expect(snapshot.results["sort-bad"]?.error?.message).toMatch(/line \d+/i);
    expect(snapshot.results["yaml-bad"]?.error?.message).toMatch(/line \d+/i);

    const extractErr = snapshot.results["extract-miss"]?.error;
    assert.ok(extractErr);
    expect(extractErr.message).toContain("missingKey");
    expect(extractErr.recovery).toContain("user, role");

    const hmacErr = snapshot.results.hmac?.error;
    assert.ok(hmacErr);
    expect(hmacErr.message).toContain("HMAC-SHA256");
    expect(hmacErr.recovery).toContain("Configure tab");

    const filterErr = snapshot.results["filter-miss"]?.error;
    assert.ok(filterErr);
    expect(filterErr.message).toContain("0 of 1 file");
    expect(filterErr.message).toContain("report.csv");
    expect(filterErr.recovery).toContain("Configure tab");

    const rxErr = snapshot.results["rx-bad"]?.error;
    assert.ok(rxErr);
    expect(rxErr.message.toLowerCase()).toContain("regex");
  });

  test("pair nodes with unconnected secondary input name the secondary port and Configure tab fallback", async () => {
    const graph = {
      version: 2,
      nodes: [
        createWorkflowNode("input.text", { x: 0, y: 0 }, { text: '{"a":1}' }, { id: "j1" }),
        createWorkflowNode("data.json-diff", { x: 300, y: 0 }, { secondaryText: "" }, { id: "jdiff" }),

        createWorkflowNode("input.text", { x: 0, y: 140 }, { text: "2026-01-01" }, { id: "d1" }),
        createWorkflowNode("data.date-diff", { x: 300, y: 140 }, { secondaryText: "" }, { id: "ddiff" }),
      ],
      edges: [
        { id: "e1", source: "j1", sourceHandle: "out", target: "jdiff", targetHandle: "in" },
        { id: "e2", source: "d1", sourceHandle: "out", target: "ddiff", targetHandle: "in" },
      ],
    };

    const snapshot = await runWorkflow({ graph, fileInputs: {} });
    const jdiffErr = snapshot.results.jdiff?.error;
    assert.ok(jdiffErr);
    expect(jdiffErr.recovery).toContain('"JSON B"');
    expect(jdiffErr.recovery).toContain("Configure tab");

    const ddiffErr = snapshot.results.ddiff?.error;
    assert.ok(ddiffErr);
    expect(ddiffErr.recovery).toContain('"End Date"');
    expect(ddiffErr.recovery).toContain("Configure tab");
  });

  test("formatNodeError produces human-readable file size, batch limit, password, and converter hints for worker-backed nodes", () => {
    const compressPdfDef = getNodeDefinition("pdf.compress");
    const compressPdfNode = createWorkflowNode("pdf.compress", { x: 0, y: 0 }, {}, { id: "cpdf" });
    assert.ok(compressPdfDef);

    const tooLarge = formatNodeError(
      new ToolError("file-too-large", "Each file must be 100 MiB or smaller.", undefined, {
        values: { fileName: "annual-report.pdf", actualBytes: 140 * 1024 * 1024, maxBytes: 100 * 1024 * 1024 },
      }),
      { node: compressPdfNode, definition: compressPdfDef },
    );
    expect(tooLarge.message).toContain("annual-report.pdf");
    expect(tooLarge.message).toContain("140.00 MB");
    expect(tooLarge.message).toContain("100.00 MB");
    expect(tooLarge.recovery).toContain("Compress PDF");

    const lockedPdf = formatNodeError(new ToolError("password-required", "This PDF requires a password to open."), {
      node: compressPdfNode,
      definition: compressPdfDef,
      activeFiles: [new File(["%PDF-1.7"], "secret.pdf", { type: "application/pdf" })],
    });
    expect(lockedPdf.message).toContain("secret.pdf");
    expect(lockedPdf.recovery).toContain("Unlock PDF");

    const audioDef = getNodeDefinition("audio.convert");
    const audioNode = createWorkflowNode("audio.convert", { x: 0, y: 0 }, {}, { id: "aud" });
    assert.ok(audioDef);
    const videoIntoAudio = formatNodeError(
      new ToolError("unsupported-type", "This file type is not supported by this tool.", undefined, {
        values: { fileName: "clip.mp4", fileMime: "video/mp4" },
      }),
      { node: audioNode, definition: audioDef },
    );
    expect(videoIntoAudio.message).toContain("MP4 (.mp4)");
    expect(videoIntoAudio.message).toContain("MP3, WAV, OGG, FLAC, or M4A");
    expect(videoIntoAudio.recovery).toContain("Extract Audio");
  });
});

import {
  classifyPreviewFile,
  formatPreviewKindLabel,
  inferPreviewLanguage,
  inspectZipFile,
  readFileTextPreview,
} from "../tools/data-pipeline/filePreviewUtils.ts";

describe("Workflow Studio — rich file & ZIP archive preview helpers", () => {
  test("classifyPreviewFile distinguishes image, video, audio, pdf, zip, text, and opaque binary files", () => {
    expect(classifyPreviewFile({ name: "favicon-32x32.png", type: "image/png" })).toBe("image");
    expect(classifyPreviewFile({ name: "favicon.ico", type: "" })).toBe("image");
    expect(classifyPreviewFile({ name: "logo.svg", type: "image/svg+xml" })).toBe("image");
    expect(classifyPreviewFile({ name: "banner.avif", type: "" })).toBe("image");
    expect(classifyPreviewFile({ name: "photo.heic", type: "image/heic" })).toBe("other");

    expect(classifyPreviewFile({ name: "clip.mp4", type: "video/mp4" })).toBe("video");
    expect(classifyPreviewFile({ name: "demo.webm", type: "" })).toBe("video");
    expect(classifyPreviewFile({ name: "podcast.mp3", type: "audio/mpeg" })).toBe("audio");
    expect(classifyPreviewFile({ name: "voice.wav", type: "" })).toBe("audio");

    expect(classifyPreviewFile({ name: "converted-images.pdf", type: "application/pdf" })).toBe("pdf");
    expect(classifyPreviewFile({ name: "favicons.zip", type: "application/zip" })).toBe("zip");
    expect(classifyPreviewFile({ name: "bundle.ZIP", type: "application/x-zip-compressed" })).toBe("zip");

    expect(classifyPreviewFile({ name: "site.webmanifest", type: "application/manifest+json" })).toBe("text");
    expect(classifyPreviewFile({ name: "head-tags.html", type: "text/html;charset=utf-8" })).toBe("text");
    expect(classifyPreviewFile({ name: "styles.css", type: "" })).toBe("text");
    expect(classifyPreviewFile({ name: "config.yml", type: "" })).toBe("text");
    expect(classifyPreviewFile({ name: ".env.local", type: "" })).toBe("text");
    expect(classifyPreviewFile({ name: "README.md", type: "" })).toBe("text");

    expect(classifyPreviewFile({ name: "payload.bin", type: "application/octet-stream" })).toBe("other");
    expect(classifyPreviewFile({ name: "module.wasm", type: "application/wasm" })).toBe("other");
  });

  test("inferPreviewLanguage and formatPreviewKindLabel map common web & data extensions", () => {
    expect(inferPreviewLanguage("site.webmanifest")).toBe("json");
    expect(inferPreviewLanguage("head-tags.html")).toBe("html");
    expect(inferPreviewLanguage("records.csv")).toBe("csv");
    expect(inferPreviewLanguage("deploy.yaml")).toBe("yaml");
    expect(inferPreviewLanguage("robots.txt")).toBe("robots");

    expect(formatPreviewKindLabel({ name: "site.webmanifest", type: "" })).toBe("Manifest");
    expect(formatPreviewKindLabel({ name: "head-tags.html", type: "" })).toBe("HTML");
    expect(formatPreviewKindLabel({ name: "favicons.zip", type: "" })).toBe("ZIP");
    expect(formatPreviewKindLabel({ name: "converted-images.pdf", type: "" })).toBe("PDF");
  });

  test("inspectZipFile extracts and classifies image/text/pdf entries while skipping __MACOSX and directories", async () => {
    const encoder = new TextEncoder();
    const pngStub = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const icoStub = Uint8Array.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00]);
    const manifestJson = JSON.stringify(
      { name: "Canopy", icons: [{ src: "/favicon-32x32.png", sizes: "32x32" }] },
      null,
      2,
    );
    const headTagsHtml = '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">';
    const pdfStub = encoder.encode("%PDF-1.7\n");

    const archiveBytes = zipSync({
      "favicon-32x32.png": pngStub,
      "favicon.ico": icoStub,
      "site.webmanifest": encoder.encode(manifestJson),
      "head-tags.html": encoder.encode(headTagsHtml),
      "docs/": new Uint8Array(0),
      "docs/guide.pdf": pdfStub,
      "__MACOSX/._favicon-32x32.png": Uint8Array.from([0x00, 0x05, 0x16, 0x07]),
      ".DS_Store": Uint8Array.from([0x00, 0x00, 0x00, 0x01]),
    });

    const zipFile = new File([archiveBytes], "favicons.zip", { type: "application/zip" });
    const inspected = await inspectZipFile(zipFile);

    assert.equal(inspected.status, "ok");
    expect(inspected.totalEntries).toBe(5);
    expect(inspected.omittedEntries).toBe(0);
    expect(inspected.entries.map((entry) => entry.path)).toEqual([
      "favicon-32x32.png",
      "favicon.ico",
      "site.webmanifest",
      "head-tags.html",
      "docs/guide.pdf",
    ]);

    const byPath = new Map(inspected.entries.map((entry) => [entry.path, entry]));
    expect(byPath.get("favicon-32x32.png")?.kind).toBe("image");
    expect(byPath.get("favicon-32x32.png")?.mime).toBe("image/png");
    expect(byPath.get("favicon.ico")?.kind).toBe("image");
    expect(byPath.get("site.webmanifest")?.kind).toBe("text");
    expect(byPath.get("site.webmanifest")?.language).toBe("json");
    expect(await byPath.get("site.webmanifest")?.file.text()).toBe(manifestJson);
    expect(byPath.get("head-tags.html")?.kind).toBe("text");
    expect(byPath.get("head-tags.html")?.language).toBe("html");
    expect(await byPath.get("head-tags.html")?.file.text()).toBe(headTagsHtml);
    expect(byPath.get("docs/guide.pdf")?.kind).toBe("pdf");
    expect(byPath.get("docs/guide.pdf")?.name).toBe("guide.pdf");
  });

  test("inspectZipFile enforces maxBytes size guard, maxEntries cap, and handles corrupt archives safely", async () => {
    const encoder = new TextEncoder();
    const archiveBytes = zipSync({
      "a.txt": encoder.encode("alpha"),
      "b.txt": encoder.encode("beta"),
      "c.txt": encoder.encode("gamma"),
      "d.txt": encoder.encode("delta"),
    });
    const zipFile = new File([archiveBytes], "many.zip", { type: "application/zip" });

    const capped = await inspectZipFile(zipFile, { maxEntries: 2 });
    assert.equal(capped.status, "ok");
    expect(capped.entries).toHaveLength(2);
    expect(capped.totalEntries).toBe(4);
    expect(capped.omittedEntries).toBe(2);

    const tooLarge = await inspectZipFile(zipFile, { maxBytes: 10 });
    expect(tooLarge.status).toBe("too-large");
    if (tooLarge.status === "too-large") {
      expect(tooLarge.message).toContain("too large");
    }

    const corrupt = await inspectZipFile(new File(["not a valid zip"], "broken.zip", { type: "application/zip" }));
    expect(corrupt.status).toBe("error");
  });

  test("readFileTextPreview truncates oversized text files safely", async () => {
    const small = new File(["hello world"], "note.txt", { type: "text/plain" });
    const smallRes = await readFileTextPreview(small, 64);
    expect(smallRes).toEqual({ text: "hello world", truncated: false, totalBytes: 11 });

    const big = new File(["A".repeat(120)], "big.log", { type: "text/plain" });
    const bigRes = await readFileTextPreview(big, 32);
    expect(bigRes.truncated).toBe(true);
    expect(bigRes.totalBytes).toBe(120);
    expect(bigRes.text).toHaveLength(32);
  });
});

import { findMissingWorkflowInputs, resolveFileInputAccept } from "../tools/data-pipeline/workflowInputs.ts";

describe("Workflow Studio — missing input detection (findMissingWorkflowInputs)", () => {
  test("resolveFileInputAccept maps acceptKind presets and custom fallback accept", () => {
    const imgNode = createWorkflowNode("input.files", { x: 0, y: 0 }, { acceptKind: "image" }, { id: "f-img" });
    const pdfNode = createWorkflowNode("input.files", { x: 0, y: 0 }, { acceptKind: "pdf" }, { id: "f-pdf" });
    const vidNode = createWorkflowNode("input.files", { x: 0, y: 0 }, { acceptKind: "video" }, { id: "f-vid" });
    const audNode = createWorkflowNode("input.files", { x: 0, y: 0 }, { acceptKind: "audio" }, { id: "f-aud" });
    const allNode = createWorkflowNode("input.files", { x: 0, y: 0 }, { acceptKind: "all" }, { id: "f-all" });

    expect(resolveFileInputAccept(imgNode)).toBe("image/*,.heic,.heif");
    expect(resolveFileInputAccept(pdfNode)).toBe("application/pdf,.pdf");
    expect(resolveFileInputAccept(vidNode)).toBe("video/*,.mp4,.webm,.mov");
    expect(resolveFileInputAccept(audNode)).toBe("audio/*,.mp3,.wav,.ogg,.flac,.m4a");
    expect(resolveFileInputAccept(allNode, "*/*")).toBeUndefined();
    expect(resolveFileInputAccept(allNode, ".csv,.tsv")).toBe(".csv,.tsv");
  });

  test("detects missing file inputs individually even when another file input already has files", () => {
    const pdfIn = createWorkflowNode(
      "input.files",
      { x: 0, y: 0 },
      { acceptKind: "pdf" },
      { id: "pdf-in", label: "Source PDF" },
    );
    const wmIn = createWorkflowNode(
      "input.files",
      { x: 0, y: 140 },
      { acceptKind: "image" },
      { id: "wm-in", label: "Watermark Logo" },
    );
    const wmStep = createWorkflowNode("pdf.watermark", { x: 300, y: 70 }, {}, { id: "wm-step" });
    const graph = {
      version: 2,
      nodes: [pdfIn, wmIn, wmStep],
      edges: [
        { id: "e1", source: "pdf-in", sourceHandle: "out", target: "wm-step", targetHandle: "in" },
        { id: "e2", source: "wm-in", sourceHandle: "out", target: "wm-step", targetHandle: "watermark" },
      ],
    };

    const noneAttached = findMissingWorkflowInputs(graph, {});
    expect(
      noneAttached.map((item) => ({
        kind: item.kind,
        nodeId: item.nodeId,
        accept: item.kind === "files" ? item.accept : undefined,
      })),
    ).toEqual([
      { kind: "files", nodeId: "pdf-in", accept: "application/pdf,.pdf" },
      { kind: "files", nodeId: "wm-in", accept: "image/*,.heic,.heif" },
    ]);

    const pdfFile = new File(["%PDF-1.7"], "doc.pdf", { type: "application/pdf" });
    const partialAttached = findMissingWorkflowInputs(graph, { "pdf-in": [pdfFile] });
    expect(partialAttached).toHaveLength(1);
    expect(partialAttached[0]).toMatchObject({
      kind: "files",
      nodeId: "wm-in",
      label: "Watermark Logo",
      accept: "image/*,.heic,.heif",
    });

    const imgFile = new File(["png"], "logo.png", { type: "image/png" });
    expect(findMissingWorkflowInputs(graph, { "pdf-in": [pdfFile], "wm-in": [imgFile] })).toEqual([]);
  });

  test("detects empty input-text nodes unless node text or fallbackText is non-whitespace", () => {
    const textIn = createWorkflowNode(
      "input.text",
      { x: 0, y: 0 },
      { text: "   \n  " },
      { id: "txt-in", label: "JSON Payload" },
    );
    const formatNode = createWorkflowNode("data.json-format", { x: 300, y: 0 }, {}, { id: "fmt" });
    const graph = {
      version: 2,
      nodes: [textIn, formatNode],
      edges: [{ id: "e1", source: "txt-in", sourceHandle: "out", target: "fmt", targetHandle: "in" }],
    };

    const missing = findMissingWorkflowInputs(graph, {}, "   ");
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({
      kind: "text",
      nodeId: "txt-in",
      label: "JSON Payload",
    });

    // Satisfied by fallbackText
    expect(findMissingWorkflowInputs(graph, {}, '{"ok":true}')).toEqual([]);

    // Satisfied by explicit node setting text
    const filledGraph = {
      ...graph,
      nodes: [{ ...textIn, settings: { text: '{"hello":"world"}' } }, formatNode],
    };
    expect(findMissingWorkflowInputs(filledGraph, {}, "")).toEqual([]);
  });

  test("detects unconnected enabled downstream nodes while ignoring disabled and optional-only-input nodes", () => {
    const disconnectedTransform = createWorkflowNode(
      "data.json-format",
      { x: 300, y: 0 },
      {},
      { id: "orphan-fmt", label: "Pretty JSON" },
    );
    const disabledTransform = createWorkflowNode(
      "data.json-minify",
      { x: 300, y: 120 },
      {},
      { id: "disabled-min", disabled: true },
    );
    const disabledFileInput = createWorkflowNode(
      "input.files",
      { x: 0, y: 240 },
      { acceptKind: "image" },
      { id: "disabled-files", disabled: true },
    );
    const optionalOnlyNode = createWorkflowNode("data.robots-txt", { x: 300, y: 240 }, {}, { id: "robots" });

    const graph = {
      version: 2,
      nodes: [disconnectedTransform, disabledTransform, disabledFileInput, optionalOnlyNode],
      edges: [],
    };

    const missing = findMissingWorkflowInputs(graph, {});
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({
      kind: "unconnected",
      nodeId: "orphan-fmt",
      label: "Pretty JSON",
    });
  });

  test("reports combined missing file, text, and unconnected nodes in graph order", () => {
    const fileIn = createWorkflowNode("input.files", { x: 0, y: 0 }, { acceptKind: "image" }, { id: "f1" });
    const textIn = createWorkflowNode("input.text", { x: 0, y: 140 }, { text: "" }, { id: "t1" });
    const orphanOut = createWorkflowNode("output.preview", { x: 300, y: 140 }, {}, { id: "o1" });

    const missing = findMissingWorkflowInputs({ version: 2, nodes: [fileIn, textIn, orphanOut], edges: [] }, {}, "");
    expect(missing.map((item) => [item.kind, item.nodeId])).toEqual([
      ["files", "f1"],
      ["text", "t1"],
      ["unconnected", "o1"],
    ]);
  });
});

import {
  buildWorkflowStudioHref,
  decodeWorkflowHash,
  encodeWorkflowHash,
  extractWorkflowHashToken,
  MAX_ENCODED_WORKFLOW_HASH_CHARS,
  MAX_SHARED_WORKFLOW_NODES,
  summarizeWorkflowGraph,
  WORKFLOW_HASH_PREFIX,
  WORKFLOW_STUDIO_PATH,
  WORKFLOW_TEMPLATE_PARAM,
} from "../tools/data-pipeline/workflowShare.ts";

describe("Workflow Studio — 1-click URL sharing & Visa/Mortgage PDF template", () => {
  test("visa-mortgage-pdf built-in template has 10 nodes, 9 edges, disabled unlock-bank, and validates cleanly", async () => {
    const { parseSettings } = await import("../lib/tool-framework/settings.ts");
    const template = WORKFLOW_TEMPLATES.find((tpl) => tpl.id === "visa-mortgage-pdf");
    assert.ok(template, "Expected visa-mortgage-pdf template in WORKFLOW_TEMPLATES");

    expect(template.name).toBe("Visa & Mortgage PDF (< 2 MB)");
    expect(template.family).toBe("pdf");
    expect(template.graph.nodes).toHaveLength(10);
    expect(template.graph.edges).toHaveLength(9);

    const byId = new Map(template.graph.nodes.map((node) => [node.id, node]));
    expect([...byId.keys()]).toEqual([
      "photos-in",
      "strip-exif",
      "resize-scans",
      "photos-to-pdf",
      "pdfs-in",
      "unlock-bank",
      "merge-packet",
      "page-nums",
      "compress-2mb",
      "final-packet",
    ]);
    expect(byId.get("unlock-bank")?.disabled).toBe(true);
    expect(byId.get("photos-in")?.disabled).toBeUndefined();

    // Every node exists in catalog and has valid settings
    for (const node of template.graph.nodes) {
      const def = getNodeDefinition(node.typeId);
      assert.ok(def, `Missing catalog definition for ${node.typeId}`);
      expect(parseSettings(def.settingsSpec, node.settings)).toBeTypeOf("object");
    }

    // Every edge connects valid nodes with compatible ports
    for (const edge of template.graph.edges) {
      const sourceNode = byId.get(edge.source);
      const targetNode = byId.get(edge.target);
      assert.ok(sourceNode && targetNode, `Invalid edge endpoints: ${edge.source} -> ${edge.target}`);
      const sourceDef = getNodeDefinition(sourceNode.typeId);
      const targetDef = getNodeDefinition(targetNode.typeId);
      const sourcePort = sourceDef?.outputs.find((p) => p.id === edge.sourceHandle);
      const targetPort = targetDef?.inputs.find((p) => p.id === edge.targetHandle);
      assert.ok(sourcePort && targetPort, `Invalid handles on edge ${edge.id}`);
      expect(arePortsCompatible(sourcePort.kind, targetPort.kind)).toBe(true);
    }

    // Acyclic DAG & lossless JSON roundtrip
    const sorted = topologicalSort(template.graph.nodes, template.graph.edges);
    assert.equal(sorted.ok, true);
    expect(sorted.order).toHaveLength(10);

    const reparsed = parseWorkflowJson(serializeWorkflow(template.graph));
    assert.equal(reparsed.ok, true);
    expect(serializeWorkflow(reparsed.graph)).toBe(serializeWorkflow(template.graph));
  });

  test("encodeWorkflowHash and decodeWorkflowHash roundtrip the 10-node visa-mortgage-pdf template", () => {
    const template = WORKFLOW_TEMPLATES.find((tpl) => tpl.id === "visa-mortgage-pdf");
    assert.ok(template);

    const token = encodeWorkflowHash(template.graph);
    expect(token.length).toBeGreaterThan(20);
    // Base64url characters only (URL-safe without percent encoding)
    expect(/^[A-Za-z0-9_-]+$/.test(token)).toBe(true);

    const decodedFromToken = decodeWorkflowHash(token);
    assert.equal(decodedFromToken.ok, true);
    expect(serializeWorkflow(decodedFromToken.graph)).toBe(serializeWorkflow(template.graph));
    expect(decodedFromToken.graph.nodes.find((n) => n.id === "unlock-bank")?.disabled).toBe(true);

    const decodedFromHash = decodeWorkflowHash(`${WORKFLOW_HASH_PREFIX}${token}`);
    assert.equal(decodedFromHash.ok, true);
    expect(serializeWorkflow(decodedFromHash.graph)).toBe(serializeWorkflow(template.graph));
  });

  test("extractWorkflowHashToken parses single-key, multi-key, and empty hashes", () => {
    expect(extractWorkflowHashToken("#workflow=abc123_DEF-456")).toBe("abc123_DEF-456");
    expect(extractWorkflowHashToken("#foo=1&workflow=tok_99")).toBe("tok_99");
    expect(extractWorkflowHashToken("#workflow=tok_first&bar=2")).toBe("tok_first");
    expect(extractWorkflowHashToken("workflow=no_leading_hash")).toBe("no_leading_hash");
    expect(extractWorkflowHashToken("")).toBeNull();
    expect(extractWorkflowHashToken("#")).toBeNull();
    expect(extractWorkflowHashToken("#workflow=")).toBeNull();
    expect(extractWorkflowHashToken("#section=intro")).toBeNull();
  });

  test("decodeWorkflowHash rejects empty, invalid base64, corrupt deflate, oversized, empty-nodes, and oversized-node-count payloads", () => {
    expect(decodeWorkflowHash("").ok).toBe(false);
    expect(decodeWorkflowHash("#workflow=").ok).toBe(false);

    const badBase64 = decodeWorkflowHash("!!!not-valid-base64!!!");
    assert.equal(badBase64.ok, false);
    expect(badBase64.error).toMatch(/invalid|truncated/i);

    const corruptDeflate = decodeWorkflowHash("AAAA");
    assert.equal(corruptDeflate.ok, false);
    expect(corruptDeflate.error).toMatch(/decompress/i);

    const oversized = decodeWorkflowHash("A".repeat(MAX_ENCODED_WORKFLOW_HASH_CHARS + 1));
    assert.equal(oversized.ok, false);
    expect(oversized.error).toMatch(/too large/i);

    const emptyGraphToken = encodeWorkflowHash({ version: 2, nodes: [], edges: [] });
    const emptyGraph = decodeWorkflowHash(emptyGraphToken);
    assert.equal(emptyGraph.ok, false);
    expect(emptyGraph.error).toMatch(/no nodes/i);

    const tooManyNodes = Array.from({ length: MAX_SHARED_WORKFLOW_NODES + 1 }, (_, index) =>
      createWorkflowNode("input.text", { x: index * 10, y: 0 }, {}, { id: `n-${index}` }),
    );
    const tooManyToken = encodeWorkflowHash({ version: 2, nodes: tooManyNodes, edges: [] });
    const tooManyResult = decodeWorkflowHash(tooManyToken);
    assert.equal(tooManyResult.ok, false);
    expect(tooManyResult.error).toMatch(/too many nodes/i);
  });

  test("buildWorkflowStudioHref generates ?template= links for templateId and #workflow= links for custom graphs", () => {
    const templateHref = buildWorkflowStudioHref({ templateId: "visa-mortgage-pdf" });
    expect(templateHref).toBe(`${WORKFLOW_STUDIO_PATH}?${WORKFLOW_TEMPLATE_PARAM}=visa-mortgage-pdf`);

    const customBaseTemplateHref = buildWorkflowStudioHref({
      templateId: "csv-fanout",
      basePath: "/es/devtools/data-pipeline",
    });
    expect(customBaseTemplateHref).toBe(`/es/devtools/data-pipeline?${WORKFLOW_TEMPLATE_PARAM}=csv-fanout`);

    const customGraph = {
      version: 2,
      nodes: [
        createWorkflowNode("input.text", { x: 0, y: 0 }, { text: "hi" }, { id: "in-1" }),
        createWorkflowNode("output.preview", { x: 300, y: 0 }, {}, { id: "out-1" }),
      ],
      edges: [{ id: "e1", source: "in-1", sourceHandle: "out", target: "out-1", targetHandle: "in" }],
    };
    const graphHref = buildWorkflowStudioHref({ graph: customGraph });
    expect(graphHref.startsWith(`${WORKFLOW_STUDIO_PATH}${WORKFLOW_HASH_PREFIX}`)).toBe(true);
    const decoded = decodeWorkflowHash(graphHref.slice(WORKFLOW_STUDIO_PATH.length));
    assert.equal(decoded.ok, true);
    expect(serializeWorkflow(decoded.graph)).toBe(serializeWorkflow(customGraph));

    // Empty graph without templateId falls back to base path
    expect(buildWorkflowStudioHref({ graph: { version: 2, nodes: [], edges: [] } })).toBe(WORKFLOW_STUDIO_PATH);
  });

  test("summarizeWorkflowGraph returns topological step order, input/output/branch counts, and disabled flags", () => {
    const template = WORKFLOW_TEMPLATES.find((tpl) => tpl.id === "visa-mortgage-pdf");
    assert.ok(template);

    const summary = summarizeWorkflowGraph(template.graph);
    expect(summary.nodeCount).toBe(10);
    expect(summary.edgeCount).toBe(9);
    expect(summary.inputCount).toBe(2);
    expect(summary.outputCount).toBe(1);
    expect(summary.branchCount).toBe(2);
    expect(summary.steps).toHaveLength(10);

    // Topological ordering: every edge's source appears before its target
    const indexById = new Map(summary.steps.map((step, idx) => [step.id, idx]));
    for (const edge of template.graph.edges) {
      expect(indexById.get(edge.source)).toBeLessThan(indexById.get(edge.target));
    }

    const unlockStep = summary.steps.find((step) => step.id === "unlock-bank");
    expect(unlockStep).toEqual({
      id: "unlock-bank",
      typeId: "pdf.unlock",
      label: "Unlock Statement",
      kind: "transform",
      disabled: true,
    });

    const photosInStep = summary.steps.find((step) => step.id === "photos-in");
    expect(photosInStep?.kind).toBe("input");
    expect(photosInStep?.disabled).toBe(false);

    const finalStep = summary.steps.find((step) => step.id === "final-packet");
    expect(finalStep?.kind).toBe("output");
    expect(finalStep?.label).toBe("Portal-Ready PDF");
  });
});

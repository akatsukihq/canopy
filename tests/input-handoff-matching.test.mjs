import { describe, it } from "vitest";
import assert from "node:assert/strict";

import { detectFileInput, detectTextInput } from "../lib/tool-framework/inputDetector.ts";
import { matchToolsForInput } from "../lib/tool-framework/inputMatcher.ts";
import { clearToolHandoff, consumeToolHandoff, setToolHandoff } from "../lib/tool-framework/handoff.ts";

const MOCK_ICON = { kind: "svg", svg: "<svg></svg>" };

function makeTool(definitionKey, app, input, extra = {}) {
  return {
    toolId: `${app}.${definitionKey}`,
    definitionKey,
    app,
    name: definitionKey
      .split("-")
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join(" "),
    description: `Mock description for ${definitionKey}`,
    href: `/${app}/${definitionKey}`,
    category: app === "media" ? "Media" : "Developer",
    categoryKey: null,
    icon: MOCK_ICON,
    keywords: [],
    input,
    ...extra,
  };
}

const SAMPLE_CATALOG = [
  makeTool("json-formatter", "devtools", { kind: "text", language: "json" }),
  makeTool("json-validator", "devtools", { kind: "text", language: "json" }),
  makeTool("json-to-yaml", "devtools", { kind: "text", language: "json" }),
  makeTool("json-to-csv", "devtools", { kind: "text", language: "json" }),
  makeTool("json-array-to-table", "devtools", { kind: "text", language: "json" }),
  makeTool("json-to-typescript", "devtools", { kind: "text", language: "json" }),
  makeTool("yaml-to-json", "devtools", { kind: "text", language: "yaml" }),
  makeTool("csv-viewer", "devtools", { kind: "text", language: "csv" }),
  makeTool("csv-to-json", "devtools", { kind: "text", language: "csv" }),
  makeTool("jwt-decoder", "devtools", { kind: "text", language: "jwt" }),
  makeTool("jwt-expiration-checker", "devtools", { kind: "text", language: "jwt" }),
  makeTool("curl-to-fetch", "devtools", { kind: "text", language: "bash" }),
  makeTool("curl-to-axios", "devtools", { kind: "text", language: "bash" }),
  makeTool("color-converter", "devtools", { kind: "text" }),
  makeTool("hex-to-rgb", "devtools", { kind: "text" }),
  makeTool("cron-parser", "devtools", { kind: "text" }),
  makeTool("timestamp-converter", "devtools", { kind: "text" }),
  makeTool("base64-decoder", "devtools", { kind: "text" }),
  makeTool("base64-encoder", "devtools", { kind: "text" }),
  makeTool("sha256-generator", "devtools", { kind: "text" }),
  makeTool("word-counter", "devtools", { kind: "text" }),
  makeTool("password-generator", "devtools", { kind: "none" }),
  makeTool("split-pdf", "media", { kind: "files", engine: "pdf", accept: "application/pdf,.pdf", multiple: false }),
  makeTool("merge-pdf", "media", { kind: "files", engine: "pdf", accept: "application/pdf,.pdf", multiple: true }),
  makeTool("compress-pdf", "media", { kind: "files", engine: "pdf", accept: "application/pdf,.pdf", multiple: false }),
  makeTool("png-to-webp", "media", { kind: "files", engine: "image", accept: "image/png,.png", multiple: true }),
  makeTool("png-to-jpg", "media", { kind: "files", engine: "image", accept: "image/png,.png", multiple: true }),
  makeTool("jpg-to-png", "media", { kind: "files", engine: "image", accept: "image/jpeg,.jpg,.jpeg", multiple: true }),
  makeTool("webp-to-png", "media", { kind: "files", engine: "image", accept: "image/webp,.webp", multiple: true }),
  makeTool("compress-image", "media", {
    kind: "files",
    engine: "image",
    accept: "image/png,image/jpeg,image/webp",
    multiple: true,
  }),
  makeTool("resize-image", "media", {
    kind: "files",
    engine: "image",
    accept: "image/png,image/jpeg,image/webp",
    multiple: true,
  }),
];

describe("inputDetector", () => {
  it("detects valid JSON arrays of objects and produces quick format/minify actions", () => {
    const detected = detectTextInput('[{"id":1,"name":"Canopy"},{"id":2,"name":"Tools"}]');
    assert.ok(detected);
    assert.equal(detected.kind, "json");
    assert.equal(detected.jsonShape, "array-of-objects");
    assert.equal(detected.insight.statusTone, "success");
    assert.ok(detected.insight.quickActions?.some((a) => a.id === "copy-formatted"));
    assert.ok(detected.insight.quickActions?.some((a) => a.id === "copy-minified"));
  });

  it("detects malformed JSON so validator/formatter tools unlock", () => {
    const detected = detectTextInput('{"name": "Canopy", "broken": [1, 2,}');
    assert.ok(detected);
    assert.equal(detected.kind, "json-invalid");
    assert.equal(detected.insight.statusTone, "error");
  });

  it("detects and decodes JWT tokens locally with claims preview", () => {
    const token =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEiLCJyb2xlIjoiYWRtaW4iLCJleHAiOjE4OTM0NTYwMDB9.sig";
    const detected = detectTextInput(token);
    assert.ok(detected);
    assert.equal(detected.kind, "jwt");
    assert.match(detected.badge, /HS256/);
    assert.ok(detected.insight.previewCode?.code.includes('"sub": "user_1"'));
  });

  it("detects explicit colors and provides HEX, RGB, and HSL conversions", () => {
    const detected = detectTextInput("#0066ff");
    assert.ok(detected);
    assert.equal(detected.kind, "color");
    assert.equal(detected.insight.colorSwatch, "rgb(0, 102, 255)");
    assert.ok(detected.insight.quickActions?.some((a) => a.copyValue === "#0066FF"));
  });

  it("detects cURL, Cron, Unix timestamps, CSV, and Base64 accurately", () => {
    assert.equal(detectTextInput("curl -X POST https://api.example.com/items -d '{}'").kind, "curl");
    assert.equal(detectTextInput("*/15 9-17 * * 1-5").kind, "cron");
    assert.equal(detectTextInput("1733904000").kind, "timestamp");
    assert.equal(detectTextInput("name,role,score\nAlex,Admin,99\nSam,Editor,94").kind, "csv");
    assert.equal(detectTextInput("SGVsbG8gZnJvbSBTbWFydFRvb2xzIQ==").kind, "base64");
  });

  it("detects PNG, PDF, and .txt files containing JSON content", () => {
    const png = detectFileInput([{ name: "banner.png", type: "image/png", size: 48_000 }]);
    assert.equal(png?.kind, "image");
    assert.equal(png?.imageSubtype, "png");

    const pdf = detectFileInput([{ name: "invoice.pdf", type: "application/pdf", size: 120_000 }]);
    assert.equal(pdf?.kind, "pdf");

    const txtJson = detectFileInput(
      [{ name: "payload.txt", type: "text/plain", size: 42 }],
      '{"hello":"world","count":2}',
    );
    assert.equal(txtJson?.kind, "json");
  });
});

describe("inputMatcher", () => {
  it("prioritizes tabular JSON tools for arrays of objects and excludes file/none tools", () => {
    const detected = detectTextInput('[{"a":1,"b":2}]');
    const matched = matchToolsForInput(detected, SAMPLE_CATALOG);
    const primaryKeys = matched.primary.map((t) => t.definitionKey);
    assert.equal(primaryKeys[0], "json-formatter");
    assert.ok(primaryKeys.includes("json-array-to-table"));
    assert.ok(primaryKeys.includes("json-to-csv"));
    assert.ok(!primaryKeys.includes("password-generator"));
    assert.ok(!primaryKeys.includes("split-pdf"));
    assert.ok(matched.secondary.some((t) => t.definitionKey === "sha256-generator"));
  });

  it("puts json-validator first for malformed JSON", () => {
    const detected = detectTextInput('{"a": 1,}');
    const matched = matchToolsForInput(detected, SAMPLE_CATALOG);
    assert.equal(matched.primary[0]?.definitionKey, "json-validator");
    assert.equal(matched.primary[1]?.definitionKey, "json-formatter");
  });

  it("filters image converters strictly by source format (PNG excludes jpg-to-png & webp-to-png)", () => {
    const png = detectFileInput([{ name: "hero.png", type: "image/png", size: 20_000 }]);
    const matched = matchToolsForInput(png, SAMPLE_CATALOG);
    const keys = matched.primary.map((t) => t.definitionKey);
    assert.ok(keys.includes("png-to-webp"));
    assert.ok(keys.includes("png-to-jpg"));
    assert.ok(keys.includes("compress-image"));
    assert.ok(!keys.includes("jpg-to-png"));
    assert.ok(!keys.includes("webp-to-png"));
  });

  it("promotes merge-pdf to #1 when multiple PDFs are dropped", () => {
    const multiPdf = detectFileInput([
      { name: "a.pdf", type: "application/pdf", size: 10_000 },
      { name: "b.pdf", type: "application/pdf", size: 12_000 },
    ]);
    const matched = matchToolsForInput(multiPdf, SAMPLE_CATALOG);
    assert.equal(matched.primary[0]?.definitionKey, "merge-pdf");
  });

  it("respects format overrides cleanly", () => {
    const text = detectTextInput("hello: world\ncount: 3");
    const overridden = matchToolsForInput(text, SAMPLE_CATALOG, "text");
    assert.equal(overridden.effectiveKind, "text");
    assert.ok(overridden.primary.some((t) => t.definitionKey === "word-counter"));
    assert.ok(!overridden.primary.some((t) => t.definitionKey === "yaml-to-json"));
  });
});

describe("handoff store", () => {
  it("consumes matching handoff once and enforces TTL expiry", () => {
    clearToolHandoff();
    const now = 1_700_000_000_000;
    setToolHandoff(
      {
        targetToolId: "devtools.json-formatter",
        targetDefinitionKey: "json-formatter",
        text: '{"a":1}',
        sourceLabel: "Valid JSON",
      },
      now,
    );

    // Wrong tool does not consume
    assert.equal(consumeToolHandoff("devtools.csv-viewer", "csv-viewer", now + 500), null);

    // Target tool consumes once
    const first = consumeToolHandoff("devtools.json-formatter", "json-formatter", now + 1000);
    assert.equal(first?.text, '{"a":1}');

    // Second consume returns null
    assert.equal(consumeToolHandoff("devtools.json-formatter", "json-formatter", now + 1100), null);

    // Expired handoff returns null
    setToolHandoff({ targetToolId: "devtools.json-formatter", text: '{"b":2}' }, now);
    assert.equal(consumeToolHandoff("devtools.json-formatter", "json-formatter", now + 120_000), null);
  });
});

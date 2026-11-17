import { expect, test } from "vitest";

import { TOOL_CONTENT_DOC_VERSION, resolveContent, resolveContentMap } from "../lib/tool-framework/content.ts";

const SPEC_CONTENT = {
  seoTitle: "Spec SEO Title",
  howToUse: ["Paste input", "Read output"],
  limitations: ["Runs in the browser"],
  faq: [{ q: "Spec question?", a: "Spec answer." }],
  examples: [{ label: "Spec example", text: "abc" }],
  relatedToolIds: ["devtools.fixture-beta"],
};

function makeSpec(overrides = {}) {
  return {
    toolId: "devtools.fixture-alpha",
    app: "devtools",
    category: "text-tools",
    keywords: ["spec-keyword"],
    name: "Fixture Alpha",
    description: "Spec description.",
    input: { kind: "fields", label: "Input" },
    settings: {},
    trigger: { mode: "live" },
    labels: { empty: "Empty", ready: "Ready", running: "Running" },
    content: SPEC_CONTENT,
    ...overrides,
  };
}

function makeRow(overrides = {}) {
  return {
    toolId: "devtools.fixture-alpha",
    category: null,
    keywords: null,
    seoTitle: null,
    seoDescription: null,
    contentDoc: null,
    docVersion: TOOL_CONTENT_DOC_VERSION,
    publishedAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

test("an absent row resolves every field from the spec", () => {
  expect(resolveContent(makeSpec(), null)).toEqual({
    toolId: "devtools.fixture-alpha",
    category: "text-tools",
    keywords: ["spec-keyword"],
    seoTitle: "Spec SEO Title",
    seoDescription: "Spec description.",
    content: SPEC_CONTENT,
  });
});

test("seoTitle falls back to the spec name when the spec has no title", () => {
  const spec = makeSpec({ content: { howToUse: ["Only step"] } });
  expect(resolveContent(spec, null).seoTitle).toBe("Fixture Alpha");
});

test("legacy text columns on a row are ignored: text comes from translations", () => {
  const resolved = resolveContent(
    makeSpec(),
    makeRow({
      keywords: ["row-keyword"],
      seoTitle: "Row SEO Title",
      seoDescription: "Row description.",
      contentDoc: { version: TOOL_CONTENT_DOC_VERSION, howToUse: ["Row step"] },
      publishedAt: null,
    }),
  );
  expect(resolved.keywords).toEqual(["spec-keyword"]);
  expect(resolved.seoTitle).toBe("Spec SEO Title");
  expect(resolved.seoDescription).toBe("Spec description.");
  expect(resolved.content).toEqual(SPEC_CONTENT);
});

test("a saved row sets category and related tools immediately, without publishing", () => {
  const resolved = resolveContent(
    makeSpec(),
    makeRow({
      category: "json-tools",
      publishedAt: null,
      contentDoc: { version: TOOL_CONTENT_DOC_VERSION, relatedToolIds: ["devtools.fixture-gamma"] },
    }),
  );
  expect(resolved.category).toBe("json-tools");
  expect(resolved.content).toEqual({ ...SPEC_CONTENT, relatedToolIds: ["devtools.fixture-gamma"] });
});

test("an unreadable content doc keeps the spec's related tools", () => {
  for (const contentDoc of [
    null,
    "a string",
    42,
    [],
    { relatedToolIds: ["devtools.fixture-gamma"] }, // no version
    { version: 99, relatedToolIds: ["devtools.fixture-gamma"] },
    { version: TOOL_CONTENT_DOC_VERSION, relatedToolIds: [1] },
    { version: TOOL_CONTENT_DOC_VERSION },
  ]) {
    expect(resolveContent(makeSpec(), makeRow({ contentDoc })).content).toEqual(SPEC_CONTENT);
  }
});

test("an unknown category falls back to the spec category", () => {
  for (const category of ["not-a-real-category", "", "__proto__"]) {
    expect(resolveContent(makeSpec(), makeRow({ category })).category).toBe("text-tools");
  }
  expect(resolveContent(makeSpec(), makeRow({ category: "json-tools" })).category).toBe("json-tools");
});

test("resolveContentMap keeps spec order and drops unknown toolIds", () => {
  const specs = [
    makeSpec({ toolId: "devtools.fixture-alpha" }),
    makeSpec({ toolId: "devtools.fixture-beta", name: "Fixture Beta" }),
  ];
  const rows = [
    makeRow({ toolId: "devtools.fixture-beta", category: "json-tools" }),
    makeRow({ toolId: "devtools.fixture-ghost", category: "json-tools" }),
  ];

  const map = resolveContentMap(specs, rows);

  expect([...map.keys()]).toEqual(["devtools.fixture-alpha", "devtools.fixture-beta"]);
  expect(map.get("devtools.fixture-alpha").category).toBe("text-tools");
  expect(map.get("devtools.fixture-beta").category).toBe("json-tools");
  expect(map.has("devtools.fixture-ghost")).toBe(false);
});

test("resolveContentMap tolerates an empty row set", () => {
  const specs = [makeSpec()];
  expect(resolveContentMap(specs, [])).toEqual(new Map([["devtools.fixture-alpha", resolveContent(specs[0], null)]]));
});

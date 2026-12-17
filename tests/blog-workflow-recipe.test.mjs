// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  blogDocumentText,
  createBlogDocument,
  renderBlogDocument,
  renderBlogMarkdown,
  validateBlogDocument,
} from "../lib/blog/document.ts";
import { RichContent } from "../components/content/RichContent.tsx";

const SAMPLE_WORKFLOW = {
  version: 2,
  nodes: [
    {
      id: "in-1",
      typeId: "input.files",
      label: "Bank Statements",
      position: { x: 64, y: 180 },
      settings: {},
    },
    {
      id: "unlock-1",
      typeId: "pdf.unlock-pdf",
      label: "Unlock Statement",
      position: { x: 380, y: 180 },
      settings: { password: "" },
      disabled: true,
    },
    {
      id: "merge-1",
      typeId: "pdf.merge-pdf",
      label: "Merge PDFs",
      position: { x: 696, y: 180 },
      settings: {},
    },
    {
      id: "out-1",
      typeId: "output.preview",
      label: "Merged Statement",
      position: { x: 1012, y: 180 },
      settings: {},
    },
  ],
  edges: [
    { id: "e1", source: "in-1", sourceHandle: "out", target: "unlock-1", targetHandle: "in" },
    { id: "e2", source: "unlock-1", sourceHandle: "out", target: "merge-1", targetHandle: "in" },
    { id: "e3", source: "merge-1", sourceHandle: "out", target: "out-1", targetHandle: "in" },
  ],
};

const SAMPLE_WORKFLOW_JSON = JSON.stringify(SAMPLE_WORKFLOW);

function makeArticleWithNodes(content) {
  return {
    ...createBlogDocument("Workflow guide"),
    excerpt: "How to combine statements locally.",
    category: { id: "guides", label: "Guides" },
    body: {
      type: "doc",
      content,
    },
  };
}

let container;
let root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("validateBlogDocument accepts valid workflowRecipe and normalizes canonical attributes", () => {
  const doc = validateBlogDocument(
    makeArticleWithNodes([
      {
        type: "workflowRecipe",
        attrs: {
          workflowJson: `  ${JSON.stringify(SAMPLE_WORKFLOW, null, 2)}  `,
          title: "  Statement cleanup pipeline  ",
          description: "  Unlock optional passwords and merge monthly PDFs locally.  ",
          templateId: "bank-statements",
          filename: "statement-cleanup.json",
        },
      },
    ]),
  );

  const node = doc.body.content[0];
  expect(node.type).toBe("workflowRecipe");
  expect(node.attrs.title).toBe("Statement cleanup pipeline");
  expect(node.attrs.description).toBe("Unlock optional passwords and merge monthly PDFs locally.");
  expect(node.attrs.templateId).toBe("bank-statements");
  expect(node.attrs.filename).toBe("statement-cleanup.json");
  // Stored JSON is canonical minified valid JSON.
  expect(JSON.parse(node.attrs.workflowJson)).toEqual(SAMPLE_WORKFLOW);
  expect(node.attrs.workflowJson).not.toContain("\n");
});

test("validateBlogDocument rejects invalid workflowRecipe JSON, empty nodes, bad templateId, unsafe filename, and children", () => {
  const makeRecipeDoc = (attrs, extra = {}) => makeArticleWithNodes([{ type: "workflowRecipe", attrs, ...extra }]);

  expect(() => validateBlogDocument(makeRecipeDoc({ workflowJson: "" }))).toThrow(/empty/i);
  expect(() => validateBlogDocument(makeRecipeDoc({ workflowJson: "{not valid json" }))).toThrow(/valid JSON/i);
  expect(() =>
    validateBlogDocument(makeRecipeDoc({ workflowJson: JSON.stringify({ version: 2, nodes: [], edges: [] }) })),
  ).toThrow(/at least one node/i);
  expect(() =>
    validateBlogDocument(makeRecipeDoc({ workflowJson: SAMPLE_WORKFLOW_JSON, templateId: "Bad_Slug!" })),
  ).toThrow(/slug/i);
  expect(() =>
    validateBlogDocument(makeRecipeDoc({ workflowJson: SAMPLE_WORKFLOW_JSON, filename: "../secret.json" })),
  ).toThrow(/safe file name/i);
  expect(() =>
    validateBlogDocument(makeRecipeDoc({ workflowJson: SAMPLE_WORKFLOW_JSON, filename: "dir/file.json" })),
  ).toThrow(/safe file name/i);
  expect(() =>
    validateBlogDocument(makeRecipeDoc({ workflowJson: SAMPLE_WORKFLOW_JSON, unknownProp: "nope" })),
  ).toThrow(/unsupported property/i);
  expect(() =>
    validateBlogDocument(makeRecipeDoc({ workflowJson: SAMPLE_WORKFLOW_JSON }, { content: [{ type: "paragraph" }] })),
  ).toThrow(/cannot contain content/i);
});

test("renderBlogDocument emits escaped semantic fallback HTML for workflowRecipe", () => {
  const doc = makeArticleWithNodes([
    {
      type: "workflowRecipe",
      attrs: {
        workflowJson: SAMPLE_WORKFLOW_JSON,
        title: 'CSV -> "JSON" & <YAML>',
        description: "Run <script>alert(1)</script> safely & locally",
        templateId: "csv-fanout",
        filename: "csv-fanout.json",
      },
    },
  ]);

  const rendered = renderBlogDocument(doc);
  expect(rendered.html).toContain('class="workflow-recipe"');
  expect(rendered.html).toContain('data-workflow-recipe="true"');
  expect(rendered.html).toContain('data-workflow-title="CSV -&gt; &quot;JSON&quot; &amp; &lt;YAML&gt;"');
  expect(rendered.html).toContain(
    'data-workflow-description="Run &lt;script&gt;alert(1)&lt;/script&gt; safely &amp; locally"',
  );
  expect(rendered.html).toContain('data-workflow-template="csv-fanout"');
  expect(rendered.html).toContain('data-workflow-filename="csv-fanout.json"');
  expect(rendered.html).toContain('<pre><code class="language-workflow">');
  expect(rendered.html).not.toContain("<script>");
});

test("renderBlogMarkdown serializes workflowRecipe as title/description, workflow fence, and Studio link", () => {
  const withTemplate = renderBlogMarkdown(
    makeArticleWithNodes([
      {
        type: "workflowRecipe",
        attrs: {
          workflowJson: SAMPLE_WORKFLOW_JSON,
          title: "Statement cleanup",
          description: "Merge monthly PDFs locally.",
          templateId: "bank-statements",
          filename: null,
        },
      },
    ]),
  );

  expect(withTemplate).toContain("**Statement cleanup**");
  expect(withTemplate).toContain("Merge monthly PDFs locally.");
  expect(withTemplate).toContain("```workflow\n{");
  expect(withTemplate).toContain("[Open in Workflow Studio](/devtools/data-pipeline?template=bank-statements)");

  const withoutTemplate = renderBlogMarkdown(
    makeArticleWithNodes([
      {
        type: "workflowRecipe",
        attrs: {
          workflowJson: SAMPLE_WORKFLOW_JSON,
          title: null,
          description: null,
          templateId: null,
          filename: null,
        },
      },
    ]),
  );

  expect(withoutTemplate).toContain("```workflow\n{");
  expect(withoutTemplate).toMatch(/\[Open in Workflow Studio\]\(\/devtools\/data-pipeline#workflow=[A-Za-z0-9_-]+\)/);
});

test("blogDocumentText and readingMinutes count only workflowRecipe title/description, not raw JSON bloat", () => {
  // Build a large valid workflow graph (~8 KB of JSON, hundreds of JSON tokens).
  const manyNodes = Array.from({ length: 30 }, (_, index) => ({
    id: `step-${index + 1}`,
    typeId: index === 0 ? "input.text" : index === 29 ? "output.preview" : "data.json-format",
    label: `Step ${index + 1} with verbose configuration label`,
    position: { x: 64 + index * 300, y: 180 },
    settings: { indent: "2", note: "word ".repeat(30).trim() },
  }));
  const edges = manyNodes.slice(0, -1).map((node, index) => ({
    id: `e-${index}`,
    source: node.id,
    sourceHandle: "out",
    target: manyNodes[index + 1].id,
    targetHandle: "in",
  }));
  const largeJson = JSON.stringify({ version: 2, nodes: manyNodes, edges });
  expect(largeJson.length).toBeGreaterThan(4000);

  const doc = validateBlogDocument(
    makeArticleWithNodes([
      { type: "paragraph", content: [{ type: "text", text: "Short intro paragraph." }] },
      {
        type: "workflowRecipe",
        attrs: {
          workflowJson: largeJson,
          title: "Large pipeline",
          description: "Runs locally in one click.",
          templateId: null,
          filename: null,
        },
      },
    ]),
  );

  const plainText = blogDocumentText(doc);
  expect(plainText).toContain("Short intro paragraph.");
  expect(plainText).toContain("Large pipeline Runs locally in one click.");
  expect(plainText).not.toContain("verbose configuration label");
  expect(plainText).not.toContain("data.json-format");

  const { readingMinutes } = renderBlogDocument(doc);
  expect(readingMinutes).toBe(1);
});

test("RichContent enhances workflowRecipe sections into WorkflowRecipeCard without double-enhancing inner code", async () => {
  const doc = makeArticleWithNodes([
    {
      type: "workflowRecipe",
      attrs: {
        workflowJson: SAMPLE_WORKFLOW_JSON,
        title: "Bank statement cleanup",
        description: "Combines monthly PDFs right in your browser.",
        templateId: null,
        filename: "statements.json",
      },
    },
  ]);
  const { html } = renderBlogDocument(doc);
  const copied = [];
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        async writeText(text) {
          copied.push(text);
        },
      },
    },
  });

  try {
    await act(() => root.render(React.createElement(RichContent, { html, collapsibleCodeBlocks: true })));

    const fallbackSection = container.querySelector("section[data-workflow-recipe]");
    expect(fallbackSection?.hidden).toBe(true);
    // Inner fallback <pre> must NOT be wrapped into a collapsible code card.
    expect(container.querySelector("[data-collapsed]")).toBeNull();
    expect(container.querySelectorAll('[data-workflow-recipe-card="ready"]').length).toBe(1);

    const card = container.querySelector('[data-workflow-recipe-card="ready"]');
    expect(card?.textContent).toContain("Bank statement cleanup");
    expect(card?.textContent).toContain("Combines monthly PDFs right in your browser.");
    expect(card?.textContent).toContain("4 nodes");
    expect(card?.textContent).toContain("1 input");
    expect(card?.textContent).toContain("Runs locally");
    expect(card?.textContent).toContain("Bank Statements");
    expect(card?.textContent).toContain("Unlock Statement");
    expect(card?.textContent).toContain("Off");
    expect(card?.textContent).toContain("Merge PDFs");
    expect(card?.textContent).toContain("Merged Statement");

    const openLink = card?.querySelector('a[href^="/devtools/data-pipeline#workflow="]');
    expect(openLink?.textContent).toContain("Open in Workflow Studio");

    // JSON view is collapsed by default and toggles cleanly.
    const jsonToggle = card?.querySelector("button[aria-expanded]");
    expect(jsonToggle?.getAttribute("aria-expanded")).toBe("false");
    expect(jsonToggle?.textContent).toMatch(/View JSON \(\d+ lines\)/);
    expect(card?.querySelector("pre")).toBeNull();

    await act(() => {
      jsonToggle?.click();
    });
    expect(jsonToggle?.getAttribute("aria-expanded")).toBe("true");
    expect(jsonToggle?.textContent).toContain("Hide JSON");
    expect(card?.querySelector("pre > code")?.textContent).toContain('"typeId": "pdf.merge-pdf"');

    // Copy JSON copies pretty JSON.
    const copyButton = Array.from(card?.querySelectorAll("button") ?? []).find((btn) =>
      btn.textContent?.includes("Copy JSON"),
    );
    await act(async () => {
      copyButton?.click();
      await Promise.resolve();
    });
    expect(copied.length).toBe(1);
    expect(JSON.parse(copied[0])).toEqual(SAMPLE_WORKFLOW);
    expect(copyButton?.textContent).toContain("Copied");
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
  }
});

test("RichContent enhances workflow and canopy-workflow fenced code blocks and handles invalid JSON gracefully", async () => {
  const escaped = SAMPLE_WORKFLOW_JSON.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = [
    `<pre><code class="language-workflow">${escaped}</code></pre>`,
    `<pre><code class="language-canopy-workflow">${escaped}</code></pre>`,
    `<pre><code class="language-workflow">{broken json</code></pre>`,
    `<pre><code class="language-json">{"regular": true}</code></pre>`,
  ].join("\n");

  await act(() => root.render(React.createElement(RichContent, { html, collapsibleCodeBlocks: true })));

  // Two valid workflow blocks render ready cards; one invalid renders error card.
  expect(container.querySelectorAll('[data-workflow-recipe-card="ready"]').length).toBe(2);
  const errorCard = container.querySelector('[data-workflow-recipe-card="error"]');
  expect(errorCard).not.toBeNull();
  expect(errorCard?.querySelector('[role="alert"]')?.textContent).toMatch(/valid JSON/i);
  expect(errorCard?.querySelector("pre > code")?.textContent).toBe("{broken json");

  // Regular JSON code block stays a standard code block with copy control.
  const regularCode = container.querySelector("pre > code.language-json");
  expect(regularCode?.textContent).toBe('{"regular": true}');
  expect(container.querySelector('button[aria-label="Copy code"]')).not.toBeNull();
});

test("WorkflowRecipeForm Template tab loads built-in templates instead of staying stuck in loading state", async () => {
  const { WorkflowRecipeForm } = await import("../app/admin/(protected)/blog/components/BlogWorkflowView.tsx");
  await act(() => {
    root.render(
      React.createElement(WorkflowRecipeForm, {
        initialValue: { templateId: "csv-fanout", workflowJson: SAMPLE_WORKFLOW_JSON },
        submitLabel: "Save changes",
        onSubmit: () => {},
        onCancel: () => {},
      }),
    );
  });
  await act(async () => {
    await import("../tools/data-pipeline/templates.ts");
    await new Promise((resolve) => setTimeout(resolve, 25));
  });

  expect(container.textContent).not.toContain("Loading templates");
  expect(container.querySelector('button[role="combobox"]')).not.toBeNull();
});

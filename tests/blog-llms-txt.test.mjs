import { setImmediate, setTimeout as wait } from "node:timers/promises";
import { NextRequest } from "next/server";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { createBlogDocument, renderBlogMarkdown, validateBlogDocument } from "../lib/blog/document.ts";
import { backfillBlogMarkdown } from "../db/scripts/backfill-blog-markdown.mjs";

const routeState = vi.hoisted(() => ({ post: null, calls: [] }));
vi.mock("@/lib/blog/queries", () => ({
  getPublishedBlogLlmsTxt: async (slug) => {
    routeState.calls.push(slug);
    return routeState.post;
  },
}));

const uiState = { values: [], index: 0, refs: [], refIndex: 0, errors: [] };
globalThis.__blogLlmsTxtTest = uiState;

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal()),
  useState: (initial) => {
    const s = globalThis.__blogLlmsTxtTest;
    const i = s.index++;
    if (!(i in s.values)) s.values[i] = initial;
    return [s.values[i], (value) => (s.values[i] = typeof value === "function" ? value(s.values[i]) : value)];
  },
  useRef: (initial) => {
    const s = globalThis.__blogLlmsTxtTest;
    const i = s.refIndex++;
    if (!(i in s.refs)) s.refs[i] = { current: initial };
    return s.refs[i];
  },
  useEffect: () => {},
}));

vi.mock("next-intl", async (importOriginal) => {
  const { createTranslator } = await importOriginal();
  const { getBlogMessages } = await import("../lib/i18n/blogMessages.ts");
  return {
    useTranslations: (namespace) => createTranslator({ locale: "en", messages: getBlogMessages("en"), namespace }),
  };
});

vi.mock("@/components/ui/index.tsx", () => ({
  Button: "button",
  Label: "label",
  Textarea: "textarea",
  Tooltip: "tooltip",
  TooltipContent: "tooltip-content",
  TooltipProvider: "tooltip-provider",
  TooltipTrigger: "tooltip-trigger",
  Popover: { Root: "popover", Trigger: "popover-trigger", Portal: "portal", Content: "dialog" },
  toast: {
    error(message) {
      globalThis.__blogLlmsTxtTest.errors.push(message);
    },
  },
}));

const { GET: getBlogLlmsTxt } = await import("../app/blog/[slug]/llms.txt/route.ts");
const { CopyBlogLlmsTxt } = await import("../components/blog/CopyBlogLlmsTxt.tsx");

const sampleMedia = {
  v: 1,
  provider: "cloudinary",
  format: "webp",
  width: 800,
  height: 450,
  uploadedAt: "2026-01-01T00:00:00.000Z",
  entry: {
    cloudName: "test-cloud",
    publicId: "smarttools/blog/11111111-2222-4333-8444-555555555555",
    version: 42,
  },
};

afterEach(() => {
  routeState.post = null;
  routeState.calls = [];
  vi.restoreAllMocks();
});

test("renderBlogMarkdown serializes all supported BlogNode and BlogMark types cleanly", () => {
  const doc = validateBlogDocument({
    ...createBlogDocument("Complete guide"),
    excerpt: "Full coverage.",
    body: {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [
            { type: "text", text: "Overview" },
            { type: "hardBreak" },
            { type: "text", text: "Part 1" },
          ],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Visit " },
            {
              type: "text",
              text: "Docs [v2]",
              marks: [
                { type: "bold" },
                { type: "link", attrs: { href: "https://example.test/wiki/Foo_(bar)", target: "_blank", rel: "noopener" } },
              ],
            },
            { type: "text", text: " and use " },
            { type: "text", text: "`code`", marks: [{ type: "code" }] },
            { type: "text", text: " with " },
            { type: "inlineMath", attrs: { latex: "E = mc^2" } },
            { type: "text", text: ", " },
            { type: "text", text: "italic", marks: [{ type: "italic" }] },
            { type: "text", text: ", " },
            { type: "text", text: "old", marks: [{ type: "strike" }] },
            { type: "text", text: ", H" },
            { type: "text", text: "2", marks: [{ type: "subscript" }] },
            { type: "text", text: "O and x" },
            { type: "text", text: "2", marks: [{ type: "superscript" }] },
            { type: "text", text: " " },
            { type: "text", text: "highlighted", marks: [{ type: "highlight", attrs: { color: "#fef08a" } }] },
          ],
        },
        {
          type: "blockquote",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "Quoted line" }] },
            { type: "paragraph", content: [{ type: "text", text: "Second paragraph" }] },
          ],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "Parent item" }] },
                {
                  type: "orderedList",
                  attrs: { start: 3 },
                  content: [
                    {
                      type: "listItem",
                      content: [{ type: "paragraph", content: [{ type: "text", text: "Third step" }] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: true },
              content: [{ type: "paragraph", content: [{ type: "text", text: "Done" }] }],
            },
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [{ type: "paragraph", content: [{ type: "text", text: "Todo" }] }],
            },
          ],
        },
        {
          type: "codeBlock",
          attrs: { language: "markdown" },
          content: [{ type: "text", text: "```js\nconsole.log(1)\n```" }],
        },
        {
          type: "blockMath",
          attrs: { latex: "\\int_0^1 x^2 \\, dx = \\frac{1}{3}" },
        },
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableHeader",
                  attrs: { align: "left", colspan: 1, rowspan: 1 },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "Tool | Name" }] }],
                },
                {
                  type: "tableHeader",
                  attrs: { align: "right", colspan: 2, rowspan: 1 },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "Metrics" }] }],
                },
              ],
            },
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  attrs: { colspan: 1, rowspan: 1 },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "PDF" }] }],
                },
                {
                  type: "tableCell",
                  attrs: { colspan: 1, rowspan: 1 },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "10 KB" }] }],
                },
                {
                  type: "tableCell",
                  attrs: { colspan: 1, rowspan: 1 },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "Fast" }] }],
                },
              ],
            },
          ],
        },
        { type: "horizontalRule" },
        {
          type: "image",
          attrs: {
            media: sampleMedia,
            alt: "Diagram [1]",
            caption: "Figure caption",
            displayWidth: 100,
            alignment: "center",
          },
        },
      ],
    },
  });

  const md = renderBlogMarkdown(doc);
  expect(md).toContain("## Overview Part 1");
  expect(md).toContain(
    "Visit [**Docs \\[v2\\]**](" +
      "<https://example.test/wiki/Foo_(bar)>) and use `` `code` `` with $E = mc^2$, *italic*, ~~old~~, H<sub>2</sub>O and x<sup>2</sup> highlighted",
  );
  expect(md).toContain("> Quoted line\n>\n> Second paragraph");
  expect(md).toContain("- Parent item\n\n  3. Third step");
  expect(md).toContain("- [x] Done\n- [ ] Todo");
  expect(md).toContain("````markdown\n```js\nconsole.log(1)\n```\n````");
  expect(md).toContain("$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$");
  expect(md).toContain("| Tool \\| Name | Metrics |  |\n| :--- | ---: | --- |\n| PDF | 10 KB | Fast |");
  expect(md).toContain("\n\n---\n\n");
  expect(md).toContain(
    "![Diagram \\[1\\]](https://res.cloudinary.com/test-cloud/image/upload/v42/smarttools/blog/11111111-2222-4333-8444-555555555555.webp)\n*Figure caption*",
  );
});

test("GET /blog/[slug]/llms.txt serves 200 with caching headers, 304 on matching ETag, and 404 for invalid/missing slugs", async () => {
  const invalid = await getBlogLlmsTxt(new NextRequest("https://example.test/blog/Bad_Slug/llms.txt"), {
    params: Promise.resolve({ slug: "Bad_Slug" }),
  });
  expect(invalid.status).toBe(404);
  expect(routeState.calls).toEqual([]);

  const missing = await getBlogLlmsTxt(new NextRequest("https://example.test/blog/not-there/llms.txt"), {
    params: Promise.resolve({ slug: "not-there" }),
  });
  expect(missing.status).toBe(404);
  expect(routeState.calls).toEqual(["not-there"]);

  routeState.post = {
    id: "post-1",
    slug: "my-guide",
    publishedRevisionId: "rev-1",
    title: "My Guide",
    excerpt: "Short intro.",
    authorName: "SmartTools Team",
    coverImage: null,
    category: { id: "c1", label: "Guides", slug: "guides" },
    tags: [{ id: "t1", label: "JSON", slug: "json" }],
    relatedToolLinks: [{ id: "devtools.json", name: "JSON Formatter", href: "/devtools/json-formatter" }],
    firstPublishedAt: new Date("2026-09-16T00:00:00Z"),
    publishedUpdatedAt: new Date("2026-09-16T00:00:00Z"),
    markdown: "## Hello\n\nBody text.",
  };

  const ok = await getBlogLlmsTxt(new NextRequest("https://example.test/blog/my-guide/llms.txt"), {
    params: Promise.resolve({ slug: "my-guide" }),
  });
  expect(ok.status).toBe(200);
  expect(ok.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(ok.headers.get("cache-control")).toBe("public, max-age=300, stale-while-revalidate=3600");
  const etag = ok.headers.get("etag");
  expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/);
  const text = await ok.text();
  expect(text).toContain("# My Guide");
  expect(text).toContain("## Hello\n\nBody text.");
  expect(text).toContain("## Related Tools");

  const notModified = await getBlogLlmsTxt(
    new NextRequest("https://example.test/blog/my-guide/llms.txt", {
      headers: { "if-none-match": etag },
    }),
    { params: Promise.resolve({ slug: "my-guide" }) },
  );
  expect(notModified.status).toBe(304);
  expect(notModified.headers.get("etag")).toBe(etag);
  expect(await notModified.text()).toBe("");
});

test("backfillBlogMarkdown supports dry-run and populates published_markdown idempotently without changing version or timestamps", async () => {
  const doc = validateBlogDocument({
    ...createBlogDocument("Backfill post"),
    excerpt: "Summary.",
    body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Persisted body." }] }] },
  });
  const updates = [];
  const rows = [{ id: "post-1", slug: "backfill-post", published_revision_id: "rev-1", document: doc }];
  const fakeClient = {
    async query(sql, params) {
      if (sql.includes("SELECT")) {
        return { rows: params[0] === "" ? rows : [] };
      }
      updates.push({ sql, params });
      return { rowCount: 1 };
    },
  };

  const dry = await backfillBlogMarkdown(fakeClient, { dryRun: true });
  expect(dry).toEqual({ scanned: 1, updated: 1, dryRun: true });
  expect(updates).toEqual([]);

  const applied = await backfillBlogMarkdown(fakeClient, { dryRun: false });
  expect(applied).toEqual({ scanned: 1, updated: 1, dryRun: false });
  expect(updates).toHaveLength(1);
  expect(updates[0].params).toEqual(["Persisted body.", "post-1", "rev-1"]);
  expect(updates[0].sql).not.toMatch(/\bversion\b|\bupdated_at\b|\bpublished_updated_at\b/i);
});

test("CopyBlogLlmsTxt fetches on demand, caches text across clicks, handles fetch errors and clipboard fallback", async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalFetch = globalThis.fetch;
  const originalClipboardItem = globalThis.ClipboardItem;
  uiState.values = [];
  uiState.refs = [];
  uiState.errors = [];

  const walk = (node) =>
    Array.isArray(node) ? node.flatMap(walk) : node?.props ? [node, ...walk(node.props.children)] : [];
  const render = () => {
    uiState.index = 0;
    uiState.refIndex = 0;
    return walk(CopyBlogLlmsTxt({ slug: "my-guide" }));
  };
  const primaryButton = () => render().find((n) => n.type === "button" && n.props.onClick).props;
  const announcement = () => render().find((n) => n.props.role === "status").props.children;

  const copied = [];
  const fetchCalls = [];
  let failFetch = true;
  globalThis.fetch = async (url) => {
    fetchCalls.push(url);
    if (failFetch) return new Response(null, { status: 500 });
    return new Response("# My Guide\n\nBody text.\n", { status: 200 });
  };
  delete globalThis.ClipboardItem;
  const nav = {
    clipboard: {
      async writeText(value) {
        copied.push(value);
      },
    },
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: nav });

  onTestFinished(() => {
    for (const ref of uiState.refs) clearTimeout(ref.current);
    delete globalThis.__blogLlmsTxtTest;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
    globalThis.fetch = originalFetch;
    globalThis.ClipboardItem = originalClipboardItem;
  });

  // 1. Network failure shows error toast and keeps button retryable.
  primaryButton().onClick();
  await setImmediate();
  expect(fetchCalls).toEqual(["/blog/my-guide/llms.txt"]);
  expect(copied).toEqual([]);
  expect(uiState.errors.at(-1)).toMatch(/Couldn[’']t load llms\.txt/);
  expect(primaryButton().disabled).toBe(false);

  // 2. Successful fetch copies once and caches for repeat click.
  failFetch = false;
  primaryButton().onClick();
  await setImmediate();
  expect(fetchCalls).toEqual(["/blog/my-guide/llms.txt", "/blog/my-guide/llms.txt"]);
  expect(copied).toEqual(["# My Guide\n\nBody text.\n"]);
  expect(announcement()).toMatch(/copied as llms\.txt/i);

  await wait(2050);
  expect(announcement()).toBe("");

  primaryButton().onClick();
  await setImmediate();
  expect(fetchCalls).toHaveLength(2);
  expect(copied).toHaveLength(2);

  // 3. Clipboard failure opens manual fallback popover with textarea + View llms.txt link.
  nav.clipboard.writeText = async () => {
    throw new Error("Permission denied");
  };
  primaryButton().onClick();
  await setImmediate();
  const tree = render();
  expect(tree.find((n) => n.type === "popover").props.open).toBe(true);
  expect(tree.find((n) => n.type === "textarea").props.value).toBe("# My Guide\n\nBody text.\n");
  expect(tree.find((n) => n.type === "a").props.href).toBe("/blog/my-guide/llms.txt");
  expect(announcement()).toMatch(/Select and copy/i);
  expect(uiState.errors.at(-1)).toMatch(/Couldn[’']t copy llms\.txt/);
});

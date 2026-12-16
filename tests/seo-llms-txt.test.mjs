import { expect, test } from "vitest";
import { buildLlmsTxt } from "../lib/seo/llmsTxt.ts";
import { GET as getRobotsTxt } from "../app/robots.txt/route.ts";

const appUrl = "https://smarttools.example";

test("llms.txt groups public tools by suite with absolute links and descriptions", () => {
  const text = buildLlmsTxt(
    [
      { app: "media", name: "Merge PDF", description: "Combine PDFs.", href: "/media/merge-pdf" },
      { app: "devtools", name: "JSON Formatter", description: "Format JSON.", href: "/devtools/json-formatter" },
      { app: "paperwork", name: "Invoice Generator", description: "Create invoices.", href: "/paperwork/invoice" },
    ],
    appUrl,
  );

  expect(text.startsWith("# SmartTools\n\n> ")).toBe(true);
  const sections = text.split("\n## ").map((section) => section.split("\n")[0]);
  expect(sections.slice(1)).toEqual(["Suites", "Developer tools", "Media", "Paperwork", "Optional"]);
  expect(text).toContain("- [JSON Formatter](https://smarttools.example/devtools/json-formatter): Format JSON.");
  expect(text).toContain("- [Merge PDF](https://smarttools.example/media/merge-pdf): Combine PDFs.");
  expect(text).toContain("SmartTools (smarttools.example)");
  expect(text).not.toContain("smarttools.lol");
  expect(text).toContain("](https://smarttools.example/blog/feed.xml)");
  expect(text).toContain("- [About Paperwork](https://smarttools.example/paperwork/about)");
  expect(text).toContain("- [Paperwork Terms](https://smarttools.example/paperwork/terms)");
});

test("llms.txt keeps stored tool text from breaking its Markdown structure", () => {
  const text = buildLlmsTxt(
    [{ app: "devtools", name: "Bad [name]\n## Injected", description: "Line one\nline two", href: "/devtools/x" }],
    appUrl,
  );
  expect(text).not.toContain("\n## Injected");
  expect(text).toContain("- [Bad \\[name\\] ## Injected](https://smarttools.example/devtools/x): Line one line two");
});

test("llms.txt still lists the suites when the catalog is empty", () => {
  const text = buildLlmsTxt([], appUrl);
  expect(text).toContain("- [Developer tools](https://smarttools.example/devtools)");
  expect(text).not.toContain("\n## Media\n");
});

test("llms.txt appends recent published posts under Optional when provided", () => {
  const text = buildLlmsTxt([], appUrl, [
    { title: "How to [compress]\n## PDFs", slug: "compress-pdfs", excerpt: "Shrink files\nquickly." },
    { title: "Invoice basics", slug: "invoice-basics" },
  ]);
  const sections = text.split("\n## ").map((section) => section.split("\n")[0]);
  expect(sections.slice(1)).toEqual(["Suites", "Optional"]);
  expect(text).toContain(
    "- [How to \\[compress\\] ## PDFs](https://smarttools.example/blog/compress-pdfs/llms.txt): Shrink files quickly.",
  );
  expect(text).toContain("- [Invoice basics](https://smarttools.example/blog/invoice-basics/llms.txt)");
});

test("robots.txt declares RFC 9309 AI crawler groups with repeated disallows, Content-Signal, and sitemap", async () => {
  const response = getRobotsTxt();
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(response.headers.get("cache-control")).toBe("public, max-age=3600, s-maxage=3600");
  const body = await response.text();
  for (const agent of [
    "*",
    "OAI-SearchBot",
    "Claude-SearchBot",
    "PerplexityBot",
    "ChatGPT-User",
    "Claude-User",
    "Perplexity-User",
    "GPTBot",
    "ClaudeBot",
    "Google-Extended",
    "Applebot-Extended",
    "CCBot",
  ]) {
    expect(body).toContain(`User-agent: ${agent}`);
  }
  const groups = body
    .trim()
    .split("\n\n")
    .filter((block) => block.startsWith("User-agent:"));
  expect(groups.length).toBe(4);
  for (const group of groups.slice(0, 3)) {
    expect(group).toContain("Allow: /");
    expect(group).toContain("Disallow: /admin");
    expect(group).toContain("Disallow: /admin/");
    expect(group).toContain("Disallow: /*/admin");
    expect(group).toContain("Disallow: /*/admin/");
    expect(group).toContain("Disallow: /api");
    expect(group).toContain("Disallow: /auth");
    expect(group).toContain("Disallow: /account");
    expect(group).toContain("Disallow: /offline");
    expect(group).toContain("Disallow: /cdn-cgi/");
    expect(group).toContain("Disallow: /*?q=*");
    expect(group).toContain("Disallow: /*?returnTo=*");
    expect(group).toContain("Content-Signal: search=yes, ai-input=yes, ai-train=no");
  }
  expect(groups[3]).toContain("Disallow: /");
  expect(groups[3]).toContain("Content-Signal: search=no, ai-input=no, ai-train=no");
  expect(body).toMatch(/^Sitemap: https?:\/\/.+\/sitemap\.xml$/m);
});

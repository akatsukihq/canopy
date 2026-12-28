/**
 * `/llms.txt` (llmstxt.org): a plain Markdown map of the site for AI agents.
 * Google Search ignores it; it costs little and helps agents that do read it.
 */

const SUITES = [
  {
    app: "pdf",
    name: "PDF tools",
    path: "/pdf",
    summary: "sign, merge, split, compress, protect, unlock, redact, convert, and run OCR on PDFs in the browser",
  },
  {
    app: "devtools",
    name: "Developer tools",
    path: "/devtools",
    summary: "JSON, CSV, Base64, SQLite, JWT, OpenAPI, regex, hashing, encoding, and online code compilers",
  },
  {
    app: "media",
    name: "Media",
    path: "/media",
    summary: "convert, edit, remove backgrounds from images, and compress or trim video and audio in the browser",
  },
  {
    app: "design",
    name: "Design",
    path: "/design",
    summary: "color palettes, contrast, CSS generators, SVG optimization, diagrams, LaTeX, and code visuals",
  },
  {
    app: "downloaders",
    name: "Downloaders",
    path: "/downloaders",
    summary: "open public cloud share links to stream videos in the browser or download the shared files",
  },
  {
    app: "paperwork",
    name: "Paperwork",
    path: "/paperwork",
    summary: "invoices, receipts, expense reports, mileage logs, tax estimates, and contractor records",
  },
] as const;

type LlmsTool = { app: string; name: string; description: string; href: string };
type LlmsPost = { title: string; slug: string; excerpt?: string };

/** One line of plain text that cannot open a heading, list item, or link. */
function inline(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function linkText(value: string): string {
  return inline(value).replace(/[[\]\\]/g, "\\$&");
}

export function buildLlmsTxt(tools: readonly LlmsTool[], appUrl: string, posts?: readonly LlmsPost[]): string {
  const hostname = new URL(appUrl).hostname;
  const url = (path: string) => new URL(path, appUrl).href;
  const lines = [
    "# SmartTools",
    "",
    "> Free online PDF, image, and developer tools that run in your browser. Create invoices, compress PDFs and images, format JSON, and more, with no sign-up.",
    "",
    `SmartTools (${hostname}) is a collection of focused, single-task web tools. Public tools work without an account. Media tools process files in the browser, so files are not uploaded. Pages are available in English, Hindi, Spanish, French, German, Brazilian Portuguese, Arabic, Simplified Chinese, Japanese, and Russian.`,
    "",
    "## Suites",
    "",
    ...SUITES.map((suite) => `- [${suite.name}](${url(suite.path)}): ${suite.summary}`),
  ];

  for (const suite of SUITES) {
    const members = tools.filter((tool) => tool.app === suite.app);
    if (!members.length) continue;
    lines.push("", `## ${suite.name}`, "");
    for (const tool of members) {
      lines.push(`- [${linkText(tool.name)}](${url(tool.href)}): ${inline(tool.description)}`);
    }
  }

  lines.push(
    "",
    "## Optional",
    "",
    `- [Blog](${url("/blog")}): practical guides for documents, data, and everyday work`,
    `- [Blog RSS feed](${url("/blog/feed.xml")})`,
    `- [About Paperwork](${url("/paperwork/about")})`,
    `- [Paperwork Terms](${url("/paperwork/terms")})`,
    `- [Privacy](${url("/privacy")})`,
    `- [Contact](${url("/contact")})`,
    `- [Sitemap](${url("/sitemap.xml")})`,
  );

  if (posts?.length) {
    for (const post of posts) {
      const postUrl = url(`/blog/${encodeURIComponent(post.slug)}/llms.txt`);
      const summary = post.excerpt ? inline(post.excerpt) : "";
      lines.push(
        summary ? `- [${linkText(post.title)}](${postUrl}): ${summary}` : `- [${linkText(post.title)}](${postUrl})`,
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

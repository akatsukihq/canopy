import type { ToolResult } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { computeMarkdownStats, slugifyFilename } from "./documents.ts";
import { buildStandaloneHtml } from "./export.ts";

export type MarkdownEditorSettings = Record<string, never>;

function extractDocumentTitle(markdown: string): string {
  const match = /^\s{0,3}#\s+(.+?)\s*#*\s*$/m.exec(markdown);
  const heading = match?.[1]?.trim();
  return heading || "Markdown Document";
}

function formatReadingTime(minutes: number): string {
  if (minutes === 0) return "0 min";
  return `${minutes} min`;
}

export const run: ToolRun<MarkdownEditorSettings> = (ctx): ToolResult => {
  ctx.signal.throwIfAborted();

  const source = ctx.input.text;
  const stats = computeMarkdownStats(source);
  const statFacts = [
    { label: "Words", value: String(stats.words) },
    { label: "Characters", value: String(stats.characters) },
    { label: "Lines", value: String(stats.lines) },
    { label: "Headings", value: String(stats.headings) },
    { label: "Reading time", value: formatReadingTime(stats.readingMinutes) },
  ];

  if (!source.trim()) {
    return {
      render: "none",
      verdict: {
        level: "ok",
        label: "Ready to write",
        detail: "Start typing Markdown, import a .md file, or pick a template to preview and export.",
      },
      stats: statFacts,
    };
  }

  const title = extractDocumentTitle(source);
  const html = buildStandaloneHtml(title, source);
  const mdFilename = slugifyFilename(title, "md");
  const htmlFilename = slugifyFilename(title, "html");

  ctx.signal.throwIfAborted();

  return {
    render: "html",
    html,
    downloadName: htmlFilename,
    stats: statFacts,
    artifacts: [
      {
        storage: "inline",
        name: mdFilename,
        mimeType: "text/markdown;charset=utf-8",
        content: source,
      },
      {
        storage: "inline",
        name: htmlFilename,
        mimeType: "text/html;charset=utf-8",
        content: html,
      },
    ],
  };
};

export default run;

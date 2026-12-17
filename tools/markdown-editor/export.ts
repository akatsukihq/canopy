import { renderMarkdown } from "../../lib/markdown/render.ts";
import type { MarkdownToPdfSettings } from "../markdown-to-pdf/run.worker.ts";
import { slugifyFilename } from "./documents.ts";

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );
}

const STANDALONE_DOCUMENT_CSS = `
:root {
  color-scheme: light;
  --text: #18181b;
  --muted: #52525b;
  --border: #e4e4e7;
  --surface: #f4f4f5;
  --accent: #0066ff;
  --accent-soft: #eff6ff;
}
* {
  box-sizing: border-box;
}
html, body {
  margin: 0;
  padding: 0;
  background: #ffffff;
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 16px;
  line-height: 1.7;
  -webkit-font-smoothing: antialiased;
}
main.markdown-document {
  max-width: 780px;
  margin: 0 auto;
  padding: 40px 24px 72px;
}
h1, h2, h3, h4, h5, h6 {
  margin: 1.6em 0 0.65em;
  line-height: 1.28;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: #09090b;
}
h1 {
  margin-top: 0;
  font-size: 2rem;
  padding-bottom: 0.35em;
  border-bottom: 1px solid var(--border);
}
h2 {
  font-size: 1.5rem;
  padding-bottom: 0.25em;
  border-bottom: 1px solid var(--border);
}
h3 { font-size: 1.25rem; }
h4 { font-size: 1.05rem; }
p, ul, ol, blockquote, table, pre, hr, .math-block {
  margin: 0 0 1.15em;
}
a {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}
img {
  max-width: 100%;
  height: auto;
  border-radius: 6px;
}
ul, ol {
  padding-left: 1.5em;
}
li + li {
  margin-top: 0.3em;
}
ul[data-type="taskList"] {
  list-style: none;
  padding-left: 0;
}
li[data-type="taskItem"] {
  display: flex;
  align-items: flex-start;
  gap: 0.55em;
}
li[data-type="taskItem"] > span[data-task-checkbox] {
  flex: none;
  line-height: 1.7;
  color: var(--accent);
}
li[data-type="taskItem"] > div > p:last-child {
  margin-bottom: 0;
}
blockquote {
  padding: 0.75em 1.1em;
  border-left: 3px solid var(--accent);
  background: var(--accent-soft);
  color: #27272a;
  border-radius: 0 6px 6px 0;
}
blockquote > :last-child {
  margin-bottom: 0;
}
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  font-size: 0.88em;
  background: var(--surface);
  padding: 0.15em 0.38em;
  border-radius: 4px;
}
pre {
  background: #fafafa;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px 16px;
  overflow-x: auto;
  line-height: 1.55;
}
pre code {
  background: transparent;
  padding: 0;
  font-size: 0.875rem;
}
.hljs-comment, .hljs-quote { color: #6b7280; font-style: italic; }
.hljs-keyword, .hljs-selector-tag, .hljs-type { color: #7c3aed; }
.hljs-string, .hljs-attr, .hljs-template-tag { color: #047857; }
.hljs-number, .hljs-literal, .hljs-symbol { color: #b45309; }
.hljs-title, .hljs-section, .hljs-function { color: #1d4ed8; }
.hljs-built_in, .hljs-variable, .hljs-name { color: #be123c; }
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.95rem;
}
th, td {
  border: 1px solid var(--border);
  padding: 8px 12px;
  text-align: left;
  vertical-align: top;
}
th {
  background: var(--surface);
  font-weight: 600;
}
hr {
  border: 0;
  border-top: 1px solid var(--border);
  margin: 1.8em 0;
}
.math-block {
  text-align: center;
  overflow-x: auto;
  padding: 0.4em 0;
}
.katex .katex-html {
  display: none;
}
.math-error {
  color: #b91c1c;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
@media print {
  @page {
    margin: 18mm;
  }
  html, body {
    background: #ffffff;
    font-size: 11pt;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  main.markdown-document {
    max-width: none;
    padding: 0;
  }
  h1, h2, h3, h4, h5, h6 {
    break-after: avoid;
    page-break-after: avoid;
  }
  pre, blockquote, table, img, .math-block {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  pre {
    white-space: pre-wrap;
    word-break: break-word;
  }
}
`.trim();

export function buildStandaloneHtml(title: string, markdown: string): string {
  const safeTitle = escapeHtml(title.trim() || "Markdown Document");
  const bodyHtml = renderMarkdown(markdown, { minimumHeadingLevel: 1, breaks: false });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${safeTitle}</title>
  <style>${STANDALONE_DOCUMENT_CSS}</style>
</head>
<body>
  <main class="markdown-document">
${bodyHtml}
  </main>
</body>
</html>
`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    throw new Error("File downloads are only available in a browser.");
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}

export function downloadMarkdownFile(title: string, markdown: string): void {
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  triggerBlobDownload(blob, slugifyFilename(title, "md"));
}

export function downloadHtmlFile(title: string, markdown: string): void {
  const html = buildStandaloneHtml(title, markdown);
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  triggerBlobDownload(blob, slugifyFilename(title, "html"));
}

export async function exportMarkdownToPdf(title: string, markdown: string): Promise<void> {
  const trimmed = markdown.trim();
  if (!trimmed) {
    throw new Error("Add Markdown content before exporting to PDF.");
  }
  if (typeof document === "undefined" || typeof URL === "undefined") {
    throw new Error("PDF export is only available in a browser.");
  }

  const { run: runMarkdownToPdf } = await import("../markdown-to-pdf/run.worker.ts");

  let pdfBlob: Blob | null = null;
  const settings: MarkdownToPdfSettings = {
    pageSize: "A4",
    margin: "normal",
    fontFamily: "helvetica",
    fontSize: 11,
    includePageNumbers: true,
    documentTitle: title.trim(),
  };

  try {
    await runMarkdownToPdf({
      input: { text: markdown, files: [] },
      settings,
      signal: new AbortController().signal,
      progress: () => {},
      writeArtifact: async (artifact) => {
        if (artifact.source instanceof Blob) {
          pdfBlob = artifact.source;
        } else if (artifact.source instanceof Uint8Array) {
          const copy = new Uint8Array(artifact.source.byteLength);
          copy.set(artifact.source);
          pdfBlob = new Blob([copy], { type: "application/pdf" });
        } else {
          throw new Error("Unexpected PDF output format.");
        }

        return {
          storage: "blob",
          id: "markdown-editor-pdf",
          jobId: "markdown-editor-pdf",
          name: artifact.name,
          mime: artifact.mime,
          size: pdfBlob.size,
          createdAt: Date.now(),
          blob: pdfBlob,
        };
      },
    });
  } catch (error) {
    const message = error instanceof Error && error.message ? error.message : "Could not generate the PDF file.";
    throw new Error(message, { cause: error });
  }

  if (!pdfBlob) {
    throw new Error("PDF export did not produce a file. Try again.");
  }

  triggerBlobDownload(pdfBlob, slugifyFilename(title, "pdf"));
}

export function printMarkdownDocument(title: string, markdown: string): void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    throw new Error("Printing is only available in a browser.");
  }

  const html = buildStandaloneHtml(title, markdown);
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.tabIndex = -1;
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.visibility = "hidden";

  let cleanedUp = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    iframe.remove();
  };

  iframe.addEventListener(
    "load",
    () => {
      const frameWindow = iframe.contentWindow;
      if (!frameWindow) {
        cleanup();
        return;
      }
      frameWindow.addEventListener("afterprint", cleanup, { once: true });
      fallbackTimer = setTimeout(cleanup, 60_000);
      try {
        frameWindow.focus();
        frameWindow.print();
      } catch {
        cleanup();
      }
    },
    { once: true },
  );

  iframe.srcdoc = html;
  document.body.appendChild(iframe);
}

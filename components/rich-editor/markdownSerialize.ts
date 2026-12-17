import type { JSONContent } from "@tiptap/core";

type RichMark = NonNullable<JSONContent["marks"]>[number];

function escapeInlineText(value: string): string {
  return value.replace(/\\/g, "\\\\");
}

function formatCodeSpan(value: string): string {
  let maxRun = 0;
  for (const match of value.matchAll(/`+/g)) {
    if (match[0].length > maxRun) maxRun = match[0].length;
  }
  const fence = "`".repeat(maxRun + 1);
  const needsPadding =
    value.startsWith("`") ||
    value.endsWith("`") ||
    (value.startsWith(" ") && value.endsWith(" ") && /[^ ]/.test(value));
  return needsPadding ? `${fence} ${value} ${fence}` : `${fence}${value}${fence}`;
}

function wrapInline(value: string, delimiter: string): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
  if (!match || !match[2]) return value;
  return `${match[1]}${delimiter}${match[2]}${delimiter}${match[3]}`;
}

function wrapHtmlTag(value: string, tag: string): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
  if (!match || !match[2]) return value;
  return `${match[1]}<${tag}>${match[2]}</${tag}>${match[3]}`;
}

function formatLinkDestination(href: string): string {
  return /[\s()<>]/.test(href) ? `<${href.replace(/[<>]/g, (char) => encodeURIComponent(char))}>` : href;
}

function formatLinkLabel(value: string): string {
  return value.replace(/[[\]]/g, "\\$&");
}

function applyMarkdownMarks(value: string, marks: readonly RichMark[] | undefined): string {
  if (!marks?.length) return value;
  if (marks.some((item) => item.type === "code")) return formatCodeSpan(value);
  let output = value;
  const has = (type: string) => marks.some((item) => item.type === type);
  if (has("bold")) output = wrapInline(output, "**");
  if (has("italic")) output = wrapInline(output, "*");
  if (has("strike")) output = wrapInline(output, "~~");
  if (has("highlight")) output = wrapInline(output, "==");
  if (has("underline")) output = wrapHtmlTag(output, "u");
  if (has("superscript")) output = wrapHtmlTag(output, "sup");
  if (has("subscript")) output = wrapHtmlTag(output, "sub");
  const linkMark = marks.find((item) => item.type === "link");
  const href = typeof linkMark?.attrs?.href === "string" ? linkMark.attrs.href.trim() : "";
  if (href) {
    output = `[${formatLinkLabel(output)}](${formatLinkDestination(href)})`;
  }
  return output;
}

function indentLines(value: string, indent: string): string {
  return value
    .split("\n")
    .map((line) => (line ? `${indent}${line}` : ""))
    .join("\n");
}

function renderInline(nodes: readonly JSONContent[] | undefined, singleLine = false): string {
  return (nodes ?? [])
    .map((node) => {
      if (node.type === "hardBreak") return singleLine ? " " : "  \n";
      if (node.type === "inlineMath") {
        const latex = String(node.attrs?.latex ?? "").trim();
        if (!latex) return "";
        const math = `$${singleLine ? latex.replace(/\s+/g, " ") : latex}$`;
        return applyMarkdownMarks(math, node.marks);
      }
      if (node.type === "text") {
        const text = node.text ?? "";
        const hasCode = node.marks?.some((item) => item.type === "code");
        const base = hasCode ? text : escapeInlineText(text);
        const formatted = applyMarkdownMarks(base, node.marks);
        return singleLine ? formatted.replace(/\r?\n/g, " ") : formatted;
      }
      return "";
    })
    .join("");
}

function renderBlocks(nodes: readonly JSONContent[] | undefined): string {
  const parts: string[] = [];
  for (const node of nodes ?? []) {
    const rendered = renderBlock(node);
    if (rendered) parts.push(rendered);
  }
  return parts.join("\n\n");
}

function isListType(type: string | undefined): boolean {
  return type === "bulletList" || type === "orderedList" || type === "taskList";
}

function renderListItem(node: JSONContent, marker: string): string {
  const children = node.content ?? [];
  const first = children[0] ? renderBlock(children[0]) : "";
  const continuationIndent = " ".repeat(marker.length);
  const firstLines = first.split("\n");
  const head = `${marker}${firstLines[0] ?? ""}`;
  const headTail = firstLines.slice(1).map((line) => (line ? `${continuationIndent}${line}` : ""));
  let output = [head, ...headTail].join("\n");
  for (const child of children.slice(1)) {
    const block = renderBlock(child);
    if (!block) continue;
    const joiner = isListType(child.type) ? "\n" : "\n\n";
    output += `${joiner}${indentLines(block, continuationIndent)}`;
  }
  return output;
}

function renderTable(node: JSONContent): string {
  const rows = node.content ?? [];
  if (!rows.length) return "";
  const occupied: boolean[][] = rows.map(() => []);
  const grid: string[][] = rows.map(() => []);
  const alignments: (string | null)[] = [];

  for (let r = 0; r < rows.length; r++) {
    let c = 0;
    for (const cell of rows[r].content ?? []) {
      while (occupied[r][c]) c++;
      const colspan = Math.max(1, Number(cell.attrs?.colspan ?? 1));
      const rowspan = Math.max(1, Number(cell.attrs?.rowspan ?? 1));
      const cellText = (cell.content ?? [])
        .map((child) => {
          if (child.type === "paragraph" || child.type === "heading") {
            return renderInline(child.content, true).trim();
          }
          return renderBlock(child).replace(/\n+/g, "<br>");
        })
        .filter(Boolean)
        .join("<br>")
        .replace(/\|/g, "\\|")
        .trim();
      if (cell.attrs?.align && !alignments[c]) alignments[c] = String(cell.attrs.align);
      for (let y = r; y < Math.min(rows.length, r + rowspan); y++) {
        for (let x = c; x < c + colspan; x++) {
          occupied[y][x] = true;
          grid[y][x] = y === r && x === c ? cellText : "";
        }
      }
      c += colspan;
    }
  }

  const width = grid.reduce((max, row) => Math.max(max, row.length), 0);
  if (!width) return "";
  const formatRow = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
  const separator = `| ${Array.from({ length: width }, (_, i) => {
    const align = alignments[i];
    if (align === "left") return ":---";
    if (align === "center") return ":---:";
    if (align === "right") return "---:";
    return "---";
  }).join(" | ")} |`;

  return [formatRow(grid[0]), separator, ...grid.slice(1).map(formatRow)].join("\n");
}

function renderBlock(node: JSONContent): string {
  switch (node.type) {
    case "doc":
      return renderBlocks(node.content);
    case "paragraph":
      return renderInline(node.content).trim();
    case "heading": {
      const level = Math.max(1, Math.min(6, Number(node.attrs?.level ?? 2)));
      const text = renderInline(node.content, true).trim();
      return text ? `${"#".repeat(level)} ${text}` : "";
    }
    case "bulletList":
      return (node.content ?? []).map((item) => renderListItem(item, "- ")).join("\n");
    case "orderedList": {
      const start = Math.max(1, Number(node.attrs?.start ?? 1));
      return (node.content ?? []).map((item, idx) => renderListItem(item, `${start + idx}. `)).join("\n");
    }
    case "taskList":
      return (node.content ?? [])
        .map((item) => renderListItem(item, item.attrs?.checked ? "- [x] " : "- [ ] "))
        .join("\n");
    case "blockquote": {
      const inner = renderBlocks(node.content);
      if (!inner) return "";
      return inner
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    }
    case "horizontalRule":
      return "---";
    case "blockMath": {
      const latex = String(node.attrs?.latex ?? "").trim();
      return latex ? `$$\n${latex}\n$$` : "";
    }
    case "codeBlock": {
      const code = (node.content ?? []).map((child) => child.text ?? "").join("");
      const language = typeof node.attrs?.language === "string" ? node.attrs.language.trim() : "";
      let maxRun = 0;
      for (const match of code.matchAll(/`+/g)) {
        if (match[0].length > maxRun) maxRun = match[0].length;
      }
      const fence = "`".repeat(Math.max(3, maxRun + 1));
      const body = code.endsWith("\n") ? code.slice(0, -1) : code;
      return `${fence}${language}\n${body}\n${fence}`;
    }
    case "table":
      return renderTable(node);
    case "markdownImage": {
      const src = typeof node.attrs?.src === "string" ? node.attrs.src.trim() : "";
      if (!src) return "";
      const alt = formatLinkLabel(
        String(node.attrs?.alt ?? "")
          .replace(/\s+/g, " ")
          .trim(),
      );
      const title = typeof node.attrs?.title === "string" ? node.attrs.title.replace(/\s+/g, " ").trim() : "";
      const destination = formatLinkDestination(src);
      return title ? `![${alt}](${destination} "${title.replace(/"/g, '\\"')}")` : `![${alt}](${destination})`;
    }
    default:
      return "";
  }
}

/** Pure browser-safe serialization of a TipTap JSON document into clean standard Markdown. */
export function serializeRichDocToMarkdown(doc: JSONContent): string {
  return renderBlock(doc).trim();
}

import type { Token, Tokens } from "marked";

export type InlineRun = {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly code?: boolean;
  readonly link?: string;
};

export type DocListItem = {
  readonly runs: readonly InlineRun[];
  readonly subLists: readonly DocListBlock[];
};

export type DocListBlock = {
  readonly kind: "list";
  readonly ordered: boolean;
  readonly start: number;
  readonly items: readonly DocListItem[];
};

export type DocBlock =
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly runs: readonly InlineRun[] }
  | { readonly kind: "paragraph"; readonly runs: readonly InlineRun[] }
  | DocListBlock
  | { readonly kind: "blockquote"; readonly blocks: readonly DocBlock[] }
  | { readonly kind: "code"; readonly language?: string; readonly text: string }
  | {
      readonly kind: "table";
      readonly headers: readonly (readonly InlineRun[])[];
      readonly rows: readonly (readonly (readonly InlineRun[])[])[];
    }
  | { readonly kind: "hr" };

type InlineStyle = {
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly code?: boolean;
  readonly link?: string;
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "--",
  ndash: "-",
  hellip: "...",
  copy: "(c)",
  reg: "(R)",
  trade: "(TM)",
  bull: "*",
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[lower] ?? match;
  });
}

function mergeRuns(runs: readonly InlineRun[]): InlineRun[] {
  const merged: InlineRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Boolean(prev.bold) === Boolean(run.bold) &&
      Boolean(prev.italic) === Boolean(run.italic) &&
      Boolean(prev.code) === Boolean(run.code) &&
      prev.link === run.link
    ) {
      merged[merged.length - 1] = { ...prev, text: prev.text + run.text };
    } else {
      merged.push(run);
    }
  }
  return merged;
}

function parseInlineHtml(html: string, baseStyle: InlineStyle = {}): InlineRun[] {
  const runs: InlineRun[] = [];
  const stack: InlineStyle[] = [baseStyle];
  const tokenRegex = /<(\/?)([a-z0-9]+)(?:\s[^>]*)?\/?>|([^<]+)/gi;
  let match: RegExpExecArray | null;

  const currentStyle = (): InlineStyle => stack[stack.length - 1] ?? baseStyle;

  while ((match = tokenRegex.exec(html)) !== null) {
    if (match[3] !== undefined) {
      const text = decodeEntities(match[3]).replace(/\s+/g, " ");
      if (text) {
        runs.push({ ...currentStyle(), text });
      }
      continue;
    }
    const closing = match[1] === "/";
    const tag = (match[2] ?? "").toLowerCase();

    if (tag === "br") {
      runs.push({ ...currentStyle(), text: "\n" });
      continue;
    }

    if (closing) {
      if (stack.length > 1 && ["strong", "b", "em", "i", "code", "a"].includes(tag)) {
        stack.pop();
      }
      continue;
    }

    const parent = currentStyle();
    if (tag === "strong" || tag === "b") {
      stack.push({ ...parent, bold: true });
    } else if (tag === "em" || tag === "i") {
      stack.push({ ...parent, italic: true });
    } else if (tag === "code") {
      stack.push({ ...parent, code: true });
    } else if (tag === "a") {
      const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(match[0]);
      const link = hrefMatch ? decodeEntities(hrefMatch[1] ?? hrefMatch[2] ?? "") : undefined;
      stack.push({ ...parent, link });
    }
  }

  return mergeRuns(runs);
}

function parseHtmlBlocks(html: string): DocBlock[] {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .trim();
  if (!cleaned) return [];

  const blocks: DocBlock[] = [];
  const blockRegex =
    /<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>|<pre\b[^>]*>(?:\s*<code\b[^>]*>)?([\s\S]*?)(?:<\/code>\s*)?<\/pre>|<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>|<(ul|ol)\b[^>]*>([\s\S]*?)<\/\5>|<p\b[^>]*>([\s\S]*?)<\/p>|<hr\b[^>]*\/?>/gi;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushLooseText = (fragment: string) => {
    const trimmed = fragment.trim();
    if (!trimmed) return;
    const runs = parseInlineHtml(trimmed);
    const hasContent = runs.some((run) => run.text.trim().length > 0);
    if (hasContent) {
      blocks.push({ kind: "paragraph", runs });
    }
  };

  while ((match = blockRegex.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      pushLooseText(cleaned.slice(lastIndex, match.index));
    }
    lastIndex = blockRegex.lastIndex;

    const full = match[0];
    if (/^<hr\b/i.test(full)) {
      blocks.push({ kind: "hr" });
      continue;
    }

    if (match[1]) {
      const level = Math.min(6, Math.max(1, Number.parseInt(match[1].slice(1), 10))) as 1 | 2 | 3 | 4 | 5 | 6;
      const runs = parseInlineHtml(match[2] ?? "");
      if (runs.some((run) => run.text.trim().length > 0)) {
        blocks.push({ kind: "heading", level, runs });
      }
      continue;
    }

    if (match[3] !== undefined) {
      const text = decodeEntities(match[3].replace(/<[^>]+>/g, "")).replace(/^\n+|\n+$/g, "");
      if (text) {
        blocks.push({ kind: "code", text });
      }
      continue;
    }

    if (match[4] !== undefined) {
      const nested = parseHtmlBlocks(match[4]);
      if (nested.length > 0) {
        blocks.push({ kind: "blockquote", blocks: nested });
      }
      continue;
    }

    if (match[5]) {
      const ordered = match[5].toLowerCase() === "ol";
      const items: DocListItem[] = [];
      const liRegex = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
      let liMatch: RegExpExecArray | null;
      while ((liMatch = liRegex.exec(match[6] ?? "")) !== null) {
        const runs = parseInlineHtml(liMatch[1] ?? "");
        if (runs.some((run) => run.text.trim().length > 0)) {
          items.push({ runs, subLists: [] });
        }
      }
      if (items.length > 0) {
        blocks.push({ kind: "list", ordered, start: 1, items });
      }
      continue;
    }

    if (match[7] !== undefined) {
      const runs = parseInlineHtml(match[7]);
      if (runs.some((run) => run.text.trim().length > 0)) {
        blocks.push({ kind: "paragraph", runs });
      }
    }
  }

  if (lastIndex < cleaned.length) {
    pushLooseText(cleaned.slice(lastIndex));
  }

  return blocks;
}

function inlineTokensToRuns(tokens: readonly Token[] | undefined, style: InlineStyle = {}): InlineRun[] {
  if (!tokens || tokens.length === 0) return [];
  const runs: InlineRun[] = [];

  for (const token of tokens) {
    switch (token.type) {
      case "text": {
        const textToken = token as Tokens.Text;
        if (textToken.tokens && textToken.tokens.length > 0) {
          runs.push(...inlineTokensToRuns(textToken.tokens, style));
        } else {
          runs.push({ ...style, text: decodeEntities(textToken.text) });
        }
        break;
      }
      case "escape": {
        const esc = token as Tokens.Escape;
        runs.push({ ...style, text: decodeEntities(esc.text) });
        break;
      }
      case "strong": {
        const strong = token as Tokens.Strong;
        runs.push(...inlineTokensToRuns(strong.tokens, { ...style, bold: true }));
        break;
      }
      case "em": {
        const em = token as Tokens.Em;
        runs.push(...inlineTokensToRuns(em.tokens, { ...style, italic: true }));
        break;
      }
      case "del": {
        const del = token as Tokens.Del;
        runs.push(...inlineTokensToRuns(del.tokens, style));
        break;
      }
      case "codespan": {
        const code = token as Tokens.Codespan;
        runs.push({ ...style, code: true, text: decodeEntities(code.text) });
        break;
      }
      case "link": {
        const link = token as Tokens.Link;
        const inner = inlineTokensToRuns(link.tokens, { ...style, link: link.href });
        if (inner.length > 0) {
          runs.push(...inner);
        } else {
          runs.push({ ...style, link: link.href, text: decodeEntities(link.text || link.href) });
        }
        break;
      }
      case "image": {
        const image = token as Tokens.Image;
        if (image.text) {
          runs.push({ ...style, italic: true, text: `[${decodeEntities(image.text)}]` });
        }
        break;
      }
      case "br": {
        runs.push({ ...style, text: "\n" });
        break;
      }
      case "html": {
        const rawHtml = token as Tokens.HTML;
        const text = rawHtml.raw;
        if (/^<br\s*\/?>$/i.test(text.trim())) {
          runs.push({ ...style, text: "\n" });
        } else {
          runs.push(...parseInlineHtml(text, style));
        }
        break;
      }
      default: {
        if ("tokens" in token && Array.isArray(token.tokens)) {
          runs.push(...inlineTokensToRuns(token.tokens as Token[], style));
        } else if ("text" in token && typeof token.text === "string") {
          runs.push({ ...style, text: decodeEntities(token.text) });
        }
        break;
      }
    }
  }

  return mergeRuns(runs);
}

function listTokenToBlock(listToken: Tokens.List): DocListBlock {
  const items: DocListItem[] = [];
  for (const item of listToken.items) {
    const runs: InlineRun[] = [];
    const subLists: DocListBlock[] = [];
    if (item.task) {
      runs.push({ text: item.checked ? "[x] " : "[ ] ", bold: true });
    }
    for (const child of item.tokens) {
      if (child.type === "list") {
        subLists.push(listTokenToBlock(child as Tokens.List));
      } else if (child.type === "text") {
        const textChild = child as Tokens.Text;
        runs.push(...inlineTokensToRuns(textChild.tokens ?? [textChild]));
      } else if (child.type === "paragraph") {
        const para = child as Tokens.Paragraph;
        if (runs.length > 0) runs.push({ text: "\n" });
        runs.push(...inlineTokensToRuns(para.tokens));
      } else if (child.type === "html") {
        runs.push(...parseInlineHtml((child as Tokens.HTML).raw));
      } else if ("tokens" in child && Array.isArray(child.tokens)) {
        runs.push(...inlineTokensToRuns(child.tokens as Token[]));
      } else if ("text" in child && typeof child.text === "string") {
        runs.push({ text: decodeEntities(child.text) });
      }
    }
    items.push({ runs: mergeRuns(runs), subLists });
  }

  return {
    kind: "list",
    ordered: listToken.ordered,
    start: typeof listToken.start === "number" ? listToken.start : 1,
    items,
  };
}

function tokensToBlocks(tokens: readonly Token[]): DocBlock[] {
  const blocks: DocBlock[] = [];

  for (const token of tokens) {
    switch (token.type) {
      case "space":
        break;
      case "heading": {
        const heading = token as Tokens.Heading;
        const level = Math.min(6, Math.max(1, heading.depth)) as 1 | 2 | 3 | 4 | 5 | 6;
        const runs = inlineTokensToRuns(heading.tokens);
        if (runs.length > 0) {
          blocks.push({ kind: "heading", level, runs });
        }
        break;
      }
      case "paragraph": {
        const para = token as Tokens.Paragraph;
        const runs = inlineTokensToRuns(para.tokens);
        if (runs.some((run) => run.text.trim().length > 0)) {
          blocks.push({ kind: "paragraph", runs });
        }
        break;
      }
      case "text": {
        const text = token as Tokens.Text;
        const runs = inlineTokensToRuns(text.tokens ?? [text]);
        if (runs.some((run) => run.text.trim().length > 0)) {
          blocks.push({ kind: "paragraph", runs });
        }
        break;
      }
      case "list": {
        blocks.push(listTokenToBlock(token as Tokens.List));
        break;
      }
      case "blockquote": {
        const quote = token as Tokens.Blockquote;
        const inner = tokensToBlocks(quote.tokens);
        if (inner.length > 0) {
          blocks.push({ kind: "blockquote", blocks: inner });
        }
        break;
      }
      case "code": {
        const code = token as Tokens.Code;
        blocks.push({
          kind: "code",
          language: code.lang?.trim() || undefined,
          text: code.text.replace(/\r\n/g, "\n"),
        });
        break;
      }
      case "hr": {
        blocks.push({ kind: "hr" });
        break;
      }
      case "table": {
        const table = token as Tokens.Table;
        const headers = table.header.map((cell) => inlineTokensToRuns(cell.tokens));
        const rows = table.rows.map((row) => row.map((cell) => inlineTokensToRuns(cell.tokens)));
        blocks.push({ kind: "table", headers, rows });
        break;
      }
      case "html": {
        const html = token as Tokens.HTML;
        blocks.push(...parseHtmlBlocks(html.raw));
        break;
      }
      default:
        break;
    }
  }

  return blocks;
}

export async function parseMarkdownOrHtml(source: string): Promise<DocBlock[]> {
  const { marked } = await import("marked");
  const normalized = source.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  const tokens = marked.lexer(normalized, { gfm: true });
  return tokensToBlocks(tokens);
}

export function extractFirstHeadingText(blocks: readonly DocBlock[]): string {
  for (const block of blocks) {
    if (block.kind === "heading" && block.level === 1) {
      return block.runs
        .map((run) => run.text)
        .join("")
        .trim();
    }
  }
  return "";
}

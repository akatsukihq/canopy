import { parser as javascriptParser } from "@lezer/javascript";

import { formatDelimitedCode, protectCssStrings } from "@/lib/devtools/shared/code";

export type EditorTheme = "light" | "dark";

export const EDITOR_FONT_SIZES = [12, 14, 16] as const;

export type EditorFontSize = (typeof EDITOR_FONT_SIZES)[number];

export type EditorPrefs = {
  readonly theme: EditorTheme;
  readonly fontSize: EditorFontSize;
};

export const DEFAULT_EDITOR_PREFS: EditorPrefs = Object.freeze({
  theme: "light",
  fontSize: 14,
});

export type PrefsStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const STORAGE_KEY = "canopy:code-editor-prefs";

const FORMATTABLE_LANGUAGES = new Set([
  "html",
  "css",
  "javascript",
  "js",
  "jsx",
  "typescript",
  "ts",
  "tsx",
  "json",
  "xml",
  "svg",
  "sql",
]);

const HTML_VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const HTML_TOKEN_PATTERN =
  /<!--[\s\S]*?-->|<(script|style|pre|textarea)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>|<![^>]*>|<\/?[A-Za-z](?:[^"'<>]|"[^"]*"|'[^']*')*>|[^<]+|</gi;

const tsParser = javascriptParser.configure({ dialect: "ts" });
const jsxParser = javascriptParser.configure({ dialect: "jsx" });
const tsxParser = javascriptParser.configure({ dialect: "ts jsx" });

const SQL_KEYWORDS = new Set([
  "ADD",
  "ALL",
  "ALTER",
  "ANALYZE",
  "AND",
  "AS",
  "ASC",
  "AUTOINCREMENT",
  "BEGIN",
  "BETWEEN",
  "BY",
  "CASCADE",
  "CASE",
  "CAST",
  "CHECK",
  "COALESCE",
  "COLLATE",
  "COLUMN",
  "COMMIT",
  "CONFLICT",
  "CONSTRAINT",
  "CREATE",
  "CROSS",
  "CURRENT_DATE",
  "CURRENT_TIME",
  "CURRENT_TIMESTAMP",
  "DEFAULT",
  "DELETE",
  "DESC",
  "DISTINCT",
  "DO",
  "DROP",
  "ELSE",
  "END",
  "EXCEPT",
  "EXISTS",
  "EXPLAIN",
  "FALSE",
  "FETCH",
  "FIRST",
  "FOREIGN",
  "FROM",
  "FULL",
  "GENERATED",
  "GROUP",
  "HAVING",
  "IF",
  "ILIKE",
  "IN",
  "INDEX",
  "INNER",
  "INSERT",
  "INTERSECT",
  "INTO",
  "IS",
  "JOIN",
  "KEY",
  "LEFT",
  "LIKE",
  "LIMIT",
  "NATURAL",
  "NEXT",
  "NO",
  "NOT",
  "NOTHING",
  "NULL",
  "NULLS",
  "OFFSET",
  "ON",
  "ONLY",
  "OR",
  "ORDER",
  "OUTER",
  "OVER",
  "PARTITION",
  "PRAGMA",
  "PRIMARY",
  "QUALIFY",
  "RECURSIVE",
  "REFERENCES",
  "REPLACE",
  "RESTRICT",
  "RETURNING",
  "RIGHT",
  "ROLLBACK",
  "ROW",
  "ROWS",
  "SELECT",
  "SET",
  "TABLE",
  "TEMP",
  "TEMPORARY",
  "THEN",
  "TO",
  "TRUE",
  "UNION",
  "UNIQUE",
  "UPDATE",
  "USING",
  "VALUES",
  "VIEW",
  "WHEN",
  "WHERE",
  "WINDOW",
  "WITH",
]);

const SQL_SPACE_BEFORE_LPAREN = new Set([
  "AND",
  "AS",
  "BETWEEN",
  "CASE",
  "ELSE",
  "EXISTS",
  "FROM",
  "HAVING",
  "IN",
  "JOIN",
  "LIKE",
  "NOT",
  "ON",
  "OR",
  "RETURN",
  "RETURNING",
  "SELECT",
  "SET",
  "THEN",
  "USING",
  "VALUES",
  "WHEN",
  "WHERE",
  "WITH",
]);

const SQL_MULTI_WORD_CLAUSES: readonly (readonly string[])[] = [
  ["LEFT", "OUTER", "JOIN"],
  ["RIGHT", "OUTER", "JOIN"],
  ["FULL", "OUTER", "JOIN"],
  ["DO", "UPDATE", "SET"],
  ["GROUP", "BY"],
  ["ORDER", "BY"],
  ["INSERT", "INTO"],
  ["DELETE", "FROM"],
  ["UNION", "ALL"],
  ["INNER", "JOIN"],
  ["LEFT", "JOIN"],
  ["RIGHT", "JOIN"],
  ["FULL", "JOIN"],
  ["CROSS", "JOIN"],
  ["NATURAL", "JOIN"],
  ["ON", "CONFLICT"],
  ["DO", "NOTHING"],
];

const SQL_SINGLE_WORD_CLAUSES = new Set([
  "SELECT",
  "FROM",
  "WHERE",
  "HAVING",
  "LIMIT",
  "OFFSET",
  "FETCH",
  "UNION",
  "INTERSECT",
  "EXCEPT",
  "VALUES",
  "SET",
  "RETURNING",
  "WINDOW",
  "QUALIFY",
  "JOIN",
  "UPDATE",
]);

function isEditorTheme(value: unknown): value is EditorTheme {
  return value === "light" || value === "dark";
}

function isEditorFontSize(value: unknown): value is EditorFontSize {
  return (
    typeof value === "number" && Number.isFinite(value) && (EDITOR_FONT_SIZES as readonly number[]).includes(value)
  );
}

/** The browser's localStorage, or null when running on the server or when blocked. */
export function browserPrefsStorage(): PrefsStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadEditorPrefs(storage: PrefsStorage | null): EditorPrefs {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_EDITOR_PREFS;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_EDITOR_PREFS;
    }
    const record = parsed as Record<string, unknown>;
    return {
      theme: isEditorTheme(record.theme) ? record.theme : DEFAULT_EDITOR_PREFS.theme,
      fontSize: isEditorFontSize(record.fontSize) ? record.fontSize : DEFAULT_EDITOR_PREFS.fontSize,
    };
  } catch {
    return DEFAULT_EDITOR_PREFS;
  }
}

export function saveEditorPrefs(storage: PrefsStorage | null, prefs: EditorPrefs): void {
  try {
    const normalized: EditorPrefs = {
      theme: isEditorTheme(prefs.theme) ? prefs.theme : DEFAULT_EDITOR_PREFS.theme,
      fontSize: isEditorFontSize(prefs.fontSize) ? prefs.fontSize : DEFAULT_EDITOR_PREFS.fontSize,
    };
    storage?.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Quota or blocked storage: keep editing without persistence.
  }
}

function normalizeLanguage(language: string): string {
  return typeof language === "string" ? language.trim().toLowerCase() : "";
}

/**
 * Returns whether `formatCodeSnippet` can safely format the given editor language.
 * Restricted to languages with grammar-aware or tag-aware formatters (`html`, `css`,
 * `javascript`, `jsx`, `typescript`, `tsx`, `json`, `xml`, `svg`, `sql`) so other
 * languages (C/C++, Rust, Go, Java, Python, etc.) are never mangled.
 */
export function canFormatCodeLanguage(language: string): boolean {
  return FORMATTABLE_LANGUAGES.has(normalizeLanguage(language));
}

export const canFormatLanguage = canFormatCodeLanguage;

function formatHtmlSnippet(source: string, indentUnit = "  "): string {
  const tokens = source.match(HTML_TOKEN_PATTERN) ?? [];
  const lines: string[] = [];
  let indent = 0;
  for (const raw of tokens) {
    const token = raw.trim();
    if (!token) continue;
    if (/^<(script|style|pre|textarea)\b/i.test(token) && /<\/[^>]+>$/.test(token)) {
      lines.push(`${indentUnit.repeat(indent)}${token}`);
      continue;
    }
    const closing = /^<\//.test(token);
    if (closing) indent = Math.max(0, indent - 1);
    lines.push(`${indentUnit.repeat(indent)}${token}`);
    const tag = token.match(/^<([A-Za-z][\w:-]*)/)?.[1].toLowerCase();
    if (tag && !closing && !token.endsWith("/>") && !HTML_VOID_TAGS.has(tag) && !token.includes(`</${tag}>`)) {
      indent += 1;
    }
  }
  return lines.join("\n");
}

function formatTypeScriptSnippet(source: string, indentUnit = "  "): string | null {
  const tree = tsParser.parse(source);
  const tokens: { text: string; name: string; from: number; to: number }[] = [];
  let protectedUntil = -1;
  let hasError = false;

  tree.iterate({
    enter(node) {
      if (hasError) return false;
      if (node.type.isError) {
        hasError = true;
        return false;
      }
      if (node.from < protectedUntil || node.from === node.to) return;
      if (
        ["String", "TemplateString", "RegExp", "LineComment", "BlockComment"].includes(node.name) ||
        !node.node.firstChild
      ) {
        tokens.push({ text: source.slice(node.from, node.to), name: node.name, from: node.from, to: node.to });
        protectedUntil = node.to;
      }
    },
  });

  if (hasError) return null;

  let output = "";
  let indent = 0;
  const newline = () => {
    output = output.trimEnd() + `\n${indentUnit.repeat(indent)}`;
  };
  let previousEnd = 0;

  for (const token of tokens) {
    const gap = source.slice(previousEnd, token.from);
    if (output && /\s/.test(gap)) {
      if (/[\n\r\u2028\u2029]/.test(gap)) newline();
      else if (!/\s$/.test(output)) output += " ";
    }
    previousEnd = token.to;
    if (token.text === "{") {
      output = /\n[\t ]*$/.test(output) ? `${output}{` : `${output.trimEnd()} {`;
      indent += 1;
      newline();
    } else if (token.text === "}") {
      indent = Math.max(0, indent - 1);
      output = output.trimEnd() + `\n${indentUnit.repeat(indent)}}`;
      newline();
    } else if (token.text === ";") {
      output = output.trimEnd() + ";";
      newline();
    } else {
      output += token.text;
      if (token.name === "LineComment") newline();
    }
  }

  return output.trim();
}

function formatJsxSnippet(source: string, parser: typeof jsxParser, indentUnit = "  "): string | null {
  const tree = parser.parse(source);
  type JsxToken = {
    text: string;
    name: string;
    from: number;
    to: number;
    inlineBrace: boolean;
    inlineSemi: boolean;
  };
  const tokens: JsxToken[] = [];
  const blockJsxOpenEndFroms = new Set<number>();
  const blockJsxCloseStartFroms = new Set<number>();
  const blockJsxChildStartFroms = new Set<number>();
  let protectedUntil = -1;
  let hasError = false;

  const isInlineBrace = (node: { parent: { name: string; parent: unknown } | null }): boolean => {
    const directParent = node.parent?.name;
    if (
      directParent === "JSXEscape" ||
      directParent === "ImportGroup" ||
      directParent === "ExportGroup" ||
      directParent === "ObjectPattern"
    ) {
      return true;
    }
    let ancestor = node.parent as { name: string; parent: unknown } | null;
    while (ancestor) {
      if (ancestor.name === "Block" || ancestor.name === "ClassBody" || ancestor.name === "InterfaceBody") {
        return false;
      }
      if (ancestor.name === "JSXOpenTag" || ancestor.name === "JSXSelfClosingTag" || ancestor.name === "ParamList") {
        return true;
      }
      ancestor = ancestor.parent as { name: string; parent: unknown } | null;
    }
    return false;
  };

  const isInsideForSpec = (node: { parent: { name: string; parent: unknown } | null }): boolean => {
    let ancestor = node.parent as { name: string; parent: unknown } | null;
    while (ancestor) {
      if (ancestor.name === "ForSpec") return true;
      if (ancestor.name === "Block") return false;
      ancestor = ancestor.parent as { name: string; parent: unknown } | null;
    }
    return false;
  };

  tree.iterate({
    enter(node) {
      if (hasError) return false;
      if (node.type.isError) {
        hasError = true;
        return false;
      }
      if (node.name === "JSXElement" || node.name === "JSXFragment") {
        let child = node.node.firstChild;
        let hasChildElement = false;
        const childElementStarts: number[] = [];
        while (child) {
          if (child.name === "JSXElement" || child.name === "JSXFragment") {
            hasChildElement = true;
            childElementStarts.push(child.from);
          }
          child = child.nextSibling;
        }
        if (hasChildElement) {
          const openTag = node.node.firstChild;
          const closeTag = node.node.lastChild;
          if (openTag && closeTag && openTag !== closeTag) {
            const openEnd = openTag.name === "JSXOpenTag" ? openTag.lastChild : openTag;
            const closeStart = closeTag.name === "JSXCloseTag" ? closeTag.firstChild : closeTag;
            if (openEnd) blockJsxOpenEndFroms.add(openEnd.from);
            if (closeStart) blockJsxCloseStartFroms.add(closeStart.from);
            for (const pos of childElementStarts) blockJsxChildStartFroms.add(pos);
          }
        }
      }
      if (node.from < protectedUntil || node.from === node.to) return;
      if (
        ["String", "TemplateString", "RegExp", "LineComment", "BlockComment", "JSXText"].includes(node.name) ||
        !node.node.firstChild
      ) {
        const text = source.slice(node.from, node.to);
        tokens.push({
          text,
          name: node.name,
          from: node.from,
          to: node.to,
          inlineBrace: (text === "{" || text === "}") && isInlineBrace(node.node),
          inlineSemi: text === ";" && isInsideForSpec(node.node),
        });
        protectedUntil = node.to;
      }
    },
  });

  if (hasError) return null;

  let output = "";
  let indent = 0;
  const atLineStart = () => output === "" || /\n[\t ]*$/.test(output);
  const newline = () => {
    output = output.trimEnd() + `\n${indentUnit.repeat(indent)}`;
  };
  let previousEnd = 0;

  for (const token of tokens) {
    if (token.name === "JSXText") {
      previousEnd = token.to;
      if (token.text.trim() === "") continue;
      const hadLeadingSpace = /^[ \t]/.test(token.text);
      const hadTrailingSpace = /[ \t]$/.test(token.text);
      const collapsed = token.text.replace(/\s+/g, " ").trim();
      output += `${hadLeadingSpace && !atLineStart() && !output.endsWith(" ") ? " " : ""}${collapsed}${hadTrailingSpace ? " " : ""}`;
      continue;
    }

    const gap = source.slice(previousEnd, token.from);
    if (blockJsxCloseStartFroms.has(token.from)) {
      indent = Math.max(0, indent - 1);
      if (output) newline();
    } else if (blockJsxChildStartFroms.has(token.from)) {
      if (output && !atLineStart()) newline();
    } else if (output && /\s/.test(gap)) {
      if (/[\n\r\u2028\u2029]/.test(gap)) {
        if (!atLineStart()) newline();
      } else if (!/\s$/.test(output)) {
        output += " ";
      }
    }
    previousEnd = token.to;

    if (token.text === "{" && !token.inlineBrace) {
      output = atLineStart() ? `${output}{` : `${output.trimEnd()} {`;
      indent += 1;
      newline();
    } else if (token.text === "}" && !token.inlineBrace) {
      indent = Math.max(0, indent - 1);
      output = output.trimEnd() + `\n${indentUnit.repeat(indent)}}`;
      newline();
    } else if (token.text === ";" && !token.inlineSemi) {
      output = output.trimEnd() + ";";
      newline();
    } else {
      output += token.text;
      if (token.name === "LineComment") {
        newline();
      } else if (blockJsxOpenEndFroms.has(token.from)) {
        indent += 1;
        newline();
      }
    }
  }

  const formatted = output.trim();
  if (!formatted) return null;

  // Verify the formatted output still parses without any syntax error nodes.
  let outputHasError = false;
  parser.parse(formatted).iterate({
    enter(node) {
      if (node.type.isError) {
        outputHasError = true;
        return false;
      }
    },
  });
  return outputHasError ? null : formatted;
}

type XmlToken =
  | { readonly kind: "pi" | "comment" | "cdata" | "doctype" | "text"; readonly raw: string }
  | { readonly kind: "open" | "selfClose" | "close"; readonly name: string; readonly raw: string };

function tokenizeXml(source: string): XmlToken[] | null {
  const tokens: XmlToken[] = [];
  const stack: string[] = [];
  let sawElement = false;
  let i = 0;

  while (i < source.length) {
    if (source[i] !== "<") {
      const nextTag = source.indexOf("<", i);
      const end = nextTag === -1 ? source.length : nextTag;
      tokens.push({ kind: "text", raw: source.slice(i, end) });
      i = end;
      continue;
    }

    if (source.startsWith("<!--", i)) {
      const end = source.indexOf("-->", i + 4);
      if (end < 0) return null;
      tokens.push({ kind: "comment", raw: source.slice(i, end + 3) });
      i = end + 3;
      continue;
    }

    if (source.startsWith("<![CDATA[", i)) {
      const end = source.indexOf("]]>", i + 9);
      if (end < 0) return null;
      tokens.push({ kind: "cdata", raw: source.slice(i, end + 3) });
      i = end + 3;
      continue;
    }

    if (source.startsWith("<?", i)) {
      const end = source.indexOf("?>", i + 2);
      if (end < 0) return null;
      tokens.push({ kind: "pi", raw: source.slice(i, end + 2) });
      i = end + 2;
      continue;
    }

    if (source.startsWith("<!", i)) {
      let j = i + 2;
      let bracketDepth = 0;
      let quote: string | null = null;
      while (j < source.length) {
        const ch = source[j];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === "[") {
          bracketDepth += 1;
        } else if (ch === "]") {
          bracketDepth = Math.max(0, bracketDepth - 1);
        } else if (ch === ">" && bracketDepth === 0) {
          break;
        }
        j += 1;
      }
      if (j >= source.length || quote !== null) return null;
      tokens.push({ kind: "doctype", raw: source.slice(i, j + 1) });
      i = j + 1;
      continue;
    }

    if (source.startsWith("</", i)) {
      const match = source.slice(i).match(/^<\/([A-Za-z_:][\w:.-]*)\s*>/);
      if (!match) return null;
      const name = match[1];
      if (stack.length === 0 || stack[stack.length - 1] !== name) return null;
      stack.pop();
      tokens.push({ kind: "close", name, raw: `</${name}>` });
      i += match[0].length;
      continue;
    }

    // Opening or self-closing tag
    const nameMatch = source.slice(i).match(/^<([A-Za-z_:][\w:.-]*)/);
    if (!nameMatch) return null;
    const name = nameMatch[1];
    let j = i + nameMatch[0].length;
    let quote: string | null = null;
    while (j < source.length) {
      const ch = source[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "<") {
        return null;
      } else if (ch === ">") {
        break;
      }
      j += 1;
    }
    if (j >= source.length || quote !== null) return null;
    const raw = source.slice(i, j + 1);
    const selfClose = raw.endsWith("/>");
    sawElement = true;
    if (selfClose) {
      tokens.push({ kind: "selfClose", name, raw });
    } else {
      stack.push(name);
      tokens.push({ kind: "open", name, raw });
    }
    i = j + 1;
  }

  if (!sawElement || stack.length > 0) return null;
  return tokens;
}

function formatXmlSnippet(source: string, indentUnit = "  "): string | null {
  const tokens = tokenizeXml(source);
  if (!tokens) return null;

  const lines: string[] = [];
  let indent = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const pad = indentUnit.repeat(indent);

    if (token.kind === "open") {
      const next = tokens[i + 1];
      const afterNext = tokens[i + 2];
      if (next?.kind === "close" && next.name === token.name) {
        lines.push(`${pad}${token.raw}${next.raw}`);
        i += 1;
        continue;
      }
      if (next?.kind === "text" && afterNext?.kind === "close" && afterNext.name === token.name) {
        const preserveWhitespace =
          /xml:space\s*=\s*["']preserve["']/.test(token.raw) ||
          token.name === "text" ||
          token.name === "tspan" ||
          token.name === "pre";
        const content = preserveWhitespace ? next.raw : next.raw.trim();
        if (!content.includes("\n")) {
          lines.push(`${pad}${token.raw}${content}${afterNext.raw}`);
          i += 2;
          continue;
        }
      }
      lines.push(`${pad}${token.raw}`);
      indent += 1;
      continue;
    }

    if (token.kind === "close") {
      indent = Math.max(0, indent - 1);
      lines.push(`${indentUnit.repeat(indent)}${token.raw}`);
      continue;
    }

    if (token.kind === "text") {
      const trimmed = token.raw.trim();
      if (trimmed) lines.push(`${pad}${trimmed}`);
      continue;
    }

    lines.push(`${pad}${token.raw}`);
  }

  return lines.join("\n").trim() || null;
}

type SqlTokenKind =
  | "word"
  | "number"
  | "string"
  | "quotedIdent"
  | "lineComment"
  | "blockComment"
  | "lparen"
  | "rparen"
  | "comma"
  | "semicolon"
  | "dot"
  | "operator";

type SqlToken = { readonly kind: SqlTokenKind; readonly text: string };

function tokenizeSql(source: string): SqlToken[] | null {
  const tokens: SqlToken[] = [];
  let i = 0;
  let parenDepth = 0;

  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // Line comment --
    if (ch === "-" && source[i + 1] === "-") {
      const nl = source.indexOf("\n", i + 2);
      const end = nl === -1 ? source.length : nl;
      tokens.push({ kind: "lineComment", text: source.slice(i, end).trimEnd() });
      i = end;
      continue;
    }

    // Block comment /* ... */
    if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) return null;
      tokens.push({ kind: "blockComment", text: source.slice(i, end + 2) });
      i = end + 2;
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      let j = i + 1;
      let closed = false;
      while (j < source.length) {
        if (source[j] === "'") {
          if (source[j + 1] === "'") {
            j += 2;
            continue;
          }
          closed = true;
          j += 1;
          break;
        }
        j += 1;
      }
      if (!closed) return null;
      tokens.push({ kind: "string", text: source.slice(i, j) });
      i = j;
      continue;
    }

    // Double-quoted or backtick-quoted identifier
    if (ch === '"' || ch === "`") {
      const quote = ch;
      let j = i + 1;
      let closed = false;
      while (j < source.length) {
        if (source[j] === quote) {
          if (source[j + 1] === quote) {
            j += 2;
            continue;
          }
          closed = true;
          j += 1;
          break;
        }
        j += 1;
      }
      if (!closed) return null;
      tokens.push({ kind: "quotedIdent", text: source.slice(i, j) });
      i = j;
      continue;
    }

    // PostgreSQL dollar-quoted string ($tag$...$tag$)
    if (ch === "$") {
      const dollarMatch = source.slice(i).match(/^\$([A-Za-z_]\w*)?\$/);
      if (dollarMatch) {
        const tag = dollarMatch[0];
        const end = source.indexOf(tag, i + tag.length);
        if (end < 0) return null;
        tokens.push({ kind: "string", text: source.slice(i, end + tag.length) });
        i = end + tag.length;
        continue;
      }
    }

    if (ch === "(") {
      parenDepth += 1;
      tokens.push({ kind: "lparen", text: "(" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth < 0) return null;
      tokens.push({ kind: "rparen", text: ")" });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma", text: "," });
      i += 1;
      continue;
    }
    if (ch === ";") {
      tokens.push({ kind: "semicolon", text: ";" });
      i += 1;
      continue;
    }
    if (ch === ".") {
      tokens.push({ kind: "dot", text: "." });
      i += 1;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      const numMatch = source.slice(i).match(/^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
      const text = numMatch ? numMatch[0] : ch;
      tokens.push({ kind: "number", text });
      i += text.length;
      continue;
    }

    // Words / identifiers / keywords / parameters (:name, @name, $1)
    if (/[A-Za-z_:@$]/.test(ch)) {
      const wordMatch = source.slice(i).match(/^[A-Za-z_:@$][\w$]*/);
      const text = wordMatch ? wordMatch[0] : ch;
      tokens.push({ kind: "word", text });
      i += text.length;
      continue;
    }

    // Multi-char operators
    const opMatch = source.slice(i).match(/^(?:<>|!=|<=|>=|::|\|\||->>|->|#>>|#>|@>|<@|\?\||\?&|[-+*/%=<>!~&|^?])/);
    if (opMatch) {
      tokens.push({ kind: "operator", text: opMatch[0] });
      i += opMatch[0].length;
      continue;
    }

    tokens.push({ kind: "operator", text: ch });
    i += 1;
  }

  if (parenDepth !== 0 || tokens.length === 0) return null;
  return tokens;
}

function formatSqlSnippet(source: string, indentUnit = "  "): string | null {
  const tokens = tokenizeSql(source);
  if (!tokens) return null;

  const lines: string[] = [];
  let current = "";
  let indent = 0;
  type ParenMode = "subquery" | "ddl" | "inline";
  const parenStack: ParenMode[] = [];
  let inSelectList = false;
  let inConditionClause = false;
  let pendingBetweenAnd = false;
  let statementIsCreateTable = false;
  let prevToken: SqlToken | null = null;

  const flushLine = () => {
    const trimmed = current.trimEnd();
    if (trimmed.length > 0) lines.push(trimmed);
    current = "";
  };

  const ensureIndent = (extra = 0) => {
    if (current.length === 0) current = indentUnit.repeat(indent + extra);
  };

  const appendText = (text: string, spaceBefore: boolean, extraIndent = 0) => {
    if (current.length === 0) {
      current = `${indentUnit.repeat(indent + extraIndent)}${text}`;
      return;
    }
    if (spaceBefore && !current.endsWith(" ") && !current.endsWith("(") && !current.endsWith(".")) {
      current += ` ${text}`;
    } else {
      current += text;
    }
  };

  const nextSignificantWord = (startIdx: number): string | null => {
    for (let k = startIdx; k < tokens.length; k += 1) {
      const tk = tokens[k];
      if (tk.kind === "lineComment" || tk.kind === "blockComment") continue;
      return tk.kind === "word" ? tk.text.toUpperCase() : null;
    }
    return null;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if (token.kind === "lineComment") {
      if (current.trim().length > 0) {
        current = `${current.trimEnd()} ${token.text}`;
      } else {
        ensureIndent();
        current += token.text;
      }
      flushLine();
      continue;
    }

    if (token.kind === "blockComment") {
      appendText(token.text, true);
      continue;
    }

    if (token.kind === "semicolon") {
      current = `${current.trimEnd()};`;
      flushLine();
      inSelectList = false;
      inConditionClause = false;
      pendingBetweenAnd = false;
      statementIsCreateTable = false;
      prevToken = token;
      if (i + 1 < tokens.length) {
        lines.push("");
      }
      continue;
    }

    if (token.kind === "dot") {
      appendText(".", false);
      prevToken = token;
      continue;
    }

    if (token.kind === "comma") {
      current = `${current.trimEnd()},`;
      const topParen = parenStack[parenStack.length - 1];
      if (topParen === "ddl" || (parenStack.length === 0 && inSelectList)) {
        flushLine();
      } else {
        current += " ";
      }
      prevToken = token;
      continue;
    }

    if (token.kind === "lparen") {
      const upcoming = nextSignificantWord(i + 1);
      const isSubquery = upcoming === "SELECT" || upcoming === "WITH";
      const isDdl = statementIsCreateTable && parenStack.length === 0;
      const prevUpper = prevToken?.kind === "word" ? prevToken.text.toUpperCase() : "";
      const spaceBefore =
        isDdl ||
        isSubquery ||
        prevToken === null ||
        prevToken.kind === "operator" ||
        prevToken.kind === "comma" ||
        SQL_SPACE_BEFORE_LPAREN.has(prevUpper);

      if (isSubquery || isDdl) {
        appendText("(", spaceBefore);
        flushLine();
        parenStack.push(isSubquery ? "subquery" : "ddl");
        indent += 1;
        if (isSubquery) {
          inSelectList = false;
          inConditionClause = false;
        }
      } else {
        appendText("(", spaceBefore);
        parenStack.push("inline");
      }
      prevToken = token;
      continue;
    }

    if (token.kind === "rparen") {
      const mode = parenStack.pop() ?? "inline";
      if (mode === "subquery" || mode === "ddl") {
        flushLine();
        indent = Math.max(0, indent - 1);
        appendText(")", false);
        if (mode === "ddl") statementIsCreateTable = false;
      } else {
        current = current.trimEnd();
        appendText(")", false);
      }
      prevToken = token;
      continue;
    }

    if (token.kind === "operator") {
      const isTight = token.text === "::";
      const isUnaryMinus =
        token.text === "-" &&
        (prevToken === null ||
          prevToken.kind === "lparen" ||
          prevToken.kind === "comma" ||
          prevToken.kind === "operator" ||
          (prevToken.kind === "word" && SQL_KEYWORDS.has(prevToken.text.toUpperCase())));
      if (isTight) {
        appendText(token.text, false);
      } else if (token.text === "*" && (prevToken?.kind === "dot" || prevToken?.kind === "lparen")) {
        appendText("*", false);
      } else if (isUnaryMinus) {
        appendText("-", prevToken?.kind !== "lparen");
      } else {
        appendText(token.text, true);
      }
      prevToken = token;
      continue;
    }

    if (token.kind === "word") {
      const afterDot: boolean = prevToken?.kind === "dot";
      const upper = token.text.toUpperCase();
      const formattedWord: string = !afterDot && SQL_KEYWORDS.has(upper) ? upper : token.text;

      // Detect CREATE TABLE at start of statement
      if (
        !afterDot &&
        upper === "CREATE" &&
        parenStack.length === 0 &&
        (nextSignificantWord(i + 1) === "TABLE" ||
          ((nextSignificantWord(i + 1) === "TEMP" || nextSignificantWord(i + 1) === "TEMPORARY") &&
            nextSignificantWord(i + 2) === "TABLE"))
      ) {
        statementIsCreateTable = true;
      }

      // Check multi-word clauses when not after a dot and not inside inline parens
      if (!afterDot && parenStack[parenStack.length - 1] !== "inline") {
        let matchedClause: readonly string[] | null = null;
        for (const clause of SQL_MULTI_WORD_CLAUSES) {
          if (clause[0] !== upper) continue;
          let allMatch = true;
          for (let j = 1; j < clause.length; j += 1) {
            const candidate = tokens[i + j];
            if (!candidate || candidate.kind !== "word" || candidate.text.toUpperCase() !== clause[j]) {
              allMatch = false;
              break;
            }
          }
          if (allMatch) {
            matchedClause = clause;
            break;
          }
        }

        if (matchedClause) {
          if (current.trim().length > 0) flushLine();
          const clauseText = matchedClause.join(" ");
          appendText(clauseText, false);
          inSelectList = false;
          inConditionClause = false;
          pendingBetweenAnd = false;
          i += matchedClause.length - 1;
          prevToken = { kind: "word", text: matchedClause[matchedClause.length - 1] };
          continue;
        }

        if (SQL_SINGLE_WORD_CLAUSES.has(upper)) {
          if (current.trim().length > 0) flushLine();
          appendText(upper, false);
          inSelectList = upper === "SELECT";
          inConditionClause = upper === "WHERE" || upper === "HAVING";
          pendingBetweenAnd = false;
          prevToken = { kind: "word", text: upper };
          continue;
        }

        if (upper === "ON") {
          inConditionClause = true;
          pendingBetweenAnd = false;
          appendText(upper, true);
          prevToken = { kind: "word", text: upper };
          continue;
        }

        if (upper === "BETWEEN") {
          pendingBetweenAnd = true;
          appendText(upper, true);
          prevToken = { kind: "word", text: upper };
          continue;
        }

        if ((upper === "AND" || upper === "OR") && inConditionClause) {
          if (upper === "AND" && pendingBetweenAnd) {
            pendingBetweenAnd = false;
            appendText(upper, true);
          } else {
            flushLine();
            appendText(upper, false, 1);
          }
          prevToken = { kind: "word", text: upper };
          continue;
        }
      }

      const extraIndent = parenStack.length === 0 && inSelectList && current.length === 0 ? 1 : 0;
      const spaceBefore =
        !afterDot &&
        !(prevToken?.kind === "operator" && prevToken.text === "::") &&
        !(prevToken?.kind === "operator" && prevToken.text === "-" && current.endsWith("-"));
      appendText(formattedWord, spaceBefore, extraIndent);
      prevToken = { kind: "word", text: formattedWord };
      continue;
    }

    // Numbers, strings, quoted identifiers
    const extraIndent = parenStack.length === 0 && inSelectList && current.length === 0 ? 1 : 0;
    const tightMinus =
      token.kind === "number" && prevToken?.kind === "operator" && prevToken.text === "-" && current.endsWith("-");
    appendText(token.text, prevToken?.kind !== "dot" && !tightMinus, extraIndent);
    prevToken = token;
  }

  flushLine();
  return lines.join("\n").trim() || null;
}

/**
 * Formats a code snippet for supported languages, returning `null` when the language
 * is unsupported, the input is empty/whitespace-only, or the source has syntax errors.
 */
export function formatCodeSnippet(source: string, language: string): string | null {
  if (typeof source !== "string" || source.trim() === "") return null;
  const lang = normalizeLanguage(language);
  if (!FORMATTABLE_LANGUAGES.has(lang)) return null;

  try {
    switch (lang) {
      case "json":
        return JSON.stringify(JSON.parse(source), null, 2);
      case "css": {
        const protectedSource = protectCssStrings(source);
        if (protectedSource.source.trim() === "") return null;
        const formatted = formatDelimitedCode(protectedSource.source, "css", "  ");
        return protectedSource.restore(formatted);
      }
      case "html":
        return formatHtmlSnippet(source, "  ");
      case "xml":
      case "svg":
        return formatXmlSnippet(source, "  ");
      case "sql":
        return formatSqlSnippet(source, "  ");
      case "javascript":
      case "js":
        return formatDelimitedCode(source, "javascript", "  ");
      case "jsx":
        return formatJsxSnippet(source, jsxParser, "  ");
      case "typescript":
      case "ts":
        return formatTypeScriptSnippet(source, "  ");
      case "tsx":
        return formatJsxSnippet(source, tsxParser, "  ");
      default:
        return null;
    }
  } catch {
    return null;
  }
}

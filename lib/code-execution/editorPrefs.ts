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

const FORMATTABLE_LANGUAGES = new Set(["html", "css", "javascript", "js", "typescript", "ts", "json"]);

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
 * `javascript`, `typescript`, `json`) so non-JS syntax (C/C++, Rust, Go, Java, Python, etc.)
 * is never mangled.
 */
export function canFormatLanguage(language: string): boolean {
  return FORMATTABLE_LANGUAGES.has(normalizeLanguage(language));
}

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
      case "javascript":
      case "js":
        return formatDelimitedCode(source, "javascript", "  ");
      case "typescript":
      case "ts":
        return formatTypeScriptSnippet(source, "  ");
      default:
        return null;
    }
  } catch {
    return null;
  }
}

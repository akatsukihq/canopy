import { common, createLowlight } from "lowlight";

export type CodeLanguage =
  "auto" | "typescript" | "javascript" | "python" | "go" | "rust" | "html" | "css" | "sql" | "json" | "bash";

export type CodeThemeId = "aurora" | "sunset" | "ocean" | "emerald" | "midnight" | "amber" | "minimal";
export type CodeSurface = "dark" | "light";
export type WindowChrome = "macos" | "minimal" | "none";

export type CustomBackdrop =
  | { readonly kind: "transparent" }
  | { readonly kind: "solid"; readonly color: string }
  | { readonly kind: "gradient"; readonly from: string; readonly to: string; readonly angle: number }
  | { readonly kind: "image"; readonly dataUrl: string };

export type CodeScreenshotSettings = {
  readonly language: CodeLanguage;
  readonly theme: CodeThemeId;
  readonly surface: CodeSurface;
  readonly chrome: WindowChrome;
  readonly title: string;
  readonly padding: number;
  readonly fontSize: number;
  readonly lineNumbers: boolean;
  readonly borderRadius: number;
  readonly canvasWidth?: number | null;
  readonly canvasHeight?: number | null;
  readonly customBackdrop?: CustomBackdrop | null;
};

export const CANVAS_PRESETS = [
  { id: "auto", label: "Auto (fit code)", width: null, height: null },
  { id: "freeform", label: "Freeform", width: null, height: null },
  { id: "16:9", label: "16:9 (1280 × 720)", width: 1280, height: 720 },
  { id: "4:3", label: "4:3 (1200 × 900)", width: 1200, height: 900 },
  { id: "1:1", label: "1:1 Square (1080 × 1080)", width: 1080, height: 1080 },
  { id: "4:5", label: "4:5 Portrait (1080 × 1350)", width: 1080, height: 1350 },
  { id: "og", label: "Social OG (1200 × 630)", width: 1200, height: 630 },
] as const;

export const DEFAULT_CODE_SCREENSHOT_SETTINGS: CodeScreenshotSettings = {
  language: "auto",
  theme: "aurora",
  surface: "dark",
  chrome: "macos",
  title: "App.tsx",
  padding: 64,
  fontSize: 15,
  lineNumbers: true,
  borderRadius: 14,
};

export type CodeThemePreset = {
  readonly id: CodeThemeId;
  readonly label: string;
  readonly stops: readonly string[];
  readonly cssBackground: string;
};

export const CODE_THEMES: readonly CodeThemePreset[] = [
  {
    id: "aurora",
    label: "Aurora",
    stops: ["#4f46e5", "#9333ea", "#ec4899"],
    cssBackground: "linear-gradient(135deg, #4f46e5 0%, #9333ea 52%, #ec4899 100%)",
  },
  {
    id: "sunset",
    label: "Sunset",
    stops: ["#f97316", "#ef4444", "#db2777"],
    cssBackground: "linear-gradient(135deg, #f97316 0%, #ef4444 50%, #db2777 100%)",
  },
  {
    id: "ocean",
    label: "Ocean",
    stops: ["#0f172a", "#0284c7", "#2dd4bf"],
    cssBackground: "linear-gradient(135deg, #0f172a 0%, #0284c7 55%, #2dd4bf 100%)",
  },
  {
    id: "emerald",
    label: "Emerald",
    stops: ["#065f46", "#10b981", "#38bdf8"],
    cssBackground: "linear-gradient(135deg, #065f46 0%, #10b981 55%, #38bdf8 100%)",
  },
  {
    id: "midnight",
    label: "Midnight",
    stops: ["#1e1b4b", "#312e81", "#475569"],
    cssBackground: "linear-gradient(135deg, #1e1b4b 0%, #312e81 52%, #475569 100%)",
  },
  {
    id: "amber",
    label: "Warm Gold",
    stops: ["#fbbf24", "#f97316", "#be123c"],
    cssBackground: "linear-gradient(135deg, #fbbf24 0%, #f97316 50%, #be123c 100%)",
  },
  {
    id: "minimal",
    label: "Minimal Solid",
    stops: ["#e2e8f0"],
    cssBackground: "#e2e8f0",
  },
];

export const CODE_STARTER_SNIPPETS: readonly {
  readonly label: string;
  readonly language: CodeLanguage;
  readonly title: string;
  readonly code: string;
}[] = [
  {
    label: "TypeScript",
    language: "typescript",
    title: "useDebounce.ts",
    code: `import { useEffect, useState } from "react";

export function useDebounce<T>(value: T, delayMs = 200): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}`,
  },
  {
    label: "Python",
    language: "python",
    title: "metrics.py",
    code: `from dataclasses import dataclass

@dataclass(frozen=True)
class LatencySummary:
    p50_ms: float
    p95_ms: float

def summarize(samples: list[float]) -> LatencySummary:
    ordered = sorted(samples)
    mid = len(ordered) // 2
    p95_idx = min(len(ordered) - 1, int(len(ordered) * 0.95))
    return LatencySummary(p50_ms=ordered[mid], p95_ms=ordered[p95_idx])`,
  },
  {
    label: "Rust",
    language: "rust",
    title: "slugify.rs",
    code: `pub fn slugify(input: &str) -> String {
    input
        .trim()
        .to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}`,
  },
];

const LANGUAGE_LABELS: Record<CodeLanguage, string> = {
  auto: "Auto",
  typescript: "TypeScript",
  javascript: "JavaScript",
  python: "Python",
  go: "Go",
  rust: "Rust",
  html: "HTML",
  css: "CSS",
  sql: "SQL",
  json: "JSON",
  bash: "Bash",
};

const GRAMMAR_SUBSET = ["typescript", "javascript", "python", "go", "rust", "xml", "css", "sql", "json", "bash"];

const highlighter = createLowlight(common);

type TokenStyle = {
  readonly color: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
};

type SurfacePalette = {
  readonly cardBg: string;
  readonly headerBg: string;
  readonly border: string;
  readonly divider: string;
  readonly titleText: string;
  readonly badgeBg: string;
  readonly badgeText: string;
  readonly lineNumber: string;
  readonly defaultText: string;
  readonly tokens: Readonly<Record<string, TokenStyle>>;
};

const DARK_PALETTE: SurfacePalette = {
  cardBg: "#0f172a",
  headerBg: "#131c31",
  border: "rgba(255, 255, 255, 0.14)",
  divider: "rgba(148, 163, 184, 0.16)",
  titleText: "#cbd5e1",
  badgeBg: "rgba(148, 163, 184, 0.16)",
  badgeText: "#94a3b8",
  lineNumber: "#475569",
  defaultText: "#e2e8f0",
  tokens: {
    keyword: { color: "#c084fc", bold: true },
    built_in: { color: "#38bdf8" },
    type: { color: "#f472b6" },
    literal: { color: "#fbbf24" },
    number: { color: "#fb923c" },
    string: { color: "#4ade80" },
    regexp: { color: "#34d399" },
    symbol: { color: "#38bdf8" },
    title: { color: "#60a5fa", bold: true },
    "title.function_": { color: "#38bdf8" },
    "title.class_": { color: "#fbbf24", bold: true },
    params: { color: "#e2e8f0" },
    comment: { color: "#64748b", italic: true },
    doctag: { color: "#94a3b8", italic: true },
    meta: { color: "#f472b6" },
    attr: { color: "#fbbf24" },
    attribute: { color: "#38bdf8" },
    property: { color: "#7dd3fc" },
    variable: { color: "#f8fafc" },
    "variable.language_": { color: "#fb7185" },
    tag: { color: "#fb7185" },
    name: { color: "#fb7185" },
    selector: { color: "#c084fc" },
    "selector-tag": { color: "#fb7185" },
    "selector-class": { color: "#fbbf24" },
    "selector-id": { color: "#38bdf8" },
    operator: { color: "#94a3b8" },
    punctuation: { color: "#94a3b8" },
    subst: { color: "#f8fafc" },
  },
};

const LIGHT_PALETTE: SurfacePalette = {
  cardBg: "#ffffff",
  headerBg: "#f8fafc",
  border: "rgba(15, 23, 42, 0.12)",
  divider: "rgba(15, 23, 42, 0.08)",
  titleText: "#334155",
  badgeBg: "rgba(15, 23, 42, 0.06)",
  badgeText: "#475569",
  lineNumber: "#94a3b8",
  defaultText: "#0f172a",
  tokens: {
    keyword: { color: "#7c3aed", bold: true },
    built_in: { color: "#0284c7" },
    type: { color: "#be123c" },
    literal: { color: "#b45309" },
    number: { color: "#c2410c" },
    string: { color: "#15803d" },
    regexp: { color: "#0f766e" },
    symbol: { color: "#0284c7" },
    title: { color: "#1d4ed8", bold: true },
    "title.function_": { color: "#0369a1" },
    "title.class_": { color: "#b45309", bold: true },
    params: { color: "#0f172a" },
    comment: { color: "#64748b", italic: true },
    doctag: { color: "#475569", italic: true },
    meta: { color: "#be123c" },
    attr: { color: "#b45309" },
    attribute: { color: "#0369a1" },
    property: { color: "#0369a1" },
    variable: { color: "#0f172a" },
    "variable.language_": { color: "#be123c" },
    tag: { color: "#be123c" },
    name: { color: "#be123c" },
    selector: { color: "#7c3aed" },
    "selector-tag": { color: "#be123c" },
    "selector-class": { color: "#b45309" },
    "selector-id": { color: "#0369a1" },
    operator: { color: "#475569" },
    punctuation: { color: "#64748b" },
    subst: { color: "#0f172a" },
  },
};

export type StyledSpan = {
  readonly text: string;
  readonly color: string;
  readonly bold: boolean;
  readonly italic: boolean;
};

export type HighlightedCode = {
  readonly lines: readonly (readonly StyledSpan[])[];
  readonly detectedLanguage: string;
};

export function parseCodeScreenshotSettings(raw: Partial<Record<string, unknown>>): CodeScreenshotSettings {
  const language =
    typeof raw.language === "string" && Object.hasOwn(LANGUAGE_LABELS, raw.language)
      ? (raw.language as CodeLanguage)
      : DEFAULT_CODE_SCREENSHOT_SETTINGS.language;

  const theme =
    typeof raw.theme === "string" && CODE_THEMES.some((preset) => preset.id === raw.theme)
      ? (raw.theme as CodeThemeId)
      : DEFAULT_CODE_SCREENSHOT_SETTINGS.theme;

  const surface: CodeSurface = raw.surface === "light" ? "light" : "dark";
  const chrome: WindowChrome =
    raw.chrome === "minimal" || raw.chrome === "none" || raw.chrome === "macos" ? raw.chrome : "macos";

  const title = typeof raw.title === "string" ? raw.title.slice(0, 80) : DEFAULT_CODE_SCREENSHOT_SETTINGS.title;

  const rawPadding = Number(raw.padding);
  const padding = Number.isFinite(rawPadding)
    ? Math.max(0, Math.min(128, Math.round(rawPadding)))
    : DEFAULT_CODE_SCREENSHOT_SETTINGS.padding;

  const rawFont = Number(raw.fontSize);
  const fontSize = Number.isFinite(rawFont)
    ? Math.max(13, Math.min(18, Math.round(rawFont)))
    : DEFAULT_CODE_SCREENSHOT_SETTINGS.fontSize;

  const rawRadius = Number(raw.borderRadius);
  const borderRadius = Number.isFinite(rawRadius)
    ? Math.max(0, Math.min(28, Math.round(rawRadius)))
    : DEFAULT_CODE_SCREENSHOT_SETTINGS.borderRadius;

  return {
    language,
    theme,
    surface,
    chrome,
    title,
    padding,
    fontSize,
    lineNumbers: typeof raw.lineNumbers === "boolean" ? raw.lineNumbers : DEFAULT_CODE_SCREENSHOT_SETTINGS.lineNumbers,
    borderRadius,
  };
}

function resolveStyleForClasses(classes: readonly string[], palette: SurfacePalette): TokenStyle {
  for (let i = classes.length - 1; i >= 0; i -= 1) {
    const raw = classes[i];
    if (!raw.startsWith("hljs-")) continue;
    const key = raw.slice(5);
    if (palette.tokens[key]) return palette.tokens[key];
    const base = key.split(".")[0];
    if (palette.tokens[base]) return palette.tokens[base];
  }
  return { color: palette.defaultText };
}

type HighlightRoot = ReturnType<typeof highlighter.highlight>;
type HighlightNode = HighlightRoot["children"][number];

function collectSpans(
  nodes: readonly HighlightNode[],
  inheritedClasses: readonly string[],
  palette: SurfacePalette,
  lines: StyledSpan[][],
) {
  for (const node of nodes) {
    if (node.type === "text") {
      const normalized = node.value.replace(/\r\n?/g, "\n").replace(/\t/g, "  ");
      const parts = normalized.split("\n");
      const style = resolveStyleForClasses(inheritedClasses, palette);
      for (let i = 0; i < parts.length; i += 1) {
        if (i > 0) lines.push([]);
        const segment = parts[i];
        if (segment.length > 0) {
          lines[lines.length - 1].push({
            text: segment,
            color: style.color,
            bold: Boolean(style.bold),
            italic: Boolean(style.italic),
          });
        }
      }
    } else if (node.type === "element") {
      const classProp: unknown = node.properties?.className;
      const ownClasses = Array.isArray(classProp)
        ? classProp.map(String)
        : typeof classProp === "string"
          ? classProp.split(/\s+/)
          : [];
      collectSpans(node.children as readonly HighlightNode[], [...inheritedClasses, ...ownClasses], palette, lines);
    }
  }
}

export function tokenizeCode(code: string, language: CodeLanguage, surface: CodeSurface): HighlightedCode {
  const palette = surface === "light" ? LIGHT_PALETTE : DARK_PALETTE;
  const cleaned = code.replace(/\r\n?/g, "\n");
  let tree: HighlightRoot;
  let detected = language === "auto" ? "text" : language;

  try {
    if (language === "auto") {
      tree = highlighter.highlightAuto(cleaned, { subset: GRAMMAR_SUBSET });
      const autoLang = tree.data?.language;
      detected = autoLang === "xml" ? "html" : (autoLang ?? "text");
    } else {
      const grammar = language === "html" ? "xml" : language;
      tree = highlighter.highlight(grammar, cleaned);
      detected = language;
    }
  } catch {
    const fallbackLines = cleaned
      .split("\n")
      .map((line) =>
        line ? [{ text: line.replace(/\t/g, "  "), color: palette.defaultText, bold: false, italic: false }] : [],
      );
    return { lines: fallbackLines, detectedLanguage: "text" };
  }

  const lines: StyledSpan[][] = [[]];
  collectSpans(tree.children, [], palette, lines);
  return { lines, detectedLanguage: detected };
}

type WrappedCodeLine = {
  readonly lineNumber: number | null;
  readonly spans: readonly StyledSpan[];
};

type CardLayout = {
  readonly width: number;
  readonly height: number;
  readonly cardX: number;
  readonly cardY: number;
  readonly cardWidth: number;
  readonly cardHeight: number;
  readonly headerHeight: number;
  readonly lineHeight: number;
  readonly charWidth: number;
  readonly gutterWidth: number;
  readonly codeStartX: number;
  readonly codeStartY: number;
  readonly digits: number;
  readonly palette: SurfacePalette;
  readonly theme: CodeThemePreset;
  readonly wrappedLines: readonly WrappedCodeLine[];
};

const MONO_FONT_FAMILY =
  "'JetBrains Mono', 'SF Mono', Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace";
const UI_FONT_FAMILY = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function wrapHighlightedLines(lines: readonly (readonly StyledSpan[])[], maxCols: number): readonly WrappedCodeLine[] {
  if (maxCols <= 0) {
    return lines.map((spans, idx) => ({ lineNumber: idx + 1, spans }));
  }
  const result: WrappedCodeLine[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const spans = lines[i];
    const totalLen = spans.reduce((sum, span) => sum + span.text.length, 0);
    if (totalLen <= maxCols) {
      result.push({ lineNumber: i + 1, spans });
      continue;
    }
    let current: StyledSpan[] = [];
    let col = 0;
    let first = true;
    for (const span of spans) {
      let remaining = span.text;
      while (remaining.length > 0) {
        const space = maxCols - col;
        if (space <= 0) {
          result.push({ lineNumber: first ? i + 1 : null, spans: current });
          current = [];
          col = 0;
          first = false;
          continue;
        }
        const chunk = remaining.slice(0, space);
        current.push({ ...span, text: chunk });
        col += chunk.length;
        remaining = remaining.slice(chunk.length);
        if (col >= maxCols && remaining.length > 0) {
          result.push({ lineNumber: first ? i + 1 : null, spans: current });
          current = [];
          col = 0;
          first = false;
        }
      }
    }
    result.push({ lineNumber: first ? i + 1 : null, spans: current });
  }
  return result;
}

function clampDim(value: number | null | undefined, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(Math.max(min, Math.min(max, value)));
}

function computeCardLayout(lines: readonly (readonly StyledSpan[])[], settings: CodeScreenshotSettings): CardLayout {
  const palette = settings.surface === "light" ? LIGHT_PALETTE : DARK_PALETTE;
  const theme = CODE_THEMES.find((preset) => preset.id === settings.theme) ?? CODE_THEMES[0];
  const charWidth = settings.fontSize * 0.605;
  const lineHeight = Math.round(settings.fontSize * 1.65);
  const digits = Math.max(2, String(lines.length).length);
  const gutterWidth = settings.lineNumbers ? Math.ceil(digits * charWidth + 26) : 0;
  const headerHeight = settings.chrome === "none" ? 0 : 44;
  const cardPadX = 24;
  const cardPadTop = settings.chrome === "none" ? 22 : 16;
  const cardPadBottom = 22;

  const maxChars = lines.reduce((longest, line) => {
    const len = line.reduce((sum, span) => sum + span.text.length, 0);
    return Math.max(longest, len);
  }, 24);

  const customWidth = clampDim(settings.canvasWidth, 360, 2400);
  const customHeight = clampDim(settings.canvasHeight, 220, 2400);

  const titleMinWidth = settings.title.trim() ? settings.title.trim().length * 8 + 160 : 0;
  const rawCardWidth = Math.ceil(gutterWidth + maxChars * charWidth + cardPadX * 2 + 12);
  const autoCardWidth = Math.max(420, titleMinWidth, Math.min(1280, rawCardWidth));

  const cardWidth = customWidth ? Math.max(260, customWidth - settings.padding * 2) : autoCardWidth;
  const width = customWidth ?? cardWidth + settings.padding * 2;
  const cardX = Math.round((width - cardWidth) / 2);

  const maxCols = customWidth ? Math.max(16, Math.floor((cardWidth - gutterWidth - cardPadX * 2 - 4) / charWidth)) : 0;
  const wrappedLines = wrapHighlightedLines(lines, maxCols);

  const cardHeight = headerHeight + cardPadTop + Math.max(1, wrappedLines.length) * lineHeight + cardPadBottom;
  const minHeight = cardHeight + settings.padding * 2;
  const height = customHeight ? Math.max(minHeight, customHeight) : minHeight;
  const cardY = Math.round((height - cardHeight) / 2);

  return {
    width,
    height,
    cardX,
    cardY,
    cardWidth,
    cardHeight,
    headerHeight,
    lineHeight,
    charWidth,
    gutterWidth,
    codeStartX: cardX + cardPadX + gutterWidth,
    codeStartY: cardY + headerHeight + cardPadTop,
    digits,
    palette,
    theme,
    wrappedLines,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function displayLanguageTag(detectedLanguage: string): string {
  if (Object.hasOwn(LANGUAGE_LABELS, detectedLanguage)) {
    return LANGUAGE_LABELS[detectedLanguage as CodeLanguage];
  }
  return detectedLanguage.toUpperCase();
}

export type RenderedCodeCard = {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly lineCount: number;
  readonly detectedLanguage: string;
};

function gradientCoordsFromAngle(angleDeg: number): { x1: number; y1: number; x2: number; y2: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const dx = Math.cos(rad) * 0.5;
  const dy = Math.sin(rad) * 0.5;
  return {
    x1: 0.5 - dx,
    y1: 0.5 - dy,
    x2: 0.5 + dx,
    y2: 0.5 + dy,
  };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode custom backdrop image."));
    img.src = src;
  });
}

/** Renders a pure-vector SVG code card with zero foreignObject dependencies. */
export function renderCodeCardSvg(code: string, settings: CodeScreenshotSettings): RenderedCodeCard {
  const highlighted = tokenizeCode(code, settings.language, settings.surface);
  const layout = computeCardLayout(highlighted.lines, settings);
  const { palette, theme } = layout;
  const radius = settings.borderRadius;
  const titleText = settings.title.trim();
  const langLabel = displayLanguageTag(highlighted.detectedLanguage);
  const backdrop = settings.customBackdrop ?? null;
  const tightCard =
    layout.cardX === 0 &&
    layout.cardY === 0 &&
    layout.cardWidth === layout.width &&
    layout.cardHeight === layout.height;

  let gradientDefs = "";
  let backdropMarkup = "";

  if (!tightCard) {
    if (backdrop?.kind === "transparent") {
      backdropMarkup = "";
    } else if (backdrop?.kind === "solid") {
      backdropMarkup = `\n  <rect width="${layout.width}" height="${layout.height}" fill="${escapeXml(backdrop.color)}" />`;
    } else if (backdrop?.kind === "gradient") {
      const coords = gradientCoordsFromAngle(backdrop.angle);
      gradientDefs = `<linearGradient id="card-bg-grad" x1="${(coords.x1 * 100).toFixed(1)}%" y1="${(coords.y1 * 100).toFixed(1)}%" x2="${(coords.x2 * 100).toFixed(1)}%" y2="${(coords.y2 * 100).toFixed(1)}%">
      <stop offset="0%" stop-color="${escapeXml(backdrop.from)}" />
      <stop offset="100%" stop-color="${escapeXml(backdrop.to)}" />
    </linearGradient>`;
      backdropMarkup = `\n  <rect width="${layout.width}" height="${layout.height}" fill="url(#card-bg-grad)" />`;
    } else if (backdrop?.kind === "image" && backdrop.dataUrl) {
      backdropMarkup = `\n  <image href="${escapeXml(backdrop.dataUrl)}" width="${layout.width}" height="${layout.height}" preserveAspectRatio="xMidYMid slice" />`;
    } else {
      gradientDefs =
        theme.stops.length > 1
          ? `<linearGradient id="card-bg-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      ${theme.stops
        .map((stop, idx) => {
          const offset = Math.round((idx / (theme.stops.length - 1)) * 100);
          return `<stop offset="${offset}%" stop-color="${stop}" />`;
        })
        .join("\n      ")}
    </linearGradient>`
          : "";
      const bgFill = theme.stops.length > 1 ? "url(#card-bg-grad)" : theme.stops[0];
      backdropMarkup = `\n  <rect width="${layout.width}" height="${layout.height}" fill="${bgFill}" />`;
    }
  }

  let chromeMarkup = "";
  if (settings.chrome === "macos") {
    const dotY = layout.cardY + 22;
    const dotStart = layout.cardX + 20;
    chromeMarkup = `
  <rect x="${layout.cardX}" y="${layout.cardY}" width="${layout.cardWidth}" height="${layout.headerHeight}" fill="${palette.headerBg}" clip-path="url(#card-clip)" />
  <line x1="${layout.cardX}" y1="${layout.cardY + layout.headerHeight}" x2="${layout.cardX + layout.cardWidth}" y2="${layout.cardY + layout.headerHeight}" stroke="${palette.divider}" stroke-width="1" />
  <circle cx="${dotStart}" cy="${dotY}" r="6" fill="#ff5f56" />
  <circle cx="${dotStart + 20}" cy="${dotY}" r="6" fill="#ffbd2e" />
  <circle cx="${dotStart + 40}" cy="${dotY}" r="6" fill="#27c93f" />${
    titleText
      ? `\n  <text x="${layout.cardX + layout.cardWidth / 2}" y="${dotY + 4}" text-anchor="middle" fill="${palette.titleText}" font-family="${escapeXml(UI_FONT_FAMILY)}" font-size="13" font-weight="500">${escapeXml(titleText)}</text>`
      : ""
  }`;
  } else if (settings.chrome === "minimal") {
    const barY = layout.cardY + 22;
    const badgeW = Math.max(46, langLabel.length * 7.2 + 16);
    const badgeX = layout.cardX + layout.cardWidth - badgeW - 16;
    chromeMarkup = `
  <rect x="${layout.cardX}" y="${layout.cardY}" width="${layout.cardWidth}" height="${layout.headerHeight}" fill="${palette.headerBg}" clip-path="url(#card-clip)" />
  <line x1="${layout.cardX}" y1="${layout.cardY + layout.headerHeight}" x2="${layout.cardX + layout.cardWidth}" y2="${layout.cardY + layout.headerHeight}" stroke="${palette.divider}" stroke-width="1" />${
    titleText
      ? `\n  <text x="${layout.cardX + 20}" y="${barY + 4}" fill="${palette.titleText}" font-family="${escapeXml(UI_FONT_FAMILY)}" font-size="13" font-weight="600">${escapeXml(titleText)}</text>`
      : ""
  }
  <rect x="${badgeX}" y="${layout.cardY + 11}" width="${badgeW}" height="22" rx="6" fill="${palette.badgeBg}" />
  <text x="${badgeX + badgeW / 2}" y="${barY + 4}" text-anchor="middle" fill="${palette.badgeText}" font-family="${escapeXml(UI_FONT_FAMILY)}" font-size="11" font-weight="600">${escapeXml(langLabel)}</text>`;
  }

  const lineElements = layout.wrappedLines
    .map(({ lineNumber, spans }, index) => {
      const baselineY = layout.codeStartY + index * layout.lineHeight + Math.round(settings.fontSize * 1.05);
      const lineNumMarkup =
        settings.lineNumbers && lineNumber !== null
          ? `<text x="${layout.codeStartX - 18}" y="${baselineY}" text-anchor="end" fill="${palette.lineNumber}" font-family="${escapeXml(MONO_FONT_FAMILY)}" font-size="${settings.fontSize}">${lineNumber}</text>`
          : "";

      const tspans = spans
        .map((span) => {
          const weight = span.bold ? ' font-weight="600"' : "";
          const style = span.italic ? ' font-style="italic"' : "";
          return `<tspan fill="${span.color}"${weight}${style}>${escapeXml(span.text)}</tspan>`;
        })
        .join("");

      const codeMarkup = tspans
        ? `<text x="${layout.codeStartX}" y="${baselineY}" xml:space="preserve" font-family="${escapeXml(MONO_FONT_FAMILY)}" font-size="${settings.fontSize}">${tspans}</text>`
        : "";

      return `${lineNumMarkup}${codeMarkup}`;
    })
    .filter(Boolean)
    .join("\n    ");

  const cardFilterAttr = tightCard ? "" : ' filter="url(#card-shadow)"';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">
  <defs>
    ${gradientDefs}
    <filter id="card-shadow" x="-15%" y="-15%" width="130%" height="140%">
      <feDropShadow dx="0" dy="18" stdDeviation="18" flood-color="#020617" flood-opacity="${settings.surface === "dark" ? "0.42" : "0.18"}" />
    </filter>
    <clipPath id="card-clip">
      <rect x="${layout.cardX}" y="${layout.cardY}" width="${layout.cardWidth}" height="${layout.cardHeight}" rx="${radius}" ry="${radius}" />
    </clipPath>
  </defs>${backdropMarkup}
  <rect x="${layout.cardX}" y="${layout.cardY}" width="${layout.cardWidth}" height="${layout.cardHeight}" rx="${radius}" ry="${radius}" fill="${palette.cardBg}"${cardFilterAttr} />${chromeMarkup}
  <g clip-path="url(#card-clip)">
    ${lineElements}
  </g>
  <rect x="${layout.cardX + 0.5}" y="${layout.cardY + 0.5}" width="${layout.cardWidth - 1}" height="${layout.cardHeight - 1}" rx="${Math.max(0, radius - 0.5)}" ry="${Math.max(0, radius - 0.5)}" fill="none" stroke="${palette.border}" stroke-width="1" />
</svg>`;

  return {
    svg,
    width: layout.width,
    height: layout.height,
    lineCount: highlighted.lines.length,
    detectedLanguage: highlighted.detectedLanguage,
  };
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/** Draws the code card directly onto an HTML5 Canvas at 2x or 3x DPI for 100% reliable PNG export. */
export async function renderCodeCardPng(
  code: string,
  settings: CodeScreenshotSettings,
  scale: 2 | 3 = 2,
): Promise<Blob> {
  if (typeof document === "undefined") {
    throw new Error("PNG export requires a browser environment.");
  }

  const highlighted = tokenizeCode(code, settings.language, settings.surface);
  const layout = computeCardLayout(highlighted.lines, settings);
  const { palette, theme } = layout;

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(layout.width * scale);
  canvas.height = Math.round(layout.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas rendering is unavailable in this browser.");
  }

  ctx.scale(scale, scale);
  ctx.textBaseline = "alphabetic";

  const backdrop = settings.customBackdrop ?? null;
  const tightCard =
    layout.cardX === 0 &&
    layout.cardY === 0 &&
    layout.cardWidth === layout.width &&
    layout.cardHeight === layout.height;

  // 1. Background gradient, solid, transparent, or uploaded cover image
  if (!tightCard) {
    if (backdrop?.kind === "transparent") {
      // Leave canvas transparent
    } else if (backdrop?.kind === "solid") {
      ctx.fillStyle = backdrop.color;
      ctx.fillRect(0, 0, layout.width, layout.height);
    } else if (backdrop?.kind === "gradient") {
      const coords = gradientCoordsFromAngle(backdrop.angle);
      const grad = ctx.createLinearGradient(
        coords.x1 * layout.width,
        coords.y1 * layout.height,
        coords.x2 * layout.width,
        coords.y2 * layout.height,
      );
      grad.addColorStop(0, backdrop.from);
      grad.addColorStop(1, backdrop.to);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, layout.width, layout.height);
    } else if (backdrop?.kind === "image" && backdrop.dataUrl) {
      const img = await loadImageElement(backdrop.dataUrl);
      const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
      const canvasRatio = layout.width / Math.max(1, layout.height);
      let drawW = layout.width;
      let drawH = layout.height;
      let drawX = 0;
      let drawY = 0;
      if (imgRatio > canvasRatio) {
        drawW = layout.height * imgRatio;
        drawX = (layout.width - drawW) / 2;
      } else {
        drawH = layout.width / imgRatio;
        drawY = (layout.height - drawH) / 2;
      }
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
    } else if (theme.stops.length > 1) {
      const grad = ctx.createLinearGradient(0, 0, layout.width, layout.height);
      theme.stops.forEach((stop, idx) => {
        grad.addColorStop(idx / (theme.stops.length - 1), stop);
      });
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, layout.width, layout.height);
    } else {
      ctx.fillStyle = theme.stops[0];
      ctx.fillRect(0, 0, layout.width, layout.height);
    }
  }

  // 2. Editor card with soft drop shadow (omitted when padding is 0 / tight card)
  ctx.save();
  if (!tightCard) {
    ctx.shadowColor = settings.surface === "dark" ? "rgba(2, 6, 23, 0.45)" : "rgba(2, 6, 23, 0.2)";
    ctx.shadowBlur = 36;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 18;
  }
  roundedRectPath(ctx, layout.cardX, layout.cardY, layout.cardWidth, layout.cardHeight, settings.borderRadius);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.restore();

  // 3. Clipped card interior
  ctx.save();
  roundedRectPath(ctx, layout.cardX, layout.cardY, layout.cardWidth, layout.cardHeight, settings.borderRadius);
  ctx.clip();

  const titleText = settings.title.trim();
  const langLabel = displayLanguageTag(highlighted.detectedLanguage);

  if (settings.chrome === "macos") {
    ctx.fillStyle = palette.headerBg;
    ctx.fillRect(layout.cardX, layout.cardY, layout.cardWidth, layout.headerHeight);
    ctx.strokeStyle = palette.divider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(layout.cardX, layout.cardY + layout.headerHeight + 0.5);
    ctx.lineTo(layout.cardX + layout.cardWidth, layout.cardY + layout.headerHeight + 0.5);
    ctx.stroke();

    const dotY = layout.cardY + 22;
    const dotColors = ["#ff5f56", "#ffbd2e", "#27c93f"];
    dotColors.forEach((color, idx) => {
      ctx.beginPath();
      ctx.arc(layout.cardX + 20 + idx * 20, dotY, 6, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    });

    if (titleText) {
      ctx.fillStyle = palette.titleText;
      ctx.font = `500 13px ${UI_FONT_FAMILY}`;
      ctx.textAlign = "center";
      ctx.fillText(titleText, layout.cardX + layout.cardWidth / 2, dotY + 4);
      ctx.textAlign = "left";
    }
  } else if (settings.chrome === "minimal") {
    ctx.fillStyle = palette.headerBg;
    ctx.fillRect(layout.cardX, layout.cardY, layout.cardWidth, layout.headerHeight);
    ctx.strokeStyle = palette.divider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(layout.cardX, layout.cardY + layout.headerHeight + 0.5);
    ctx.lineTo(layout.cardX + layout.cardWidth, layout.cardY + layout.headerHeight + 0.5);
    ctx.stroke();

    const barY = layout.cardY + 22;
    if (titleText) {
      ctx.fillStyle = palette.titleText;
      ctx.font = `600 13px ${UI_FONT_FAMILY}`;
      ctx.textAlign = "left";
      ctx.fillText(titleText, layout.cardX + 20, barY + 4);
    }

    ctx.font = `600 11px ${UI_FONT_FAMILY}`;
    const badgeW = Math.max(46, Math.ceil(ctx.measureText(langLabel).width) + 18);
    const badgeX = layout.cardX + layout.cardWidth - badgeW - 16;
    roundedRectPath(ctx, badgeX, layout.cardY + 11, badgeW, 22, 6);
    ctx.fillStyle = palette.badgeBg;
    ctx.fill();
    ctx.fillStyle = palette.badgeText;
    ctx.textAlign = "center";
    ctx.fillText(langLabel, badgeX + badgeW / 2, barY + 4);
    ctx.textAlign = "left";
  }

  // 4. Line numbers & syntax-highlighted code lines
  layout.wrappedLines.forEach(({ lineNumber, spans }, index) => {
    const baselineY = layout.codeStartY + index * layout.lineHeight + Math.round(settings.fontSize * 1.05);

    if (settings.lineNumbers && lineNumber !== null) {
      ctx.font = `400 ${settings.fontSize}px ${MONO_FONT_FAMILY}`;
      ctx.fillStyle = palette.lineNumber;
      ctx.textAlign = "right";
      ctx.fillText(String(lineNumber), layout.codeStartX - 18, baselineY);
      ctx.textAlign = "left";
    }

    let cursorX = layout.codeStartX;
    for (const span of spans) {
      const stylePrefix = `${span.italic ? "italic " : ""}${span.bold ? "600" : "400"}`;
      ctx.font = `${stylePrefix} ${settings.fontSize}px ${MONO_FONT_FAMILY}`;
      ctx.fillStyle = span.color;
      ctx.fillText(span.text, cursorX, baselineY);
      cursorX += ctx.measureText(span.text).width;
    }
  });

  ctx.restore();

  // 5. Crisp 1px card border
  roundedRectPath(
    ctx,
    layout.cardX + 0.5,
    layout.cardY + 0.5,
    layout.cardWidth - 1,
    layout.cardHeight - 1,
    Math.max(0, settings.borderRadius - 0.5),
  );
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode the PNG image."))), "image/png");
  });
}

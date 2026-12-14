import { optimize, type PluginConfig } from "svgo/browser";

import { ToolError } from "../../lib/tool-framework/run.ts";

export type SvgOutputMode = "svg" | "jsx" | "tsx" | "data-uri";

export type SvgOptimizerSettings = {
  readonly multipass: boolean;
  readonly removeDimensions: boolean;
  readonly pretty: boolean;
  readonly floatPrecision: number;
  readonly outputMode: SvgOutputMode;
};

export const DEFAULT_SVG_SETTINGS: SvgOptimizerSettings = {
  multipass: true,
  removeDimensions: false,
  pretty: true,
  floatPrecision: 2,
  outputMode: "svg",
};

export type SvgOptimizationResult = {
  readonly optimizedSvg: string;
  readonly formattedOutput: string;
  readonly outputLanguage: "xml" | "javascript" | "typescript" | "css";
  readonly downloadName: string;
  readonly originalBytes: number;
  readonly optimizedBytes: number;
  readonly savedBytes: number;
  readonly savedPercent: number;
  readonly viewBox: string | null;
  readonly dimensions: { readonly width: number; readonly height: number };
};

export const SVG_STARTER_EXAMPLES: readonly { readonly label: string; readonly markup: string }[] = [
  {
    label: "Geometric Badge",
    markup: `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generator: Vector Studio 4.2 — Exported for web -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="240" height="240" viewBox="0 0 240.000 240.000" version="1.1">
  <title>Geometric Badge</title>
  <desc>Sample vector badge with redundant metadata and long decimals</desc>
  <defs>
    <linearGradient id="badge-bg" x1="0.000%" y1="0.000%" x2="100.000%" y2="100.000%">
      <stop offset="0%" style="stop-color:#0066ff;stop-opacity:1.000" />
      <stop offset="100%" style="stop-color:#4f46e5;stop-opacity:1.000" />
    </linearGradient>
    <linearGradient id="unused-gradient" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#ff0000" />
      <stop offset="100%" stop-color="#00ff00" />
    </linearGradient>
  </defs>
  <g id="Layer_1" opacity="1.000">
    <rect x="16.0000" y="16.0000" width="208.0000" height="208.0000" rx="44.0000" ry="44.0000" fill="url(#badge-bg)" />
    <g id="Unused_Empty_Group"></g>
    <circle cx="120.0000" cy="120.0000" r="64.0000" fill="none" stroke="#ffffff" stroke-width="10.0000" stroke-opacity="0.2800" />
    <path d="M 86.2500 124.5000 L 109.7500 148.0000 L 156.5000 94.2500" fill="none" stroke="#ffffff" stroke-width="16.0000" stroke-linecap="round" stroke-linejoin="round" />
  </g>
</svg>`,
  },
  {
    label: "Sparkline Card",
    markup: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160">
  <!-- Background card -->
  <defs>
    <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0ea5e9" stop-opacity="0.35" />
      <stop offset="100%" stop-color="#0ea5e9" stop-opacity="0.00" />
    </linearGradient>
  </defs>
  <rect x="0.000" y="0.000" width="320.000" height="160.000" rx="20.000" fill="#0f172a" />
  <g stroke="#334155" stroke-width="1.000" stroke-dasharray="4 4">
    <line x1="24.000" y1="40.000" x2="296.000" y2="40.000" />
    <line x1="24.000" y1="80.000" x2="296.000" y2="80.000" />
    <line x1="24.000" y1="120.000" x2="296.000" y2="120.000" />
  </g>
  <path d="M 24.000 118.000 L 78.400 96.500 L 132.800 108.250 L 187.200 62.750 L 241.600 74.125 L 296.000 34.500 L 296.000 136.000 L 24.000 136.000 Z" fill="url(#areaFill)" />
  <path d="M 24.000 118.000 L 78.400 96.500 L 132.800 108.250 L 187.200 62.750 L 241.600 74.125 L 296.000 34.500" fill="none" stroke="#38bdf8" stroke-width="3.500" stroke-linecap="round" stroke-linejoin="round" />
  <circle cx="296.000" cy="34.500" r="5.500" fill="#38bdf8" stroke="#0f172a" stroke-width="2.500" />
</svg>`,
  },
  {
    label: "Compass Icon",
    markup: `<?xml version="1.0" encoding="utf-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <circle cx="64.0000" cy="64.0000" r="54.0000" fill="#f8fafc" stroke="#0f172a" stroke-width="6.0000" />
  <polygon points="64.000,26.000 78.000,64.000 64.000,56.000 50.000,64.000" fill="#ef4444" />
  <polygon points="64.000,102.000 50.000,64.000 64.000,72.000 78.000,64.000" fill="#0f172a" />
  <circle cx="64.0000" cy="64.0000" r="6.0000" fill="#ffffff" stroke="#0f172a" stroke-width="3.0000" />
</svg>`,
  },
];

const SPECIAL_JSX_ATTRS: Readonly<Record<string, string>> = {
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  readonly: "readOnly",
  maxlength: "maxLength",
  colspan: "colSpan",
  rowspan: "rowSpan",
  "xmlns:xlink": "xmlnsXlink",
  "xlink:href": "xlinkHref",
  "xlink:title": "xlinkTitle",
  "xlink:type": "xlinkType",
  "xlink:role": "xlinkRole",
  "xlink:arcrole": "xlinkArcrole",
  "xlink:show": "xlinkShow",
  "xlink:actuate": "xlinkActuate",
  "xml:space": "xmlSpace",
  "xml:lang": "xmlLang",
  "xml:base": "xmlBase",
};

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 1 : 2).replace(/\.?0+$/, "")} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2).replace(/\.?0+$/, "")} MB`;
}

function cssPropToCamel(prop: string): string {
  const trimmed = prop.trim();
  if (trimmed.startsWith("--")) return trimmed;
  return trimmed.toLowerCase().replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

function convertStyleStringToJsxObject(styleValue: string): string {
  const entries: string[] = [];
  for (const part of styleValue.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const rawKey = part.slice(0, colon).trim();
    const rawVal = part.slice(colon + 1).trim();
    if (!rawKey || !rawVal) continue;
    const camelKey = cssPropToCamel(rawKey);
    const keyLiteral = /^[A-Za-z_$][\w$]*$/.test(camelKey) ? camelKey : JSON.stringify(camelKey);
    const numericVal = /^-?\d+(?:\.\d+)?$/.test(rawVal) ? Number(rawVal) : null;
    const valueLiteral = numericVal !== null ? String(numericVal) : JSON.stringify(rawVal);
    entries.push(`${keyLiteral}: ${valueLiteral}`);
  }
  return `{{ ${entries.join(", ")} }}`;
}

function convertSvgAttributeName(name: string): string {
  const lower = name.toLowerCase();
  if (Object.hasOwn(SPECIAL_JSX_ATTRS, lower)) return SPECIAL_JSX_ATTRS[lower];
  if (lower.startsWith("data-") || lower.startsWith("aria-")) return name;
  if (name.includes(":") || name.includes("-")) {
    return name.replace(/[:-]([a-zA-Z0-9])/g, (_, char: string) => char.toUpperCase());
  }
  return name;
}

function transformTagAttributes(tagName: string, rawAttrs: string, isRootSvg: boolean): string {
  const attrPattern = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const transformed: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(rawAttrs)) !== null) {
    const attrName = match[1];
    const attrValue = match[2] ?? match[3] ?? "";
    if (attrName.toLowerCase() === "style") {
      transformed.push(`style=${convertStyleStringToJsxObject(attrValue)}`);
      continue;
    }
    const jsxName = convertSvgAttributeName(attrName);
    const escaped = attrValue.replace(/\\/g, "\\\\").replace(/"/g, "&quot;");
    transformed.push(`${jsxName}="${escaped}"`);
  }
  if (isRootSvg) {
    transformed.push("{...props}");
  }
  return transformed.length > 0 ? `${tagName} ${transformed.join(" ")}` : tagName;
}

/** Converts clean SVG markup into a ready-to-paste React JSX or TSX component. */
export function svgToReactComponent(svg: string, typescript: boolean): string {
  let markup = svg
    .replace(/<\?xml[\s\S]*?\?>\s*/gi, "")
    .replace(/<!DOCTYPE[\s\S]*?>\s*/gi, "")
    .replace(/<!--([\s\S]*?)-->/g, (_, comment: string) => `{/* ${comment.trim()} */}`)
    .trim();

  let seenRootSvg = false;
  markup = markup.replace(
    /<([A-Za-z][\w:-]*)(\s[^<>]*?)?(\/?)>/g,
    (full, tagName: string, attrs = "", selfClose = "") => {
      const isRootSvg = !seenRootSvg && tagName.toLowerCase() === "svg";
      if (isRootSvg) seenRootSvg = true;
      if (!attrs.trim() && !isRootSvg) return full;
      const rebuilt = transformTagAttributes(tagName, attrs, isRootSvg);
      return `<${rebuilt}${selfClose ? " /" : ""}>`;
    },
  );

  const indented = markup
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `    ${line}` : ""))
    .join("\n");

  if (typescript) {
    return [
      'import type { SVGProps } from "react";',
      "",
      "export function SvgIcon(props: SVGProps<SVGSVGElement>) {",
      "  return (",
      indented,
      "  );",
      "}",
      "",
    ].join("\n");
  }

  return ["export function SvgIcon(props) {", "  return (", indented, "  );", "}", ""].join("\n");
}

/** Produces a compact, CSS-ready SVG Data URI. */
export function svgToCssDataUri(svg: string): string {
  const compact = svg
    .replace(/<\?xml[\s\S]*?\?>/gi, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/>\s+</g, "><")
    .replace(/\s{2,}/g, " ")
    .replace(/"/g, "'")
    .trim();

  const encoded = compact.replace(/[%#{}<>]/g, (char) => encodeURIComponent(char));
  return `url("data:image/svg+xml,${encoded}")`;
}

/** Parses intrinsic width/height from viewBox or width/height attributes. */
export function extractSvgMetrics(svg: string): {
  readonly viewBox: string | null;
  readonly width: number;
  readonly height: number;
} {
  const openTag = /<svg\b([^>]*)>/i.exec(svg)?.[1] ?? "";
  const viewBoxMatch = /\bviewBox\s*=\s*["']([^"']+)["']/i.exec(openTag);
  const widthMatch = /\bwidth\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i.exec(openTag);
  const heightMatch = /\bheight\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i.exec(openTag);

  const viewBox = viewBoxMatch?.[1]?.trim() ?? null;
  const vbParts = viewBox
    ? viewBox
        .split(/[\s,]+/)
        .map(Number)
        .filter(Number.isFinite)
    : [];

  const attrWidth = widthMatch ? Number(widthMatch[1]) : NaN;
  const attrHeight = heightMatch ? Number(heightMatch[1]) : NaN;

  const width =
    Number.isFinite(attrWidth) && attrWidth > 0 ? attrWidth : vbParts.length === 4 && vbParts[2] > 0 ? vbParts[2] : 256;
  const height =
    Number.isFinite(attrHeight) && attrHeight > 0
      ? attrHeight
      : vbParts.length === 4 && vbParts[3] > 0
        ? vbParts[3]
        : 256;

  return { viewBox, width: Math.round(width), height: Math.round(height) };
}

/** Strips active scripts and inline event handlers before rendering SVG in an image preview. */
export function sanitizeSvgForPreview(svg: string): string {
  return svg
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:href|xlink:href)\s*=\s*["']\s*javascript:[^"']*["']/gi, "");
}

export function svgToPreviewDataUrl(svg: string): string {
  const safe = sanitizeSvgForPreview(svg);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safe)}`;
}

export function parseSvgSettings(raw: Partial<Record<string, unknown>>): SvgOptimizerSettings {
  const outputMode = raw.outputMode;
  const validMode: SvgOutputMode =
    outputMode === "svg" || outputMode === "jsx" || outputMode === "tsx" || outputMode === "data-uri"
      ? outputMode
      : DEFAULT_SVG_SETTINGS.outputMode;

  const rawPrecision = Number(raw.floatPrecision);
  const floatPrecision = Number.isFinite(rawPrecision)
    ? Math.max(0, Math.min(5, Math.round(rawPrecision)))
    : DEFAULT_SVG_SETTINGS.floatPrecision;

  return {
    multipass: typeof raw.multipass === "boolean" ? raw.multipass : DEFAULT_SVG_SETTINGS.multipass,
    removeDimensions:
      typeof raw.removeDimensions === "boolean" ? raw.removeDimensions : DEFAULT_SVG_SETTINGS.removeDimensions,
    pretty: typeof raw.pretty === "boolean" ? raw.pretty : DEFAULT_SVG_SETTINGS.pretty,
    floatPrecision,
    outputMode: validMode,
  };
}

export function optimizeSvgMarkup(source: string, settings: SvgOptimizerSettings): SvgOptimizationResult {
  const trimmed = source.trim();
  if (!trimmed) {
    throw new ToolError("empty-svg", "Paste or upload an SVG file to optimize.", "Enter valid <svg> markup.");
  }
  if (!/<svg\b/i.test(trimmed)) {
    throw new ToolError(
      "invalid-svg",
      "Input does not contain an <svg> root element.",
      "Paste valid SVG markup starting with an <svg> tag, or upload a .svg file.",
    );
  }

  const plugins: PluginConfig[] = [{ name: "preset-default", params: { overrides: {} } }];
  if (settings.removeDimensions) {
    plugins.push("removeDimensions");
  }

  let optimizedSvg: string;
  try {
    const result = optimize(trimmed, {
      multipass: settings.multipass,
      floatPrecision: settings.floatPrecision,
      js2svg: {
        pretty: settings.pretty,
        indent: 2,
      },
      plugins,
    });
    optimizedSvg = result.data.trim();
  } catch (error) {
    const detail = error instanceof Error ? error.message.replace(/^<input>:\d+:\d+:\s*/, "") : "Malformed SVG markup.";
    throw new ToolError(
      "svg-parse-error",
      `Could not parse SVG markup: ${detail}`,
      "Check that all XML tags are closed properly and attributes are quoted.",
    );
  }

  const originalBytes = utf8ByteLength(trimmed);
  const optimizedBytes = utf8ByteLength(optimizedSvg);
  const savedBytes = originalBytes - optimizedBytes;
  const savedPercent = originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 1000) / 10 : 0;

  let formattedOutput: string;
  let outputLanguage: SvgOptimizationResult["outputLanguage"];
  let downloadName: string;

  switch (settings.outputMode) {
    case "jsx":
      formattedOutput = svgToReactComponent(optimizedSvg, false);
      outputLanguage = "javascript";
      downloadName = "SvgIcon.jsx";
      break;
    case "tsx":
      formattedOutput = svgToReactComponent(optimizedSvg, true);
      outputLanguage = "typescript";
      downloadName = "SvgIcon.tsx";
      break;
    case "data-uri":
      formattedOutput = svgToCssDataUri(optimizedSvg);
      outputLanguage = "css";
      downloadName = "svg-data-uri.css";
      break;
    default:
      formattedOutput = optimizedSvg;
      outputLanguage = "xml";
      downloadName = "optimized.svg";
      break;
  }

  const metrics = extractSvgMetrics(optimizedSvg);

  return {
    optimizedSvg,
    formattedOutput,
    outputLanguage,
    downloadName,
    originalBytes,
    optimizedBytes,
    savedBytes,
    savedPercent,
    viewBox: metrics.viewBox,
    dimensions: { width: metrics.width, height: metrics.height },
  };
}

/** Rasterizes an SVG string cleanly to a transparent high-DPI PNG Blob via Canvas. */
export async function rasterizeSvgToPng(svg: string, scale: 1 | 2 | 4): Promise<Blob> {
  if (typeof document === "undefined") {
    throw new Error("PNG export requires a browser environment.");
  }

  const safeSvg = sanitizeSvgForPreview(svg);
  const parsed = new DOMParser().parseFromString(safeSvg, "image/svg+xml");
  const root = parsed.querySelector("svg");
  if (!root || parsed.querySelector("parsererror")) {
    throw new Error("The SVG markup could not be parsed for PNG export.");
  }

  const metrics = extractSvgMetrics(safeSvg);
  const maxDimension = 8192;
  const effectiveScale = Math.min(scale, maxDimension / metrics.width, maxDimension / metrics.height);
  const targetWidth = Math.max(1, Math.round(metrics.width * effectiveScale));
  const targetHeight = Math.max(1, Math.round(metrics.height * effectiveScale));

  if (!root.getAttribute("xmlns")) {
    root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }
  if (!root.getAttribute("viewBox")) {
    root.setAttribute("viewBox", `0 0 ${metrics.width} ${metrics.height}`);
  }
  root.setAttribute("width", String(targetWidth));
  root.setAttribute("height", String(targetHeight));

  const serialized = new XMLSerializer().serializeToString(root);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
  await image.decode();

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas rendering is unavailable in this browser.");
  }
  context.clearRect(0, 0, targetWidth, targetHeight);
  context.drawImage(image, 0, 0, targetWidth, targetHeight);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode the PNG image."))), "image/png");
  });
}

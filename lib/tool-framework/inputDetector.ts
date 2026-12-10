import { parseColor, rgbToHex, rgbToHsl } from "../devtools/shared/color.ts";

export type DetectedInputKind =
  | "json"
  | "json-invalid"
  | "yaml"
  | "xml"
  | "csv"
  | "tsv"
  | "jwt"
  | "curl"
  | "url"
  | "color"
  | "cron"
  | "timestamp"
  | "base64"
  | "html"
  | "css"
  | "javascript"
  | "typescript"
  | "sql"
  | "markdown"
  | "mermaid"
  | "regex"
  | "image"
  | "pdf"
  | "text";

export type ImageSubtype = "png" | "jpeg" | "webp" | "heic" | "gif" | "svg" | "other";

export type InsightDetail = {
  readonly label: string;
  readonly value: string;
  readonly copyValue?: string;
};

export type InsightQuickAction = {
  readonly id: string;
  readonly label: string;
  readonly copyValue: string;
};

export type DetectedInsight = {
  readonly headline: string;
  readonly summary?: string;
  readonly statusTone?: "success" | "warning" | "error" | "info";
  readonly details?: readonly InsightDetail[];
  readonly quickActions?: readonly InsightQuickAction[];
  readonly previewCode?: {
    readonly label: string;
    readonly language: string;
    readonly code: string;
  };
  readonly colorSwatch?: string;
};

export type DetectedInput = {
  readonly kind: DetectedInputKind;
  readonly source: "text" | "file";
  readonly confidence: "high" | "medium" | "low";
  readonly badge: string;
  readonly syntaxLanguage?: string;
  readonly jsonShape?: "object" | "array-of-objects" | "array" | "primitive";
  readonly imageSubtype?: ImageSubtype;
  readonly fileMeta?: {
    readonly name: string;
    readonly type: string;
    readonly size: number;
    readonly count: number;
  };
  readonly insight: DetectedInsight;
};

export type InputKindMeta = {
  readonly kind: DetectedInputKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly overridableText?: boolean;
};

export const INPUT_KIND_META: Readonly<Record<DetectedInputKind, InputKindMeta>> = {
  json: { kind: "json", label: "JSON", shortLabel: "JSON", overridableText: true },
  "json-invalid": { kind: "json-invalid", label: "Malformed JSON", shortLabel: "JSON (fix)", overridableText: true },
  yaml: { kind: "yaml", label: "YAML", shortLabel: "YAML", overridableText: true },
  xml: { kind: "xml", label: "XML", shortLabel: "XML", overridableText: true },
  csv: { kind: "csv", label: "CSV", shortLabel: "CSV", overridableText: true },
  tsv: { kind: "tsv", label: "TSV", shortLabel: "TSV", overridableText: true },
  jwt: { kind: "jwt", label: "JWT Token", shortLabel: "JWT", overridableText: true },
  curl: { kind: "curl", label: "cURL Request", shortLabel: "cURL", overridableText: true },
  url: { kind: "url", label: "URL", shortLabel: "URL", overridableText: true },
  color: { kind: "color", label: "Color", shortLabel: "Color", overridableText: true },
  cron: { kind: "cron", label: "Cron Expression", shortLabel: "Cron", overridableText: true },
  timestamp: { kind: "timestamp", label: "Timestamp / Date", shortLabel: "Timestamp", overridableText: true },
  base64: { kind: "base64", label: "Base64", shortLabel: "Base64", overridableText: true },
  html: { kind: "html", label: "HTML", shortLabel: "HTML", overridableText: true },
  css: { kind: "css", label: "CSS", shortLabel: "CSS", overridableText: true },
  javascript: { kind: "javascript", label: "JavaScript", shortLabel: "JavaScript", overridableText: true },
  typescript: { kind: "typescript", label: "TypeScript", shortLabel: "TypeScript", overridableText: true },
  sql: { kind: "sql", label: "SQL", shortLabel: "SQL", overridableText: true },
  markdown: { kind: "markdown", label: "Markdown", shortLabel: "Markdown", overridableText: true },
  mermaid: { kind: "mermaid", label: "Mermaid Diagram", shortLabel: "Mermaid", overridableText: true },
  regex: { kind: "regex", label: "Regular Expression", shortLabel: "Regex", overridableText: true },
  image: { kind: "image", label: "Image", shortLabel: "Image" },
  pdf: { kind: "pdf", label: "PDF Document", shortLabel: "PDF" },
  text: { kind: "text", label: "Plain Text", shortLabel: "Text", overridableText: true },
};

export const OVERRIDABLE_TEXT_KINDS: readonly DetectedInputKind[] = Object.values(INPUT_KIND_META)
  .filter((item) => item.overridableText)
  .map((item) => item.kind);

export type SampleInputPreset = {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly kind: "text" | "generated-image" | "generated-pdf";
  readonly text?: string;
};

export const SAMPLE_INPUTS: readonly SampleInputPreset[] = [
  {
    id: "json",
    label: "JSON",
    hint: "API response array",
    kind: "text",
    text: JSON.stringify(
      [
        { id: 101, name: "Canopy CLI", category: "devtools", active: true, latencyMs: 14 },
        { id: 102, name: "PDF Splitter", category: "media", active: true, latencyMs: 42 },
        { id: 103, name: "Invoice Builder", category: "paperwork", active: true, latencyMs: 19 },
      ],
      null,
      2,
    ),
  },
  {
    id: "jwt",
    label: "JWT",
    hint: "Auth token with claims",
    kind: "text",
    text: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfODQyMSIsIm5hbWUiOiJBbGV4IFJpdmVyYSIsInJvbGUiOiJhZG1pbiIsImlhdCI6MTczMzkwNDAwMCwiZXhwIjoxODkzNDU2MDAwfQ.signature_placeholder_demo",
  },
  {
    id: "csv",
    label: "CSV",
    hint: "Sales table",
    kind: "text",
    text: "plan,customers,mrr_usd,region\nStarter,142,4118,North America\nPro,89,7921,Europe\nTeam,34,8466,Asia-Pacific\nEnterprise,12,11400,Global",
  },
  {
    id: "image",
    label: "PNG Image",
    hint: "Sample graphic file",
    kind: "generated-image",
  },
  {
    id: "pdf",
    label: "PDF",
    hint: "Sample document file",
    kind: "generated-pdf",
  },
  {
    id: "curl",
    label: "cURL",
    hint: "POST API request",
    kind: "text",
    text: `curl -X POST https://api.example.com/v2/invoices \\\n  -H "Authorization: Bearer tok_live_demo" \\\n  -H "Content-Type: application/json" \\\n  -d '{"customer":"Acme Co","total":2400,"currency":"USD"}'`,
  },
  {
    id: "color",
    label: "Color",
    hint: "#0066FF cobalt",
    kind: "text",
    text: "#0066FF",
  },
  {
    id: "cron",
    label: "Cron",
    hint: "Weekday schedule",
    kind: "text",
    text: "*/15 9-17 * * 1-5",
  },
];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1000;
  let index = 0;
  while (value >= 1000 && index < units.length - 1) {
    value /= 1000;
    index += 1;
  }
  return `${value.toFixed(1).replace(/\.0$/, "")} ${units[index]}`;
}

function decodeBase64UrlToUtf8(segment: string): string | null {
  try {
    const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
    const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
    const binary = atob(normalized + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function formatRelativeDuration(diffMs: number): string {
  const absSeconds = Math.round(Math.abs(diffMs) / 1000);
  if (absSeconds < 60) return `${absSeconds}s`;
  const minutes = Math.round(absSeconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 365) return `${days}d`;
  const years = (days / 365).toFixed(1).replace(/\.0$/, "");
  return `${years}y`;
}

function analyzeJson(raw: string, source: "text" | "file", fileMeta?: DetectedInput["fileMeta"]): DetectedInput | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const startsJsonLike =
    (trimmed.startsWith("{") && (trimmed.includes(":") || trimmed.endsWith("}"))) ||
    (trimmed.startsWith("[") && (trimmed.includes("{") || trimmed.includes(",") || trimmed.endsWith("]")));

  if (!startsJsonLike && fileMeta?.name && !fileMeta.name.toLowerCase().endsWith(".json")) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed === null || typeof parsed !== "object") {
      if (!fileMeta?.name?.toLowerCase().endsWith(".json")) return null;
      return {
        kind: "json",
        source,
        confidence: "high",
        badge: "Valid JSON",
        syntaxLanguage: "json",
        jsonShape: "primitive",
        fileMeta,
        insight: {
          headline: `Valid JSON ${typeof parsed}`,
          statusTone: "success",
          details: [{ label: "Size", value: formatBytes(new TextEncoder().encode(trimmed).byteLength) }],
        },
      };
    }

    const isArray = Array.isArray(parsed);
    const arrayOfObjects =
      isArray &&
      parsed.length > 0 &&
      parsed.every((item) => item !== null && typeof item === "object" && !Array.isArray(item));
    const jsonShape: DetectedInput["jsonShape"] = arrayOfObjects ? "array-of-objects" : isArray ? "array" : "object";
    const byteSize = new TextEncoder().encode(trimmed).byteLength;
    const keyOrItemCount = isArray ? parsed.length : Object.keys(parsed as Record<string, unknown>).length;
    const sampleKeys = arrayOfObjects
      ? Object.keys(parsed[0] as Record<string, unknown>).slice(0, 5)
      : !isArray
        ? Object.keys(parsed as Record<string, unknown>).slice(0, 5)
        : [];

    const canQuickFormat = byteSize <= 120_000;
    const pretty = canQuickFormat ? JSON.stringify(parsed, null, 2) : null;
    const minified = canQuickFormat ? JSON.stringify(parsed) : null;

    const headline = arrayOfObjects
      ? `Valid JSON array · ${keyOrItemCount} ${keyOrItemCount === 1 ? "object" : "objects"}`
      : isArray
        ? `Valid JSON array · ${keyOrItemCount} ${keyOrItemCount === 1 ? "item" : "items"}`
        : `Valid JSON object · ${keyOrItemCount} ${keyOrItemCount === 1 ? "key" : "keys"}`;

    return {
      kind: "json",
      source,
      confidence: "high",
      badge: "Valid JSON",
      syntaxLanguage: "json",
      jsonShape,
      fileMeta,
      insight: {
        headline,
        summary: arrayOfObjects
          ? "Tabular JSON detected — great fit for CSV, Table, TypeScript, or YAML conversion."
          : "Structured JSON ready to format, minify, validate, query, or convert.",
        statusTone: "success",
        details: [
          { label: "Shape", value: arrayOfObjects ? "Array of objects" : isArray ? "Array" : "Object" },
          ...(sampleKeys.length > 0 ? [{ label: "Keys", value: sampleKeys.join(", ") }] : []),
          { label: "Size", value: formatBytes(byteSize) },
        ],
        quickActions:
          pretty && minified
            ? [
                { id: "copy-formatted", label: "Copy formatted", copyValue: pretty },
                { id: "copy-minified", label: "Copy minified", copyValue: minified },
              ]
            : undefined,
      },
    };
  } catch (error) {
    if (!startsJsonLike && !fileMeta?.name?.toLowerCase().endsWith(".json")) return null;
    // Avoid catching JS/CSS blocks like `body { color: red; }` or `function() { ... }`
    if (!fileMeta?.name?.toLowerCase().endsWith(".json")) {
      const looksLikeJsOrCss =
        !trimmed.startsWith("{") && !trimmed.startsWith("[")
          ? true
          : trimmed.startsWith("{") && !/["'][^"']+["']\s*:/.test(trimmed) && /[;{}]/.test(trimmed.slice(1, -1));
      if (looksLikeJsOrCss) return null;
    }
    const message = error instanceof Error ? error.message : "Syntax error in JSON";
    return {
      kind: "json-invalid",
      source,
      confidence: "medium",
      badge: "Malformed JSON",
      syntaxLanguage: "json",
      fileMeta,
      insight: {
        headline: "Looks like JSON with a syntax issue",
        summary: message,
        statusTone: "error",
        details: [{ label: "Next step", value: "Open JSON Validator or Formatter to pinpoint and repair it" }],
      },
    };
  }
}

function analyzeJwt(
  trimmed: string,
  source: "text" | "file",
  fileMeta?: DetectedInput["fileMeta"],
): DetectedInput | null {
  const token = trimmed.replace(/^Bearer\s+/i, "").trim();
  if (/\s/.test(token)) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  if (!/^[A-Za-z0-9_-]{8,}$/.test(parts[0]) || !/^[A-Za-z0-9_-]{8,}$/.test(parts[1])) return null;
  if (parts[2].length > 0 && !/^[A-Za-z0-9_-]+$/.test(parts[2])) return null;

  const headerText = decodeBase64UrlToUtf8(parts[0]);
  const payloadText = decodeBase64UrlToUtf8(parts[1]);
  if (!headerText || !payloadText) return null;

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    const parsedHeader: unknown = JSON.parse(headerText);
    const parsedPayload: unknown = JSON.parse(payloadText);
    if (
      !parsedHeader ||
      typeof parsedHeader !== "object" ||
      Array.isArray(parsedHeader) ||
      !parsedPayload ||
      typeof parsedPayload !== "object" ||
      Array.isArray(parsedPayload)
    ) {
      return null;
    }
    header = parsedHeader as Record<string, unknown>;
    payload = parsedPayload as Record<string, unknown>;
  } catch {
    return null;
  }

  const alg = typeof header.alg === "string" ? header.alg : "Unknown";
  const sub = typeof payload.sub === "string" ? payload.sub : undefined;
  const exp = typeof payload.exp === "number" ? payload.exp * 1000 : undefined;
  const now = Date.now();
  const isExpired = exp !== undefined && exp < now;
  const expLabel =
    exp === undefined
      ? "No exp claim"
      : isExpired
        ? `Expired ${formatRelativeDuration(now - exp)} ago`
        : `Expires in ${formatRelativeDuration(exp - now)}`;
  const prettyPayload = JSON.stringify(payload, null, 2);

  return {
    kind: "jwt",
    source,
    confidence: "high",
    badge: `JWT · ${alg}`,
    syntaxLanguage: "jwt",
    fileMeta,
    insight: {
      headline: `Decoded JWT (${alg}) · ${expLabel}`,
      summary: "Decoded locally in your browser. Signature is not verified without the secret key.",
      statusTone: isExpired ? "warning" : "success",
      details: [
        { label: "Algorithm", value: alg },
        ...(sub ? [{ label: "Subject", value: sub, copyValue: sub }] : []),
        { label: "Expiry", value: expLabel },
        { label: "Claims", value: `${Object.keys(payload).length} fields` },
      ],
      quickActions: [{ id: "copy-jwt-payload", label: "Copy payload JSON", copyValue: prettyPayload }],
      previewCode: {
        label: "Decoded Payload",
        language: "json",
        code: prettyPayload,
      },
    },
  };
}

function analyzeCurl(
  trimmed: string,
  source: "text" | "file",
  fileMeta?: DetectedInput["fileMeta"],
): DetectedInput | null {
  if (!/^curl(?:\s|$)/i.test(trimmed)) return null;
  const hasUrlOrFlag = /https?:\/\/|\s-(?:X|H|d|F|u|i|L)\b|\s--(?:request|header|data)/i.test(trimmed);
  if (!hasUrlOrFlag) return null;

  const methodMatch = trimmed.match(/(?:-X|--request)\s+['"]?([A-Z]+)['"]?/i);
  const method = methodMatch ? methodMatch[1].toUpperCase() : /\s(?:-d|--data)\b/.test(trimmed) ? "POST" : "GET";
  const urlMatch = trimmed.match(/['"]?(https?:\/\/[^\s'"]+)['"]?/i);
  const url = urlMatch?.[1] ?? "URL detected";
  const headerCount = (trimmed.match(/(?:-H|--header)\s+/g) ?? []).length;

  return {
    kind: "curl",
    source,
    confidence: "high",
    badge: `cURL · ${method}`,
    syntaxLanguage: "bash",
    fileMeta,
    insight: {
      headline: `cURL ${method} request`,
      summary: "Ready to convert into Fetch or Axios code.",
      statusTone: "info",
      details: [
        { label: "Method", value: method },
        { label: "Endpoint", value: url.length > 48 ? `${url.slice(0, 48)}…` : url, copyValue: url },
        ...(headerCount > 0 ? [{ label: "Headers", value: `${headerCount}` }] : []),
      ],
    },
  };
}

function analyzeUrl(
  trimmed: string,
  source: "text" | "file",
  fileMeta?: DetectedInput["fileMeta"],
): DetectedInput | null {
  if (/\s/.test(trimmed) || !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const params = Array.from(parsed.searchParams.entries());
  const cleanUrl = `${parsed.origin}${parsed.pathname}`;
  const hasUtm = params.some(([key]) => key.toLowerCase().startsWith("utm_"));

  return {
    kind: "url",
    source,
    confidence: "high",
    badge: params.length > 0 ? `URL · ${params.length} params` : "URL",
    syntaxLanguage: "url",
    fileMeta,
    insight: {
      headline: `${parsed.hostname}${parsed.pathname === "/" ? "" : parsed.pathname}`,
      summary:
        params.length > 0
          ? `${params.length} query ${params.length === 1 ? "parameter" : "parameters"} found${hasUtm ? " (includes UTM tags)" : ""}.`
          : "Valid URL ready to inspect, encode, preview Open Graph tags, or turn into a QR code.",
      statusTone: "info",
      details: [
        { label: "Host", value: parsed.hostname, copyValue: parsed.hostname },
        {
          label: "Query params",
          value:
            params.length > 0
              ? params
                  .map(([k]) => k)
                  .slice(0, 4)
                  .join(", ")
              : "None",
        },
      ],
      quickActions:
        params.length > 0 ? [{ id: "copy-clean-url", label: "Copy without query", copyValue: cleanUrl }] : undefined,
    },
  };
}

function analyzeColor(
  trimmed: string,
  source: "text" | "file",
  fileMeta?: DetectedInput["fileMeta"],
): DetectedInput | null {
  if (trimmed.length > 48 || /\n/.test(trimmed)) return null;
  const looksExplicitColor =
    /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(trimmed) || /^(?:rgba?|hsla?)\([^)]+\)$/i.test(trimmed);
  if (!looksExplicitColor) return null;

  try {
    const rgb = parseColor(trimmed);
    const hex = rgbToHex(rgb);
    const rgbText =
      rgb.alpha < 1
        ? `rgba(${Math.round(rgb.red)}, ${Math.round(rgb.green)}, ${Math.round(rgb.blue)}, ${Number(rgb.alpha.toFixed(2))})`
        : `rgb(${Math.round(rgb.red)}, ${Math.round(rgb.green)}, ${Math.round(rgb.blue)})`;
    const hslText = rgbToHsl(rgb, { precision: 0 });

    return {
      kind: "color",
      source,
      confidence: "high",
      badge: `Color · ${hex}`,
      fileMeta,
      insight: {
        headline: `Color ${hex}`,
        summary: "Instant RGB and HSL conversions below — or open a color tool to check contrast or build a palette.",
        statusTone: "info",
        colorSwatch: rgbText,
        details: [
          { label: "HEX", value: hex, copyValue: hex },
          { label: "RGB", value: rgbText, copyValue: rgbText },
          { label: "HSL", value: hslText, copyValue: hslText },
        ],
        quickActions: [
          { id: "copy-hex", label: "Copy HEX", copyValue: hex },
          { id: "copy-rgb", label: "Copy RGB", copyValue: rgbText },
          { id: "copy-hsl", label: "Copy HSL", copyValue: hslText },
        ],
      },
    };
  } catch {
    return null;
  }
}

function describeCronSimple(fields: readonly string[]): string {
  const [min, hour, dom, mon, dow] = fields;
  const parts: string[] = [];
  if (min === "*" && hour === "*") {
    parts.push("Every minute");
  } else if (min.startsWith("*/")) {
    parts.push(`Every ${min.slice(2)} minutes`);
  } else if (hour === "*") {
    parts.push(`At minute ${min} of every hour`);
  } else {
    parts.push(`At ${hour.padStart(2, "0")}:${min.padStart(2, "0")}`);
  }
  if (hour !== "*" && min.startsWith("*/")) {
    parts.push(`during hour ${hour}`);
  }
  if (dom !== "*") parts.push(`on day ${dom} of month`);
  if (mon !== "*") parts.push(`in month ${mon}`);
  if (dow === "1-5") parts.push("on weekdays (Mon–Fri)");
  else if (dow !== "*") parts.push(`on day-of-week ${dow}`);
  return parts.join(" ");
}

function analyzeCron(
  trimmed: string,
  source: "text" | "file",
  fileMeta?: DetectedInput["fileMeta"],
): DetectedInput | null {
  if (/\n/.test(trimmed) || trimmed.length > 64) return null;
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5) return null;
  const fieldPattern = /^(?:\*(?:\/\d+)?|\d+(?:-\d+)?(?:\/\d+)?(?:,\d+(?:-\d+)?(?:\/\d+)?)*)$/;
  if (!fields.every((field) => fieldPattern.test(field))) return null;
  // Require at least one cron-specific symbol (*, /, -) or numeric-only schedule so plain numbers aren't misread.
  if (!fields.some((field) => field.includes("*") || field.includes("/") || field.includes("-"))) return null;

  const summary = describeCronSimple(fields);
  return {
    kind: "cron",
    source,
    confidence: "high",
    badge: "Cron (5-field)",
    fileMeta,
    insight: {
      headline: summary,
      summary: "Open Cron Parser for exact next run dates and timezone previews.",
      statusTone: "info",
      details: [
        { label: "Minute", value: fields[0] },
        { label: "Hour", value: fields[1] },
        { label: "Day/Month", value: `${fields[2]} / ${fields[3]}` },
        { label: "Weekday", value: fields[4] },
      ],
    },
  };
}

function analyzeTimestamp(
  trimmed: string,
  source: "text" | "file",
  fileMeta?: DetectedInput["fileMeta"],
): DetectedInput | null {
  if (/\n/.test(trimmed) || trimmed.length > 40) return null;
  let date: Date | null = null;
  let unitLabel = "";

  if (/^-?\d{10}$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (seconds >= 946684800 && seconds <= 4102444800) {
      date = new Date(seconds * 1000);
      unitLabel = "Unix seconds";
    }
  } else if (/^-?\d{13}$/.test(trimmed)) {
    const ms = Number(trimmed);
    if (ms >= 946684800000 && ms <= 4102444800000) {
      date = new Date(ms);
      unitLabel = "Unix milliseconds";
    }
  } else if (/^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      date = parsed;
      unitLabel = "ISO-8601 date";
    }
  }

  if (!date || Number.isNaN(date.getTime())) return null;
  const iso = date.toISOString();
  const unixSec = String(Math.floor(date.getTime() / 1000));
  const diff = date.getTime() - Date.now();
  const relative = diff >= 0 ? `in ${formatRelativeDuration(diff)}` : `${formatRelativeDuration(-diff)} ago`;

  return {
    kind: "timestamp",
    source,
    confidence: "high",
    badge: unitLabel,
    fileMeta,
    insight: {
      headline: iso.replace("T", " ").replace(".000Z", " UTC"),
      summary: `Relative to now: ${relative}.`,
      statusTone: "info",
      details: [
        { label: "ISO UTC", value: iso, copyValue: iso },
        { label: "Unix (s)", value: unixSec, copyValue: unixSec },
        { label: "Relative", value: relative },
      ],
      quickActions: [
        { id: "copy-iso", label: "Copy ISO UTC", copyValue: iso },
        { id: "copy-unix", label: "Copy Unix seconds", copyValue: unixSec },
      ],
    },
  };
}

function analyzeDelimited(
  raw: string,
  delimiter: "," | "\t",
  source: "text" | "file",
  fileMeta?: DetectedInput["fileMeta"],
  force = false,
): DetectedInput | null {
  const lines = raw
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) return null;

  const sample = lines.slice(0, 12);
  const splitLine = (line: string): string[] => {
    if (delimiter === "\t") return line.split("\t");
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const counts = sample.map((line) => splitLine(line).length);
  const headerCols = counts[0];
  if (headerCols < 2) return null;
  const consistentRows = counts.filter((count) => count === headerCols).length;
  if (!force && consistentRows / counts.length < 0.85) return null;
  // Guard against normal prose lines with incidental commas
  if (!force && delimiter === "," && headerCols === 2 && lines[0].length > 90) return null;

  const headers = splitLine(lines[0]).slice(0, 5);
  const kind = delimiter === "\t" ? "tsv" : "csv";
  const label = kind.toUpperCase();

  return {
    kind,
    source,
    confidence: force ? "high" : "medium",
    badge: `${label} · ${lines.length - 1} rows`,
    syntaxLanguage: kind,
    fileMeta,
    insight: {
      headline: `${label} table · ${lines.length - 1} data ${lines.length - 1 === 1 ? "row" : "rows"} × ${headerCols} columns`,
      summary: "Ready to view as a table, convert to JSON/Markdown, filter, sort, or clean duplicates.",
      statusTone: "success",
      details: [
        { label: "Columns", value: `${headerCols}` },
        { label: "Headers", value: headers.join(", ") },
        { label: "Rows", value: `${lines.length - 1}` },
      ],
    },
  };
}

function analyzeBase64(
  trimmed: string,
  source: "text" | "file",
  fileMeta?: DetectedInput["fileMeta"],
): DetectedInput | null {
  const dataUriMatch = trimmed.match(/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (dataUriMatch) {
    const mime = dataUriMatch[1].toLowerCase();
    const estimatedBytes = Math.floor((dataUriMatch[2].replace(/\s/g, "").length * 3) / 4);
    return {
      kind: "base64",
      source,
      confidence: "high",
      badge: `Base64 · ${mime}`,
      fileMeta,
      insight: {
        headline: `Base64 Data URI (${mime})`,
        summary: `Approximately ${formatBytes(estimatedBytes)} encoded payload.`,
        statusTone: "info",
        details: [
          { label: "MIME type", value: mime },
          { label: "Decoded size", value: `~${formatBytes(estimatedBytes)}` },
        ],
      },
    };
  }

  if (/\s/.test(trimmed) || trimmed.length < 16 || trimmed.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return null;
  // Require strong base64 signal: padding `=` or mix of upper, lower, and digits/symbols.
  const hasPadding = trimmed.endsWith("=");
  const hasMixed = /[A-Z]/.test(trimmed) && /[a-z]/.test(trimmed) && /[0-9+/]/.test(trimmed);
  if (!hasPadding && !hasMixed) return null;

  const decoded = decodeBase64UrlToUtf8(trimmed.replace(/\+/g, "-").replace(/\//g, "_"));
  if (!decoded) return null;
  // Check printable UTF-8 ratio
  const printableCount = [...decoded].filter((ch) => {
    const code = ch.charCodeAt(0);
    return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
  }).length;
  if (decoded.length === 0 || printableCount / decoded.length < 0.9) return null;

  const preview = decoded.length > 240 ? `${decoded.slice(0, 240)}…` : decoded;
  return {
    kind: "base64",
    source,
    confidence: hasPadding ? "high" : "medium",
    badge: "Base64 String",
    fileMeta,
    insight: {
      headline: `Base64 text (${decoded.length} decoded characters)`,
      summary: "Decoded locally below — open Base64 Decoder for file or binary output.",
      statusTone: "info",
      quickActions: [{ id: "copy-b64-decoded", label: "Copy decoded", copyValue: decoded }],
      previewCode: {
        label: "Decoded Preview",
        language: "text",
        code: preview,
      },
    },
  };
}

function countTextStats(text: string): { words: number; chars: number; lines: number } {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const lines = text.length === 0 ? 0 : text.split(/\r?\n/).length;
  return { words, chars: text.length, lines };
}

export function detectTextInput(raw: string, fileMeta?: DetectedInput["fileMeta"]): DetectedInput | null {
  const source: "text" | "file" = fileMeta ? "file" : "text";
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. JSON (valid or malformed)
  const jsonResult = analyzeJson(trimmed, source, fileMeta);
  if (jsonResult) return jsonResult;

  // 2. JWT
  const jwtResult = analyzeJwt(trimmed, source, fileMeta);
  if (jwtResult) return jwtResult;

  // 3. cURL
  const curlResult = analyzeCurl(trimmed, source, fileMeta);
  if (curlResult) return curlResult;

  // 4. Base64 Data URI (check before URL)
  if (/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,/i.test(trimmed)) {
    const b64 = analyzeBase64(trimmed, source, fileMeta);
    if (b64) return b64;
  }

  // 5. URL
  const urlResult = analyzeUrl(trimmed, source, fileMeta);
  if (urlResult) return urlResult;

  // 6. Color
  const colorResult = analyzeColor(trimmed, source, fileMeta);
  if (colorResult) return colorResult;

  // 7. Cron
  const cronResult = analyzeCron(trimmed, source, fileMeta);
  if (cronResult) return cronResult;

  // 8. Timestamp / ISO Date
  const tsResult = analyzeTimestamp(trimmed, source, fileMeta);
  if (tsResult) return tsResult;

  // 9. Mermaid diagram
  if (
    /^(?:graph|flowchart)\s+(?:TB|TD|BT|RL|LR)\b|^(?:sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie\b|mindmap)\b/m.test(
      trimmed,
    )
  ) {
    return {
      kind: "mermaid",
      source,
      confidence: "high",
      badge: "Mermaid Diagram",
      syntaxLanguage: "mermaid",
      fileMeta,
      insight: {
        headline: "Mermaid diagram syntax detected",
        summary: "Render and export this diagram in Diagram Generator.",
        statusTone: "info",
        details: [{ label: "Lines", value: `${trimmed.split(/\r?\n/).length}` }],
      },
    };
  }

  // 10. HTML
  if (
    /^<!doctype\s+html/i.test(trimmed) ||
    /<(?:html|head|body|div|section|article|main|header|footer|nav|table|form|button|span|h[1-6]|p|ul|ol|li|a\s+href)\b[^>]*>/i.test(
      trimmed,
    )
  ) {
    const stats = countTextStats(trimmed);
    return {
      kind: "html",
      source,
      confidence: "high",
      badge: "HTML",
      syntaxLanguage: "html",
      fileMeta,
      insight: {
        headline: `HTML markup · ${stats.lines} ${stats.lines === 1 ? "line" : "lines"}`,
        summary: "Format, preview live, run, or encode/decode HTML entities.",
        statusTone: "info",
        details: [{ label: "Characters", value: `${stats.chars}` }],
      },
    };
  }

  // 11. XML
  if (/^<\?xml\b/i.test(trimmed) || /^<([A-Za-z_][\w:.-]*)(?:\s[^>]*)?>[\s\S]*<\/\1>$/.test(trimmed)) {
    const stats = countTextStats(trimmed);
    return {
      kind: "xml",
      source,
      confidence: "high",
      badge: "XML",
      syntaxLanguage: "xml",
      fileMeta,
      insight: {
        headline: `XML document · ${stats.lines} ${stats.lines === 1 ? "line" : "lines"}`,
        summary: "Convert XML to JSON or inspect its structure.",
        statusTone: "info",
        details: [{ label: "Size", value: formatBytes(new TextEncoder().encode(trimmed).byteLength) }],
      },
    };
  }

  // 12. SQL
  if (
    /^(?:SELECT\b[\s\S]+\bFROM\b|INSERT\s+INTO\b|UPDATE\s+\w+\s+SET\b|DELETE\s+FROM\b|CREATE\s+(?:TABLE|VIEW|INDEX)\b|ALTER\s+TABLE\b|WITH\s+\w+\s+AS\s*\()/i.test(
      trimmed,
    )
  ) {
    const stats = countTextStats(trimmed);
    return {
      kind: "sql",
      source,
      confidence: "high",
      badge: "SQL Query",
      syntaxLanguage: "sql",
      fileMeta,
      insight: {
        headline: `SQL query · ${stats.lines} ${stats.lines === 1 ? "line" : "lines"}`,
        summary: "Run this query in the browser SQL Compiler or clean/compare it.",
        statusTone: "info",
      },
    };
  }

  // 13. CSS
  if (
    /(?:^|\n)\s*(?:@media|@keyframes|:root|[.#]?[a-zA-Z][\w\s,.:>+~*[\]="'-]*)\s*\{[^}]*[a-z-]+\s*:\s*[^;{}]+;/m.test(
      trimmed,
    )
  ) {
    const stats = countTextStats(trimmed);
    return {
      kind: "css",
      source,
      confidence: "medium",
      badge: "CSS",
      syntaxLanguage: "css",
      fileMeta,
      insight: {
        headline: `CSS stylesheet · ${stats.lines} ${stats.lines === 1 ? "line" : "lines"}`,
        summary: "Format, minify, or convert CSS units.",
        statusTone: "info",
      },
    };
  }

  // 14. TypeScript / JavaScript
  if (
    /\b(?:interface\s+[A-Z]\w*|type\s+[A-Z]\w*\s*=|:\s*(?:string|number|boolean|unknown|readonly)\b)/.test(trimmed) &&
    /\b(?:export|import|const|let|function|interface|type)\b/.test(trimmed)
  ) {
    const stats = countTextStats(trimmed);
    return {
      kind: "typescript",
      source,
      confidence: "medium",
      badge: "TypeScript",
      syntaxLanguage: "typescript",
      fileMeta,
      insight: {
        headline: `TypeScript snippet · ${stats.lines} ${stats.lines === 1 ? "line" : "lines"}`,
        summary: "Run in TypeScript Compiler or format/minify code.",
        statusTone: "info",
      },
    };
  }

  if (
    /\b(?:function\s+\w*\(|const\s+\w+\s*=|let\s+\w+\s*=|export\s+(?:default|const|function)|console\.log\()/.test(
      trimmed,
    )
  ) {
    const stats = countTextStats(trimmed);
    return {
      kind: "javascript",
      source,
      confidence: "medium",
      badge: "JavaScript",
      syntaxLanguage: "javascript",
      fileMeta,
      insight: {
        headline: `JavaScript snippet · ${stats.lines} ${stats.lines === 1 ? "line" : "lines"}`,
        summary: "Format, minify, or run directly in the JavaScript Compiler.",
        statusTone: "info",
      },
    };
  }

  // 15. Regex literal `/pattern/flags`
  if (!/\n/.test(trimmed) && /^\/(?:\\.|[^/\\])+\/[dgimsuvy]*$/.test(trimmed)) {
    return {
      kind: "regex",
      source,
      confidence: "high",
      badge: "Regex",
      fileMeta,
      insight: {
        headline: "Regular expression literal",
        summary: "Test matches, capture groups, and flags live in Regex Tester.",
        statusTone: "info",
      },
    };
  }

  // 16. TSV / CSV
  const tsvResult = analyzeDelimited(trimmed, "\t", source, fileMeta);
  if (tsvResult) return tsvResult;
  const csvResult = analyzeDelimited(trimmed, ",", source, fileMeta);
  if (csvResult) return csvResult;

  // 17. YAML
  const yamlLines = trimmed.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith("#"));
  const yamlKeyLines = yamlLines.filter((line) => /^\s*[a-zA-Z0-9_.-]+\s*:\s*(?:\S.*)?$/.test(line)).length;
  if (
    trimmed.startsWith("---") ||
    (yamlLines.length >= 2 && yamlKeyLines >= 2 && yamlKeyLines / yamlLines.length >= 0.6)
  ) {
    return {
      kind: "yaml",
      source,
      confidence: "medium",
      badge: "YAML",
      syntaxLanguage: "yaml",
      fileMeta,
      insight: {
        headline: `YAML config · ${yamlLines.length} lines`,
        summary: "Convert YAML to JSON or inspect keys.",
        statusTone: "info",
      },
    };
  }

  // 18. Markdown
  if (
    /^#{1,6}\s+\S/m.test(trimmed) ||
    /```[\s\S]*```/.test(trimmed) ||
    /\[[^\]]+\]\(https?:\/\/[^)]+\)/.test(trimmed)
  ) {
    const stats = countTextStats(trimmed);
    return {
      kind: "markdown",
      source,
      confidence: "medium",
      badge: "Markdown",
      syntaxLanguage: "markdown",
      fileMeta,
      insight: {
        headline: `Markdown document · ${stats.words} words`,
        summary: "Preview formatted Markdown or convert directly to HTML.",
        statusTone: "info",
      },
    };
  }

  // 19. Plain Base64 string
  const b64Result = analyzeBase64(trimmed, source, fileMeta);
  if (b64Result) return b64Result;

  // 20. Plain Text fallback
  const stats = countTextStats(trimmed);
  return {
    kind: "text",
    source,
    confidence: "low",
    badge: "Plain Text",
    fileMeta,
    insight: {
      headline: `${stats.words} ${stats.words === 1 ? "word" : "words"} · ${stats.chars} characters`,
      summary: "Transform case, clean whitespace, sort lines, encode, hash, or diff this text.",
      statusTone: "info",
      details: [
        { label: "Words", value: `${stats.words}` },
        { label: "Characters", value: `${stats.chars}` },
        { label: "Lines", value: `${stats.lines}` },
      ],
    },
  };
}

function resolveImageSubtype(name: string, mime: string): ImageSubtype | null {
  const lowerMime = mime.toLowerCase();
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (lowerMime === "image/png" || ext === "png") return "png";
  if (lowerMime === "image/jpeg" || lowerMime === "image/jpg" || ext === "jpg" || ext === "jpeg") return "jpeg";
  if (lowerMime === "image/webp" || ext === "webp") return "webp";
  if (lowerMime === "image/heic" || lowerMime === "image/heif" || ext === "heic" || ext === "heif") return "heic";
  if (lowerMime === "image/gif" || ext === "gif") return "gif";
  if (lowerMime === "image/svg+xml" || ext === "svg") return "svg";
  if (lowerMime.startsWith("image/")) return "other";
  return null;
}

export function detectFileInput(
  files: readonly { name: string; type: string; size: number }[],
  textSample?: string,
): DetectedInput | null {
  const primary = files[0];
  if (!primary) return null;
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  const fileMeta = {
    name: primary.name,
    type: primary.type,
    size: totalSize,
    count: files.length,
  };

  const ext = primary.name.toLowerCase().includes(".") ? primary.name.toLowerCase().split(".").pop()! : "";
  const lowerMime = primary.type.toLowerCase();

  // PDF
  if (lowerMime === "application/pdf" || ext === "pdf") {
    return {
      kind: "pdf",
      source: "file",
      confidence: "high",
      badge: files.length > 1 ? `PDF · ${files.length} files` : "PDF Document",
      fileMeta,
      insight: {
        headline:
          files.length > 1
            ? `${files.length} PDF files · ${formatBytes(totalSize)}`
            : `${primary.name} · ${formatBytes(primary.size)}`,
        summary:
          files.length > 1
            ? "Multiple PDFs ready to merge, split, compress, or convert to images."
            : "Ready to split, compress, extract pages, rotate, watermark, or convert to JPG/PNG.",
        statusTone: "success",
        details: [
          { label: "Format", value: "PDF" },
          { label: "Size", value: formatBytes(totalSize) },
          ...(files.length > 1 ? [{ label: "Files", value: `${files.length}` }] : []),
        ],
      },
    };
  }

  // Image
  const imageSubtype = resolveImageSubtype(primary.name, primary.type);
  if (imageSubtype) {
    const labelMap: Record<ImageSubtype, string> = {
      png: "PNG",
      jpeg: "JPG",
      webp: "WebP",
      heic: "HEIC",
      gif: "GIF",
      svg: "SVG",
      other: "Image",
    };
    const subtypeLabel = labelMap[imageSubtype];
    return {
      kind: "image",
      source: "file",
      confidence: "high",
      badge: files.length > 1 ? `${subtypeLabel} · ${files.length} images` : `${subtypeLabel} Image`,
      imageSubtype,
      fileMeta,
      insight: {
        headline:
          files.length > 1
            ? `${files.length} ${subtypeLabel} images · ${formatBytes(totalSize)}`
            : `${subtypeLabel} image · ${formatBytes(primary.size)}`,
        summary: `Matched converters & editors specifically for ${subtypeLabel} files.`,
        statusTone: "success",
        details: [
          { label: "Format", value: subtypeLabel },
          { label: "Size", value: formatBytes(totalSize) },
          ...(files.length > 1 ? [{ label: "Files", value: `${files.length}` }] : []),
        ],
      },
    };
  }

  // Structured / code files with known extensions
  if (ext === "json" || lowerMime === "application/json") {
    if (textSample) {
      const analyzed = analyzeJson(textSample, "file", fileMeta);
      if (analyzed) return analyzed;
    }
    return {
      kind: "json",
      source: "file",
      confidence: "high",
      badge: "JSON File",
      syntaxLanguage: "json",
      fileMeta,
      insight: {
        headline: `${primary.name} · ${formatBytes(primary.size)}`,
        summary: "JSON file ready to format, inspect, query, validate, or convert.",
        statusTone: "success",
      },
    };
  }

  if (ext === "csv" || lowerMime === "text/csv") {
    if (textSample) {
      const analyzed = analyzeDelimited(textSample, ",", "file", fileMeta, true);
      if (analyzed) return analyzed;
    }
    return {
      kind: "csv",
      source: "file",
      confidence: "high",
      badge: "CSV File",
      syntaxLanguage: "csv",
      fileMeta,
      insight: {
        headline: `${primary.name} · ${formatBytes(primary.size)}`,
        summary: "CSV table ready to view, filter, sort, validate, or convert to JSON/Markdown.",
        statusTone: "success",
      },
    };
  }

  if (ext === "tsv" || lowerMime === "text/tab-separated-values") {
    if (textSample) {
      const analyzed = analyzeDelimited(textSample, "\t", "file", fileMeta, true);
      if (analyzed) return analyzed;
    }
    return {
      kind: "tsv",
      source: "file",
      confidence: "high",
      badge: "TSV File",
      syntaxLanguage: "tsv",
      fileMeta,
      insight: {
        headline: `${primary.name} · ${formatBytes(primary.size)}`,
        summary: "TSV table ready to convert to CSV or inspect.",
        statusTone: "success",
      },
    };
  }

  const extKindMap: Readonly<Record<string, { kind: DetectedInputKind; lang?: string; label: string }>> = {
    yaml: { kind: "yaml", lang: "yaml", label: "YAML" },
    yml: { kind: "yaml", lang: "yaml", label: "YAML" },
    xml: { kind: "xml", lang: "xml", label: "XML" },
    html: { kind: "html", lang: "html", label: "HTML" },
    htm: { kind: "html", lang: "html", label: "HTML" },
    css: { kind: "css", lang: "css", label: "CSS" },
    js: { kind: "javascript", lang: "javascript", label: "JavaScript" },
    mjs: { kind: "javascript", lang: "javascript", label: "JavaScript" },
    cjs: { kind: "javascript", lang: "javascript", label: "JavaScript" },
    jsx: { kind: "javascript", lang: "javascript", label: "JavaScript" },
    ts: { kind: "typescript", lang: "typescript", label: "TypeScript" },
    tsx: { kind: "typescript", lang: "typescript", label: "TypeScript" },
    sql: { kind: "sql", lang: "sql", label: "SQL" },
    md: { kind: "markdown", lang: "markdown", label: "Markdown" },
    markdown: { kind: "markdown", lang: "markdown", label: "Markdown" },
    mmd: { kind: "mermaid", lang: "mermaid", label: "Mermaid" },
  };

  const mapped = extKindMap[ext];
  if (mapped) {
    return {
      kind: mapped.kind,
      source: "file",
      confidence: "high",
      badge: `${mapped.label} File`,
      syntaxLanguage: mapped.lang,
      fileMeta,
      insight: {
        headline: `${primary.name} · ${formatBytes(primary.size)}`,
        summary: `${mapped.label} file ready to format, preview, run, or convert.`,
        statusTone: "success",
        details: [
          { label: "Format", value: mapped.label },
          { label: "Size", value: formatBytes(primary.size) },
        ],
      },
    };
  }

  // Unknown or .txt/.log file: inspect its text content if available!
  if (textSample) {
    const contentDetected = detectTextInput(textSample, fileMeta);
    if (contentDetected) return contentDetected;
  }

  return {
    kind: "text",
    source: "file",
    confidence: "low",
    badge: "File",
    fileMeta,
    insight: {
      headline: `${primary.name} · ${formatBytes(primary.size)}`,
      summary: "Choose a format above or pick any general text/hash tool below.",
      statusTone: "info",
    },
  };
}

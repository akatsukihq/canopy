import { deflateSync, gunzipSync, gzipSync, inflateSync, unzlibSync, zlibSync } from "fflate";
import { dump as dumpYaml, load as loadYaml } from "js-yaml";
import md5 from "md5";

import { getCrypto } from "../../lib/devtools/shared/crypto.ts";
import { convertCsvToJson, convertJsonToCsv, type CsvDelimiter } from "../../lib/devtools/shared/csv.ts";
import { base64ToBytes, bytesToBase64, bytesToHex } from "../../lib/devtools/shared/encoding.ts";
import { isRecord, transformJson, type JsonIndentation } from "../../lib/devtools/shared/json.ts";
import { decodeJwt } from "../../lib/devtools/shared/jwt.ts";
import { escapeHtml, words } from "../../lib/devtools/shared/text.ts";

export type PipelineValue =
  { readonly kind: "text"; readonly text: string } | { readonly kind: "bytes"; readonly bytes: Uint8Array };

export type OperationGroup =
  "Encode / Decode" | "Compression" | "Structured Data" | "Tokens & Web" | "Text & Regex" | "Crypto & Hash";

export const OPERATION_GROUPS: readonly OperationGroup[] = [
  "Encode / Decode",
  "Compression",
  "Structured Data",
  "Tokens & Web",
  "Text & Regex",
  "Crypto & Hash",
];

export type OperationParamValue = string | number | boolean;
export type OperationParams = Record<string, OperationParamValue>;

export type OperationParamSpec =
  | {
      readonly key: string;
      readonly label: string;
      readonly kind: "text";
      readonly default: string;
      readonly placeholder?: string;
    }
  | {
      readonly key: string;
      readonly label: string;
      readonly kind: "select";
      readonly default: string;
      readonly options: readonly { readonly label: string; readonly value: string }[];
    }
  | {
      readonly key: string;
      readonly label: string;
      readonly kind: "toggle";
      readonly default: boolean;
    }
  | {
      readonly key: string;
      readonly label: string;
      readonly kind: "number";
      readonly default: number;
      readonly min?: number;
      readonly max?: number;
      readonly step?: number;
    };

export type OperationDefinition = {
  readonly id: string;
  readonly name: string;
  readonly group: OperationGroup;
  readonly description: string;
  readonly keywords?: readonly string[];
  readonly params: readonly OperationParamSpec[];
  readonly execute: (value: PipelineValue, params: OperationParams) => Promise<PipelineValue> | PipelineValue;
};

export class PipelineOperationError extends Error {
  readonly recovery: string;

  constructor(message: string, recovery: string) {
    super(message);
    this.name = "PipelineOperationError";
    this.recovery = recovery;
  }
}

const textEncoder = new TextEncoder();

export function textValue(text: string): PipelineValue {
  return { kind: "text", text };
}

export function bytesValue(bytes: Uint8Array): PipelineValue {
  return { kind: "bytes", bytes };
}

export function toBytes(value: PipelineValue): Uint8Array {
  return value.kind === "bytes" ? value.bytes : textEncoder.encode(value.text);
}

export function toText(value: PipelineValue, fatal = false): string {
  if (value.kind === "text") return value.text;
  try {
    return new TextDecoder("utf-8", { fatal }).decode(value.bytes);
  } catch {
    throw new PipelineOperationError(
      "Input bytes are not valid UTF-8 text.",
      "Keep the output as raw bytes, decompress it first (for example with Gunzip), or encode it to Base64/Hex.",
    );
  }
}

export function valueByteLength(value: PipelineValue): number {
  return value.kind === "bytes" ? value.bytes.byteLength : textEncoder.encode(value.text).byteLength;
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

export function formatBytes(byteCount: number): string {
  if (byteCount < 1024) return `${byteCount} B`;
  if (byteCount < 1024 * 1024) return `${(byteCount / 1024).toFixed(1)} KB`;
  return `${(byteCount / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatHexDump(bytes: Uint8Array, maxBytes = 4096): string {
  if (bytes.length === 0) return "(0 bytes)";
  const limit = Math.min(bytes.length, Math.max(16, maxBytes));
  const lines: string[] = [];
  for (let offset = 0; offset < limit; offset += 16) {
    const chunk = bytes.subarray(offset, Math.min(offset + 16, limit));
    const addr = offset.toString(16).padStart(8, "0");
    const hexParts: string[] = [];
    for (let index = 0; index < 16; index += 1) {
      if (index < chunk.length) {
        hexParts.push(chunk[index].toString(16).padStart(2, "0"));
      } else {
        hexParts.push("  ");
      }
    }
    const leftHex = hexParts.slice(0, 8).join(" ");
    const rightHex = hexParts.slice(8, 16).join(" ");
    let ascii = "";
    for (const byte of chunk) {
      ascii += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : ".";
    }
    lines.push(`${addr}  ${leftHex}  ${rightHex}  |${ascii}|`);
  }
  if (bytes.length > limit) {
    lines.push(
      `… ${(bytes.length - limit).toLocaleString("en-US")} more bytes not shown (${formatBytes(bytes.length)} total)`,
    );
  }
  return lines.join("\n");
}

function strParam(params: OperationParams, key: string, fallback: string): string {
  const value = params[key];
  return typeof value === "string" ? value : fallback;
}

function boolParam(params: OperationParams, key: string, fallback: boolean): boolean {
  const value = params[key];
  return typeof value === "boolean" ? value : fallback;
}

function numParam(params: OperationParams, key: string, fallback: number, min?: number, max?: number): number {
  const raw = params[key];
  const parsed = typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
  const clampedMin = min !== undefined ? Math.max(min, parsed) : parsed;
  return max !== undefined ? Math.min(max, clampedMin) : clampedMin;
}

function parseHexToBytes(raw: string): Uint8Array {
  const cleaned = raw.replace(/0x/gi, "").replace(/[\s:,\-_]/g, "");
  if (cleaned.length === 0) return new Uint8Array(0);
  if (cleaned.length % 2 !== 0) {
    throw new PipelineOperationError(
      "Hex input has an odd number of characters.",
      "Each byte requires two hexadecimal digits (0-9, a-f). Check for a missing leading zero or truncated byte.",
    );
  }
  if (!/^[\da-f]+$/i.test(cleaned)) {
    throw new PipelineOperationError(
      "Hex input contains non-hexadecimal characters.",
      "Remove characters outside 0-9 and A-F, or decode an outer encoding layer first.",
    );
  }
  const bytes = new Uint8Array(cleaned.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(cleaned.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00A0",
  copy: "©",
  reg: "®",
  trade: "™",
  mdash: "—",
  ndash: "–",
  hellip: "…",
};

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(?:#x([\da-f]+)|#(\d+)|([a-z]+));/gi, (match, hex?: string, dec?: string, named?: string) => {
    if (hex) {
      const codePoint = Number.parseInt(hex, 16);
      if (Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return match;
    }
    if (dec) {
      const codePoint = Number.parseInt(dec, 10);
      if (Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return match;
    }
    if (named) {
      return NAMED_HTML_ENTITIES[named.toLowerCase()] ?? match;
    }
    return match;
  });
}

function unescapeControlShorthand(value: string): string {
  return value.replace(/\\([nrt\\])/g, (_, ch: string) => {
    if (ch === "n") return "\n";
    if (ch === "r") return "\r";
    if (ch === "t") return "\t";
    return "\\";
  });
}

function parseJsonWithLocation(raw: string, recovery: string): unknown {
  const checked = transformJson(raw, { mode: "minify", indentation: 2 });
  if (!checked.ok) {
    throw new PipelineOperationError(checked.error.message, recovery);
  }
  return checked.value;
}

function sortJsonValue(value: unknown, order: "asc" | "desc", deep: boolean): unknown {
  if (Array.isArray(value)) {
    return deep ? value.map((item) => sortJsonValue(item, order, true)) : value;
  }
  if (!isRecord(value)) return value;
  const keys = Object.keys(value).sort((a, b) => (order === "asc" ? a.localeCompare(b) : b.localeCompare(a)));
  const sorted: Record<string, unknown> = {};
  for (const key of keys) {
    sorted[key] = deep ? sortJsonValue(value[key], order, true) : value[key];
  }
  return sorted;
}

type PathToken = { kind: "key"; key: string } | { kind: "index"; index: number } | { kind: "wildcard" };

function parseJsonPath(rawPath: string): PathToken[] {
  const trimmed = rawPath.trim().replace(/^\$\.?/, "");
  if (!trimmed) return [];
  const tokens: PathToken[] = [];
  let cursor = 0;

  while (cursor < trimmed.length) {
    const ch = trimmed[cursor];
    if (ch === ".") {
      cursor += 1;
      continue;
    }
    if (ch === "[") {
      const close = trimmed.indexOf("]", cursor + 1);
      if (close === -1) {
        throw new PipelineOperationError(
          `Unclosed bracket in path "${rawPath}".`,
          'Close array indices or quoted keys with "]", for example data.items[0].id.',
        );
      }
      const inner = trimmed.slice(cursor + 1, close).trim();
      if (inner === "*") {
        tokens.push({ kind: "wildcard" });
      } else if (/^-?\d+$/.test(inner)) {
        tokens.push({ kind: "index", index: Number.parseInt(inner, 10) });
      } else if ((inner.startsWith('"') && inner.endsWith('"')) || (inner.startsWith("'") && inner.endsWith("'"))) {
        tokens.push({ kind: "key", key: inner.slice(1, -1) });
      } else {
        tokens.push({ kind: "key", key: inner });
      }
      cursor = close + 1;
      continue;
    }

    let end = cursor;
    while (end < trimmed.length && trimmed[end] !== "." && trimmed[end] !== "[") {
      end += 1;
    }
    const segment = trimmed.slice(cursor, end);
    if (segment === "*") {
      tokens.push({ kind: "wildcard" });
    } else if (segment.length > 0) {
      tokens.push({ kind: "key", key: segment });
    }
    cursor = end;
  }

  return tokens;
}

function evaluateJsonPath(root: unknown, tokens: readonly PathToken[]): unknown {
  if (tokens.length === 0) return root;
  const [head, ...rest] = tokens;
  if (head.kind === "wildcard") {
    if (Array.isArray(root)) {
      return root.map((item) => evaluateJsonPath(item, rest));
    }
    if (isRecord(root)) {
      return Object.values(root).map((item) => evaluateJsonPath(item, rest));
    }
    return undefined;
  }
  if (head.kind === "index") {
    if (!Array.isArray(root)) return undefined;
    const normalized = head.index < 0 ? root.length + head.index : head.index;
    return evaluateJsonPath(root[normalized], rest);
  }
  if (isRecord(root) && Object.hasOwn(root, head.key)) {
    return evaluateJsonPath(root[head.key], rest);
  }
  if (Array.isArray(root) && /^\d+$/.test(head.key)) {
    return evaluateJsonPath(root[Number(head.key)], rest);
  }
  return undefined;
}

const REGEX_PRESETS: Record<string, string> = {
  emails: "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}",
  ipv4: "\\b(?:(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\b",
  urls: "https?:\\/\\/[^\\s\"'<>()\\]]+",
  uuids: "\\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\b",
};

function transformCase(input: string, style: string): string {
  if (style === "upper") return input.toUpperCase();
  if (style === "lower") return input.toLowerCase();
  if (style === "title") {
    return input.replace(
      /\b(\p{L})(\p{L}*)/gu,
      (_, first: string, rest: string) => first.toUpperCase() + rest.toLowerCase(),
    );
  }
  const parts = words(input).map((w) => w.toLowerCase());
  if (parts.length === 0) return "";
  if (style === "camel") {
    return (
      parts[0] +
      parts
        .slice(1)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join("")
    );
  }
  if (style === "pascal") {
    return parts.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
  }
  if (style === "snake") return parts.join("_");
  if (style === "kebab") return parts.join("-");
  return input;
}

function compressionLevel(params: OperationParams): 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 {
  return Math.round(numParam(params, "level", 6, 0, 9)) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
}

function bytesOrTextOutput(bytes: Uint8Array, outputAs: string): PipelineValue {
  if (outputAs === "text") {
    return textValue(toText(bytesValue(bytes), true));
  }
  return bytesValue(bytes);
}

async function digestBytes(bytes: Uint8Array, algorithm: "SHA-1" | "SHA-256" | "SHA-512"): Promise<string> {
  const digest = await getCrypto().subtle.digest(algorithm, toArrayBuffer(bytes));
  return bytesToHex(new Uint8Array(digest));
}

export const OPERATIONS: readonly OperationDefinition[] = [
  // =========================================================================
  // 1. Encode / Decode (12 operations)
  // =========================================================================
  {
    id: "base64-encode",
    name: "Base64 Encode",
    group: "Encode / Decode",
    description: "Encode text or raw bytes to standard or URL-safe Base64.",
    keywords: ["b64", "encode", "binary"],
    params: [
      { key: "urlSafe", label: "URL-safe (- _)", kind: "toggle", default: false },
      { key: "stripPadding", label: "Strip = padding", kind: "toggle", default: false },
    ],
    execute(value, params) {
      let encoded = bytesToBase64(toBytes(value));
      if (boolParam(params, "urlSafe", false)) {
        encoded = encoded.replace(/\+/g, "-").replace(/\//g, "_");
      }
      if (boolParam(params, "stripPadding", false)) {
        encoded = encoded.replace(/=+$/, "");
      }
      return textValue(encoded);
    },
  },
  {
    id: "base64-decode",
    name: "Base64 Decode",
    group: "Encode / Decode",
    description: "Decode standard or URL-safe Base64 to UTF-8 text or raw binary bytes.",
    keywords: ["b64", "decode", "base64url", "binary"],
    params: [
      {
        key: "outputAs",
        label: "Output as",
        kind: "select",
        default: "text",
        options: [
          { label: "UTF-8 text", value: "text" },
          { label: "Raw bytes", value: "bytes" },
        ],
      },
      { key: "stripDataUri", label: "Strip data: prefix", kind: "toggle", default: true },
    ],
    execute(value, params) {
      let raw = toText(value).trim();
      if (boolParam(params, "stripDataUri", true)) {
        raw = raw.replace(/^data:[^;,]+(?:;[^;,=]+=[^;,]+)*;base64,/i, "");
      }
      let decoded: Uint8Array;
      try {
        decoded = base64ToBytes(raw);
      } catch {
        throw new PipelineOperationError(
          "Input is not valid Base64.",
          "Check for URL-encoding (%2B, %2F, %3D) before Base64 Decode, or remove surrounding quotes.",
        );
      }
      const outputAs = strParam(params, "outputAs", "text");
      if (outputAs === "bytes") return bytesValue(decoded);
      try {
        return textValue(new TextDecoder("utf-8", { fatal: true }).decode(decoded));
      } catch {
        throw new PipelineOperationError(
          "Decoded Base64 bytes are binary, not valid UTF-8 text.",
          'Switch this step\'s "Output as" setting to "Raw bytes" (especially before Gunzip, Inflate, or Hex Encode).',
        );
      }
    },
  },
  {
    id: "url-encode",
    name: "URL Encode",
    group: "Encode / Decode",
    description: "Percent-encode text for URL query values or full URIs.",
    keywords: ["percent", "uri", "encodeURIComponent"],
    params: [
      {
        key: "mode",
        label: "Mode",
        kind: "select",
        default: "component",
        options: [
          { label: "Component (encodeURIComponent)", value: "component" },
          { label: "Full URI (encodeURI)", value: "uri" },
        ],
      },
    ],
    execute(value, params) {
      const input = toText(value);
      const mode = strParam(params, "mode", "component");
      return textValue(mode === "uri" ? encodeURI(input) : encodeURIComponent(input));
    },
  },
  {
    id: "url-decode",
    name: "URL Decode",
    group: "Encode / Decode",
    description: "Decode percent-encoded (%XX) URL strings.",
    keywords: ["percent", "uri", "decodeURIComponent", "querystring"],
    params: [{ key: "plusAsSpace", label: "Treat + as space", kind: "toggle", default: false }],
    execute(value, params) {
      const raw = toText(value);
      const normalized = boolParam(params, "plusAsSpace", false) ? raw.replace(/\+/g, " ") : raw;
      try {
        return textValue(decodeURIComponent(normalized));
      } catch {
        throw new PipelineOperationError(
          "Input contains an incomplete or malformed percent-escape (%XX).",
          "Verify that every % sign is followed by two hexadecimal digits (for example %20 or %3D).",
        );
      }
    },
  },
  {
    id: "hex-encode",
    name: "Hex Encode",
    group: "Encode / Decode",
    description: "Convert text or raw bytes into hexadecimal byte notation.",
    keywords: ["hexadecimal", "bytes", "base16"],
    params: [
      { key: "uppercase", label: "Uppercase", kind: "toggle", default: false },
      {
        key: "delimiter",
        label: "Separator",
        kind: "select",
        default: "none",
        options: [
          { label: "None", value: "none" },
          { label: "Space", value: "space" },
          { label: "Colon (:)", value: "colon" },
        ],
      },
    ],
    execute(value, params) {
      const bytes = toBytes(value);
      const upper = boolParam(params, "uppercase", false);
      const delimiter = strParam(params, "delimiter", "none");
      if (delimiter === "none") {
        const hex = bytesToHex(bytes);
        return textValue(upper ? hex.toUpperCase() : hex);
      }
      const sep = delimiter === "colon" ? ":" : " ";
      const parts = Array.from(bytes, (byte) => {
        const pair = byte.toString(16).padStart(2, "0");
        return upper ? pair.toUpperCase() : pair;
      });
      return textValue(parts.join(sep));
    },
  },
  {
    id: "hex-decode",
    name: "Hex Decode",
    group: "Encode / Decode",
    description: "Decode hexadecimal pairs to UTF-8 text or raw bytes.",
    keywords: ["hexadecimal", "unhex", "base16", "binary"],
    params: [
      {
        key: "outputAs",
        label: "Output as",
        kind: "select",
        default: "text",
        options: [
          { label: "UTF-8 text", value: "text" },
          { label: "Raw bytes", value: "bytes" },
        ],
      },
    ],
    execute(value, params) {
      const bytes = parseHexToBytes(toText(value));
      return bytesOrTextOutput(bytes, strParam(params, "outputAs", "text"));
    },
  },
  {
    id: "html-encode",
    name: "HTML Encode",
    group: "Encode / Decode",
    description: "Escape HTML special characters (&, <, >, \", ') into entities.",
    keywords: ["entities", "escape", "xss"],
    params: [],
    execute(value) {
      return textValue(escapeHtml(toText(value)));
    },
  },
  {
    id: "html-decode",
    name: "HTML Decode",
    group: "Encode / Decode",
    description: "Decode named and numeric HTML entities back into characters.",
    keywords: ["entities", "unescape"],
    params: [],
    execute(value) {
      return textValue(decodeHtmlEntities(toText(value)));
    },
  },
  {
    id: "unicode-escape",
    name: "Unicode Escape",
    group: "Encode / Decode",
    description: "Escape non-ASCII (or all) characters as \\uXXXX sequences.",
    keywords: ["utf16", "ascii", "escape"],
    params: [{ key: "escapeAll", label: "Escape ASCII too", kind: "toggle", default: false }],
    execute(value, params) {
      const input = toText(value);
      const escapeAll = boolParam(params, "escapeAll", false);
      let output = "";
      for (const ch of input) {
        const cp = ch.codePointAt(0) ?? 0;
        if (!escapeAll && cp >= 0x20 && cp <= 0x7e) {
          output += ch;
        } else if (cp <= 0xffff) {
          output += `\\u${cp.toString(16).padStart(4, "0")}`;
        } else {
          output += `\\u{${cp.toString(16)}}`;
        }
      }
      return textValue(output);
    },
  },
  {
    id: "unicode-unescape",
    name: "Unicode Unescape",
    group: "Encode / Decode",
    description: "Decode \\uXXXX, \\u{XXXXX}, and \\xXX escape sequences.",
    keywords: ["utf16", "unescape"],
    params: [],
    execute(value) {
      const input = toText(value);
      const unescaped = input.replace(
        /\\u\{([\da-f]+)\}|\\u([\da-f]{4})|\\x([\da-f]{2})/gi,
        (match, brace?: string, u4?: string, x2?: string) => {
          const hex = brace ?? u4 ?? x2;
          if (!hex) return match;
          const cp = Number.parseInt(hex, 16);
          return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
        },
      );
      return textValue(unescaped);
    },
  },
  {
    id: "utf8-decode",
    name: "UTF-8 Decode",
    group: "Encode / Decode",
    description: "Decode raw binary bytes into a UTF-8 text string.",
    keywords: ["bytes", "text", "string", "decoder"],
    params: [{ key: "fatal", label: "Strict UTF-8", kind: "toggle", default: true }],
    execute(value, params) {
      if (value.kind === "text") return value;
      return textValue(toText(value, boolParam(params, "fatal", true)));
    },
  },
  {
    id: "utf8-encode",
    name: "UTF-8 Encode",
    group: "Encode / Decode",
    description: "Convert a text string into raw UTF-8 bytes for binary operations.",
    keywords: ["bytes", "binary", "encoder"],
    params: [],
    execute(value) {
      return bytesValue(toBytes(value));
    },
  },

  // =========================================================================
  // 2. Compression (6 operations, powered by fflate)
  // =========================================================================
  {
    id: "gzip",
    name: "Gzip Compress",
    group: "Compression",
    description: "Compress text or bytes into a Gzip archive (magic bytes 1f 8b).",
    keywords: ["compress", "gz", "fflate"],
    params: [{ key: "level", label: "Level (0–9)", kind: "number", default: 6, min: 0, max: 9, step: 1 }],
    execute(value, params) {
      return bytesValue(gzipSync(toBytes(value), { level: compressionLevel(params) }));
    },
  },
  {
    id: "gunzip",
    name: "Gunzip Decompress",
    group: "Compression",
    description: "Decompress Gzip binary bytes (1f 8b header).",
    keywords: ["decompress", "ungzip", "gz", "fflate"],
    params: [
      {
        key: "outputAs",
        label: "Output as",
        kind: "select",
        default: "bytes",
        options: [
          { label: "Raw bytes", value: "bytes" },
          { label: "UTF-8 text", value: "text" },
        ],
      },
    ],
    execute(value, params) {
      const bytes = toBytes(value);
      try {
        const decompressed = gunzipSync(bytes);
        return bytesOrTextOutput(decompressed, strParam(params, "outputAs", "bytes"));
      } catch {
        throw new PipelineOperationError(
          "Input is not a valid Gzip stream.",
          'Ensure the input is raw Gzip bytes starting with 1f 8b. If it is Base64-encoded, add Base64 Decode with Output set to "Raw bytes" first.',
        );
      }
    },
  },
  {
    id: "deflate",
    name: "Deflate Compress",
    group: "Compression",
    description: "Compress text or bytes using raw DEFLATE (RFC 1951).",
    keywords: ["compress", "raw deflate", "saml"],
    params: [{ key: "level", label: "Level (0–9)", kind: "number", default: 6, min: 0, max: 9, step: 1 }],
    execute(value, params) {
      return bytesValue(deflateSync(toBytes(value), { level: compressionLevel(params) }));
    },
  },
  {
    id: "inflate",
    name: "Inflate Decompress",
    group: "Compression",
    description: "Decompress raw DEFLATE bytes (common in SAML payloads).",
    keywords: ["decompress", "raw inflate", "saml"],
    params: [
      {
        key: "outputAs",
        label: "Output as",
        kind: "select",
        default: "bytes",
        options: [
          { label: "Raw bytes", value: "bytes" },
          { label: "UTF-8 text", value: "text" },
        ],
      },
    ],
    execute(value, params) {
      const bytes = toBytes(value);
      try {
        const decompressed = inflateSync(bytes);
        return bytesOrTextOutput(decompressed, strParam(params, "outputAs", "bytes"));
      } catch {
        throw new PipelineOperationError(
          "Input is not a valid raw DEFLATE stream.",
          "If the data starts with 1f 8b use Gunzip; if it starts with 78 9c / 78 da use Zlib Decompress.",
        );
      }
    },
  },
  {
    id: "zlib-compress",
    name: "Zlib Compress",
    group: "Compression",
    description: "Compress text or bytes into a Zlib-wrapped stream (78 9c header).",
    keywords: ["compress", "zlib"],
    params: [{ key: "level", label: "Level (0–9)", kind: "number", default: 6, min: 0, max: 9, step: 1 }],
    execute(value, params) {
      return bytesValue(zlibSync(toBytes(value), { level: compressionLevel(params) }));
    },
  },
  {
    id: "zlib-decompress",
    name: "Zlib Decompress",
    group: "Compression",
    description: "Decompress a Zlib stream (header bytes 78 01 / 78 9c / 78 da).",
    keywords: ["decompress", "unzlib", "zlib"],
    params: [
      {
        key: "outputAs",
        label: "Output as",
        kind: "select",
        default: "bytes",
        options: [
          { label: "Raw bytes", value: "bytes" },
          { label: "UTF-8 text", value: "text" },
        ],
      },
    ],
    execute(value, params) {
      const bytes = toBytes(value);
      try {
        const decompressed = unzlibSync(bytes);
        return bytesOrTextOutput(decompressed, strParam(params, "outputAs", "bytes"));
      } catch {
        throw new PipelineOperationError(
          "Input is not a valid Zlib stream.",
          "Check the magic header bytes: 78 9c/78 da is Zlib, 1f 8b is Gzip, and headerless streams need Inflate.",
        );
      }
    },
  },

  // =========================================================================
  // 3. Structured Data (10 operations)
  // =========================================================================
  {
    id: "json-format",
    name: "JSON Format",
    group: "Structured Data",
    description: "Validate and pretty-print JSON with configurable indentation.",
    keywords: ["pretty", "beautify", "json"],
    params: [
      {
        key: "indent",
        label: "Indent",
        kind: "select",
        default: "2",
        options: [
          { label: "2 spaces", value: "2" },
          { label: "4 spaces", value: "4" },
          { label: "Tab", value: "tab" },
        ],
      },
    ],
    execute(value, params) {
      const indentSetting = strParam(params, "indent", "2");
      const indentation: JsonIndentation = indentSetting === "tab" ? "tab" : indentSetting === "4" ? 4 : 2;
      const result = transformJson(toText(value), { mode: "format", indentation });
      if (!result.ok) {
        throw new PipelineOperationError(
          result.error.message,
          "Verify the previous step outputs valid JSON text (no trailing commas or unescaped binary bytes).",
        );
      }
      return textValue(result.output);
    },
  },
  {
    id: "json-minify",
    name: "JSON Minify",
    group: "Structured Data",
    description: "Strip whitespace from valid JSON into a compact single line.",
    keywords: ["compact", "compress", "json"],
    params: [],
    execute(value) {
      const result = transformJson(toText(value), { mode: "minify", indentation: 2 });
      if (!result.ok) {
        throw new PipelineOperationError(
          result.error.message,
          "Fix the JSON syntax error in the input or previous step before minifying.",
        );
      }
      return textValue(result.output);
    },
  },
  {
    id: "json-sort-keys",
    name: "JSON Sort Keys",
    group: "Structured Data",
    description: "Sort JSON object keys alphabetically for clean diffs and comparison.",
    keywords: ["canonical", "order", "keys", "json"],
    params: [
      {
        key: "order",
        label: "Order",
        kind: "select",
        default: "asc",
        options: [
          { label: "A → Z", value: "asc" },
          { label: "Z → A", value: "desc" },
        ],
      },
      { key: "deep", label: "Sort nested objects", kind: "toggle", default: true },
    ],
    execute(value, params) {
      const parsed = parseJsonWithLocation(
        toText(value),
        "Decode or fix the input so it parses as valid JSON before sorting keys.",
      );
      const order = strParam(params, "order", "asc") === "desc" ? "desc" : "asc";
      const deep = boolParam(params, "deep", true);
      return textValue(JSON.stringify(sortJsonValue(parsed, order, deep), null, 2));
    },
  },
  {
    id: "json-extract",
    name: "JSON Extract Path",
    group: "Structured Data",
    description: "Extract a nested field using dot/bracket paths like data.items[0].id.",
    keywords: ["jsonpath", "query", "pluck", "pick", "field"],
    params: [
      {
        key: "path",
        label: "Path",
        kind: "text",
        default: "",
        placeholder: "e.g. data.items[0].id or users[*].email",
      },
      { key: "rawPrimitives", label: "Unquote strings", kind: "toggle", default: true },
    ],
    execute(value, params) {
      const parsed = parseJsonWithLocation(
        toText(value),
        "Ensure the previous step produces valid JSON before extracting a path.",
      );
      const path = strParam(params, "path", "");
      const tokens = parseJsonPath(path);
      const extracted = evaluateJsonPath(parsed, tokens);
      if (extracted === undefined) {
        let hint =
          "Check spelling, letter case, and array indices (e.g. items[0].name). Inspect the previous step's output to see available keys.";
        if (isRecord(parsed)) {
          const keys = Object.keys(parsed);
          if (keys.length > 0) {
            const preview = keys.slice(0, 5).join(", ");
            const more = keys.length > 5 ? `, +${keys.length - 5} more` : "";
            hint = `Available top-level keys: ${preview}${more}. Check spelling, letter case, or nested path in the Configure tab.`;
          }
        } else if (Array.isArray(parsed)) {
          hint = `The root JSON value is an array of ${parsed.length} ${parsed.length === 1 ? "item" : "items"} — try a path starting with [0] or [*] in the Configure tab.`;
        }
        throw new PipelineOperationError(`Path "${path}" was not found in the JSON data.`, hint);
      }
      if (boolParam(params, "rawPrimitives", true) && typeof extracted === "string") {
        return textValue(extracted);
      }
      return textValue(JSON.stringify(extracted, null, 2));
    },
  },
  {
    id: "json-escape",
    name: "JSON Escape String",
    group: "Structured Data",
    description: "Escape text into a JSON-safe string literal.",
    keywords: ["stringify", "escape", "quote"],
    params: [{ key: "stripQuotes", label: "Omit outer quotes", kind: "toggle", default: false }],
    execute(value, params) {
      const escaped = JSON.stringify(toText(value));
      return textValue(boolParam(params, "stripQuotes", false) ? escaped.slice(1, -1) : escaped);
    },
  },
  {
    id: "json-unescape",
    name: "JSON Unescape String",
    group: "Structured Data",
    description: "Unescape a JSON-encoded string literal back to plain text.",
    keywords: ["unescape", "unquote"],
    params: [],
    execute(value) {
      const raw = toText(value).trim();
      if (!raw) return textValue("");
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed === "string") return textValue(parsed);
        throw new Error("not string");
      } catch {
        try {
          const wrapped = JSON.parse(`"${raw.replace(/\\?"/g, (m) => (m === '"' ? '\\"' : m))}"`);
          if (typeof wrapped === "string") return textValue(wrapped);
        } catch {
          // Fall through to descriptive error.
        }
        throw new PipelineOperationError(
          "Input is not a valid JSON-escaped string.",
          'Wrap the string in double quotes or verify escape sequences like \\n, \\t, and \\".',
        );
      }
    },
  },
  {
    id: "json-to-yaml",
    name: "JSON → YAML",
    group: "Structured Data",
    description: "Convert valid JSON into clean YAML.",
    keywords: ["yml", "convert", "yaml"],
    params: [
      {
        key: "indent",
        label: "Indent",
        kind: "select",
        default: "2",
        options: [
          { label: "2 spaces", value: "2" },
          { label: "4 spaces", value: "4" },
        ],
      },
    ],
    execute(value, params) {
      const parsed = parseJsonWithLocation(toText(value), "Fix JSON syntax before converting to YAML.");
      const indent = strParam(params, "indent", "2") === "4" ? 4 : 2;
      return textValue(dumpYaml(parsed, { indent, lineWidth: 100, noRefs: true }).trimEnd());
    },
  },
  {
    id: "yaml-to-json",
    name: "YAML → JSON",
    group: "Structured Data",
    description: "Parse YAML documents into formatted JSON.",
    keywords: ["yml", "convert", "json"],
    params: [
      {
        key: "indent",
        label: "Indent",
        kind: "select",
        default: "2",
        options: [
          { label: "2 spaces", value: "2" },
          { label: "4 spaces", value: "4" },
        ],
      },
    ],
    execute(value, params) {
      const raw = toText(value);
      if (!raw.trim()) {
        throw new PipelineOperationError("YAML input is empty.", "Provide YAML text to convert into JSON.");
      }
      try {
        const parsed = loadYaml(raw);
        const indent = strParam(params, "indent", "2") === "4" ? 4 : 2;
        return textValue(JSON.stringify(parsed ?? null, null, indent));
      } catch (error) {
        const detail = error instanceof Error ? error.message.split("\n")[0] : "Invalid YAML syntax.";
        throw new PipelineOperationError(
          `Could not parse YAML: ${detail}`,
          "Check indentation (spaces, not tabs) and colons in the YAML input.",
        );
      }
    },
  },
  {
    id: "csv-to-json",
    name: "CSV → JSON",
    group: "Structured Data",
    description: "Parse delimited CSV rows with headers into a JSON array of objects.",
    keywords: ["tsv", "table", "spreadsheet", "delimited"],
    params: [
      {
        key: "delimiter",
        label: "Delimiter",
        kind: "select",
        default: ",",
        options: [
          { label: "Comma (,)", value: "," },
          { label: "Semicolon (;)", value: ";" },
          { label: "Tab (\\t)", value: "\t" },
          { label: "Pipe (|)", value: "|" },
        ],
      },
    ],
    execute(value, params) {
      const delimiter = strParam(params, "delimiter", ",") as CsvDelimiter;
      const result = convertCsvToJson(toText(value), { delimiter });
      if (!result.ok) {
        throw new PipelineOperationError(
          result.error.message,
          "Verify that the first line contains unique column headers and every row matches the selected delimiter.",
        );
      }
      return textValue(result.output);
    },
  },
  {
    id: "json-to-csv",
    name: "JSON → CSV",
    group: "Structured Data",
    description: "Flatten a JSON object or array of objects into CSV rows.",
    keywords: ["table", "spreadsheet", "export", "csv"],
    params: [
      {
        key: "delimiter",
        label: "Delimiter",
        kind: "select",
        default: ",",
        options: [
          { label: "Comma (,)", value: "," },
          { label: "Semicolon (;)", value: ";" },
          { label: "Tab (\\t)", value: "\t" },
          { label: "Pipe (|)", value: "|" },
        ],
      },
    ],
    execute(value, params) {
      const delimiter = strParam(params, "delimiter", ",") as CsvDelimiter;
      const result = convertJsonToCsv(toText(value), { delimiter, repairMode: "off" });
      if (!result.ok) {
        throw new PipelineOperationError(
          result.error.message,
          "Provide a JSON object or an array of JSON objects (use JSON Extract Path first if the rows are nested).",
        );
      }
      return textValue(result.output);
    },
  },

  // =========================================================================
  // 4. Tokens & Web (4 operations)
  // =========================================================================
  {
    id: "jwt-decode",
    name: "JWT Decode",
    group: "Tokens & Web",
    description: "Decode a JSON Web Token's Base64URL header and payload into JSON.",
    keywords: ["token", "bearer", "oauth", "auth", "jws"],
    params: [
      {
        key: "section",
        label: "Output",
        kind: "select",
        default: "both",
        options: [
          { label: "Header + Payload", value: "both" },
          { label: "Payload only", value: "payload" },
          { label: "Header only", value: "header" },
        ],
      },
    ],
    execute(value, params) {
      const raw = toText(value)
        .trim()
        .replace(/^Bearer\s+/i, "");
      try {
        const decoded = decodeJwt(raw);
        const section = strParam(params, "section", "both");
        const output =
          section === "payload"
            ? decoded.payload
            : section === "header"
              ? decoded.header
              : { header: decoded.header, payload: decoded.payload, signature: decoded.signature };
        return textValue(JSON.stringify(output, null, 2));
      } catch (error) {
        throw new PipelineOperationError(
          error instanceof Error ? error.message : "Input is not a valid JWT.",
          "Provide a three-part dot-separated JWT (header.payload.signature). An optional 'Bearer ' prefix is stripped automatically.",
        );
      }
    },
  },
  {
    id: "query-to-json",
    name: "Query String → JSON",
    group: "Tokens & Web",
    description: "Parse a URL or query string (a=1&b=2) into formatted JSON.",
    keywords: ["url", "params", "searchparams", "querystring"],
    params: [],
    execute(value) {
      const raw = toText(value).trim();
      if (!raw) return textValue("{}");
      let query = raw;
      const questionIndex = raw.indexOf("?");
      if (questionIndex !== -1) {
        query = raw.slice(questionIndex + 1);
      }
      const hashIndex = query.indexOf("#");
      if (hashIndex !== -1) {
        query = query.slice(0, hashIndex);
      }
      const searchParams = new URLSearchParams(query);
      const output: Record<string, string | string[]> = {};
      for (const [key, val] of searchParams.entries()) {
        if (Object.hasOwn(output, key)) {
          const existing = output[key];
          output[key] = Array.isArray(existing) ? [...existing, val] : [existing, val];
        } else {
          output[key] = val;
        }
      }
      return textValue(JSON.stringify(output, null, 2));
    },
  },
  {
    id: "strip-ansi",
    name: "Strip ANSI Codes",
    group: "Tokens & Web",
    description: "Remove terminal ANSI color and cursor escape sequences from logs.",
    keywords: ["terminal", "color", "escape", "logs", "clean"],
    params: [],
    execute(value) {
      const cleaned = toText(value).replace(
        // Matches standard CSI (\x1b[...m) and OSC (\x1b]...BEL/ST) sequences.
        // eslint-disable-next-line no-control-regex
        /\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)|[@-Z\\-_])/g,
        "",
      );
      return textValue(cleaned);
    },
  },
  {
    id: "http-headers-to-json",
    name: "HTTP Headers → JSON",
    group: "Tokens & Web",
    description: "Parse raw HTTP Key: Value header lines into structured JSON.",
    keywords: ["headers", "http", "request", "response"],
    params: [{ key: "lowercaseKeys", label: "Lowercase header names", kind: "toggle", default: false }],
    execute(value, params) {
      const lines = toText(value).split(/\r?\n/);
      const lower = boolParam(params, "lowercaseKeys", false);
      const headers: Record<string, string | string[]> = {};
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (/^(?:HTTP\/\d(?:\.\d)?\s+\d{3}|(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\S+\s+HTTP\/)/i.test(trimmed)) {
          continue;
        }
        const colon = trimmed.indexOf(":");
        if (colon <= 0) continue;
        const rawKey = trimmed.slice(0, colon).trim();
        const key = lower ? rawKey.toLowerCase() : rawKey;
        const val = trimmed.slice(colon + 1).trim();
        if (Object.hasOwn(headers, key)) {
          const existing = headers[key];
          headers[key] = Array.isArray(existing) ? [...existing, val] : [existing, val];
        } else {
          headers[key] = val;
        }
      }
      return textValue(JSON.stringify(headers, null, 2));
    },
  },

  // =========================================================================
  // 5. Text & Regex (7 operations)
  // =========================================================================
  {
    id: "regex-extract",
    name: "Regex Extract",
    group: "Text & Regex",
    description: "Extract all matches using built-in presets (Emails, IPv4, URLs, UUIDs) or a custom regex.",
    keywords: ["match", "grep", "emails", "ips", "urls", "pattern"],
    params: [
      {
        key: "preset",
        label: "Preset",
        kind: "select",
        default: "emails",
        options: [
          { label: "Emails", value: "emails" },
          { label: "IPv4 addresses", value: "ipv4" },
          { label: "URLs", value: "urls" },
          { label: "UUIDs", value: "uuids" },
          { label: "Custom pattern", value: "custom" },
        ],
      },
      { key: "pattern", label: "Custom regex", kind: "text", default: "", placeholder: "e.g. user_[0-9]+" },
      { key: "flags", label: "Flags", kind: "text", default: "gi", placeholder: "gi" },
      { key: "unique", label: "Unique matches only", kind: "toggle", default: false },
    ],
    execute(value, params) {
      const preset = strParam(params, "preset", "emails");
      const pattern = preset === "custom" ? strParam(params, "pattern", "") : (REGEX_PRESETS[preset] ?? "");
      if (!pattern) {
        throw new PipelineOperationError(
          "Regex pattern is empty.",
          'Choose a built-in preset or enter a regular expression pattern (for example "\\b\\d{4}\\b").',
        );
      }
      const rawFlags = strParam(params, "flags", "gi");
      const flags = rawFlags.includes("g") ? rawFlags : `${rawFlags}g`;
      let regex: RegExp;
      try {
        regex = new RegExp(pattern, flags);
      } catch (error) {
        throw new PipelineOperationError(
          error instanceof Error ? error.message : "Invalid regular expression.",
          "Check for unescaped brackets, parentheses, or unsupported regex flags (valid flags: g, i, m, s, u).",
        );
      }
      const text = toText(value);
      const matches: string[] = [];
      let match = regex.exec(text);
      while (match !== null) {
        matches.push(match[0]);
        if (match[0].length === 0) {
          regex.lastIndex += 1;
        }
        match = regex.exec(text);
      }
      const unique = boolParam(params, "unique", false);
      const finalMatches = unique ? [...new Set(matches)] : matches;
      return textValue(finalMatches.join("\n"));
    },
  },
  {
    id: "regex-replace",
    name: "Regex Replace",
    group: "Text & Regex",
    description: "Find and replace text using a regular expression pattern.",
    keywords: ["substitute", "sed", "replace", "find"],
    params: [
      { key: "pattern", label: "Pattern", kind: "text", default: "", placeholder: "e.g. \\s+" },
      {
        key: "replacement",
        label: "Replace with",
        kind: "text",
        default: "",
        placeholder: "Replacement (supports $1)",
      },
      { key: "flags", label: "Flags", kind: "text", default: "g", placeholder: "g" },
    ],
    execute(value, params) {
      const pattern = strParam(params, "pattern", "");
      if (!pattern) return textValue(toText(value));
      const replacement = unescapeControlShorthand(strParam(params, "replacement", ""));
      const flags = strParam(params, "flags", "g");
      let regex: RegExp;
      try {
        regex = new RegExp(pattern, flags);
      } catch (error) {
        throw new PipelineOperationError(
          error instanceof Error ? error.message : "Invalid regular expression.",
          "Check for unescaped special characters or invalid flags.",
        );
      }
      return textValue(toText(value).replace(regex, replacement));
    },
  },
  {
    id: "split-join",
    name: "Split & Join",
    group: "Text & Regex",
    description: "Split text on a delimiter and rejoin with another (supports \\n and \\t).",
    keywords: ["delimiter", "csv", "lines", "rejoin"],
    params: [
      { key: "splitBy", label: "Split by", kind: "text", default: ",", placeholder: ", or \\n" },
      { key: "joinBy", label: "Join with", kind: "text", default: "\\n", placeholder: "\\n or ," },
      { key: "trimItems", label: "Trim items", kind: "toggle", default: true },
      { key: "dropEmpty", label: "Drop empty", kind: "toggle", default: true },
    ],
    execute(value, params) {
      const splitBy = unescapeControlShorthand(strParam(params, "splitBy", ","));
      const joinBy = unescapeControlShorthand(strParam(params, "joinBy", "\\n"));
      const trimItems = boolParam(params, "trimItems", true);
      const dropEmpty = boolParam(params, "dropEmpty", true);
      let items = toText(value).split(splitBy);
      if (trimItems) items = items.map((item) => item.trim());
      if (dropEmpty) items = items.filter((item) => item.length > 0);
      return textValue(items.join(joinBy));
    },
  },
  {
    id: "sort-lines",
    name: "Sort Lines",
    group: "Text & Regex",
    description: "Sort lines alphabetically or numerically.",
    keywords: ["order", "alphabetical", "lines"],
    params: [
      {
        key: "direction",
        label: "Direction",
        kind: "select",
        default: "asc",
        options: [
          { label: "A → Z (Ascending)", value: "asc" },
          { label: "Z → A (Descending)", value: "desc" },
        ],
      },
      { key: "numeric", label: "Numeric order", kind: "toggle", default: false },
      { key: "caseSensitive", label: "Case-sensitive", kind: "toggle", default: false },
    ],
    execute(value, params) {
      const lines = toText(value).split(/\r?\n/);
      const direction = strParam(params, "direction", "asc");
      const numeric = boolParam(params, "numeric", false);
      const caseSensitive = boolParam(params, "caseSensitive", false);
      const sorted = [...lines].sort((a, b) => {
        const cmp = a.localeCompare(b, undefined, {
          numeric,
          sensitivity: caseSensitive ? "variant" : "base",
        });
        return direction === "desc" ? -cmp : cmp;
      });
      return textValue(sorted.join("\n"));
    },
  },
  {
    id: "dedupe-lines",
    name: "Deduplicate Lines",
    group: "Text & Regex",
    description: "Remove duplicate lines while preserving first-seen order.",
    keywords: ["unique", "uniq", "dedupe", "lines"],
    params: [
      { key: "caseSensitive", label: "Case-sensitive", kind: "toggle", default: true },
      { key: "ignoreEmpty", label: "Drop empty lines", kind: "toggle", default: false },
    ],
    execute(value, params) {
      const lines = toText(value).split(/\r?\n/);
      const caseSensitive = boolParam(params, "caseSensitive", true);
      const ignoreEmpty = boolParam(params, "ignoreEmpty", false);
      const seen = new Set<string>();
      const output: string[] = [];
      for (const line of lines) {
        if (ignoreEmpty && line.trim() === "") continue;
        const key = caseSensitive ? line : line.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        output.push(line);
      }
      return textValue(output.join("\n"));
    },
  },
  {
    id: "trim-lines",
    name: "Trim Lines",
    group: "Text & Regex",
    description: "Trim leading and trailing whitespace on every line.",
    keywords: ["whitespace", "clean", "strip"],
    params: [{ key: "dropEmpty", label: "Remove blank lines", kind: "toggle", default: false }],
    execute(value, params) {
      let lines = toText(value)
        .split(/\r?\n/)
        .map((line) => line.trim());
      if (boolParam(params, "dropEmpty", false)) {
        lines = lines.filter((line) => line.length > 0);
      }
      return textValue(lines.join("\n"));
    },
  },
  {
    id: "case-transform",
    name: "Case Transform",
    group: "Text & Regex",
    description: "Convert text to UPPER, lower, Title, camelCase, snake_case, or kebab-case.",
    keywords: ["uppercase", "lowercase", "camelcase", "snakecase", "kebabcase"],
    params: [
      {
        key: "style",
        label: "Style",
        kind: "select",
        default: "lower",
        options: [
          { label: "UPPERCASE", value: "upper" },
          { label: "lowercase", value: "lower" },
          { label: "Title Case", value: "title" },
          { label: "camelCase", value: "camel" },
          { label: "PascalCase", value: "pascal" },
          { label: "snake_case", value: "snake" },
          { label: "kebab-case", value: "kebab" },
        ],
      },
      { key: "perLine", label: "Transform each line", kind: "toggle", default: true },
    ],
    execute(value, params) {
      const style = strParam(params, "style", "lower");
      const perLine = boolParam(params, "perLine", true);
      const input = toText(value);
      if (!perLine) return textValue(transformCase(input, style));
      return textValue(
        input
          .split(/\r?\n/)
          .map((line) => transformCase(line, style))
          .join("\n"),
      );
    },
  },

  // =========================================================================
  // 6. Crypto & Hash (7 operations)
  // =========================================================================
  {
    id: "sha256",
    name: "SHA-256 Hash",
    group: "Crypto & Hash",
    description: "Compute the SHA-256 hex digest of text or raw bytes using Web Crypto.",
    keywords: ["hash", "digest", "checksum", "sha"],
    params: [],
    async execute(value) {
      return textValue(await digestBytes(toBytes(value), "SHA-256"));
    },
  },
  {
    id: "sha512",
    name: "SHA-512 Hash",
    group: "Crypto & Hash",
    description: "Compute the SHA-512 hex digest of text or raw bytes using Web Crypto.",
    keywords: ["hash", "digest", "checksum", "sha"],
    params: [],
    async execute(value) {
      return textValue(await digestBytes(toBytes(value), "SHA-512"));
    },
  },
  {
    id: "sha1",
    name: "SHA-1 Hash",
    group: "Crypto & Hash",
    description: "Compute the SHA-1 hex digest of text or raw bytes (for legacy checksums).",
    keywords: ["hash", "digest", "checksum", "sha"],
    params: [],
    async execute(value) {
      return textValue(await digestBytes(toBytes(value), "SHA-1"));
    },
  },
  {
    id: "md5",
    name: "MD5 Hash",
    group: "Crypto & Hash",
    description: "Compute the MD5 hex checksum of text or raw bytes.",
    keywords: ["hash", "digest", "checksum"],
    params: [],
    execute(value) {
      const bytes = toBytes(value);
      return textValue(md5(bytes));
    },
  },
  {
    id: "hmac-sha256",
    name: "HMAC-SHA256",
    group: "Crypto & Hash",
    description: "Sign text or raw bytes with a shared secret key using HMAC-SHA256.",
    keywords: ["signature", "webhook", "mac", "auth"],
    params: [
      { key: "secret", label: "Secret key", kind: "text", default: "", placeholder: "Enter shared secret" },
      {
        key: "encoding",
        label: "Output encoding",
        kind: "select",
        default: "hex",
        options: [
          { label: "Hex", value: "hex" },
          { label: "Base64", value: "base64" },
        ],
      },
    ],
    async execute(value, params) {
      const secret = strParam(params, "secret", "");
      if (!secret) {
        throw new PipelineOperationError(
          "HMAC-SHA256 requires a secret key.",
          'Open the Configure tab and enter a non-empty value in the "Secret key" field.',
        );
      }
      const keyBytes = textEncoder.encode(secret);
      const cryptoKey = await getCrypto().subtle.importKey(
        "raw",
        toArrayBuffer(keyBytes),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const signature = new Uint8Array(await getCrypto().subtle.sign("HMAC", cryptoKey, toArrayBuffer(toBytes(value))));
      const encoding = strParam(params, "encoding", "hex");
      return textValue(encoding === "base64" ? bytesToBase64(signature) : bytesToHex(signature));
    },
  },
  {
    id: "xor",
    name: "XOR Cipher",
    group: "Crypto & Hash",
    description: "Apply repeating-key bitwise XOR with a UTF-8 or hex key.",
    keywords: ["cipher", "bitwise", "encrypt", "decrypt"],
    params: [
      { key: "key", label: "Key", kind: "text", default: "", placeholder: "e.g. secret or 2a3f" },
      {
        key: "keyFormat",
        label: "Key format",
        kind: "select",
        default: "utf8",
        options: [
          { label: "UTF-8 text", value: "utf8" },
          { label: "Hex bytes", value: "hex" },
        ],
      },
      {
        key: "outputAs",
        label: "Output as",
        kind: "select",
        default: "bytes",
        options: [
          { label: "Raw bytes", value: "bytes" },
          { label: "UTF-8 text", value: "text" },
          { label: "Hex string", value: "hex" },
        ],
      },
    ],
    execute(value, params) {
      const keyStr = strParam(params, "key", "");
      const keyFormat = strParam(params, "keyFormat", "utf8");
      const keyBytes = keyFormat === "hex" ? parseHexToBytes(keyStr) : textEncoder.encode(keyStr);
      if (keyBytes.length === 0) {
        throw new PipelineOperationError(
          "XOR Cipher requires a key.",
          'Open the Configure tab and enter a UTF-8 string or hex byte key (e.g. 42 or secret) in the "Key" field.',
        );
      }
      const inputBytes = toBytes(value);
      const output = new Uint8Array(inputBytes.length);
      for (let index = 0; index < inputBytes.length; index += 1) {
        output[index] = inputBytes[index] ^ keyBytes[index % keyBytes.length];
      }
      const outputAs = strParam(params, "outputAs", "bytes");
      if (outputAs === "hex") return textValue(bytesToHex(output));
      return bytesOrTextOutput(output, outputAs);
    },
  },
  {
    id: "rot13",
    name: "ROT13",
    group: "Crypto & Hash",
    description: "Rotate ASCII letters A–Z and a–z by 13 places.",
    keywords: ["caesar", "cipher", "rotate"],
    params: [],
    execute(value) {
      const input = toText(value);
      const rotated = input.replace(/[A-Za-z]/g, (ch) => {
        const base = ch <= "Z" ? 65 : 97;
        return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base);
      });
      return textValue(rotated);
    },
  },
];

export const OPERATION_MAP: ReadonlyMap<string, OperationDefinition> = new Map(
  OPERATIONS.map((operation) => [operation.id, operation]),
);

export function getOperation(opId: string): OperationDefinition | undefined {
  return OPERATION_MAP.get(opId);
}

export function getDefaultParams(operation: OperationDefinition): OperationParams {
  const defaults: OperationParams = {};
  for (const param of operation.params) {
    defaults[param.key] = param.default;
  }
  return defaults;
}

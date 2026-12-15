import { gzipSync } from "fflate";

import { base64ToBytes, bytesToBase64 } from "../../lib/devtools/shared/encoding.ts";
import { createRecipeStep, type RecipeStep } from "./engine.ts";
import { type OperationParams, type PipelineValue } from "./operations.ts";

export type ValueDetectionSummary = {
  readonly label: string;
  readonly language?: string;
  readonly detail: string;
};

export type NextStepSuggestion = {
  readonly id: string;
  readonly opId: string;
  readonly label: string;
  readonly reason: string;
  readonly params?: OperationParams;
  readonly confidence: number;
};

export type StarterRecipe = {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly sampleInput: string;
  readonly steps: readonly RecipeStep[];
};

function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function isZlibBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 2 || bytes[0] !== 0x78) return false;
  return bytes[1] === 0x01 || bytes[1] === 0x5e || bytes[1] === 0x9c || bytes[1] === 0xda;
}

function isPrintableUtf8(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    let controlCount = 0;
    for (let index = 0; index < decoded.length; index += 1) {
      const code = decoded.charCodeAt(index);
      if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
        controlCount += 1;
      }
    }
    return controlCount / Math.max(1, decoded.length) < 0.05;
  } catch {
    return false;
  }
}

function looksLikeJwt(trimmed: string): boolean {
  const token = trimmed.replace(/^Bearer\s+/i, "");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0].length < 8 || parts[1].length < 8) return false;
  if (!parts.every((part) => /^[A-Za-z0-9_-]*$/.test(part))) return false;
  try {
    const header = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(base64ToBytes(parts[0]))) as unknown;
    return header !== null && typeof header === "object" && !Array.isArray(header);
  } catch {
    return false;
  }
}

function looksLikeUrlEncoded(text: string): boolean {
  const matches = text.match(/%[0-9A-Fa-f]{2}/g);
  if (!matches || matches.length < 1) return false;
  try {
    const decoded = decodeURIComponent(text);
    return decoded !== text;
  } catch {
    return false;
  }
}

function looksLikeHex(trimmed: string): boolean {
  const cleaned = trimmed.replace(/0x/gi, "").replace(/[\s:,\-_]/g, "");
  return cleaned.length >= 8 && cleaned.length % 2 === 0 && /^[\da-f]+$/i.test(cleaned);
}

function tryPeekBase64(trimmed: string): Uint8Array | null {
  const stripped = trimmed.replace(/^data:[^;,]+(?:;[^;,=]+=[^;,]+)*;base64,/i, "").replace(/\s/g, "");
  if (stripped.length < 8 || stripped.length % 4 === 1) return null;
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(stripped)) return null;
  // Avoid false positives on plain English words without base64 cues.
  const hasBase64Cue =
    stripped.endsWith("=") ||
    /[+/0-9_-]/.test(stripped) ||
    (/[A-Z]/.test(stripped) && /[a-z]/.test(stripped) && stripped.length >= 16);
  if (!hasBase64Cue) return null;
  try {
    const decoded = base64ToBytes(stripped);
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

function tryParseJson(trimmed: string): { ok: true; compact: boolean; value: unknown } | { ok: false } {
  if (!(trimmed.startsWith("{") && trimmed.endsWith("}")) && !(trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    return { ok: false };
  }
  try {
    const value: unknown = JSON.parse(trimmed);
    const compact = !trimmed.includes("\n") || trimmed === JSON.stringify(value);
    return { ok: true, compact, value };
  } catch {
    return { ok: false };
  }
}

function looksLikeHtmlEntities(text: string): boolean {
  return /&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/i.test(text);
}

function looksLikeAnsi(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /\u001B\[[0-?]*[ -/]*[@-~]/.test(text);
}

function looksLikeQueryString(trimmed: string): boolean {
  if (trimmed.includes("\n")) return false;
  if (/^https?:\/\/\S+\?\S+=\S+/i.test(trimmed)) return true;
  return /^[^?=&\s]+=[^&\s]*(?:&[^?=&\s]+=[^&\s]*)+$/.test(trimmed);
}

function looksLikeCsv(trimmed: string): boolean {
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return false;
  const firstCommas = (lines[0].match(/,/g) ?? []).length;
  if (firstCommas < 1) return false;
  return lines.slice(1, 5).every((line) => (line.match(/,/g) ?? []).length === firstCommas);
}

function looksLikeYaml(trimmed: string): boolean {
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return false;
  const lines = trimmed.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith("#"));
  if (lines.length < 2) return false;
  const yamlKeyLines = lines.filter((line) => /^\s*(?:-\s+)?[A-Za-z0-9_-]+:\s*/.test(line));
  return yamlKeyLines.length >= Math.max(2, Math.floor(lines.length * 0.6));
}

export function detectValueSummary(value: PipelineValue): ValueDetectionSummary {
  if (value.kind === "bytes") {
    const bytes = value.bytes;
    if (bytes.length === 0) return { label: "Empty binary", detail: "0 bytes" };
    if (isGzipBytes(bytes)) return { label: "Gzip binary", detail: "Header 1f 8b" };
    if (isZlibBytes(bytes)) {
      return { label: "Zlib binary", detail: `Header 78 ${bytes[1].toString(16).padStart(2, "0")}` };
    }
    if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return { label: "PNG binary", detail: "Image bytes" };
    }
    if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
      return { label: "PDF binary", detail: "Document bytes" };
    }
    if (isPrintableUtf8(bytes)) {
      return { label: "UTF-8 bytes", detail: "Valid UTF-8 buffer" };
    }
    return { label: "Raw binary", detail: "Binary bytes" };
  }

  const trimmed = value.text.trim();
  if (!trimmed) return { label: "Empty", detail: "No content" };
  if (looksLikeJwt(trimmed)) return { label: "JWT", language: "jwt", detail: "3-part Base64URL token" };
  const json = tryParseJson(trimmed);
  if (json.ok) {
    return { label: "JSON", language: "json", detail: json.compact ? "Compact JSON" : "Formatted JSON" };
  }
  if (looksLikeAnsi(value.text)) return { label: "ANSI log", detail: "Contains terminal color codes" };
  if (looksLikeUrlEncoded(trimmed))
    return { label: "URL-encoded", language: "url-encoded", detail: "Contains %xx escapes" };
  if (looksLikeHtmlEntities(trimmed)) return { label: "HTML entities", language: "html", detail: "Escaped entities" };
  if (looksLikeHex(trimmed)) return { label: "Hex", detail: "Hexadecimal bytes" };
  if (tryPeekBase64(trimmed)) return { label: "Base64", detail: "Valid Base64 payload" };
  if (looksLikeQueryString(trimmed)) return { label: "Query string", language: "url", detail: "Key-value URL params" };
  if (looksLikeCsv(trimmed)) return { label: "CSV", language: "csv", detail: "Delimited tabular rows" };
  if (looksLikeYaml(trimmed)) return { label: "YAML", language: "yaml", detail: "Structured YAML" };
  if (/^<!doctype html|^<html|^<[a-z][\w-]*[\s>]/i.test(trimmed)) {
    return { label: "HTML / XML", language: "html", detail: "Markup text" };
  }
  return { label: "Plain text", detail: "UTF-8 text" };
}

export function suggestNextOperations(value: PipelineValue, recentOpIds: readonly string[] = []): NextStepSuggestion[] {
  const suggestions: NextStepSuggestion[] = [];
  const lastOp = recentOpIds.at(-1);

  if (value.kind === "bytes") {
    const bytes = value.bytes;
    if (bytes.length === 0) return [];
    if (isGzipBytes(bytes)) {
      suggestions.push({
        id: "suggest-gunzip",
        opId: "gunzip",
        label: "Add Gunzip",
        reason: "Detected Gzip header bytes (1f 8b) — Add Gunzip",
        params: { outputAs: "bytes" },
        confidence: 99,
      });
    } else if (isZlibBytes(bytes)) {
      const second = bytes[1].toString(16).padStart(2, "0");
      suggestions.push({
        id: "suggest-unzlib",
        opId: "zlib-decompress",
        label: "Add Zlib Decompress",
        reason: `Detected Zlib header bytes (78 ${second}) — Add Zlib Decompress`,
        params: { outputAs: "bytes" },
        confidence: 97,
      });
    }

    if (isPrintableUtf8(bytes) && lastOp !== "utf8-encode") {
      suggestions.push({
        id: "suggest-utf8-decode",
        opId: "utf8-decode",
        label: "Add UTF-8 Decode",
        reason: "Binary output is valid UTF-8 text — Add UTF-8 Decode",
        params: { fatal: true },
        confidence: isGzipBytes(bytes) || isZlibBytes(bytes) ? 40 : 94,
      });
    }

    if (suggestions.length < 3 && lastOp !== "base64-decode") {
      suggestions.push({
        id: "suggest-base64-encode",
        opId: "base64-encode",
        label: "Add Base64 Encode",
        reason: "Encode binary bytes to portable Base64 text",
        params: { urlSafe: false, stripPadding: false },
        confidence: 45,
      });
    }

    if (suggestions.length < 3 && lastOp !== "hex-decode") {
      suggestions.push({
        id: "suggest-hex-encode",
        opId: "hex-encode",
        label: "Add Hex Encode",
        reason: "Convert binary bytes into a hexadecimal string",
        params: { uppercase: false, delimiter: "none" },
        confidence: 40,
      });
    }

    return suggestions.sort((a, b) => b.confidence - a.confidence).slice(0, 3);
  }

  const text = value.text;
  const trimmed = text.trim();
  if (!trimmed) return [];

  if (looksLikeJwt(trimmed) && lastOp !== "jwt-decode") {
    suggestions.push({
      id: "suggest-jwt-decode",
      opId: "jwt-decode",
      label: "Add JWT Decode",
      reason: "Detected 3-part JWT token (eyJ…) — Add JWT Decode",
      params: { section: "both" },
      confidence: 98,
    });
  }

  if (looksLikeUrlEncoded(trimmed) && lastOp !== "url-encode") {
    suggestions.push({
      id: "suggest-url-decode",
      opId: "url-decode",
      label: "Add URL Decode",
      reason: "Detected percent-encoded sequences (%xx) — Add URL Decode",
      params: { plusAsSpace: false },
      confidence: 95,
    });
  }

  if (looksLikeAnsi(text) && lastOp !== "strip-ansi") {
    suggestions.push({
      id: "suggest-strip-ansi",
      opId: "strip-ansi",
      label: "Add Strip ANSI",
      reason: "Detected terminal ANSI escape codes — Add Strip ANSI Codes",
      confidence: 94,
    });
  }

  const json = tryParseJson(trimmed);
  if (json.ok) {
    if (json.compact && lastOp !== "json-minify") {
      suggestions.push({
        id: "suggest-json-format",
        opId: "json-format",
        label: "Add JSON Format",
        reason: "Detected compact JSON — Add JSON Format",
        params: { indent: "2" },
        confidence: 92,
      });
    }
    suggestions.push({
      id: "suggest-json-extract",
      opId: "json-extract",
      label: "Add JSON Extract",
      reason: "Extract a specific nested field from this JSON payload",
      params: { path: "", rawPrimitives: true },
      confidence: json.compact ? 65 : 80,
    });
    if (lastOp !== "yaml-to-json") {
      suggestions.push({
        id: "suggest-json-to-yaml",
        opId: "json-to-yaml",
        label: "Add JSON → YAML",
        reason: "Convert structured JSON into readable YAML",
        params: { indent: "2" },
        confidence: 58,
      });
    }
  } else {
    if (looksLikeHtmlEntities(trimmed) && lastOp !== "html-encode") {
      suggestions.push({
        id: "suggest-html-decode",
        opId: "html-decode",
        label: "Add HTML Decode",
        reason: "Detected HTML entities (&amp;, &lt;, …) — Add HTML Decode",
        confidence: 90,
      });
    }

    if (looksLikeHex(trimmed) && lastOp !== "hex-encode") {
      suggestions.push({
        id: "suggest-hex-decode",
        opId: "hex-decode",
        label: "Add Hex Decode",
        reason: "Detected hexadecimal byte pairs — Add Hex Decode",
        params: { outputAs: "bytes" },
        confidence: 88,
      });
    } else if (!looksLikeJwt(trimmed) && lastOp !== "base64-encode") {
      const peek = tryPeekBase64(trimmed);
      if (peek) {
        if (isGzipBytes(peek)) {
          suggestions.push({
            id: "suggest-b64-bytes-gzip",
            opId: "base64-decode",
            label: "Add Base64 Decode (bytes)",
            reason: "Detected Base64 wrapping Gzip binary (1f 8b) — Add Base64 Decode (Raw bytes)",
            params: { outputAs: "bytes", stripDataUri: true },
            confidence: 96,
          });
        } else if (isZlibBytes(peek)) {
          suggestions.push({
            id: "suggest-b64-bytes-zlib",
            opId: "base64-decode",
            label: "Add Base64 Decode (bytes)",
            reason: "Detected Base64 wrapping Zlib binary — Add Base64 Decode (Raw bytes)",
            params: { outputAs: "bytes", stripDataUri: true },
            confidence: 95,
          });
        } else if (isPrintableUtf8(peek)) {
          suggestions.push({
            id: "suggest-b64-text",
            opId: "base64-decode",
            label: "Add Base64 Decode",
            reason: "Detected Base64-encoded UTF-8 text — Add Base64 Decode",
            params: { outputAs: "text", stripDataUri: true },
            confidence: 89,
          });
        } else {
          suggestions.push({
            id: "suggest-b64-bytes",
            opId: "base64-decode",
            label: "Add Base64 Decode (bytes)",
            reason: "Detected Base64-encoded binary data — Add Base64 Decode (Raw bytes)",
            params: { outputAs: "bytes", stripDataUri: true },
            confidence: 84,
          });
        }
      }
    }

    if (looksLikeQueryString(trimmed)) {
      suggestions.push({
        id: "suggest-query-to-json",
        opId: "query-to-json",
        label: "Add Query → JSON",
        reason: "Detected URL query parameters — Add Query String → JSON",
        confidence: 86,
      });
    }

    if (looksLikeCsv(trimmed) && lastOp !== "json-to-csv") {
      suggestions.push({
        id: "suggest-csv-to-json",
        opId: "csv-to-json",
        label: "Add CSV → JSON",
        reason: "Detected comma-separated rows — Add CSV → JSON",
        params: { delimiter: "," },
        confidence: 82,
      });
    }
  }

  const deduped: NextStepSuggestion[] = [];
  const seenOps = new Set<string>();
  for (const item of suggestions.sort((a, b) => b.confidence - a.confidence)) {
    if (seenOps.has(item.opId)) continue;
    seenOps.add(item.opId);
    deduped.push(item);
    if (deduped.length === 3) break;
  }
  return deduped;
}

// =========================================================================
// 5 Built-in Starter Recipes (generated deterministically so payloads are valid)
// =========================================================================

function buildGzipWebhookSample(): string {
  const payload = JSON.stringify({
    eventId: "evt_01JFK7Q8W9R2M",
    type: "invoice.paid",
    deliveredAt: "2026-12-14T16:45:00Z",
    data: {
      invoiceId: "inv_90482",
      customer: "acme-corp",
      amountCents: 49000,
      currency: "USD",
      items: [
        { sku: "pro-seat", quantity: 10 },
        { sku: "audit-addon", quantity: 1 },
      ],
    },
  });
  const compressed = gzipSync(new TextEncoder().encode(payload), { level: 6 });
  return encodeURIComponent(bytesToBase64(compressed));
}

function buildSamlJsonTokenSample(): string {
  const assertion = JSON.stringify({
    issuer: "https://idp.acme.example/sso",
    subject: "dev-lead@acme.example",
    audience: "https://app.canopy.example/acs",
    roles: ["engineering", "release-manager"],
    mfaVerified: true,
    issuedAt: "2026-12-14T16:30:00Z",
  });
  return encodeURIComponent(bytesToBase64(new TextEncoder().encode(assertion)));
}

function toBase64Url(json: Record<string, unknown>): string {
  return bytesToBase64(new TextEncoder().encode(JSON.stringify(json)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function buildSampleJwt(): string {
  const header = toBase64Url({ alg: "HS256", typ: "JWT", kid: "prod-key-2026" });
  const payload = toBase64Url({
    sub: "usr_847291",
    email: "alice.chen@acme.example",
    role: "admin",
    scopes: ["pipelines:read", "pipelines:write", "webhooks:inspect"],
    iss: "https://auth.acme.example",
    iat: 1797264000,
    exp: 1797267600,
  });
  return `${header}.${payload}.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c`;
}

export const STARTER_RECIPES: readonly StarterRecipe[] = [
  {
    id: "gzip-webhook",
    name: "Gzip + Base64 Webhook Payload",
    summary: "URL-decode, Base64-decode to raw bytes, Gunzip, decode UTF-8, format JSON, and extract data.",
    sampleInput: buildGzipWebhookSample(),
    steps: [
      createRecipeStep("url-decode", { plusAsSpace: false }, { id: "starter-gzip-1" }),
      createRecipeStep("base64-decode", { outputAs: "bytes", stripDataUri: true }, { id: "starter-gzip-2" }),
      createRecipeStep("gunzip", { outputAs: "bytes" }, { id: "starter-gzip-3" }),
      createRecipeStep("utf8-decode", { fatal: true }, { id: "starter-gzip-4" }),
      createRecipeStep("json-format", { indent: "2" }, { id: "starter-gzip-5" }),
      createRecipeStep("json-extract", { path: "data", rawPrimitives: true }, { id: "starter-gzip-6" }),
    ],
  },
  {
    id: "saml-json-token",
    name: "URL-Encoded SAML / JSON Token",
    summary: "Unwrap a URL-encoded Base64 assertion, pretty-print JSON, and sort keys alphabetically.",
    sampleInput: buildSamlJsonTokenSample(),
    steps: [
      createRecipeStep("url-decode", { plusAsSpace: false }, { id: "starter-saml-1" }),
      createRecipeStep("base64-decode", { outputAs: "text", stripDataUri: true }, { id: "starter-saml-2" }),
      createRecipeStep("json-format", { indent: "2" }, { id: "starter-saml-3" }),
      createRecipeStep("json-sort-keys", { order: "asc", deep: true }, { id: "starter-saml-4" }),
    ],
  },
  {
    id: "jwt-inspector",
    name: "JWT Payload Inspector",
    summary: "Decode a JSON Web Token payload and sort claims for quick auditing.",
    sampleInput: buildSampleJwt(),
    steps: [
      createRecipeStep("jwt-decode", { section: "payload" }, { id: "starter-jwt-1" }),
      createRecipeStep("json-sort-keys", { order: "asc", deep: true }, { id: "starter-jwt-2" }),
    ],
  },
  {
    id: "extract-contacts",
    name: "Extract & Dedupe Emails/IPs",
    summary: "Strip ANSI log colors, extract email addresses, normalize case, deduplicate, and sort.",
    sampleInput: [
      "\u001b[32mINFO\u001b[0m  10.0.4.18  request from Alice@Acme.Example (retry #1)",
      "\u001b[33mWARN\u001b[0m  192.168.1.42  bounced notify to ops-alert@acme.example",
      "\u001b[31mERROR\u001b[0m 10.0.4.18  timeout for alice@acme.example and bob.kim@partner.io",
      "\u001b[32mINFO\u001b[0m  172.16.0.9  completed sync for OPS-ALERT@acme.example",
    ].join("\n"),
    steps: [
      createRecipeStep("strip-ansi", {}, { id: "starter-log-1" }),
      createRecipeStep("regex-extract", { preset: "emails", flags: "gi", unique: false }, { id: "starter-log-2" }),
      createRecipeStep("case-transform", { style: "lower", perLine: true }, { id: "starter-log-3" }),
      createRecipeStep("dedupe-lines", { caseSensitive: true, ignoreEmpty: true }, { id: "starter-log-4" }),
      createRecipeStep(
        "sort-lines",
        { direction: "asc", numeric: false, caseSensitive: false },
        { id: "starter-log-5" },
      ),
    ],
  },
  {
    id: "csv-to-yaml",
    name: "CSV → Formatted YAML",
    summary: "Convert a CSV service inventory into JSON and render clean YAML config.",
    sampleInput: [
      "service,region,replicas,port",
      "api-gateway,us-east-1,4,8080",
      "worker-billing,us-east-1,2,9000",
      "search-indexer,eu-west-1,3,9200",
    ].join("\n"),
    steps: [
      createRecipeStep("csv-to-json", { delimiter: "," }, { id: "starter-csv-1" }),
      createRecipeStep("json-to-yaml", { indent: "2" }, { id: "starter-csv-2" }),
    ],
  },
];

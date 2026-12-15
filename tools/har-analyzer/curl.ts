import type { HarEntry, HarNameValue, NormalizedHarEntry } from "./parser.ts";
import { sanitizeHar, type SanitizerOptions } from "./sanitizer.ts";

export interface GenerateSnippetOptions {
  readonly redactSecrets?: boolean;
  readonly sanitizerOptions?: Partial<SanitizerOptions>;
}

const SKIPPED_REPLAY_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "accept-encoding",
  "sec-ch-ua",
  "sec-ch-ua-mobile",
  "sec-ch-ua-platform",
]);

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function resolveReplayEntry(entry: NormalizedHarEntry, options?: GenerateSnippetOptions): HarEntry {
  if (!options?.redactSecrets) {
    return entry.raw;
  }
  const { sanitizedHar } = sanitizeHar(
    {
      log: {
        version: "1.2",
        entries: [entry.raw],
      },
    },
    options.sanitizerOptions,
  );
  return sanitizedHar.log.entries[0] ?? entry.raw;
}

function filterReplayHeaders(headers: readonly HarNameValue[] | undefined): HarNameValue[] {
  if (!Array.isArray(headers)) return [];
  const filtered: HarNameValue[] = [];
  for (const header of headers) {
    const name = header.name.trim();
    if (!name || name.startsWith(":")) continue;
    if (SKIPPED_REPLAY_HEADERS.has(name.toLowerCase())) continue;
    filtered.push({ name, value: header.value });
  }
  return filtered;
}

function resolveRequestBody(rawEntry: HarEntry): { text: string; mimeType: string } | null {
  const postData = rawEntry.request.postData;
  if (!postData) return null;
  if (typeof postData.text === "string" && postData.text.length > 0) {
    return { text: postData.text, mimeType: postData.mimeType ?? "" };
  }
  if (Array.isArray(postData.params) && postData.params.length > 0) {
    const encoded = postData.params
      .map((param) => `${encodeURIComponent(param.name)}=${encodeURIComponent(param.value ?? "")}`)
      .join("&");
    return { text: encoded, mimeType: postData.mimeType || "application/x-www-form-urlencoded" };
  }
  return null;
}

/**
 * Generates a reproducible cURL command for a HAR entry, optionally redacting
 * auth headers, cookies, query secrets, and body tokens.
 */
export function generateCurl(entry: NormalizedHarEntry, options?: GenerateSnippetOptions): string {
  const replay = resolveReplayEntry(entry, options);
  const method = (replay.request.method || "GET").toUpperCase();
  const url = replay.request.url || "";
  const headers = filterReplayHeaders(replay.request.headers);
  const body = resolveRequestBody(replay);

  const lines: string[] = [];
  const firstLine = method === "GET" && !body ? `curl ${shellQuote(url)}` : `curl -X ${method} ${shellQuote(url)}`;
  lines.push(firstLine);

  for (const header of headers) {
    lines.push(`  -H ${shellQuote(`${header.name}: ${header.value}`)}`);
  }

  if (body) {
    lines.push(`  --data-raw ${shellQuote(body.text)}`);
  }

  return lines.join(" \\\n");
}

/**
 * Generates a clean JavaScript `fetch()` snippet for a HAR entry, optionally
 * redacting secrets before output.
 */
export function generateFetch(entry: NormalizedHarEntry, options?: GenerateSnippetOptions): string {
  const replay = resolveReplayEntry(entry, options);
  const method = (replay.request.method || "GET").toUpperCase();
  const url = replay.request.url || "";
  const headers = filterReplayHeaders(replay.request.headers);
  const body = resolveRequestBody(replay);

  const headerLines: string[] = [];
  for (const header of headers) {
    headerLines.push(`    ${JSON.stringify(header.name)}: ${JSON.stringify(header.value)},`);
  }

  const initLines: string[] = [`  method: ${JSON.stringify(method)},`];
  if (headerLines.length > 0) {
    initLines.push("  headers: {", ...headerLines, "  },");
  }

  if (body) {
    let jsonFormatted: string | null = null;
    if (
      body.mimeType.toLowerCase().includes("json") ||
      body.text.trim().startsWith("{") ||
      body.text.trim().startsWith("[")
    ) {
      try {
        const parsed: unknown = JSON.parse(body.text);
        const pretty = JSON.stringify(parsed, null, 2);
        const indented = pretty
          .split("\n")
          .map((line, idx) => (idx === 0 ? line : `  ${line}`))
          .join("\n");
        jsonFormatted = `JSON.stringify(${indented})`;
      } catch {
        jsonFormatted = null;
      }
    }
    initLines.push(`  body: ${jsonFormatted ?? JSON.stringify(body.text)},`);
  }

  return [
    `const response = await fetch(${JSON.stringify(url)}, {`,
    ...initLines,
    "});",
    "const text = await response.text();",
    "console.log(response.status, text);",
  ].join("\n");
}

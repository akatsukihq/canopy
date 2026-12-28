// cURL command tokenizing and parsing (shared by curl-to-code, curl-to-axios, curl-to-fetch).

import { ToolError } from "../../tool-framework/run.ts";
import { encodeBase64 } from "./encoding.ts";
import { requireUtilityInput } from "./options.ts";

export type CurlHeader = {
  readonly name: string;
  readonly value: string;
};

export type CurlFormField =
  | { readonly kind: "text"; readonly name: string; readonly value: string }
  | { readonly kind: "file"; readonly name: string; readonly filePath: string; readonly contentType?: string };

export type ParsedCurlCommand = {
  readonly url: string;
  readonly method: string;
  readonly headers: readonly CurlHeader[];
  readonly body?: string;
  readonly jsonBody?: unknown;
  readonly isJsonBody: boolean;
  readonly isUrlEncodedBody: boolean;
  readonly formFields: readonly CurlFormField[];
  readonly auth?: { readonly username: string; readonly password: string };
  readonly followRedirects: boolean;
  readonly insecure: boolean;
  readonly timeoutSeconds?: number;
};

const BOOLEAN_LONG_FLAGS = new Set([
  "--silent",
  "--show-error",
  "--verbose",
  "--include",
  "--fail",
  "--fail-with-body",
  "--compressed",
  "--http1.0",
  "--http1.1",
  "--http2",
  "--http3",
  "--globoff",
  "--no-buffer",
  "--ipv4",
  "--ipv6",
  "--remote-name",
  "--location-trusted",
  "--raw",
  "--tr-encoding",
]);

const SKIPPED_VALUE_FLAGS = new Set([
  "-o",
  "--output",
  "-w",
  "--write-out",
  "-x",
  "--proxy",
  "--connect-timeout",
  "--cacert",
  "--cert",
  "--key",
  "--resolve",
  "--interface",
  "--retry",
  "--retry-delay",
  "--max-redirs",
  "-c",
  "--cookie-jar",
  "-D",
  "--dump-header",
]);

function decodeAnsiCEscape(input: string, startIndex: number): { readonly char: string; readonly nextIndex: number } {
  const esc = input[startIndex];
  switch (esc) {
    case "n":
      return { char: "\n", nextIndex: startIndex + 1 };
    case "r":
      return { char: "\r", nextIndex: startIndex + 1 };
    case "t":
      return { char: "\t", nextIndex: startIndex + 1 };
    case "b":
      return { char: "\b", nextIndex: startIndex + 1 };
    case "f":
      return { char: "\f", nextIndex: startIndex + 1 };
    case "v":
      return { char: "\v", nextIndex: startIndex + 1 };
    case "a":
      return { char: "\x07", nextIndex: startIndex + 1 };
    case "e":
    case "E":
      return { char: "\x1b", nextIndex: startIndex + 1 };
    case "'":
    case '"':
    case "\\":
    case "?":
      return { char: esc, nextIndex: startIndex + 1 };
    case "x": {
      const hex = /^[0-9a-fA-F]{1,2}/.exec(input.slice(startIndex + 1))?.[0];
      if (hex) {
        return { char: String.fromCharCode(Number.parseInt(hex, 16)), nextIndex: startIndex + 1 + hex.length };
      }
      return { char: "\\x", nextIndex: startIndex + 1 };
    }
    case "u": {
      const hex = /^[0-9a-fA-F]{4}/.exec(input.slice(startIndex + 1))?.[0];
      if (hex) {
        return { char: String.fromCodePoint(Number.parseInt(hex, 16)), nextIndex: startIndex + 1 + 4 };
      }
      return { char: "\\u", nextIndex: startIndex + 1 };
    }
    default:
      return { char: `\\${esc ?? ""}`, nextIndex: startIndex + 1 };
  }
}

export function tokenizeShellCommand(raw: string): string[] {
  const tokens: string[] = [];
  let token = "";
  let hasToken = false;
  let quote: "" | "'" | '"' | "$'" = "";

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];

    if (quote === "'") {
      if (ch === "'") {
        quote = "";
      } else {
        token += ch;
      }
      continue;
    }

    if (quote === "$'") {
      if (ch === "'") {
        quote = "";
      } else if (ch === "\\" && i + 1 < raw.length) {
        const decoded = decodeAnsiCEscape(raw, i + 1);
        token += decoded.char;
        i = decoded.nextIndex - 1;
      } else {
        token += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = "";
      } else if (ch === "\\" && i + 1 < raw.length) {
        const next = raw[i + 1];
        if (next === "\n") {
          i += 1;
        } else if (next === "\r" && raw[i + 2] === "\n") {
          i += 2;
        } else if (['"', "\\", "$", "`"].includes(next)) {
          token += next;
          i += 1;
        } else {
          token += ch;
        }
      } else {
        token += ch;
      }
      continue;
    }

    // Outside quotes
    if (ch === "\\") {
      if (i + 1 >= raw.length) {
        throw new ToolError("invalid-curl", "cURL command contains an unfinished quote or escape.", undefined, {
          messageRef: { key: "sharedCurl.quote" },
        });
      }
      const next = raw[i + 1];
      if (next === "\n") {
        i += 1;
        continue;
      }
      if (next === "\r" && raw[i + 2] === "\n") {
        i += 2;
        continue;
      }
      token += next;
      hasToken = true;
      i += 1;
      continue;
    }

    if (ch === "$" && raw[i + 1] === "'") {
      quote = "$'";
      hasToken = true;
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(token);
        token = "";
        hasToken = false;
      }
      continue;
    }

    token += ch;
    hasToken = true;
  }

  if (quote) {
    throw new ToolError("invalid-curl", "cURL command contains an unfinished quote or escape.", undefined, {
      messageRef: { key: "sharedCurl.quote" },
    });
  }
  if (hasToken) tokens.push(token);
  return tokens;
}

function encodeDataUrlencodeValue(raw: string): string {
  if (raw.startsWith("=")) {
    return encodeURIComponent(raw.slice(1));
  }
  const eqIndex = raw.indexOf("=");
  if (eqIndex > 0) {
    const key = raw.slice(0, eqIndex);
    const val = raw.slice(eqIndex + 1);
    return `${key}=${encodeURIComponent(val)}`;
  }
  return encodeURIComponent(raw);
}

function upsertHeader(headers: CurlHeader[], name: string, value: string, replaceCaseInsensitive = true): void {
  const lower = name.toLowerCase();
  if (replaceCaseInsensitive) {
    const idx = headers.findIndex((h) => h.name.toLowerCase() === lower);
    if (idx >= 0) {
      headers[idx] = { name, value };
      return;
    }
  }
  headers.push({ name, value });
}

function parseFormField(raw: string, allowFilePrefix: boolean): CurlFormField {
  const eqIndex = raw.indexOf("=");
  if (eqIndex < 1) {
    throw new ToolError(
      "invalid-curl-form",
      `Invalid multipart form field "${raw}". Expected name=value or name=@file.`,
      "Format -F arguments as key=value or file=@path/to/file.",
    );
  }
  const name = raw.slice(0, eqIndex);
  const rest = raw.slice(eqIndex + 1);

  if (allowFilePrefix && (rest.startsWith("@") || rest.startsWith("<"))) {
    const withoutPrefix = rest.slice(1);
    const parts = withoutPrefix.split(";");
    const filePath = parts[0].replace(/^["']|["']$/g, "");
    let contentType: string | undefined;
    for (const part of parts.slice(1)) {
      const trimmed = part.trim();
      if (trimmed.toLowerCase().startsWith("type=")) {
        contentType = trimmed.slice(5).trim();
      }
    }
    return { kind: "file", name, filePath, contentType };
  }

  return { kind: "text", name, value: rest };
}

function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new ToolError("invalid-url", "cURL command needs an absolute http or https URL.", undefined, {
      messageRef: { key: "sharedCurl.absolute" },
    });
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(candidate)) {
    if (/^[a-zA-Z0-9.-]+(?::\d+)?(?:\/.*|\?.*)?$/.test(candidate)) {
      candidate = `https://${candidate}`;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new ToolError("invalid-url", "cURL command needs an absolute http or https URL.", undefined, {
      messageRef: { key: "sharedCurl.absolute" },
    });
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ToolError("invalid-url", "cURL URL must use http or https.", undefined, {
      messageRef: { key: "sharedCurl.protocol" },
    });
  }
  return parsed.toString();
}

export function parseCurlCommand(rawCommand: string): ParsedCurlCommand {
  const trimmed = requireUtilityInput(rawCommand, "cURL command").trim();

  const rawTokens = tokenizeShellCommand(trimmed);
  let startIndex = 0;
  if (rawTokens[0] === "$") startIndex = 1;

  if (rawTokens[startIndex]?.toLowerCase() !== "curl") {
    throw new ToolError("invalid-curl", "Command must start with curl.", undefined, {
      messageRef: { key: "sharedCurl.start" },
    });
  }

  const tokens = rawTokens.slice(startIndex + 1);

  let explicitMethod: string | undefined;
  let url = "";
  const headers: CurlHeader[] = [];
  const dataParts: string[] = [];
  const formFields: CurlFormField[] = [];
  let hasUrlEncodedFlag = false;
  let hasJsonFlag = false;
  let useGet = false;
  let followRedirects = false;
  let insecure = false;
  let timeoutSeconds: number | undefined;
  let auth: { readonly username: string; readonly password: string } | undefined;

  const takeValue = (
    index: number,
    attached: string,
    flagName: string,
  ): { readonly value: string; readonly nextIndex: number } => {
    if (attached.length > 0) return { value: attached, nextIndex: index };
    if (index + 1 >= tokens.length) {
      if (flagName === "-H") {
        throw new ToolError("invalid-curl-header", "Every cURL header needs a name and value.", undefined, {
          messageRef: { key: "sharedCurl.header" },
        });
      }
      throw new ToolError("invalid-curl", `Flag ${flagName} is missing its argument value.`, undefined, {
        messageRef: { key: "sharedCurl.missingValue", values: { flag: flagName } },
      });
    }
    return { value: tokens[index + 1], nextIndex: index + 1 };
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    // Long options with = syntax (--header="...")
    if (token.startsWith("--") && token.includes("=")) {
      const eq = token.indexOf("=");
      const flag = token.slice(0, eq);
      const val = token.slice(eq + 1);
      tokens.splice(i, 1, flag, val);
      i -= 1;
      continue;
    }

    if (token === "-X" || token === "--request" || (token.startsWith("-X") && token.length > 2)) {
      const attached = token.startsWith("-X") && token !== "-X" ? token.slice(2) : "";
      const taken = takeValue(i, attached, "-X");
      explicitMethod = taken.value.trim().toUpperCase();
      i = taken.nextIndex;
      continue;
    }

    if (token === "-H" || token === "--header" || (token.startsWith("-H") && token.length > 2)) {
      const attached = token.startsWith("-H") && token !== "-H" ? token.slice(2) : "";
      const taken = takeValue(i, attached, "-H");
      i = taken.nextIndex;
      const colon = taken.value.indexOf(":");
      if (colon < 1) {
        if (taken.value.endsWith(";")) continue; // curl syntax to clear a header
        throw new ToolError("invalid-curl-header", "Every cURL header needs a name and value.", undefined, {
          messageRef: { key: "sharedCurl.header" },
        });
      }
      const name = taken.value.slice(0, colon).trim();
      const value = taken.value.slice(colon + 1).trim();
      upsertHeader(headers, name, value, false);
      continue;
    }

    if (
      token === "-d" ||
      token === "--data" ||
      token === "--data-raw" ||
      token === "--data-binary" ||
      token === "--data-ascii" ||
      (token.startsWith("-d") && token.length > 2)
    ) {
      const attached = token.startsWith("-d") && token !== "-d" ? token.slice(2) : "";
      const taken = takeValue(i, attached, token);
      dataParts.push(taken.value);
      i = taken.nextIndex;
      continue;
    }

    if (token === "--data-urlencode") {
      const taken = takeValue(i, "", token);
      dataParts.push(encodeDataUrlencodeValue(taken.value));
      hasUrlEncodedFlag = true;
      i = taken.nextIndex;
      continue;
    }

    if (token === "--json") {
      const taken = takeValue(i, "", token);
      dataParts.push(taken.value);
      hasJsonFlag = true;
      upsertHeader(headers, "Content-Type", "application/json");
      upsertHeader(headers, "Accept", "application/json");
      i = taken.nextIndex;
      continue;
    }

    if (
      token === "-F" ||
      token === "--form" ||
      token === "--form-string" ||
      (token.startsWith("-F") && token.length > 2)
    ) {
      const attached = token.startsWith("-F") && token !== "-F" ? token.slice(2) : "";
      const taken = takeValue(i, attached, token);
      formFields.push(parseFormField(taken.value, token !== "--form-string"));
      i = taken.nextIndex;
      continue;
    }

    if (token === "-u" || token === "--user" || (token.startsWith("-u") && token.length > 2)) {
      const attached = token.startsWith("-u") && token !== "-u" ? token.slice(2) : "";
      const taken = takeValue(i, attached, "-u");
      i = taken.nextIndex;
      const sep = taken.value.indexOf(":");
      auth =
        sep >= 0
          ? { username: taken.value.slice(0, sep), password: taken.value.slice(sep + 1) }
          : { username: taken.value, password: "" };
      continue;
    }

    if (token === "-b" || token === "--cookie" || (token.startsWith("-b") && token.length > 2)) {
      const attached = token.startsWith("-b") && token !== "-b" ? token.slice(2) : "";
      const taken = takeValue(i, attached, "-b");
      i = taken.nextIndex;
      upsertHeader(headers, "Cookie", taken.value);
      continue;
    }

    if (token === "-A" || token === "--user-agent" || (token.startsWith("-A") && token.length > 2)) {
      const attached = token.startsWith("-A") && token !== "-A" ? token.slice(2) : "";
      const taken = takeValue(i, attached, "-A");
      i = taken.nextIndex;
      upsertHeader(headers, "User-Agent", taken.value);
      continue;
    }

    if (token === "-e" || token === "--referer" || (token.startsWith("-e") && token.length > 2)) {
      const attached = token.startsWith("-e") && token !== "-e" ? token.slice(2) : "";
      const taken = takeValue(i, attached, "-e");
      i = taken.nextIndex;
      upsertHeader(headers, "Referer", taken.value);
      continue;
    }

    if (token === "-L" || token === "--location") {
      followRedirects = true;
      continue;
    }

    if (token === "-k" || token === "--insecure") {
      insecure = true;
      continue;
    }

    if (token === "-G" || token === "--get") {
      useGet = true;
      continue;
    }

    if (token === "-I" || token === "--head") {
      if (!explicitMethod) explicitMethod = "HEAD";
      continue;
    }

    if (token === "--url") {
      const taken = takeValue(i, "", "--url");
      url = taken.value;
      i = taken.nextIndex;
      continue;
    }

    if (token === "-m" || token === "--max-time") {
      const taken = takeValue(i, "", token);
      const parsedNum = Number(taken.value);
      if (Number.isFinite(parsedNum) && parsedNum > 0) {
        timeoutSeconds = parsedNum;
      }
      i = taken.nextIndex;
      continue;
    }

    if (BOOLEAN_LONG_FLAGS.has(token)) continue;
    if (SKIPPED_VALUE_FLAGS.has(token)) {
      i += 1;
      continue;
    }

    // Combined short boolean flags like -sSL, -kL, -sGk
    if (/^-[a-zA-Z]+$/.test(token)) {
      const chars = token.slice(1);
      if ([...chars].every((c) => "sSvifgkLGI46N".includes(c))) {
        if (chars.includes("L")) followRedirects = true;
        if (chars.includes("k")) insecure = true;
        if (chars.includes("G")) useGet = true;
        if (chars.includes("I") && !explicitMethod) explicitMethod = "HEAD";
        continue;
      }
    }

    if (!token.startsWith("-") && !url) {
      url = token;
    }
  }

  let normalizedUrl = normalizeUrl(url);
  let body: string | undefined;

  if (dataParts.length > 0) {
    const joinedData = dataParts.join("&");
    if (useGet) {
      const parsedUrl = new URL(normalizedUrl);
      const existing = parsedUrl.search ? parsedUrl.search.slice(1) : "";
      parsedUrl.search = existing ? `${existing}&${joinedData}` : joinedData;
      normalizedUrl = parsedUrl.toString();
    } else {
      body = joinedData;
    }
  }

  const method = explicitMethod
    ? explicitMethod
    : useGet
      ? "GET"
      : body !== undefined || formFields.length > 0
        ? "POST"
        : "GET";

  const contentTypeHeader = headers.find((h) => h.name.toLowerCase() === "content-type")?.value.toLowerCase() ?? "";
  let jsonBody: unknown;
  let isJsonBody = false;

  if (body !== undefined) {
    const trimmedBody = body.trim();
    const looksLikeJson =
      hasJsonFlag || contentTypeHeader.includes("json") || trimmedBody.startsWith("{") || trimmedBody.startsWith("[");
    if (looksLikeJson && (trimmedBody.startsWith("{") || trimmedBody.startsWith("["))) {
      try {
        jsonBody = JSON.parse(trimmedBody);
        isJsonBody = true;
      } catch {
        isJsonBody = false;
      }
    }
  }

  const isUrlEncodedBody =
    body !== undefined &&
    !isJsonBody &&
    (hasUrlEncodedFlag || contentTypeHeader.includes("application/x-www-form-urlencoded"));

  return {
    url: normalizedUrl,
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
    ...(isJsonBody ? { jsonBody } : {}),
    isJsonBody,
    isUrlEncodedBody,
    formFields,
    ...(auth ? { auth } : {}),
    followRedirects,
    insecure,
    ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
  };
}

/** Flattened request for tools that only need url, method, a header map and a body. */
export function parseCurlRequest(command: string): {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
} {
  const parsed = parseCurlCommand(command);
  const headers: Record<string, string> = {};
  for (const header of parsed.headers) headers[header.name] = header.value;
  if (parsed.auth) headers.Authorization = `Basic ${encodeBase64(`${parsed.auth.username}:${parsed.auth.password}`)}`;
  return {
    url: parsed.url,
    method: parsed.method,
    headers,
    ...(parsed.body !== undefined ? { body: parsed.body } : {}),
  };
}

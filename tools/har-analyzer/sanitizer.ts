import {
  decodeBase64Utf8,
  encodeBase64Utf8,
  isTextLikeMime,
  type HarCookie,
  type HarDocument,
  type HarNameValue,
} from "./parser.ts";

export interface SanitizerOptions {
  readonly stripAuthHeaders: boolean;
  readonly stripCookies: boolean;
  readonly maskQuerySecrets: boolean;
  readonly scrubBodySecrets: boolean;
  readonly maskEmails: boolean;
  readonly customHeaderNames: string;
}

export const DEFAULT_SANITIZER_OPTIONS: SanitizerOptions = {
  stripAuthHeaders: true,
  stripCookies: true,
  maskQuerySecrets: true,
  scrubBodySecrets: true,
  maskEmails: false,
  customHeaderNames: "",
};

export type SecretLocation = "header" | "cookie" | "query" | "request-body" | "response-body";

export type SecretCategory =
  | "auth-header"
  | "custom-header"
  | "cookie"
  | "query-secret"
  | "jwt"
  | "bearer-token"
  | "api-key"
  | "secret-field"
  | "private-key"
  | "email";

export interface SecretFinding {
  readonly id: string;
  readonly entryIndex: number;
  readonly method: string;
  readonly url: string;
  readonly location: SecretLocation;
  readonly field: string;
  readonly category: SecretCategory;
  readonly maskedPreview: string;
}

export interface SanitizeSummary {
  readonly totalFindings: number;
  readonly affectedEntries: number;
  readonly byLocation: Readonly<Record<SecretLocation, number>>;
  readonly byCategory: Readonly<Record<SecretCategory, number>>;
}

export interface SanitizeResult {
  readonly sanitizedHar: HarDocument;
  readonly findings: readonly SecretFinding[];
  readonly summary: SanitizeSummary;
}

export const REDACTED_VALUE = "[REDACTED]";
const REDACTED_EMAIL = "[REDACTED_EMAIL]";

const AUTH_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "x-authorization",
  "x-api-key",
  "api-key",
  "apikey",
  "x-auth-token",
  "x-access-token",
  "x-refresh-token",
  "x-id-token",
  "x-csrf-token",
  "x-xsrf-token",
  "x-session-token",
  "x-session-id",
  "x-secret-key",
  "x-client-secret",
  "x-amz-security-token",
  "x-goog-api-key",
  "x-supabase-auth",
  "x-stripe-signature",
  "x-token",
  "private-token",
  "access-token",
  "refresh-token",
  "id-token",
  "token",
  "secret",
]);

const COOKIE_HEADER_NAMES = new Set(["cookie", "set-cookie", "cookie2", "set-cookie2"]);

const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "api_key",
  "apikey",
  "api-key",
  "key",
  "secret",
  "password",
  "passwd",
  "pwd",
  "auth",
  "access_token",
  "accesstoken",
  "refresh_token",
  "refreshtoken",
  "id_token",
  "idtoken",
  "session",
  "session_id",
  "sessionid",
  "sid",
  "code",
  "sig",
  "signature",
  "client_secret",
  "private_key",
  "jwt",
  "bearer",
  "x-amz-signature",
  "x-amz-credential",
  "x-amz-security-token",
]);

const SENSITIVE_JSON_KEY_RE =
  /^(?:password|passwd|pwd|passphrase|pin|secret|api[_-]?key|apikey|api[_-]?secret|client[_-]?secret|webhook[_-]?secret|signing[_-]?secret|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|session[_-]?token|session[_-]?id|csrf[_-]?token|xsrf[_-]?token|bearer[_-]?token|private[_-]?key|secret[_-]?key|token|jwt|authorization|credit[_-]?card|card[_-]?number|cvv|cvc|ssn|provider[_-]?key)$/i;

interface PatternRule {
  readonly name: string;
  readonly category: SecretCategory;
  readonly regex: RegExp;
  readonly replacement: string;
}

const BODY_SECRET_PATTERNS: readonly PatternRule[] = [
  {
    name: "private-key-pem",
    category: "private-key",
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  {
    name: "jwt",
    category: "jwt",
    regex: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: "[REDACTED_JWT]",
  },
  {
    name: "bearer-token",
    category: "bearer-token",
    regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    replacement: "Bearer [REDACTED]",
  },
  {
    name: "openai-key",
    category: "api-key",
    regex: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    name: "stripe-key",
    category: "api-key",
    regex: /\b(?:sk|rk|whsec)_(?:live|test)_[A-Za-z0-9]{12,}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    name: "github-token",
    category: "api-key",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: "[REDACTED_GITHUB_TOKEN]",
  },
  {
    name: "aws-access-key",
    category: "api-key",
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED_AWS_KEY]",
  },
  {
    name: "google-api-key",
    category: "api-key",
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    name: "slack-token",
    category: "api-key",
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    replacement: "[REDACTED_SLACK_TOKEN]",
  },
];

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

const INLINE_TEXT_SECRET_PATTERN =
  /\b(password|passwd|pwd|secret|api_key|apikey|access_token|refresh_token|client_secret|auth_token)(\s*[:=]\s*["']?)([^\s"'&,;}{[\]]{4,})(["']?)/gi;

export function maskSecretPreview(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "••••";
  if (trimmed.length <= 8) return "••••";
  if (trimmed.length <= 14) {
    return `${trimmed.slice(0, 2)}…${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

function isAlreadyRedacted(value: string): boolean {
  const trimmed = value.trim();
  return !trimmed || trimmed === REDACTED_VALUE || trimmed === REDACTED_EMAIL || /^\[REDACTED[_A-Z]*\]$/.test(trimmed);
}

function parseCustomHeaderNames(raw: string): Set<string> {
  const set = new Set<string>();
  for (const part of raw.split(/[,;\n]/)) {
    const cleaned = part.trim().toLowerCase();
    if (cleaned) set.add(cleaned);
  }
  return set;
}

function isSensitiveQueryParam(name: string, value: string): boolean {
  const lower = name.trim().toLowerCase();
  if (SENSITIVE_QUERY_KEYS.has(lower)) return true;
  if (/(?:^|_|-)(?:token|secret|password|passwd|apikey|api_key|auth|signature|sig)$/.test(lower)) return true;
  // Also catch values that look like known secret tokens regardless of param name.
  for (const rule of BODY_SECRET_PATTERNS) {
    rule.regex.lastIndex = 0;
    if (rule.regex.test(value)) {
      rule.regex.lastIndex = 0;
      return true;
    }
  }
  return false;
}

function redactUrlQueryString(
  rawUrl: string,
  onMatch: (paramName: string, rawValue: string) => void,
): { url: string; changed: boolean } {
  const queryStart = rawUrl.indexOf("?");
  if (queryStart === -1) return { url: rawUrl, changed: false };

  const hashStart = rawUrl.indexOf("#", queryStart);
  const base = rawUrl.slice(0, queryStart);
  const queryPart = hashStart === -1 ? rawUrl.slice(queryStart + 1) : rawUrl.slice(queryStart + 1, hashStart);
  const hashPart = hashStart === -1 ? "" : rawUrl.slice(hashStart);

  if (!queryPart) return { url: rawUrl, changed: false };

  let changed = false;
  const pairs = queryPart.split("&");
  const nextPairs = pairs.map((pair) => {
    if (!pair) return pair;
    const eqIndex = pair.indexOf("=");
    if (eqIndex === -1) return pair;
    const rawKey = pair.slice(0, eqIndex);
    const rawVal = pair.slice(eqIndex + 1);

    let decodedKey = rawKey;
    let decodedVal = rawVal;
    try {
      decodedKey = decodeURIComponent(rawKey.replace(/\+/g, " "));
    } catch {
      // Keep raw key
    }
    try {
      decodedVal = decodeURIComponent(rawVal.replace(/\+/g, " "));
    } catch {
      // Keep raw value
    }

    if (!isAlreadyRedacted(decodedVal) && isSensitiveQueryParam(decodedKey, decodedVal)) {
      changed = true;
      onMatch(decodedKey, decodedVal);
      return `${rawKey}=${REDACTED_VALUE}`;
    }
    return pair;
  });

  if (!changed) return { url: rawUrl, changed: false };
  return { url: `${base}?${nextPairs.join("&")}${hashPart}`, changed: true };
}

function scrubStringWithPatterns(
  input: string,
  maskEmails: boolean,
  onFinding: (field: string, category: SecretCategory, rawValue: string) => void,
  fieldPrefix: string,
  includeInlineKv: boolean,
): { text: string; changed: boolean } {
  let text = input;
  let changed = false;

  for (const rule of BODY_SECRET_PATTERNS) {
    rule.regex.lastIndex = 0;
    const next = text.replace(rule.regex, (match) => {
      if (isAlreadyRedacted(match)) return match;
      changed = true;
      onFinding(fieldPrefix || rule.name, rule.category, match);
      return rule.replacement;
    });
    text = next;
  }

  if (includeInlineKv) {
    INLINE_TEXT_SECRET_PATTERN.lastIndex = 0;
    text = text.replace(INLINE_TEXT_SECRET_PATTERN, (full, key: string, sep: string, val: string, quote: string) => {
      if (isAlreadyRedacted(val)) return full;
      changed = true;
      onFinding(fieldPrefix ? `${fieldPrefix}.${key}` : key, "secret-field", val);
      return `${key}${sep}${REDACTED_VALUE}${quote}`;
    });
  }

  if (maskEmails) {
    EMAIL_PATTERN.lastIndex = 0;
    text = text.replace(EMAIL_PATTERN, (match) => {
      changed = true;
      onFinding(fieldPrefix || "email", "email", match);
      return REDACTED_EMAIL;
    });
  }

  return { text, changed };
}

function scrubJsonValue(
  value: unknown,
  path: string,
  maskEmails: boolean,
  onFinding: (field: string, category: SecretCategory, rawValue: string) => void,
): { value: unknown; changed: boolean } {
  if (typeof value === "string") {
    const res = scrubStringWithPatterns(value, maskEmails, onFinding, path, false);
    return { value: res.text, changed: res.changed };
  }

  if (Array.isArray(value)) {
    let changed = false;
    const nextArr = value.map((item, idx) => {
      const child = scrubJsonValue(item, `${path}[${idx}]`, maskEmails, onFinding);
      if (child.changed) changed = true;
      return child.value;
    });
    return { value: changed ? nextArr : value, changed };
  }

  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    let changed = false;
    const nextObj: Record<string, unknown> = {};

    for (const [key, entryVal] of Object.entries(obj)) {
      const childPath = `${path}.${key}`;
      if (SENSITIVE_JSON_KEY_RE.test(key) && typeof entryVal === "string" && !isAlreadyRedacted(entryVal)) {
        changed = true;
        onFinding(childPath, "secret-field", entryVal);
        nextObj[key] = REDACTED_VALUE;
        continue;
      }
      if (
        maskEmails &&
        /^e?mail(?:_address)?$/i.test(key) &&
        typeof entryVal === "string" &&
        !isAlreadyRedacted(entryVal)
      ) {
        changed = true;
        onFinding(childPath, "email", entryVal);
        nextObj[key] = REDACTED_EMAIL;
        continue;
      }
      const child = scrubJsonValue(entryVal, childPath, maskEmails, onFinding);
      if (child.changed) changed = true;
      nextObj[key] = child.value;
    }

    return { value: changed ? nextObj : value, changed };
  }

  return { value, changed: false };
}

function scrubBodyText(
  text: string,
  mimeType: string,
  maskEmails: boolean,
  onFinding: (field: string, category: SecretCategory, rawValue: string) => void,
): { text: string; changed: boolean } {
  if (!text) return { text, changed: false };

  const lowerMime = mimeType.toLowerCase();
  const trimmed = text.trim();

  // Form-urlencoded body
  if (lowerMime.includes("application/x-www-form-urlencoded")) {
    let changed = false;
    const pairs = text.split("&");
    const nextPairs = pairs.map((pair) => {
      const eq = pair.indexOf("=");
      if (eq === -1) return pair;
      const rawKey = pair.slice(0, eq);
      const rawVal = pair.slice(eq + 1);
      let key = rawKey;
      let val = rawVal;
      try {
        key = decodeURIComponent(rawKey.replace(/\+/g, " "));
        val = decodeURIComponent(rawVal.replace(/\+/g, " "));
      } catch {
        // Keep raw
      }
      if (!isAlreadyRedacted(val) && (SENSITIVE_JSON_KEY_RE.test(key) || isSensitiveQueryParam(key, val))) {
        changed = true;
        onFinding(key, "secret-field", val);
        return `${rawKey}=${REDACTED_VALUE}`;
      }
      if (maskEmails && /^e?mail/i.test(key) && !isAlreadyRedacted(val)) {
        changed = true;
        onFinding(key, "email", val);
        return `${rawKey}=${REDACTED_EMAIL}`;
      }
      return pair;
    });
    if (changed) return { text: nextPairs.join("&"), changed: true };
  }

  // JSON-aware deep scrub
  if (lowerMime.includes("json") || trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(text);
      const scrubbed = scrubJsonValue(parsed, "$", maskEmails, onFinding);
      if (scrubbed.changed) {
        const pretty = text.includes("\n");
        return {
          text: JSON.stringify(scrubbed.value, null, pretty ? 2 : undefined),
          changed: true,
        };
      }
      return { text, changed: false };
    } catch {
      // Fall through to plain-text regex scrubbing for truncated/malformed JSON.
    }
  }

  return scrubStringWithPatterns(text, maskEmails, onFinding, "body", true);
}

function cloneHarDocument(doc: HarDocument): HarDocument {
  if (typeof structuredClone === "function") {
    return structuredClone(doc);
  }
  return JSON.parse(JSON.stringify(doc)) as HarDocument;
}

/**
 * Deterministically scans and redacts secrets across a HAR 1.2 document.
 * Never mutates the input document; returns a sanitized clone plus an audit log
 * of every detected secret with masked previews.
 */
export function sanitizeHar(doc: HarDocument, partialOptions?: Partial<SanitizerOptions>): SanitizeResult {
  const options: SanitizerOptions = {
    ...DEFAULT_SANITIZER_OPTIONS,
    ...partialOptions,
  };

  const customHeaders = parseCustomHeaderNames(options.customHeaderNames);
  const sanitizedHar = cloneHarDocument(doc);
  const findings: SecretFinding[] = [];
  const affectedEntrySet = new Set<number>();

  const byLocation: Record<SecretLocation, number> = {
    header: 0,
    cookie: 0,
    query: 0,
    "request-body": 0,
    "response-body": 0,
  };

  const byCategory: Record<SecretCategory, number> = {
    "auth-header": 0,
    "custom-header": 0,
    cookie: 0,
    "query-secret": 0,
    jwt: 0,
    "bearer-token": 0,
    "api-key": 0,
    "secret-field": 0,
    "private-key": 0,
    email: 0,
  };

  const entries = Array.isArray(sanitizedHar.log?.entries) ? sanitizedHar.log.entries : [];

  for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
    const entry = entries[entryIndex];
    if (!entry || !entry.request || !entry.response) continue;

    const method = (typeof entry.request.method === "string" ? entry.request.method : "GET").toUpperCase();
    const rawUrl = typeof entry.request.url === "string" ? entry.request.url : "";

    // Compute safe URL first so every finding uses a redacted URL.
    const urlQueryMatches: Array<{ name: string; value: string }> = [];
    let safeUrl = rawUrl;
    if (options.maskQuerySecrets && rawUrl) {
      const redactedUrl = redactUrlQueryString(rawUrl, (name, value) => {
        urlQueryMatches.push({ name, value });
      });
      if (redactedUrl.changed) {
        entry.request.url = redactedUrl.url;
        safeUrl = redactedUrl.url;
      }
    }

    const recordFinding = (location: SecretLocation, field: string, category: SecretCategory, rawValue: string) => {
      const id = `finding-${entryIndex}-${findings.length}`;
      findings.push({
        id,
        entryIndex,
        method,
        url: safeUrl,
        location,
        field,
        category,
        maskedPreview: maskSecretPreview(rawValue),
      });
      affectedEntrySet.add(entryIndex);
      byLocation[location] += 1;
      byCategory[category] += 1;
    };

    // Record query findings from URL + also scrub entry.request.queryString array.
    const recordedQueryKeys = new Set<string>();
    for (const match of urlQueryMatches) {
      recordedQueryKeys.add(`${match.name}=${match.value}`);
      recordFinding("query", match.name, "query-secret", match.value);
    }

    if (options.maskQuerySecrets && Array.isArray(entry.request.queryString)) {
      for (const item of entry.request.queryString) {
        if (!item || typeof item.name !== "string" || typeof item.value !== "string") continue;
        if (!isAlreadyRedacted(item.value) && isSensitiveQueryParam(item.name, item.value)) {
          const original = item.value;
          item.value = REDACTED_VALUE;
          const dedupKey = `${item.name}=${original}`;
          if (!recordedQueryKeys.has(dedupKey)) {
            recordedQueryKeys.add(dedupKey);
            recordFinding("query", item.name, "query-secret", original);
          }
        }
      }
    }

    // Also scrub redirectURL if query secrets enabled.
    if (options.maskQuerySecrets && typeof entry.response.redirectURL === "string" && entry.response.redirectURL) {
      const redactedRedirect = redactUrlQueryString(entry.response.redirectURL, (name, value) => {
        recordFinding("query", `redirectURL.${name}`, "query-secret", value);
      });
      if (redactedRedirect.changed) {
        entry.response.redirectURL = redactedRedirect.url;
      }
    }

    // Scrub request and response headers.
    const scrubHeaders = (headers: HarNameValue[] | undefined) => {
      if (!Array.isArray(headers)) return;
      for (const header of headers) {
        if (!header || typeof header.name !== "string" || typeof header.value !== "string") continue;
        if (isAlreadyRedacted(header.value)) continue;

        const lower = header.name.trim().toLowerCase();

        if (options.stripCookies && COOKIE_HEADER_NAMES.has(lower)) {
          const original = header.value;
          header.value = REDACTED_VALUE;
          recordFinding("cookie", header.name, "cookie", original);
          continue;
        }

        if (customHeaders.has(lower)) {
          const original = header.value;
          header.value = REDACTED_VALUE;
          recordFinding("header", header.name, "custom-header", original);
          continue;
        }

        if (options.stripAuthHeaders && AUTH_HEADER_NAMES.has(lower)) {
          const original = header.value;
          header.value = REDACTED_VALUE;
          recordFinding("header", header.name, "auth-header", original);
          continue;
        }

        // Scrub secret query params inside Referer / Location headers.
        if (options.maskQuerySecrets && (lower === "referer" || lower === "referrer" || lower === "location")) {
          const redactedHeaderUrl = redactUrlQueryString(header.value, (paramName, value) => {
            recordFinding("query", `${header.name}.${paramName}`, "query-secret", value);
          });
          if (redactedHeaderUrl.changed) {
            header.value = redactedHeaderUrl.url;
          }
        }
      }
    };

    scrubHeaders(entry.request.headers);
    scrubHeaders(entry.response.headers);

    // Scrub HAR cookies arrays.
    const scrubCookies = (cookies: HarCookie[] | undefined, scope: "request" | "response") => {
      if (!options.stripCookies || !Array.isArray(cookies)) return;
      for (const cookie of cookies) {
        if (!cookie || typeof cookie.name !== "string" || typeof cookie.value !== "string") continue;
        if (isAlreadyRedacted(cookie.value)) continue;
        const original = cookie.value;
        cookie.value = REDACTED_VALUE;
        recordFinding("cookie", `${scope}.cookie:${cookie.name}`, "cookie", original);
      }
    };

    scrubCookies(entry.request.cookies, "request");
    scrubCookies(entry.response.cookies, "response");

    // Scrub request body (postData.text and postData.params).
    if (options.scrubBodySecrets && entry.request.postData) {
      const mimeType = entry.request.postData.mimeType ?? "";
      if (typeof entry.request.postData.text === "string" && entry.request.postData.text.length > 0) {
        const scrubbed = scrubBodyText(
          entry.request.postData.text,
          mimeType,
          options.maskEmails,
          (field, category, rawValue) => {
            recordFinding("request-body", field, category, rawValue);
          },
        );
        if (scrubbed.changed) {
          entry.request.postData.text = scrubbed.text;
        }
      }
      if (Array.isArray(entry.request.postData.params)) {
        for (const param of entry.request.postData.params) {
          if (!param || typeof param.name !== "string" || typeof param.value !== "string") continue;
          if (isAlreadyRedacted(param.value)) continue;
          if (SENSITIVE_JSON_KEY_RE.test(param.name) || isSensitiveQueryParam(param.name, param.value)) {
            const original = param.value;
            param.value = REDACTED_VALUE;
            recordFinding("request-body", `param.${param.name}`, "secret-field", original);
          } else if (options.maskEmails && /^e?mail/i.test(param.name)) {
            const original = param.value;
            param.value = REDACTED_EMAIL;
            recordFinding("request-body", `param.${param.name}`, "email", original);
          }
        }
      }
    }

    // Scrub response body (content.text, including base64-encoded text/JSON).
    if (options.scrubBodySecrets && entry.response.content && typeof entry.response.content.text === "string") {
      const content = entry.response.content;
      const mimeType = content.mimeType ?? "";
      const isBase64 = typeof content.encoding === "string" && content.encoding.toLowerCase() === "base64";

      if (content.text && content.text.length > 0) {
        if (isBase64) {
          if (isTextLikeMime(mimeType)) {
            const decoded = decodeBase64Utf8(content.text);
            if (decoded !== null) {
              const scrubbed = scrubBodyText(decoded, mimeType, options.maskEmails, (field, category, rawValue) => {
                recordFinding("response-body", field, category, rawValue);
              });
              if (scrubbed.changed) {
                content.text = encodeBase64Utf8(scrubbed.text);
              }
            }
          }
        } else {
          const scrubbed = scrubBodyText(content.text, mimeType, options.maskEmails, (field, category, rawValue) => {
            recordFinding("response-body", field, category, rawValue);
          });
          if (scrubbed.changed) {
            content.text = scrubbed.text;
          }
        }
      }
    }
  }

  return {
    sanitizedHar,
    findings,
    summary: {
      totalFindings: findings.length,
      affectedEntries: affectedEntrySet.size,
      byLocation,
      byCategory,
    },
  };
}

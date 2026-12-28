import type { SettingsSpec } from "../../lib/tool-framework/settings.ts";
import type { WorkflowNodeDefinition } from "../../lib/workflow/workflowTypes.ts";

const EMPTY_SPEC: SettingsSpec = { fields: {} };

const WHITESPACE_MODE_LABELS: Readonly<Record<string, string>> = {
  extra: "Extra spaces",
  all: "All whitespace",
  leading: "Leading",
  trailing: "Trailing",
  blank: "Blank lines",
};

const REVERSE_MODE_LABELS: Readonly<Record<string, string>> = {
  chars: "Characters",
  words: "Words",
  lines: "Lines",
};

const BEARER_FORMAT_LABELS: Readonly<Record<string, string>> = {
  auto: "Auto",
  header: "Bearer header",
  raw: "Raw token",
};

const TIMESTAMP_UNIT_LABELS: Readonly<Record<string, string>> = {
  auto: "Auto",
  seconds: "Seconds",
  milliseconds: "Milliseconds",
};

const TIMESTAMP_TZ_LABELS: Readonly<Record<string, string>> = {
  "local-and-utc": "Local + UTC",
  utc: "UTC only",
  local: "Local only",
};

const CURL_CODE_TARGET_LABELS: Readonly<Record<string, string>> = {
  "python-requests": "Python (requests)",
  "go-http": "Go (net/http)",
  "php-curl": "PHP (cURL)",
  "node-fetch": "Node.js (fetch)",
  "rust-reqwest": "Rust (reqwest)",
};

const COLOR_FORMAT_LABELS: Readonly<Record<string, string>> = {
  hex: "HEX",
  rgb: "RGB",
  hsl: "HSL",
};

const RANDOM_CHARSET_LABELS: Readonly<Record<string, string>> = {
  alnum: "Alphanumeric",
  letters: "Letters",
  numbers: "Numbers",
  hex: "Hex",
  all: "All + symbols",
};

function defaultsFromSpec(spec: SettingsSpec): Readonly<Record<string, unknown>> {
  const defaults: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(spec.fields)) {
    defaults[key] = field.default;
  }
  return defaults;
}

function strSetting(settings: Readonly<Record<string, unknown>>, key: string, fallback: string): string {
  const value = settings[key];
  return typeof value === "string" ? value : fallback;
}

function numSetting(settings: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const value = settings[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function boolSetting(settings: Readonly<Record<string, unknown>>, key: string, fallback: boolean): boolean {
  const value = settings[key];
  return typeof value === "boolean" ? value : fallback;
}

function capitalize(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function defineNode(
  definition: Omit<WorkflowNodeDefinition, "defaultSettings"> & {
    readonly defaultSettings?: Readonly<Record<string, unknown>>;
  },
): WorkflowNodeDefinition {
  return {
    ...definition,
    defaultSettings: definition.defaultSettings ?? defaultsFromSpec(definition.settingsSpec),
  };
}

// ---------------------------------------------------------------------------
// Extra Utility Data Nodes (19 nodes)
// ---------------------------------------------------------------------------

export const EXTRA_UTILITY_DATA_NODES: readonly WorkflowNodeDefinition[] = [
  // --- Text & Analysis (group "Text") ---
  defineNode({
    typeId: "data.slug",
    name: "Slug Generator",
    shortName: "Slugify",
    family: "data",
    group: "Text",
    description: "Convert each line of text into a lowercase, accent-normalized, URL-safe slug.",
    keywords: ["slug", "slugify", "url", "kebab", "permalink", "seo", "text"],
    iconName: "link-2",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-main",
      toolKey: "slug-generator",
      toolId: "devtools.slug-generator",
      batchMode: "text",
      outputKind: "text",
    },
    summarize() {
      return "URL-safe slugs";
    },
  }),
  defineNode({
    typeId: "data.whitespace",
    name: "Whitespace Remover",
    shortName: "Remove Whitespace",
    family: "data",
    group: "Text",
    description: "Strip extra spaces, leading/trailing whitespace, blank lines, or all whitespace from text.",
    keywords: ["whitespace", "spaces", "trim", "blank lines", "clean", "strip", "text"],
    iconName: "eraser",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        mode: {
          kind: "select",
          label: "Mode",
          help: "Which whitespace to strip. Extra spaces is the safe default; All whitespace also removes newlines.",
          default: "extra",
          choices: [
            { label: "Extra spaces", value: "extra" },
            { label: "All whitespace", value: "all" },
            { label: "Leading", value: "leading" },
            { label: "Trailing", value: "trailing" },
            { label: "Blank lines", value: "blank" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "whitespace-remover",
      toolId: "devtools.whitespace-remover",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const mode = strSetting(settings, "mode", "extra");
      return WHITESPACE_MODE_LABELS[mode] ?? "Extra spaces";
    },
  }),
  defineNode({
    typeId: "data.dedupe-words",
    name: "Duplicate Word Remover",
    shortName: "Dedupe Words",
    family: "data",
    group: "Text",
    description: "Remove repeated words (case-insensitive) while preserving first occurrences.",
    keywords: ["duplicate", "dedupe", "unique", "words", "repeat", "clean", "text"],
    iconName: "filter",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-main",
      toolKey: "duplicate-word-remover",
      toolId: "devtools.duplicate-word-remover",
      batchMode: "text",
      outputKind: "text",
    },
    summarize() {
      return "Keep first occurrence";
    },
  }),
  defineNode({
    typeId: "data.reverse-text",
    name: "Text Reverser",
    shortName: "Reverse Text",
    family: "data",
    group: "Text",
    description: "Reverse text by characters (Unicode-safe), words, or lines.",
    keywords: ["reverse", "flip", "backwards", "characters", "words", "lines", "text"],
    iconName: "arrow-left-right",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        mode: {
          kind: "select",
          label: "Reverse by",
          default: "chars",
          choices: [
            { label: "Characters", value: "chars" },
            { label: "Words", value: "words" },
            { label: "Lines", value: "lines" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "text-reverser",
      toolId: "devtools.text-reverser",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const mode = strSetting(settings, "mode", "chars");
      return `By ${(REVERSE_MODE_LABELS[mode] ?? "Characters").toLowerCase()}`;
    },
  }),
  defineNode({
    typeId: "data.word-count",
    name: "Word Counter",
    shortName: "Word Count",
    family: "data",
    group: "Text",
    description: "Count words, characters, sentences, paragraphs, lines, and estimated reading time.",
    keywords: ["word", "count", "counter", "reading time", "sentences", "paragraphs", "metrics"],
    iconName: "align-left",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        countHyphenated: {
          kind: "toggle",
          label: "Count hyphenated words as one word",
          help: "Off splits state-of-the-art into four words, matching strict editorial word limits.",
          default: true,
        },
        ignoreNumbers: {
          kind: "toggle",
          label: "Ignore standalone numbers",
          help: "Skips tokens that are purely numeric, such as 2026 or 1,500.",
          default: false,
        },
        excludeEmails: {
          kind: "toggle",
          label: "Exclude email-like strings",
          help: "Skips email-shaped tokens so contact blocks do not inflate the count.",
          default: true,
        },
        estimateReadingTime: {
          kind: "toggle",
          label: "Estimate reading time",
          help: "Adds an estimate based on 200 words per minute.",
          default: true,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "word-counter",
      toolId: "devtools.word-counter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return boolSetting(settings, "estimateReadingTime", true) ? "Metrics + reading time" : "Word metrics";
    },
  }),
  defineNode({
    typeId: "data.char-count",
    name: "Character Counter",
    shortName: "Char Count",
    family: "data",
    group: "Text",
    description: "Count Unicode characters, UTF-8 bytes, words, and lines with an optional 280-character limit check.",
    keywords: ["character", "char", "count", "length", "bytes", "utf-8", "280", "metrics"],
    iconName: "hash",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        includeSpaces: {
          kind: "toggle",
          label: "Include spaces",
          help: "Include spaces and tabs in the character total.",
          default: true,
        },
        limit280: {
          kind: "toggle",
          label: "Limit: 280 characters",
          help: "Show the count against a 280-character limit and remaining characters.",
          default: false,
        },
        countLineBreaks: {
          kind: "toggle",
          label: "Count line breaks",
          help: "Treat line breaks as characters in the total.",
          default: true,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "character-counter",
      toolId: "devtools.character-counter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const parts: string[] = [];
      parts.push(boolSetting(settings, "includeSpaces", true) ? "With spaces" : "No spaces");
      if (boolSetting(settings, "limit280", false)) parts.push("280 limit");
      return parts.join(" · ");
    },
  }),

  // --- Encoding (group "Encoding") ---
  defineNode({
    typeId: "data.text-to-binary",
    name: "Text to Binary",
    shortName: "Text → Binary",
    family: "data",
    group: "Encoding",
    description: "Encode UTF-8 text as space-separated 8-bit binary bytes.",
    keywords: ["binary", "bits", "bytes", "encode", "utf-8", "01", "text"],
    iconName: "binary",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-main",
      toolKey: "text-to-binary",
      toolId: "devtools.text-to-binary",
      batchMode: "text",
      outputKind: "text",
    },
    summarize() {
      return "UTF-8 → 8-bit binary";
    },
  }),
  defineNode({
    typeId: "data.binary-to-text",
    name: "Binary to Text",
    shortName: "Binary → Text",
    family: "data",
    group: "Encoding",
    description: "Decode space-separated 8-bit binary bytes into UTF-8 text.",
    keywords: ["binary", "bits", "bytes", "decode", "utf-8", "01", "text"],
    iconName: "binary",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-main",
      toolKey: "binary-to-text",
      toolId: "devtools.binary-to-text",
      batchMode: "text",
      outputKind: "text",
    },
    summarize() {
      return "8-bit binary → UTF-8";
    },
  }),

  // --- Security & Auth (group "Crypto & Auth") ---
  defineNode({
    typeId: "data.bcrypt",
    name: "Bcrypt Hash Generator",
    shortName: "Bcrypt Hash",
    family: "data",
    group: "Crypto & Auth",
    description: "Hash a password or text string locally using bcrypt with a configurable cost factor.",
    keywords: ["bcrypt", "hash", "password", "salt", "crypto", "auth", "security"],
    iconName: "lock",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        rounds: {
          kind: "number",
          label: "Cost rounds",
          help: "Work factor (4–14). Each extra round doubles hashing time.",
          default: 4,
          min: 4,
          max: 14,
          step: 1,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "bcrypt-generator",
      toolId: "devtools.bcrypt-generator",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `${numSetting(settings, "rounds", 4)} rounds`;
    },
  }),
  defineNode({
    typeId: "data.jwt-sign",
    name: "JWT Generator",
    shortName: "Sign JWT",
    family: "data",
    group: "Crypto & Auth",
    description: "Sign a JSON payload object into a JSON Web Token locally using HS256, HS384, HS512, RS256, or ES256.",
    keywords: ["jwt", "sign", "token", "hs256", "rs256", "es256", "auth", "claims"],
    iconName: "key-round",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        algorithm: {
          kind: "select",
          label: "Signing algorithm",
          default: "HS256",
          choices: [
            { label: "HS256 (HMAC SHA-256)", value: "HS256" },
            { label: "HS384 (HMAC SHA-384)", value: "HS384" },
            { label: "HS512 (HMAC SHA-512)", value: "HS512" },
            { label: "RS256 (RSA SHA-256)", value: "RS256" },
            { label: "ES256 (ECDSA P-256)", value: "ES256" },
          ],
        },
        secret: {
          kind: "password",
          label: "Signing secret",
          help: "Shared HMAC secret used for HS256, HS384, and HS512.",
          default: "canopy-dev-secret-change-in-production",
          placeholder: "Enter shared HMAC secret",
        },
        privateKey: {
          kind: "textarea",
          label: "Private key (PEM or JWK)",
          help: "PKCS#8 PEM or JWK private key used for RS256 and ES256.",
          default: "",
          rows: 4,
        },
        headerJson: {
          kind: "textarea",
          label: "Custom header JSON",
          help: "Optional JSON object merged into the JWT header (alg is always set from the selected algorithm).",
          default: '{\n  "typ": "JWT"\n}',
          rows: 3,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "jwt-generator",
      toolId: "devtools.jwt-generator",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return strSetting(settings, "algorithm", "HS256");
    },
  }),
  defineNode({
    typeId: "data.bearer-parse",
    name: "Bearer Token Parser",
    shortName: "Parse Bearer",
    family: "data",
    group: "Crypto & Auth",
    description: "Extract a Bearer token from an Authorization header or raw token and decode JWT claims when present.",
    keywords: ["bearer", "authorization", "header", "token", "jwt", "auth", "parse"],
    iconName: "key-round",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        inputFormat: {
          kind: "select",
          label: "Input format",
          help: "Detect either form, or require a Bearer header or raw token.",
          default: "auto",
          choices: [
            { label: "Auto-detect", value: "auto" },
            { label: "Authorization header", value: "header" },
            { label: "Raw token", value: "raw" },
          ],
        },
        decodeJwtParts: {
          kind: "toggle",
          label: "Decode JWT parts",
          help: "Decode three-part JWT headers and payloads as JSON.",
          default: true,
        },
        maskRawToken: {
          kind: "toggle",
          label: "Mask raw token",
          help: "Replace the token itself with bullets in visible output.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "bearer-token-parser",
      toolId: "devtools.bearer-token-parser",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const format = BEARER_FORMAT_LABELS[strSetting(settings, "inputFormat", "auto")] ?? "Auto";
      const parts = [format];
      if (boolSetting(settings, "decodeJwtParts", true)) parts.push("Decode JWT");
      if (boolSetting(settings, "maskRawToken", false)) parts.push("Masked");
      return parts.join(" · ");
    },
  }),

  // --- Dates, HTTP & Web (group "Web & Dates") ---
  defineNode({
    typeId: "data.timestamp",
    name: "Timestamp Converter",
    shortName: "Timestamp",
    family: "data",
    group: "Web & Dates",
    description:
      "Convert Unix timestamps or date strings (single or one per line) to ISO, UTC, local, and Unix formats.",
    keywords: ["timestamp", "unix", "epoch", "date", "time", "seconds", "milliseconds", "utc"],
    iconName: "arrow-left-right",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        inputUnit: {
          kind: "select",
          label: "Input unit",
          help: "Auto-detect numeric timestamps or treat them as seconds or milliseconds.",
          default: "auto",
          choices: [
            { label: "Auto-detect seconds / milliseconds", value: "auto" },
            { label: "Seconds", value: "seconds" },
            { label: "Milliseconds", value: "milliseconds" },
          ],
        },
        outputTimezone: {
          kind: "select",
          label: "Output timezone",
          help: "Show local and UTC dates together, or only one timezone.",
          default: "local-and-utc",
          choices: [
            { label: "Local time + UTC", value: "local-and-utc" },
            { label: "UTC only", value: "utc" },
            { label: "Local time only", value: "local" },
          ],
        },
        useLocalTimezone: {
          kind: "toggle",
          label: "Use local timezone",
          help: "Use the browser timezone for the locale-formatted date instead of UTC.",
          default: true,
        },
        includeRelativeTime: {
          kind: "toggle",
          label: "Include relative time",
          help: "Append an English approximation of how far the converted timestamp is from now.",
          default: false,
        },
        twentyFourHour: {
          kind: "toggle",
          label: "24-hour clock",
          help: "Format the local time without AM or PM.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "timestamp-converter",
      toolId: "devtools.timestamp-converter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const unit = TIMESTAMP_UNIT_LABELS[strSetting(settings, "inputUnit", "auto")] ?? "Auto";
      const tz = TIMESTAMP_TZ_LABELS[strSetting(settings, "outputTimezone", "local-and-utc")] ?? "Local + UTC";
      return `${unit} · ${tz}`;
    },
  }),
  defineNode({
    typeId: "data.iso-date",
    name: "ISO Date Converter",
    shortName: "ISO Date",
    family: "data",
    group: "Web & Dates",
    description:
      "Normalize ISO dates or Unix timestamps (single or one per line) into ISO 8601, RFC 1123 UTC, local, and Unix values.",
    keywords: ["iso", "iso8601", "date", "time", "utc", "rfc1123", "timezone", "offset"],
    iconName: "arrow-left-right",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        displayTimezone: {
          kind: "select",
          label: "Display timezone",
          help: "Format the readable date in browser local time or UTC.",
          default: "local",
          choices: [
            { label: "Browser local time", value: "local" },
            { label: "UTC", value: "utc" },
          ],
        },
        locale: {
          kind: "select",
          label: "Locale",
          help: "Choose the regional format for the readable date.",
          default: "en-US",
          choices: [
            { label: "English (United States)", value: "en-US" },
            { label: "English (United Kingdom)", value: "en-GB" },
          ],
        },
        showUtc: {
          kind: "toggle",
          label: "Show UTC",
          help: "Include the RFC 1123 UTC value.",
          default: true,
        },
        preserveOffset: {
          kind: "toggle",
          label: "Preserve offset",
          help: "Keep an explicit source offset in the ISO value instead of normalizing it to Z.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "iso-date-converter",
      toolId: "devtools.iso-date-converter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const tz = strSetting(settings, "displayTimezone", "local") === "utc" ? "UTC" : "Local";
      const locale = strSetting(settings, "locale", "en-US");
      return `${tz} · ${locale}`;
    },
  }),
  defineNode({
    typeId: "data.curl-to-fetch",
    name: "cURL to Fetch",
    shortName: "cURL → Fetch",
    family: "data",
    group: "Web & Dates",
    description: "Convert a cURL command into browser Fetch API JavaScript or TypeScript code.",
    keywords: ["curl", "fetch", "http", "request", "api", "javascript", "typescript"],
    iconName: "terminal",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        outputLanguage: {
          kind: "select",
          label: "Output language",
          help: "TypeScript keeps parsed JSON typed as unknown until you validate its shape.",
          default: "javascript",
          choices: [
            { label: "JavaScript", value: "javascript" },
            { label: "TypeScript", value: "typescript" },
          ],
        },
        responseHandling: {
          kind: "select",
          label: "Response handling",
          help: "Parse successful JSON responses or keep the raw response.",
          default: "throw-json",
          choices: [
            { label: "Throw on error + parse JSON", value: "throw-json" },
            { label: "Keep raw response", value: "raw" },
          ],
        },
        executionStyle: {
          kind: "select",
          label: "Execution style",
          help: "Use top-level await or wrap the request in an async function.",
          default: "top-level-await",
          choices: [
            { label: "Top-level await", value: "top-level-await" },
            { label: "Async function", value: "async-function" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "curl-to-fetch",
      toolId: "devtools.curl-to-fetch",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const lang = strSetting(settings, "outputLanguage", "javascript") === "typescript" ? "TS" : "JS";
      const style =
        strSetting(settings, "executionStyle", "top-level-await") === "async-function" ? "Async fn" : "Top-level";
      return `${lang} · ${style}`;
    },
  }),
  defineNode({
    typeId: "data.curl-to-axios",
    name: "cURL to Axios",
    shortName: "cURL → Axios",
    family: "data",
    group: "Web & Dates",
    description: "Convert a cURL command into Axios JavaScript or TypeScript code.",
    keywords: ["curl", "axios", "http", "request", "api", "javascript", "typescript"],
    iconName: "terminal",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        moduleFormat: {
          kind: "select",
          label: "Module format",
          help: "Add an Axios import when the snippet should stand on its own.",
          default: "none",
          choices: [
            { label: "No import", value: "none" },
            { label: "ESM import", value: "esm" },
            { label: "CommonJS require", value: "commonjs" },
          ],
        },
        requestStyle: {
          kind: "select",
          label: "Request style",
          help: "Choose a config call, explicit axios.request, or a method alias such as axios.get.",
          default: "config",
          choices: [
            { label: "axios(config)", value: "config" },
            { label: "axios.request(config)", value: "request" },
            { label: "Method alias", value: "alias" },
          ],
        },
        outputLanguage: {
          kind: "select",
          label: "Output language",
          help: "TypeScript adds an Axios response type so generated data must be narrowed before use.",
          default: "javascript",
          choices: [
            { label: "JavaScript", value: "javascript" },
            { label: "TypeScript", value: "typescript" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "curl-to-axios",
      toolId: "devtools.curl-to-axios",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const lang = strSetting(settings, "outputLanguage", "javascript") === "typescript" ? "TS" : "JS";
      const style = strSetting(settings, "requestStyle", "config");
      const styleLabel = style === "alias" ? "Alias" : style === "request" ? "axios.request" : "Config";
      return `${lang} · ${styleLabel}`;
    },
  }),
  defineNode({
    typeId: "data.curl-to-code",
    name: "cURL to Code",
    shortName: "cURL → Code",
    family: "data",
    group: "Web & Dates",
    description:
      "Convert a cURL command into Python (requests), Go (net/http), PHP (cURL), Node.js (fetch), or Rust (reqwest) code.",
    keywords: ["curl", "code", "python", "go", "php", "node", "rust", "reqwest", "http"],
    iconName: "code-2",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        target: {
          kind: "select",
          label: "Target language",
          default: "python-requests",
          choices: [
            { label: "Python (requests)", value: "python-requests" },
            { label: "Go (net/http)", value: "go-http" },
            { label: "PHP (cURL)", value: "php-curl" },
            { label: "Node.js (fetch)", value: "node-fetch" },
            { label: "Rust (reqwest)", value: "rust-reqwest" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "curl-to-code",
      toolId: "devtools.curl-to-code",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const target = strSetting(settings, "target", "python-requests");
      return CURL_CODE_TARGET_LABELS[target] ?? "Python (requests)";
    },
  }),
  defineNode({
    typeId: "data.color-convert",
    name: "Color Converter",
    shortName: "Color Convert",
    family: "data",
    group: "Web & Dates",
    description: "Convert CSS colors (single or one per line) between HEX, RGB, HSL, and named CSS colors.",
    keywords: ["color", "hex", "rgb", "rgba", "hsl", "hsla", "css", "convert"],
    iconName: "palette",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        outputFormat: {
          kind: "select",
          label: "Output format",
          default: "hex",
          choices: [
            { label: "HEX", value: "hex" },
            { label: "RGB", value: "rgb" },
            { label: "HSL", value: "hsl" },
          ],
        },
        includeAlpha: {
          kind: "toggle",
          label: "Include alpha",
          help: "Keep transparency in the converted value.",
          default: true,
        },
        modernSyntax: {
          kind: "toggle",
          label: "Modern CSS syntax",
          help: "Use spaces and / alpha for RGB and HSL.",
          default: true,
        },
        precision: {
          kind: "number",
          label: "Decimal places",
          help: "RGB/HSL display precision (0–6). At least three places are kept for alpha.",
          default: 3,
          min: 0,
          max: 6,
          step: 1,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "color-converter",
      toolId: "design.color-converter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const format = COLOR_FORMAT_LABELS[strSetting(settings, "outputFormat", "hex")] ?? "HEX";
      if (format === "HEX") return boolSetting(settings, "includeAlpha", true) ? "HEX (with alpha)" : "HEX";
      return `${format} · ${boolSetting(settings, "modernSyntax", true) ? "Modern" : "Legacy"}`;
    },
  }),
  defineNode({
    typeId: "data.robots-txt",
    name: "Robots.txt Generator",
    shortName: "Robots.txt",
    family: "data",
    group: "Web & Dates",
    description:
      "Generate robots.txt directives from optional newline-separated Disallow paths (each starting with /) plus Allow, Crawl-delay, and Sitemap settings.",
    keywords: ["robots", "robots.txt", "seo", "crawler", "googlebot", "disallow", "sitemap"],
    iconName: "globe",
    inputs: [{ id: "in", label: "Text", kind: "text", optional: true }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        userAgent: {
          kind: "select",
          label: "User-agent",
          help: "Crawler these rules apply to.",
          default: "*",
          choices: [
            { label: "* · All crawlers", value: "*" },
            { label: "Googlebot", value: "Googlebot" },
            { label: "Bingbot", value: "Bingbot" },
            { label: "DuckDuckBot", value: "DuckDuckBot" },
          ],
        },
        allowPaths: {
          kind: "textarea",
          label: "Allow paths",
          help: "One path per line, starting with /.",
          default: "",
          rows: 4,
        },
        allowAll: {
          kind: "toggle",
          label: "Allow all",
          help: "Ignore incoming Disallow paths and emit an empty Disallow rule. Allow paths still apply.",
          default: false,
        },
        sitemap: {
          kind: "text",
          label: "Sitemap URL",
          help: "Full http or https URL. Leave blank to omit.",
          default: "https://example.com/sitemap.xml",
          placeholder: "https://example.com/sitemap.xml",
        },
        crawlDelay: {
          kind: "number",
          label: "Crawl delay",
          help: "0 omits this rule. Googlebot ignores it.",
          default: 0,
          min: 0,
          max: 86400,
          step: 1,
          suffix: "s",
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "robots-txt-generator",
      toolId: "devtools.robots-txt-generator",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const ua = strSetting(settings, "userAgent", "*");
      const allowAll = boolSetting(settings, "allowAll", false);
      return `Agent: ${ua}${allowAll ? " · Allow all" : ""}`;
    },
  }),
  defineNode({
    typeId: "data.sitemap",
    name: "Sitemap Generator",
    shortName: "Sitemap XML",
    family: "data",
    group: "Web & Dates",
    description:
      "Generate a valid XML sitemap (sitemap.xml) from newline-separated http/https URLs (up to 50,000, deduplicated).",
    keywords: ["sitemap", "sitemap.xml", "xml", "seo", "urls", "crawler"],
    iconName: "globe",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-main",
      toolKey: "sitemap-generator",
      toolId: "devtools.sitemap-generator",
      batchMode: "text",
      outputKind: "text",
    },
    summarize() {
      return "URL list → sitemap.xml";
    },
  }),
];

// ---------------------------------------------------------------------------
// Extra Generator Input Nodes (8 source nodes)
// ---------------------------------------------------------------------------

export const EXTRA_GENERATOR_INPUT_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "input.uuid",
    name: "UUID Generator",
    shortName: "UUID",
    family: "input",
    group: "Generators",
    description: "Generate UUID v1, v3, v4, v5, v6, or v7 identifiers locally.",
    keywords: ["uuid", "guid", "id", "v4", "v7", "v5", "generate", "identifier"],
    iconName: "sparkles",
    inputs: [],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        version: {
          kind: "select",
          label: "UUID version",
          help: "v3 and v5 use a namespace and name (1 UUID). Other versions generate new IDs.",
          default: "v4",
          choices: [
            { label: "UUID v1 — timestamp", value: "v1" },
            { label: "UUID v3 — name-based (MD5)", value: "v3" },
            { label: "UUID v4 — random", value: "v4" },
            { label: "UUID v5 — name-based (SHA-1)", value: "v5" },
            { label: "UUID v6 — reordered timestamp", value: "v6" },
            { label: "UUID v7 — time-ordered", value: "v7" },
          ],
        },
        namespace: {
          kind: "select",
          label: "Namespace",
          help: "Used by v3 and v5. Names in different namespaces produce different UUIDs.",
          default: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
          choices: [
            { label: "DNS", value: "6ba7b810-9dad-11d1-80b4-00c04fd430c8" },
            { label: "URL", value: "6ba7b811-9dad-11d1-80b4-00c04fd430c8" },
            { label: "OID", value: "6ba7b812-9dad-11d1-80b4-00c04fd430c8" },
            { label: "X.500", value: "6ba7b814-9dad-11d1-80b4-00c04fd430c8" },
            { label: "Custom", value: "custom" },
          ],
        },
        customNamespace: {
          kind: "text",
          label: "Namespace UUID",
          placeholder: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
          default: "",
          visibleWhen: { key: "namespace", equals: "custom" },
        },
        name: {
          kind: "text",
          label: "Name",
          help: "Used by v3 and v5. Case and whitespace are preserved.",
          default: "example.com",
        },
        count: {
          kind: "number",
          label: "How many",
          help: "Used by v1, v4, v6, and v7 (1–100).",
          default: 5,
          min: 1,
          max: 100,
          step: 1,
        },
        hyphens: {
          kind: "toggle",
          label: "Hyphens",
          help: "Off produces the 32-character compact form.",
          default: true,
        },
        upper: {
          kind: "toggle",
          label: "Uppercase",
          help: "Use uppercase letters in the generated UUIDs.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "uuid-generator",
      toolId: "devtools.uuid-generator",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      const version = strSetting(settings, "version", "v4");
      if (version === "v3" || version === "v5") return `UUID ${version} · Name-based`;
      return `${numSetting(settings, "count", 5)} × UUID ${version}`;
    },
  }),
  defineNode({
    typeId: "input.nanoid",
    name: "Nano ID Generator",
    shortName: "Nano ID",
    family: "input",
    group: "Generators",
    description: "Generate URL-safe random Nano IDs using cryptographically secure randomness.",
    keywords: ["nanoid", "id", "short id", "url-safe", "random", "generate"],
    iconName: "sparkles",
    inputs: [],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        count: {
          kind: "number",
          label: "How many",
          help: "One identifier per line.",
          default: 5,
          min: 1,
          max: 100,
          step: 1,
        },
        size: {
          kind: "number",
          label: "Size",
          help: "Characters per identifier. 21 gives roughly the same collision resistance as UUID v4.",
          default: 21,
          min: 1,
          max: 256,
          step: 1,
          suffix: "chars",
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "nanoid-generator",
      toolId: "devtools.nanoid-generator",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      return `${numSetting(settings, "count", 5)} × ${numSetting(settings, "size", 21)} chars`;
    },
  }),
  defineNode({
    typeId: "input.password",
    name: "Password Generator",
    shortName: "Password",
    family: "input",
    group: "Generators",
    description: "Generate cryptographically secure random passwords with configurable length and character sets.",
    keywords: ["password", "passphrase", "secret", "random", "security", "generate"],
    iconName: "key-round",
    inputs: [],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        length: {
          kind: "number",
          label: "Password length",
          help: "8–128 characters.",
          default: 16,
          min: 8,
          max: 128,
          step: 1,
        },
        count: {
          kind: "number",
          label: "How many",
          help: "Generate 1–100 passwords.",
          default: 4,
          min: 1,
          max: 100,
          step: 1,
        },
        upper: {
          kind: "toggle",
          label: "Uppercase A–Z",
          help: "Include capital letters.",
          default: true,
        },
        lower: {
          kind: "toggle",
          label: "Lowercase a–z",
          help: "Include lowercase letters.",
          default: true,
        },
        numbers: {
          kind: "toggle",
          label: "Numbers 0–9",
          help: "Include numeric characters.",
          default: true,
        },
        symbols: {
          kind: "toggle",
          label: "Symbols !@#$",
          help: "Include special characters.",
          default: true,
        },
        excludeAmbiguous: {
          kind: "toggle",
          label: "Exclude ambiguous characters",
          help: "Avoid 0, O, I, and l.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "password-generator",
      toolId: "devtools.password-generator",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      return `${numSetting(settings, "count", 4)} × ${numSetting(settings, "length", 16)} chars`;
    },
  }),
  defineNode({
    typeId: "input.api-key",
    name: "API Key Generator",
    shortName: "API Key",
    family: "input",
    group: "Generators",
    description: "Generate prefixed, cryptographically secure API keys with optional environment segments.",
    keywords: ["api key", "token", "secret", "sk", "pk", "live", "dev", "generate"],
    iconName: "key-round",
    inputs: [],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        prefix: {
          kind: "text",
          label: "Prefix",
          help: "Letters, numbers, underscores, and hyphens. Joined to the key with an underscore. Leave empty for no prefix.",
          default: "sk",
          placeholder: "sk",
          maxLength: 32,
        },
        environment: {
          kind: "select",
          label: "Environment",
          help: "Adds an environment segment after the prefix.",
          default: "none",
          choices: [
            { label: "No environment", value: "none" },
            { label: "Development", value: "dev" },
            { label: "Test", value: "test" },
            { label: "Production", value: "live" },
          ],
        },
        length: {
          kind: "number",
          label: "Length",
          help: "Characters in the random body, not counting the prefix. 32 gives about 190 bits of entropy.",
          default: 32,
          min: 8,
          max: 256,
          step: 1,
        },
        count: {
          kind: "number",
          label: "How many",
          default: 3,
          min: 1,
          max: 100,
          step: 1,
        },
        characterSet: {
          kind: "select",
          label: "Character set",
          help: "Controls which characters can appear in the random body.",
          default: "url-safe",
          choices: [
            { label: "URL-safe", value: "url-safe" },
            { label: "Alphanumeric", value: "alphanumeric" },
          ],
        },
        avoidAmbiguous: {
          kind: "toggle",
          label: "Avoid ambiguous chars",
          help: "Removes 0, O, 1, I, and l from the selected set.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "api-key-generator",
      toolId: "devtools.api-key-generator",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      const prefix = strSetting(settings, "prefix", "sk").trim();
      const env = strSetting(settings, "environment", "none");
      const fullPrefix = env === "none" ? prefix : [prefix, env].filter(Boolean).join("_");
      const count = numSetting(settings, "count", 3);
      const length = numSetting(settings, "length", 32);
      return fullPrefix ? `${count} × ${fullPrefix}_ (${length}c)` : `${count} × ${length} chars`;
    },
  }),
  defineNode({
    typeId: "input.lorem",
    name: "Lorem Ipsum Generator",
    shortName: "Lorem Ipsum",
    family: "input",
    group: "Generators",
    description: "Generate placeholder Lorem Ipsum paragraphs with configurable length and punctuation.",
    keywords: ["lorem", "ipsum", "placeholder", "dummy", "text", "paragraphs", "generate"],
    iconName: "file-text",
    inputs: [],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        paragraphs: {
          kind: "number",
          label: "Paragraphs",
          default: 3,
          min: 1,
          max: 50,
          step: 1,
        },
        startWithLorem: {
          kind: "toggle",
          label: 'Start with "Lorem ipsum"',
          help: "Keep the classic opening at the start of the first paragraph.",
          default: true,
        },
        paragraphLength: {
          kind: "select",
          label: "Paragraph length",
          help: "Choose a preset length, or Custom for your own sentence count.",
          default: "medium",
          choices: [
            { label: "Short", value: "short" },
            { label: "Medium", value: "medium" },
            { label: "Long", value: "long" },
            { label: "Custom", value: "custom" },
          ],
        },
        customSentences: {
          kind: "number",
          label: "Sentences per paragraph",
          help: "Choose between 1 and 100 whole sentences per paragraph.",
          default: 3,
          min: 1,
          max: 100,
          step: 1,
          visibleWhen: { key: "paragraphLength", equals: "custom" },
        },
        includePunctuation: {
          kind: "toggle",
          label: "Include punctuation",
          help: "Keep sentence punctuation in the generated text.",
          default: true,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "lorem-ipsum-generator",
      toolId: "devtools.lorem-ipsum-generator",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      const paragraphs = numSetting(settings, "paragraphs", 3);
      const length = strSetting(settings, "paragraphLength", "medium");
      const lengthLabel =
        length === "custom" ? `${numSetting(settings, "customSentences", 3)} sent.` : capitalize(length);
      return `${paragraphs} ${paragraphs === 1 ? "paragraph" : "paragraphs"} · ${lengthLabel}`;
    },
  }),
  defineNode({
    typeId: "input.random-number",
    name: "Random Number Generator",
    shortName: "Random Numbers",
    family: "input",
    group: "Generators",
    description:
      "Generate random whole or decimal numbers in a range, with optional uniqueness, sorting, or repeatable seed.",
    keywords: ["random", "number", "integer", "decimal", "seed", "range", "generate"],
    iconName: "hash",
    inputs: [],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        count: {
          kind: "number",
          label: "How many",
          default: 10,
          min: 1,
          max: 1000,
          step: 1,
        },
        min: {
          kind: "number",
          label: "Min",
          default: 1,
          min: -1000000000,
          max: 1000000000,
          step: 1,
        },
        max: {
          kind: "number",
          label: "Max",
          default: 100,
          min: -1000000000,
          max: 1000000000,
          step: 1,
        },
        wholeNumbers: {
          kind: "toggle",
          label: "Whole numbers",
          help: "Returns integers instead of decimal values.",
          default: true,
        },
        decimalPlaces: {
          kind: "select",
          label: "Decimal places",
          help: "Sets precision when whole numbers are turned off.",
          default: "2",
          choices: [
            { label: "1 place", value: "1" },
            { label: "2 places", value: "2" },
            { label: "3 places", value: "3" },
            { label: "4 places", value: "4" },
          ],
          visibleWhen: { key: "wholeNumbers", equals: false },
        },
        uniqueValues: {
          kind: "toggle",
          label: "Unique values",
          help: "Prevents duplicate values in the result.",
          default: false,
        },
        sortResult: {
          kind: "toggle",
          label: "Sort result",
          help: "Orders generated values from lowest to highest.",
          default: false,
        },
        seed: {
          kind: "text",
          label: "Seed",
          help: "Repeats a predictable, non-secure sequence; leave blank for secure random values.",
          default: "",
          placeholder: "Optional repeatable seed",
          maxLength: 128,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "random-number-generator",
      toolId: "devtools.random-number-generator",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      const count = numSetting(settings, "count", 10);
      const min = numSetting(settings, "min", 1);
      const max = numSetting(settings, "max", 100);
      return `${count} × [${min}..${max}]`;
    },
  }),
  defineNode({
    typeId: "input.random-string",
    name: "Random String Generator",
    shortName: "Random Strings",
    family: "input",
    group: "Generators",
    description: "Generate cryptographically secure random strings from a chosen character set.",
    keywords: ["random", "string", "token", "hex", "alphanumeric", "charset", "generate"],
    iconName: "sparkles",
    inputs: [],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        length: {
          kind: "number",
          label: "Length",
          default: 24,
          min: 1,
          max: 1024,
          step: 1,
        },
        count: {
          kind: "number",
          label: "How many",
          default: 5,
          min: 1,
          max: 100,
          step: 1,
        },
        charset: {
          kind: "select",
          label: "Character set",
          default: "alnum",
          choices: [
            { label: "Alphanumeric", value: "alnum" },
            { label: "Letters", value: "letters" },
            { label: "Numbers", value: "numbers" },
            { label: "Hex", value: "hex" },
            { label: "All + symbols", value: "all" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "random-string-generator",
      toolId: "devtools.random-string-generator",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      const count = numSetting(settings, "count", 5);
      const length = numSetting(settings, "length", 24);
      const charset = RANDOM_CHARSET_LABELS[strSetting(settings, "charset", "alnum")] ?? "Alphanumeric";
      return `${count} × ${length}c · ${charset}`;
    },
  }),
  defineNode({
    typeId: "input.gitignore",
    name: ".gitignore Generator",
    shortName: ".gitignore",
    family: "input",
    group: "Generators",
    description: "Generate a deduplicated .gitignore file from curated language, framework, OS, and editor templates.",
    keywords: ["gitignore", "git", "ignore", "node", "python", "nextjs", "macos", "vscode", "template"],
    iconName: "file-code-2",
    inputs: [],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        stacks: {
          kind: "text",
          label: "Selected stacks",
          help: "Comma-separated stack IDs (e.g. node, nextjs, typescript, react-vite, python, django, go, rust, docker, terraform, env-secrets, macos, windows, linux, vscode, jetbrains).",
          default: "node,env-secrets,macos,vscode",
          placeholder: "node,nextjs,env-secrets,macos,vscode",
          maxLength: 512,
        },
        customRules: {
          kind: "textarea",
          label: "Custom extra rules",
          help: "Optional project-specific file paths or glob patterns (one per line) appended at the end.",
          default: "",
          rows: 4,
        },
        deduplicate: {
          kind: "toggle",
          label: "Deduplicate rules",
          help: "Automatically removes duplicate ignore rules across overlapping stacks.",
          default: true,
        },
        includeHeader: {
          kind: "toggle",
          label: "Include section headers",
          help: "Groups ignore rules under # === Stack Name === headers.",
          default: true,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "gitignore-generator",
      toolId: "devtools.gitignore-generator",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      const ids = strSetting(settings, "stacks", "node,env-secrets,macos,vscode")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      if (ids.length === 0) return "Custom rules only";
      if (ids.length <= 3) return ids.join(", ");
      return `${ids.slice(0, 2).join(", ")} +${ids.length - 2}`;
    },
  }),
];

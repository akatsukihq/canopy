import type { FieldChoice, SettingsSpec } from "../../lib/tool-framework/settings.ts";
import type { PortDefinition, WorkflowNodeDefinition } from "../../lib/workflow/workflowTypes.ts";

const TEXT_OUTPUTS: readonly PortDefinition[] = [{ id: "out", label: "Text", kind: "text" }];

const DATE_TIMEZONE_LABELS: Readonly<Record<string, string>> = {
  "as-entered": "As entered",
  local: "Local time",
  utc: "UTC",
};

const JSON_REPAIR_CHOICES: readonly FieldChoice[] = [
  { label: "Remove broken parts", value: "remove" },
  { label: "Set broken values to null", value: "null" },
  { label: "Off (strict)", value: "off" },
];

const JSON_REPAIR_LABELS: Readonly<Record<string, string>> = {
  remove: "Auto-repair",
  null: "Null broken",
  off: "Strict JSON",
};

const BASIC_AUTH_FORMAT_LABELS: Readonly<Record<string, string>> = {
  header: "Auth header",
  value: "Header value",
  base64: "Base64 token",
  curl: "cURL snippet",
  fetch: "Fetch snippet",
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

function boolSetting(settings: Readonly<Record<string, unknown>>, key: string, fallback: boolean): boolean {
  const value = settings[key];
  return typeof value === "boolean" ? value : fallback;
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
// Extra Two-Input Pair Data Nodes (9 nodes)
// ---------------------------------------------------------------------------

export const EXTRA_PAIR_DATA_NODES: readonly WorkflowNodeDefinition[] = [
  // --- Date & Time ---
  defineNode({
    typeId: "data.date-diff",
    name: "Date Difference Calculator",
    shortName: "Date Diff",
    family: "data",
    group: "Date & Time",
    description: "Calculate elapsed days and hours between a start date and an end date or Unix timestamp.",
    keywords: ["date difference", "elapsed", "duration", "days between", "timestamp", "hours", "date", "time"],
    iconName: "arrow-left-right",
    inputs: [
      { id: "in", label: "Start Date", kind: "text" },
      { id: "secondary", label: "End Date", kind: "text", optional: true },
    ],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        secondaryText: {
          kind: "text",
          label: "End date (if port unconnected)",
          help: "Second ISO date or Unix timestamp used when the End Date port is not connected.",
          default: "",
          placeholder: "2026-01-03T00:00:00Z",
        },
        startTime: {
          kind: "text",
          label: "Start time",
          help: "Optionally set the start time in 24-hour format (HH:MM or HH:MM:SS).",
          default: "",
          placeholder: "09:00",
          maxLength: 8,
        },
        endTime: {
          kind: "text",
          label: "End time",
          help: "Optionally set the end time in 24-hour format (HH:MM or HH:MM:SS).",
          default: "",
          placeholder: "17:30",
          maxLength: 8,
        },
        timezone: {
          kind: "select",
          label: "Timezone",
          help: "Preserve entered offsets or reinterpret the clock time as local or UTC.",
          default: "as-entered",
          choices: [
            { label: "As entered", value: "as-entered" },
            { label: "Browser local time", value: "local" },
            { label: "UTC", value: "utc" },
          ],
        },
        exactDuration: {
          kind: "toggle",
          label: "Exact duration",
          help: "Include the total hours with the elapsed days.",
          default: true,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "date-difference",
      toolId: "devtools.date-difference",
      batchMode: "text-pair",
      outputKind: "text",
    },
    summarize(settings) {
      const tz = DATE_TIMEZONE_LABELS[strSetting(settings, "timezone", "as-entered")] ?? "As entered";
      const exact = boolSetting(settings, "exactDuration", true) ? "Days + hours" : "Days only";
      return `${tz} · ${exact}`;
    },
  }),

  // --- JSON & Formats ---
  defineNode({
    typeId: "data.json-diff",
    name: "JSON Diff",
    shortName: "JSON Diff",
    family: "data",
    group: "JSON & Formats",
    description: "Compare two JSON documents structurally, ignoring formatting and object key order.",
    keywords: ["json", "diff", "compare", "difference", "changes", "patch", "path"],
    iconName: "file-json",
    inputs: [
      { id: "in", label: "JSON A", kind: "text" },
      { id: "secondary", label: "JSON B", kind: "text", optional: true },
    ],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        secondaryText: {
          kind: "textarea",
          label: "JSON B (if port unconnected)",
          help: "Changed JSON document compared against JSON A when the JSON B port is not connected.",
          default: "",
          rows: 4,
        },
        repairMode: {
          kind: "select",
          label: "Auto-fix broken JSON",
          help: "Applies to both sides. Turn it off when a difference in validity is itself the thing you are looking for.",
          default: "remove",
          choices: JSON_REPAIR_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "json-diff",
      toolId: "devtools.json-diff",
      batchMode: "text-pair",
      outputKind: "text",
    },
    summarize(settings) {
      const mode = strSetting(settings, "repairMode", "remove");
      return JSON_REPAIR_LABELS[mode] ?? "Auto-repair";
    },
  }),
  defineNode({
    typeId: "data.json-schema-validate",
    name: "JSON Schema Validator",
    shortName: "Validate Schema",
    family: "data",
    group: "JSON & Formats",
    description:
      "Validate JSON data against JSON Schema constraints (type, enum, required, properties, items, length, pattern).",
    keywords: ["json schema", "validate", "validator", "schema", "required", "type check", "json"],
    iconName: "braces",
    inputs: [
      { id: "in", label: "JSON", kind: "text" },
      { id: "secondary", label: "Schema", kind: "text", optional: true },
    ],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        secondaryText: {
          kind: "textarea",
          label: "JSON Schema (if port unconnected)",
          help: "JSON Schema object used to validate the incoming JSON data when the Schema port is not connected.",
          default: "",
          rows: 5,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "json-schema-validator",
      toolId: "devtools.json-schema-validator",
      batchMode: "text-pair",
      outputKind: "text",
    },
    summarize(settings) {
      const hasInlineSchema = strSetting(settings, "secondaryText", "").trim().length > 0;
      return hasInlineSchema ? "Inline schema" : "Schema port";
    },
  }),

  // --- Text ---
  defineNode({
    typeId: "data.text-diff",
    name: "Text Diff Checker",
    shortName: "Text Diff",
    family: "data",
    group: "Text",
    description: "Compare two texts line by line and output unified +/- diff lines.",
    keywords: ["diff", "compare", "text", "changes", "lines", "difference", "review"],
    iconName: "file-text",
    inputs: [
      { id: "in", label: "Text A", kind: "text" },
      { id: "secondary", label: "Text B", kind: "text", optional: true },
    ],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        secondaryText: {
          kind: "textarea",
          label: "Changed text (if port unconnected)",
          help: "Second text compared line by line against the original text when the Text B port is not connected.",
          default: "",
          rows: 4,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "text-diff-checker",
      toolId: "devtools.text-diff-checker",
      batchMode: "text-pair",
      outputKind: "text",
    },
    summarize() {
      return "Line-by-line diff";
    },
  }),
  defineNode({
    typeId: "data.regex-match",
    name: "Regex Tester",
    shortName: "Regex Match",
    family: "data",
    group: "Text",
    description:
      "Test a JavaScript regular expression against a subject string and output matches and capture groups as JSON.",
    keywords: ["regex", "regular expression", "test", "match", "capture group", "flags", "javascript"],
    iconName: "regex",
    inputs: [
      { id: "in", label: "Pattern", kind: "text" },
      { id: "secondary", label: "Text", kind: "text", optional: true },
    ],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        secondaryText: {
          kind: "textarea",
          label: "Test string (if port unconnected)",
          help: "Subject text tested against the regex pattern when the Text port is not connected.",
          default: "",
          rows: 4,
        },
        flags: {
          kind: "text",
          label: "Flags",
          help: "Any combination of d g i m s u v y. The g flag is always applied so every match is listed.",
          default: "g",
          placeholder: "gi",
          maxLength: 8,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "regex-tester",
      toolId: "devtools.regex-tester",
      batchMode: "text-pair",
      outputKind: "text",
    },
    summarize(settings) {
      const flags = strSetting(settings, "flags", "g").trim();
      return flags ? `Flags: /${flags}/` : "Flags: /g/";
    },
  }),

  // --- Crypto & Auth ---
  defineNode({
    typeId: "data.bcrypt-compare",
    name: "Bcrypt Compare",
    shortName: "Bcrypt Compare",
    family: "data",
    group: "Crypto & Auth",
    description: "Verify a plain-text password against a stored bcrypt hash locally in constant time.",
    keywords: ["bcrypt", "compare", "verify", "password", "hash", "check", "auth"],
    iconName: "lock",
    inputs: [
      { id: "in", label: "Plaintext", kind: "text" },
      { id: "secondary", label: "Hash", kind: "text", optional: true },
    ],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        secondaryText: {
          kind: "password",
          label: "Bcrypt hash (if port unconnected)",
          help: "Stored bcrypt hash (including the $2b$ prefix and cost) used when the Hash port is not connected.",
          default: "",
          placeholder: "$2b$10$...",
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "bcrypt-compare",
      toolId: "devtools.bcrypt-compare",
      batchMode: "text-pair",
      outputKind: "text",
    },
    summarize() {
      return "Constant-time verify";
    },
  }),
  defineNode({
    typeId: "data.hash-compare",
    name: "Hash Compare",
    shortName: "Hash Compare",
    family: "data",
    group: "Crypto & Auth",
    description: "Compare two hashes or checksums in constant time without early exit (case-insensitive, trimmed).",
    keywords: ["hash", "compare", "checksum", "constant time", "digest", "verify", "timing safe"],
    iconName: "hash",
    inputs: [
      { id: "in", label: "Hash A", kind: "text" },
      { id: "secondary", label: "Hash B", kind: "text", optional: true },
    ],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        secondaryText: {
          kind: "password",
          label: "Second hash (if port unconnected)",
          help: "Expected hash or checksum compared against Hash A when the Hash B port is not connected.",
          default: "",
          placeholder: "5d41402abc4b2a76b9719d911017c592",
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "hash-compare",
      toolId: "devtools.hash-compare",
      batchMode: "text-pair",
      outputKind: "text",
    },
    summarize() {
      return "Timing-safe compare";
    },
  }),
  defineNode({
    typeId: "data.basic-auth",
    name: "Basic Auth Generator",
    shortName: "Basic Auth",
    family: "data",
    group: "Crypto & Auth",
    description:
      "Generate HTTP Basic Auth headers, Base64 tokens, or cURL / fetch snippets locally from username and password.",
    keywords: ["basic auth", "authorization header", "http", "credentials", "base64", "curl", "auth"],
    iconName: "key-round",
    inputs: [
      { id: "in", label: "Username", kind: "text" },
      { id: "secondary", label: "Password", kind: "text", optional: true },
    ],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        secondaryText: {
          kind: "password",
          label: "Password (if port unconnected)",
          help: "Optional password or API secret used when the Password port is not connected.",
          default: "",
          placeholder: "Optional password or API secret",
        },
        format: {
          kind: "select",
          label: "Output format",
          help: "Choose how you will use the credentials. All formats use UTF-8 and standard Base64.",
          default: "header",
          choices: [
            { label: "Authorization header", value: "header" },
            { label: "Header value", value: "value" },
            { label: "Base64 token", value: "base64" },
            { label: "cURL command", value: "curl" },
            { label: "JavaScript fetch", value: "fetch" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "basic-auth-generator",
      toolId: "devtools.basic-auth-generator",
      batchMode: "text-pair",
      outputKind: "text",
    },
    summarize(settings) {
      const format = strSetting(settings, "format", "header");
      return BASIC_AUTH_FORMAT_LABELS[format] ?? "Auth header";
    },
  }),

  // --- Web & URL ---
  defineNode({
    typeId: "data.url-query-build",
    name: "URL Query Builder",
    shortName: "Query Builder",
    family: "data",
    group: "Web & URL",
    description: "Append key=value query rows and structured parameter rows to an absolute HTTP(S) base URL.",
    keywords: ["url", "query string", "querystring", "parameters", "encode", "builder", "search params"],
    iconName: "link-2",
    inputs: [
      { id: "in", label: "Base URL", kind: "text" },
      { id: "secondary", label: "Params", kind: "text", optional: true },
    ],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        secondaryText: {
          kind: "textarea",
          label: "Query rows (if port unconnected)",
          help: "One key=value parameter per line appended to the base URL when the Params port is not connected.",
          default: "",
          rows: 4,
        },
        parameters: {
          kind: "rows",
          label: "Query parameters",
          help: "Add a key and value for each parameter. Repeat a key to include multiple values.",
          default: [],
          keyLabel: "Parameter key",
          valueLabel: "Value",
        },
        encodeValues: {
          kind: "toggle",
          label: "Encode values",
          help: "Escape reserved characters in appended values.",
          default: true,
        },
        skipEmptyRows: {
          kind: "toggle",
          label: "Skip empty rows",
          help: "Omit parameters whose value is blank.",
          default: false,
        },
        sortParameters: {
          kind: "toggle",
          label: "Sort parameters",
          help: "Order parameters by key for stable output.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "url-query-builder",
      toolId: "devtools.url-query-builder",
      batchMode: "text-pair",
      outputKind: "text",
    },
    summarize(settings) {
      const parts: string[] = [];
      parts.push(boolSetting(settings, "encodeValues", true) ? "Encoded" : "Raw");
      if (boolSetting(settings, "sortParameters", false)) parts.push("Sorted");
      if (boolSetting(settings, "skipEmptyRows", false)) parts.push("Skip empty");
      return parts.join(" · ");
    },
  }),
];

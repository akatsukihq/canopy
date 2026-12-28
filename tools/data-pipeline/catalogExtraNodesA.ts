import type { FieldChoice, SettingRow, SettingsSpec } from "../../lib/tool-framework/settings.ts";
import type { PortDefinition, WorkflowNodeDefinition } from "../../lib/workflow/workflowTypes.ts";

const IMAGE_NO_HEIC_ACCEPT = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";
const HEIC_ACCEPT = "image/heic,image/heif,.heic,.heif";

const TEXT_INPUTS: readonly PortDefinition[] = [{ id: "in", label: "Text", kind: "text" }];
const TEXT_OUTPUTS: readonly PortDefinition[] = [{ id: "out", label: "Text", kind: "text" }];
const EMPTY_SPEC: SettingsSpec = { fields: {} };

const JSON_REPAIR_CHOICES: readonly FieldChoice[] = [
  { label: "Remove broken parts", value: "remove" },
  { label: "Set broken values to null", value: "null" },
  { label: "Off (strict)", value: "off" },
];

const CSV_DELIMITER_CHOICES: readonly FieldChoice[] = [
  { label: "Comma", value: "," },
  { label: "Semicolon", value: ";" },
  { label: "Tab", value: "\t" },
  { label: "Pipe", value: "|" },
];

const CSS_UNIT_CHOICES: readonly FieldChoice[] = [
  { label: "px", value: "px" },
  { label: "rem", value: "rem" },
  { label: "em", value: "em" },
  { label: "pt", value: "pt" },
  { label: "%", value: "%" },
  { label: "vw", value: "vw" },
  { label: "vh", value: "vh" },
  { label: "vmin", value: "vmin" },
  { label: "vmax", value: "vmax" },
];

const PALETTE_HARMONY_LABELS: Readonly<Record<string, string>> = {
  analogous: "Analogous",
  complementary: "Complementary",
  triadic: "Triadic",
  monochromatic: "Monochromatic",
};

const PALETTE_FORMAT_LABELS: Readonly<Record<string, string>> = {
  css: "CSS",
  json: "JSON",
  svg: "SVG",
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

function clipText(value: string, max = 18): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function delimiterLabel(value: string): string {
  switch (value) {
    case ";":
      return "Semicolon";
    case "\t":
      return "Tab";
    case "|":
      return "Pipe";
    default:
      return "Comma";
  }
}

function repairModeLabel(value: string): string {
  if (value === "null") return "Null broken";
  if (value === "off") return "Strict JSON";
  return "Auto-repair";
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
// Extra Group A: Image Nodes (3 nodes)
// ---------------------------------------------------------------------------

export const EXTRA_GROUP_A_IMAGE_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "image.qr-scan",
    name: "QR Code Scanner",
    shortName: "Scan QR",
    family: "image",
    group: "Extract",
    description: "Decode QR codes from PNG, JPG, or WebP images locally in your browser.",
    keywords: ["qr", "qr code", "scan", "scanner", "decode", "reader", "barcode", "extract"],
    iconName: "scan-text",
    inputs: [{ id: "in", label: "Images", kind: "image" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-main",
      toolKey: "qr-code-scanner",
      toolId: "media.qr-code-scanner",
      engine: "image",
      accept: IMAGE_NO_HEIC_ACCEPT,
      batchMode: "per-file",
      outputKind: "text",
    },
    summarize() {
      return "Decode QR → Text";
    },
  }),
  defineNode({
    typeId: "image.heic-to-jpg",
    name: "HEIC to JPG",
    shortName: "HEIC → JPG",
    family: "image",
    group: "Convert",
    description: "Convert Apple HEIC / HEIF photos into universally compatible JPG images.",
    keywords: ["heic", "heif", "jpg", "jpeg", "convert", "iphone", "apple", "photo"],
    iconName: "file-image",
    inputs: [{ id: "in", label: "HEIC Images", kind: "image" }],
    outputs: [{ id: "out", label: "JPG Images", kind: "image" }],
    settingsSpec: {
      fields: {
        quality: {
          kind: "slider",
          label: "Quality",
          help: "JPG is lossy. 80 is a good default for phone photos; above 90 the file grows fast for little visible gain.",
          default: 80,
          min: 30,
          max: 100,
          suffix: "%",
        },
        background: {
          kind: "color",
          label: "Background",
          help: "JPG has no transparency, so any transparent pixel is flattened onto this colour.",
          default: "#ffffff",
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "heic-to-jpg",
      toolId: "media.heic-to-jpg",
      engine: "image",
      accept: HEIC_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize(settings) {
      return `JPG · ${numSetting(settings, "quality", 80)}%`;
    },
  }),
  defineNode({
    typeId: "image.heic-to-png",
    name: "HEIC to PNG",
    shortName: "HEIC → PNG",
    family: "image",
    group: "Convert",
    description: "Convert Apple HEIC / HEIF photos into lossless PNG images.",
    keywords: ["heic", "heif", "png", "convert", "iphone", "apple", "photo", "lossless"],
    iconName: "file-image",
    inputs: [{ id: "in", label: "HEIC Images", kind: "image" }],
    outputs: [{ id: "out", label: "PNG Images", kind: "image" }],
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-worker",
      toolKey: "heic-to-png",
      toolId: "media.heic-to-png",
      engine: "image",
      accept: HEIC_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize() {
      return "Lossless PNG";
    },
  }),
];

// ---------------------------------------------------------------------------
// Extra Group A: Data Nodes (9 nodes)
// ---------------------------------------------------------------------------

export const EXTRA_GROUP_A_DATA_NODES: readonly WorkflowNodeDefinition[] = [
  // --- JSON & Formats ---
  defineNode({
    typeId: "data.json-path",
    name: "JSON Path Tester",
    shortName: "JSONPath",
    family: "data",
    group: "JSON & Formats",
    description: "Resolve dot, bracket, index, and wildcard JSON paths against JSON input.",
    keywords: ["json", "jsonpath", "path", "query", "extract", "wildcard", "bracket"],
    iconName: "braces",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        repairMode: {
          kind: "select",
          label: "Auto-fix broken JSON",
          help: "Repairs trailing commas, comments, and single quotes before the path is evaluated.",
          default: "remove",
          choices: JSON_REPAIR_CHOICES,
        },
        path: {
          kind: "text",
          label: "JSONPath",
          help: "Dot, bracket, index, or wildcard expression. The $ root prefix is optional.",
          default: "store.book[0].title",
          placeholder: "users[0].name",
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "json-path-tester",
      toolId: "devtools.json-path-tester",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const path = strSetting(settings, "path", "store.book[0].title").trim();
      return path ? clipText(path, 22) : "Set JSONPath";
    },
  }),
  defineNode({
    typeId: "data.json-to-html-table",
    name: "JSON Array to Table",
    shortName: "JSON → HTML Table",
    family: "data",
    group: "JSON & Formats",
    description: "Flatten an array of JSON objects and render it as an HTML table.",
    keywords: ["json", "array", "html", "table", "render", "flatten", "convert"],
    iconName: "table-2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        repairMode: {
          kind: "select",
          label: "Auto-fix broken JSON",
          help: "Truncated or hand-edited JSON is repaired before conversion. Turn this off to require strictly valid input.",
          default: "remove",
          choices: JSON_REPAIR_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "json-array-to-table",
      toolId: "devtools.json-array-to-table",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `HTML table · ${repairModeLabel(strSetting(settings, "repairMode", "remove"))}`;
    },
  }),

  // --- CSV & Tables ---
  defineNode({
    typeId: "data.csv-to-html-table",
    name: "CSV to Table",
    shortName: "CSV → HTML Table",
    family: "data",
    group: "CSV & Tables",
    description: "Convert delimited CSV, TSV, semicolon, or pipe-separated rows into an HTML table.",
    keywords: ["csv", "tsv", "html", "table", "convert", "delimiter", "markup"],
    iconName: "table-2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        delimiter: {
          kind: "select",
          label: "Delimiter",
          help: "Pick the character that separates fields in your source data.",
          default: ",",
          choices: CSV_DELIMITER_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "csv-to-table",
      toolId: "devtools.csv-to-table",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `${delimiterLabel(strSetting(settings, "delimiter", ","))} → HTML table`;
    },
  }),

  // --- Crypto & Auth ---
  defineNode({
    typeId: "data.jwt-expiration",
    name: "JWT Expiration Checker",
    shortName: "JWT Expiry",
    family: "data",
    group: "Crypto & Auth",
    description: "Inspect unverified JWT exp, nbf, and iat claims and report active or expired status locally.",
    keywords: ["jwt", "exp", "expiration", "nbf", "iat", "token", "auth", "claims"],
    iconName: "key-round",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        useLocalTime: {
          kind: "toggle",
          label: "Use local time",
          help: "Show timestamps in your device's local time.",
          default: false,
        },
        decodePayload: {
          kind: "toggle",
          label: "Decode payload",
          help: "Include the decoded, unverified claims payload.",
          default: false,
        },
        warnBeforeExpiry: {
          kind: "toggle",
          label: "Warn before expiry",
          help: "Mark active tokens that expire within five minutes.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "jwt-expiration-checker",
      toolId: "devtools.jwt-expiration-checker",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const parts = [boolSetting(settings, "useLocalTime", false) ? "Local time" : "UTC"];
      if (boolSetting(settings, "decodePayload", false)) parts.push("+ Payload");
      if (boolSetting(settings, "warnBeforeExpiry", false)) parts.push("5m warn");
      return parts.join(" · ");
    },
  }),

  // --- Date & Time ---
  defineNode({
    typeId: "data.cron-parse",
    name: "Cron Expression Parser",
    shortName: "Parse Cron",
    family: "data",
    group: "Date & Time",
    description: "Validate and explain a five-field cron expression in plain English with a per-field breakdown.",
    keywords: ["cron", "crontab", "schedule", "expression", "parse", "time", "job"],
    iconName: "sliders-horizontal",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-main",
      toolKey: "cron-parser",
      toolId: "devtools.cron-parser",
      batchMode: "text",
      outputKind: "text",
    },
    summarize() {
      return "5-field cron → English";
    },
  }),

  // --- Network & DevOps ---
  defineNode({
    typeId: "data.cidr-calc",
    name: "CIDR Calculator",
    shortName: "CIDR Subnet",
    family: "data",
    group: "Network & DevOps",
    description:
      "Calculate IPv4 and IPv6 CIDR subnets with BigInt precision — network, broadcast, masks, host ranges, and RFC scope.",
    keywords: ["cidr", "subnet", "ipv4", "ipv6", "ip", "mask", "wildcard", "network", "rfc1918"],
    iconName: "globe",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        checkIp: {
          kind: "text",
          label: "Check IP membership",
          help: "Optional IPv4 or IPv6 address to test whether it falls inside this CIDR block.",
          default: "",
          placeholder: "e.g. 192.168.1.42 or 2001:db8::1",
          maxLength: 64,
        },
        splitPrefix: {
          kind: "number",
          label: "Split into prefix",
          help: "Enter a larger prefix length than the input CIDR to list up to 64 child subnets (0 disables splitting).",
          default: 0,
          min: 0,
          max: 128,
          step: 1,
          suffix: "bits",
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "cidr-calculator",
      toolId: "devtools.cidr-calculator",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const parts: string[] = [];
      const checkIp = strSetting(settings, "checkIp", "").trim();
      const splitPrefix = numSetting(settings, "splitPrefix", 0);
      if (checkIp) parts.push(`Check ${clipText(checkIp, 15)}`);
      if (splitPrefix > 0) parts.push(`Split /${splitPrefix}`);
      return parts.length > 0 ? parts.join(" · ") : "IPv4 / IPv6 subnet info";
    },
  }),
  defineNode({
    typeId: "data.chmod-calc",
    name: "Chmod Calculator",
    shortName: "Chmod Mode",
    family: "data",
    group: "Network & DevOps",
    description:
      "Parse octal (e.g. 755, 4755) or symbolic (e.g. rwxr-xr-x) Unix permissions into breakdown tables and chmod commands.",
    keywords: ["chmod", "unix", "linux", "permissions", "octal", "symbolic", "rwx", "setuid", "sticky"],
    iconName: "lock",
    inputs: [{ id: "in", label: "Mode", kind: "text", optional: true }],
    outputs: TEXT_OUTPUTS,
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-main",
      toolKey: "chmod-calculator",
      toolId: "devtools.chmod-calculator",
      batchMode: "text",
      outputKind: "text",
    },
    summarize() {
      return "Octal / symbolic → chmod";
    },
  }),

  // --- Design & Web ---
  defineNode({
    typeId: "data.css-units",
    name: "CSS Unit Converter",
    shortName: "CSS Units",
    family: "data",
    group: "Design & Web",
    description: "Convert CSS lengths (single or one per line) across px, rem, em, pt, %, vw, vh, vmin, and vmax.",
    keywords: ["css", "unit", "px", "rem", "em", "pt", "vw", "vh", "vmin", "vmax", "convert"],
    iconName: "scaling",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        from: {
          kind: "select",
          label: "From",
          default: "px",
          choices: CSS_UNIT_CHOICES,
        },
        to: {
          kind: "select",
          label: "To",
          default: "rem",
          choices: CSS_UNIT_CHOICES,
        },
        base: {
          kind: "number",
          label: "Root font size",
          help: "rem uses the computed font size of the root element.",
          default: 16,
          min: 0.01,
          max: 10000,
          suffix: "px",
        },
        elementFontSize: {
          kind: "number",
          label: "Element font size",
          default: 16,
          min: 0.01,
          max: 10000,
          suffix: "px",
        },
        parentFontSize: {
          kind: "number",
          label: "Parent font size",
          default: 16,
          min: 0.01,
          max: 10000,
          suffix: "px",
        },
        emContext: {
          kind: "select",
          label: "em reference",
          default: "element",
          choices: [
            { label: "Element (spacing and sizes)", value: "element" },
            { label: "Parent (font-size)", value: "parent" },
          ],
        },
        percentageReference: {
          kind: "select",
          label: "Percentage reference",
          default: "parent-font",
          choices: [
            { label: "Parent font size", value: "parent-font" },
            { label: "Explicit reference length", value: "length" },
          ],
        },
        percentageBase: {
          kind: "number",
          label: "Reference length",
          help: "The pixel length represented by 100%, such as the containing block width.",
          default: 100,
          min: 0.01,
          max: 100000,
          suffix: "px",
          visibleWhen: { key: "percentageReference", equals: "length" },
        },
        viewportWidth: {
          kind: "number",
          label: "Viewport width",
          default: 1366,
          min: 1,
          max: 100000,
          suffix: "px",
        },
        viewportHeight: {
          kind: "number",
          label: "Viewport height",
          default: 768,
          min: 1,
          max: 100000,
          suffix: "px",
        },
        precision: {
          kind: "number",
          label: "Decimal places",
          default: 6,
          min: 0,
          max: 12,
          step: 1,
          visibleWhen: { key: "roundResults", equals: false },
        },
        roundResults: {
          kind: "toggle",
          label: "Use four decimal places",
          help: "Compatibility setting for saved conversions; turning off uses the Decimal places setting.",
          default: false,
        },
        includeFormula: {
          kind: "toggle",
          label: "Include formula",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "css-unit-converter",
      toolId: "design.css-unit-converter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const from = strSetting(settings, "from", "px");
      const to = strSetting(settings, "to", "rem");
      const base = numSetting(settings, "base", 16);
      return `${from} → ${to} (${base}px base)`;
    },
  }),
  defineNode({
    typeId: "data.contrast-check",
    name: "Contrast Checker",
    shortName: "Contrast",
    family: "data",
    group: "Design & Web",
    description:
      "Measure WCAG 2 AA/AAA contrast ratios between foreground and background CSS colors, including alpha compositing.",
    keywords: ["contrast", "wcag", "a11y", "accessibility", "aa", "aaa", "color", "ratio"],
    iconName: "contrast",
    inputs: [],
    outputs: [{ id: "out", label: "Report", kind: "text" }],
    settingsSpec: {
      fields: {
        foreground: {
          kind: "text",
          label: "Text color",
          help: "Any valid CSS color (HEX, RGB, RGBA, HSL, or named color).",
          default: "#334155",
          placeholder: "#334155",
          maxLength: 200,
        },
        background: {
          kind: "text",
          label: "Background",
          help: "Any valid CSS color. Semi-transparent backgrounds are composited over Canvas.",
          default: "#FFFFFF",
          placeholder: "#FFFFFF",
          maxLength: 200,
        },
        canvas: {
          kind: "text",
          label: "Canvas behind transparency",
          help: "Opaque CSS color behind semi-transparent foreground or background colors.",
          default: "#FFFFFF",
          placeholder: "#FFFFFF",
          maxLength: 200,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "contrast-checker",
      toolId: "design.contrast-checker",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      const fg = clipText(strSetting(settings, "foreground", "#334155").trim() || "#334155", 10);
      const bg = clipText(strSetting(settings, "background", "#FFFFFF").trim() || "#FFFFFF", 10);
      return `${fg} on ${bg}`;
    },
  }),
];

// ---------------------------------------------------------------------------
// Extra Group A: Input / Generator Nodes (2 nodes)
// ---------------------------------------------------------------------------

export const EXTRA_GROUP_A_INPUT_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "input.palette",
    name: "Palette Generator",
    shortName: "Color Palette",
    family: "input",
    group: "Generators",
    description: "Generate harmonious color palettes and export them as CSS variables, JSON tokens, or SVG swatches.",
    keywords: ["palette", "color", "harmony", "analogous", "complementary", "triadic", "tokens", "css", "svg"],
    iconName: "palette",
    inputs: [],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        seed: {
          kind: "text",
          label: "Starting color",
          help: "Any valid CSS color (HEX, RGB, HSL, or named color) used to derive the harmony.",
          default: "#3366FF",
          placeholder: "#3366FF",
          maxLength: 200,
        },
        harmony: {
          kind: "select",
          label: "Harmony",
          default: "analogous",
          choices: [
            { label: "Analogous", value: "analogous" },
            { label: "Complementary", value: "complementary" },
            { label: "Triadic", value: "triadic" },
            { label: "Monochromatic", value: "monochromatic" },
          ],
        },
        count: {
          kind: "number",
          label: "Colors",
          default: 5,
          min: 2,
          max: 10,
          step: 1,
        },
        variation: {
          kind: "number",
          label: "Variation",
          help: "Non-negative integer offset to rotate hues and generate alternate palettes.",
          default: 0,
          min: 0,
          step: 1,
        },
        colors: {
          kind: "textarea",
          label: "Palette colors",
          help: "Optional JSON array of 2–10 { id, color, locked } entries. Leave blank to generate from Starting color.",
          default: "",
          rows: 3,
        },
        format: {
          kind: "select",
          label: "Export format",
          default: "css",
          choices: [
            { label: "CSS variables", value: "css" },
            { label: "JSON", value: "json" },
            { label: "SVG swatches", value: "svg" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "palette-generator",
      toolId: "design.palette-generator",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      const count = numSetting(settings, "count", 5);
      const harmony = PALETTE_HARMONY_LABELS[strSetting(settings, "harmony", "analogous")] ?? "Analogous";
      const format = PALETTE_FORMAT_LABELS[strSetting(settings, "format", "css")] ?? "CSS";
      return `${count} colors · ${harmony} · ${format}`;
    },
  }),
  defineNode({
    typeId: "input.utm-link",
    name: "UTM Builder",
    shortName: "UTM Link",
    family: "input",
    group: "Generators",
    description: "Build a validated campaign tracking URL with UTM parameters and optional extra query parameters.",
    keywords: ["utm", "campaign", "url", "link", "analytics", "tracking", "marketing", "query"],
    iconName: "link-2",
    inputs: [],
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        url: {
          kind: "text",
          label: "Destination URL",
          help: "Must be an absolute http or https URL. Any existing query string is kept unless you replace it below.",
          default: "https://example.com",
          placeholder: "https://example.com",
        },
        source: {
          kind: "text",
          label: "Campaign source",
          help: "Referrer, e.g. google or newsletter.",
          default: "newsletter",
          placeholder: "newsletter",
        },
        medium: {
          kind: "text",
          label: "Campaign medium",
          help: "Channel, e.g. email, social, or cpc.",
          default: "email",
          placeholder: "email",
        },
        campaign: {
          kind: "text",
          label: "Campaign name",
          default: "launch",
          placeholder: "e.g. spring_launch",
        },
        term: {
          kind: "text",
          label: "Campaign term (optional)",
          default: "",
          placeholder: "Paid-search keyword",
        },
        content: {
          kind: "text",
          label: "Campaign content (optional)",
          default: "",
          placeholder: "Link or creative, e.g. hero_cta",
        },
        parameters: {
          kind: "rows",
          label: "Additional parameters",
          help: "Use full keys, e.g. utm_id or utm_source_platform.",
          default: [] as readonly SettingRow[],
          keyLabel: "Parameter key",
          valueLabel: "Parameter value",
        },
        normalization: {
          kind: "select",
          label: "Value normalization",
          help: "Analytics tools treat Email and email as different campaigns. Lowercasing avoids splitting a report in two.",
          default: "preserve",
          choices: [
            { label: "Preserve entered case", value: "preserve" },
            { label: "Lowercase values", value: "lowercase" },
          ],
        },
        existingQuery: {
          kind: "select",
          label: "Existing query parameters",
          help: "What to do with a query string already on the destination URL.",
          default: "merge",
          choices: [
            { label: "Keep and merge", value: "merge" },
            { label: "Replace existing query", value: "replace" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "utm-builder",
      toolId: "devtools.utm-builder",
      batchMode: "generator",
      outputKind: "text",
    },
    summarize(settings) {
      const source = strSetting(settings, "source", "newsletter").trim();
      const medium = strSetting(settings, "medium", "email").trim();
      const campaign = strSetting(settings, "campaign", "launch").trim();
      const parts = [source, medium, campaign].filter(Boolean).map((part) => clipText(part, 10));
      return parts.length > 0 ? parts.join(" / ") : "Configure UTM tags";
    },
  }),
];

import type { FieldChoice, SettingsSpec } from "../../lib/tool-framework/settings.ts";
import type { PortDefinition, WorkflowNodeDefinition } from "../../lib/workflow/workflowTypes.ts";

const TEXT_INPUTS: readonly PortDefinition[] = [{ id: "in", label: "Text", kind: "text" }];
const TEXT_OUTPUTS: readonly PortDefinition[] = [{ id: "out", label: "Text", kind: "text" }];
const EMPTY_SPEC: SettingsSpec = { fields: {} };

const CSV_DELIMITER_CHOICES: readonly FieldChoice[] = [
  { label: "Comma (,)", value: "," },
  { label: "Semicolon (;)", value: ";" },
  { label: "Tab (\\t)", value: "\t" },
  { label: "Pipe (|)", value: "|" },
];

const JSON_REPAIR_CHOICES: readonly FieldChoice[] = [
  { label: "Remove broken parts", value: "remove" },
  { label: "Set broken values to null", value: "null" },
  { label: "Off (strict)", value: "off" },
];

const INDENT_WIDTH_CHOICES: readonly FieldChoice[] = [
  { label: "2 spaces", value: "2" },
  { label: "4 spaces", value: "4" },
  { label: "Tabs", value: "tab" },
];

const PRINT_WIDTH_CHOICES: readonly FieldChoice[] = [
  { label: "No wrapping", value: "unlimited" },
  { label: "80 columns", value: "80" },
  { label: "100 columns", value: "100" },
  { label: "120 columns", value: "120" },
];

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

function indentLabel(value: string): string {
  if (value === "4") return "4 spaces";
  if (value === "tab") return "Tabs";
  return "2 spaces";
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

export const EXTRA_CODE_CSV_NODES: readonly WorkflowNodeDefinition[] = [
  // -------------------------------------------------------------------------
  // CSV & Tables (10 nodes)
  // -------------------------------------------------------------------------
  defineNode({
    typeId: "data.csv-filter",
    name: "CSV Filter",
    shortName: "CSV Filter",
    family: "data",
    group: "CSV & Tables",
    description: "Keep only CSV rows whose cells contain the search text, optionally scoped to one column.",
    keywords: ["csv", "filter", "search", "rows", "where", "grep", "table"],
    iconName: "filter",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        delimiter: {
          kind: "select",
          label: "Delimiter",
          help: "Must match the input delimiter, or every row parses as one column.",
          default: ",",
          choices: CSV_DELIMITER_CHOICES,
        },
        query: {
          kind: "text",
          label: "Contains text",
          help: "Case-insensitive substring match. Required — an empty filter is rejected.",
          default: "",
          placeholder: "e.g. Admin",
        },
        column: {
          kind: "text",
          label: "In column (optional)",
          help: "Header name or 1-based column number. Leave blank to search every column.",
          default: "",
          placeholder: "Header name or column #",
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "csv-filter",
      toolId: "devtools.csv-filter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const query = strSetting(settings, "query", "").trim();
      const column = strSetting(settings, "column", "").trim();
      if (!query) return "Set filter text";
      const clipped = query.length > 16 ? `${query.slice(0, 15)}…` : query;
      return column ? `${column} ~ "${clipped}"` : `Contains "${clipped}"`;
    },
  }),

  defineNode({
    typeId: "data.csv-columns",
    name: "CSV Extract Columns",
    shortName: "CSV Columns",
    family: "data",
    group: "CSV & Tables",
    description: "Select and reorder specific columns from CSV data by header name or 1-based column number.",
    keywords: ["csv", "column", "extract", "select", "pick", "project", "table"],
    iconName: "table2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        delimiter: {
          kind: "select",
          label: "Delimiter",
          default: ",",
          choices: CSV_DELIMITER_CHOICES,
        },
        column: {
          kind: "text",
          label: "Columns",
          help: "Header names or 1-based column numbers, separated by commas.",
          default: "1",
          placeholder: "e.g. name,email or 1,3",
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "csv-column-extractor",
      toolId: "devtools.csv-column-extractor",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const col = strSetting(settings, "column", "1").trim();
      if (!col) return "Pick columns";
      return `Cols: ${col.length > 18 ? `${col.slice(0, 17)}…` : col}`;
    },
  }),

  defineNode({
    typeId: "data.csv-sort",
    name: "CSV Sorter",
    shortName: "CSV Sort",
    family: "data",
    group: "CSV & Tables",
    description: "Sort CSV data rows naturally (numeric and case-insensitive) by header name or column number.",
    keywords: ["csv", "sort", "order", "ascending", "descending", "table"],
    iconName: "arrowupdown",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        delimiter: {
          kind: "select",
          label: "Delimiter",
          default: ",",
          choices: CSV_DELIMITER_CHOICES,
        },
        column: {
          kind: "text",
          label: "Sort by column",
          help: "Exact header name or 1-based column number.",
          default: "1",
          placeholder: "Header name or column #",
        },
        order: {
          kind: "select",
          label: "Order",
          default: "asc",
          choices: [
            { label: "Ascending", value: "asc" },
            { label: "Descending", value: "desc" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "csv-sorter",
      toolId: "devtools.csv-sorter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const col = strSetting(settings, "column", "1").trim() || "1";
      const order = strSetting(settings, "order", "asc") === "desc" ? "Desc" : "Asc";
      return `Col ${col} · ${order}`;
    },
  }),

  defineNode({
    typeId: "data.csv-dedupe",
    name: "CSV Duplicate Remover",
    shortName: "CSV Dedupe",
    family: "data",
    group: "CSV & Tables",
    description: "Remove exact duplicate rows from CSV data while keeping the header and first occurrence.",
    keywords: ["csv", "duplicate", "dedupe", "unique", "distinct", "clean", "table"],
    iconName: "eraser",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        delimiter: {
          kind: "select",
          label: "Delimiter",
          help: "Used for both reading and writing — output keeps the same delimiter.",
          default: ",",
          choices: CSV_DELIMITER_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "csv-duplicate-remover",
      toolId: "devtools.csv-duplicate-remover",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `${delimiterLabel(strSetting(settings, "delimiter", ","))} · Unique rows`;
    },
  }),

  defineNode({
    typeId: "data.csv-delimiter",
    name: "CSV Delimiter Converter",
    shortName: "CSV Delimiter",
    family: "data",
    group: "CSV & Tables",
    description: "Convert delimited tabular data between comma, semicolon, tab, and pipe delimiters.",
    keywords: ["csv", "delimiter", "separator", "semicolon", "pipe", "tab", "convert"],
    iconName: "arrowleftright",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        from: {
          kind: "select",
          label: "From",
          help: "Delimiter used by the incoming data.",
          default: ",",
          choices: CSV_DELIMITER_CHOICES,
        },
        to: {
          kind: "select",
          label: "To",
          help: "Target delimiter for the output (must differ from From).",
          default: ";",
          choices: CSV_DELIMITER_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "csv-delimiter-converter",
      toolId: "devtools.csv-delimiter-converter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const from = delimiterLabel(strSetting(settings, "from", ","));
      const to = delimiterLabel(strSetting(settings, "to", ";"));
      return `${from} → ${to}`;
    },
  }),

  defineNode({
    typeId: "data.csv-format",
    name: "CSV Formatter",
    shortName: "CSV Format",
    family: "data",
    group: "CSV & Tables",
    description: "Trim cell whitespace and normalize CSV quoting and row serialization.",
    keywords: ["csv", "format", "normalize", "trim", "clean", "quote", "table"],
    iconName: "sparkles",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        delimiter: {
          kind: "select",
          label: "Delimiter",
          help: "Used for both reading and writing — output keeps the same delimiter.",
          default: ",",
          choices: CSV_DELIMITER_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "csv-formatter",
      toolId: "devtools.csv-formatter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `${delimiterLabel(strSetting(settings, "delimiter", ","))} delimited`;
    },
  }),

  defineNode({
    typeId: "data.csv-to-markdown",
    name: "CSV to Markdown Table",
    shortName: "CSV → MD",
    family: "data",
    group: "CSV & Tables",
    description: "Convert delimited CSV data into a GitHub-flavored Markdown pipe table.",
    keywords: ["csv", "markdown", "md", "table", "github", "convert"],
    iconName: "table2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        delimiter: {
          kind: "select",
          label: "Delimiter",
          help: "Character separating fields in the input.",
          default: ",",
          choices: CSV_DELIMITER_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "csv-to-markdown-table",
      toolId: "devtools.csv-to-markdown-table",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `${delimiterLabel(strSetting(settings, "delimiter", ","))} → Markdown`;
    },
  }),

  defineNode({
    typeId: "data.csv-to-tsv",
    name: "CSV to TSV",
    shortName: "CSV → TSV",
    family: "data",
    group: "CSV & Tables",
    description: "Convert comma-separated CSV rows into tab-separated TSV format.",
    keywords: ["csv", "tsv", "tab", "spreadsheet", "convert", "table"],
    iconName: "filespreadsheet",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-worker",
      toolKey: "csv-to-tsv",
      toolId: "devtools.csv-to-tsv",
      batchMode: "text",
      outputKind: "text",
    },
    summarize: () => "Comma → Tab",
  }),

  defineNode({
    typeId: "data.tsv-to-csv",
    name: "TSV to CSV",
    shortName: "TSV → CSV",
    family: "data",
    group: "CSV & Tables",
    description: "Convert tab-separated TSV rows into standard comma-separated CSV format.",
    keywords: ["tsv", "csv", "comma", "spreadsheet", "convert", "table"],
    iconName: "filespreadsheet",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-worker",
      toolKey: "tsv-to-csv",
      toolId: "devtools.tsv-to-csv",
      batchMode: "text",
      outputKind: "text",
    },
    summarize: () => "Tab → Comma",
  }),

  defineNode({
    typeId: "data.csv-validate",
    name: "CSV Validator",
    shortName: "CSV Validate",
    family: "data",
    group: "CSV & Tables",
    description: "Verify CSV syntax, consistent column counts, and non-empty unique headers.",
    keywords: ["csv", "validate", "lint", "check", "headers", "schema", "table"],
    iconName: "table2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        delimiter: {
          kind: "select",
          label: "Delimiter",
          default: ",",
          choices: CSV_DELIMITER_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "csv-validator",
      toolId: "devtools.csv-validator",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `Validate (${delimiterLabel(strSetting(settings, "delimiter", ","))})`;
    },
  }),

  // -------------------------------------------------------------------------
  // Formats (6 nodes)
  // -------------------------------------------------------------------------
  defineNode({
    typeId: "data.markdown-to-html",
    name: "Markdown to HTML",
    shortName: "MD → HTML",
    family: "data",
    group: "Formats",
    description: "Render Markdown (GFM or CommonMark) into HTML with optional sanitization and safe links.",
    keywords: ["markdown", "md", "html", "gfm", "commonmark", "render", "convert"],
    iconName: "filetext",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        markdownFlavor: {
          kind: "select",
          label: "Markdown flavor",
          help: "Use GitHub Flavored Markdown extensions or strict CommonMark.",
          default: "gfm",
          choices: [
            { label: "GFM", value: "gfm" },
            { label: "CommonMark", value: "commonmark" },
          ],
        },
        sanitizeHtml: {
          kind: "toggle",
          label: "Sanitize HTML",
          help: "Strip raw HTML blocks and unsafe link/image URLs from the output.",
          default: false,
        },
        openLinksSafely: {
          kind: "toggle",
          label: "Open links safely",
          help: 'Add target="_blank" rel="noopener noreferrer" to generated links.',
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "markdown-to-html",
      toolId: "devtools.markdown-to-html",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const flavor = strSetting(settings, "markdownFlavor", "gfm") === "commonmark" ? "CommonMark" : "GFM";
      const sanitized = boolSetting(settings, "sanitizeHtml", false);
      return sanitized ? `${flavor} · Sanitized` : flavor;
    },
  }),

  defineNode({
    typeId: "data.xml-to-json",
    name: "XML to JSON",
    shortName: "XML → JSON",
    family: "data",
    group: "Formats",
    description: "Parse an XML document into formatted JSON with @attribute and #text keys.",
    keywords: ["xml", "json", "parse", "convert", "rss", "soap", "svg"],
    iconName: "filejson",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-main",
      toolKey: "xml-to-json",
      toolId: "devtools.xml-to-json",
      batchMode: "text",
      outputKind: "text",
    },
    summarize: () => "XML → JSON",
  }),

  defineNode({
    typeId: "data.json-to-xml",
    name: "JSON to XML",
    shortName: "JSON → XML",
    family: "data",
    group: "Formats",
    description: "Serialize a JSON value into an indented UTF-8 XML document.",
    keywords: ["json", "xml", "convert", "serialize", "export"],
    iconName: "filecode2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        repairMode: {
          kind: "select",
          label: "Auto-fix broken JSON",
          help: "How to handle trailing commas, comments, or broken values in input JSON.",
          default: "remove",
          choices: JSON_REPAIR_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "json-to-xml",
      toolId: "devtools.json-to-xml",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `JSON → XML · ${repairModeLabel(strSetting(settings, "repairMode", "remove"))}`;
    },
  }),

  defineNode({
    typeId: "data.json-validate",
    name: "JSON Validator",
    shortName: "JSON Validate",
    family: "data",
    group: "Formats",
    description: "Strictly validate JSON syntax and report root type or line/column parse errors.",
    keywords: ["json", "validate", "lint", "check", "syntax", "strict"],
    iconName: "filejson",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-worker",
      toolKey: "json-validator",
      toolId: "devtools.json-validator",
      batchMode: "text",
      outputKind: "text",
    },
    summarize: () => "Strict JSON check",
  }),

  defineNode({
    typeId: "data.json-keys",
    name: "JSON Key Extractor",
    shortName: "JSON Keys",
    family: "data",
    group: "Formats",
    description: "List every unique nested property path (e.g. user.roles[].name) in a JSON document.",
    keywords: ["json", "keys", "paths", "fields", "extract", "schema", "inspect"],
    iconName: "keyround",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        repairMode: {
          kind: "select",
          label: "Auto-fix broken JSON",
          help: "How to handle values the parser cannot recover: drop, null, or reject.",
          default: "remove",
          choices: JSON_REPAIR_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "json-key-extractor",
      toolId: "devtools.json-key-extractor",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `Paths · ${repairModeLabel(strSetting(settings, "repairMode", "remove"))}`;
    },
  }),

  defineNode({
    typeId: "data.env-to-json",
    name: ".env ↔ JSON Converter",
    shortName: ".env ↔ JSON",
    family: "data",
    group: "Formats",
    description:
      "Convert between .env files and JSON objects with optional secret redaction, key sorting, and type inference.",
    keywords: ["env", "dotenv", "json", "secrets", "redact", "config", "environment"],
    iconName: "arrowleftright",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        direction: {
          kind: "select",
          label: "Conversion direction",
          help: "Auto-detect checks whether input starts with a JSON object or .env lines.",
          default: "auto",
          choices: [
            { label: "Auto-detect", value: "auto" },
            { label: ".env → JSON", value: "env-to-json" },
            { label: "JSON → .env", value: "json-to-env" },
          ],
        },
        redactSecrets: {
          kind: "toggle",
          label: "Redact secrets",
          help: "Masks values for keys matching SECRET, KEY, TOKEN, PASSWORD, AUTH, PRIVATE, CREDENTIAL, DATABASE_URL, or DSN.",
          default: false,
        },
        sortKeys: {
          kind: "toggle",
          label: "Sort keys alphabetically",
          help: "Orders output keys A–Z for cleaner diffs.",
          default: false,
        },
        includeExport: {
          kind: "toggle",
          label: "Prefix lines with export",
          help: "Applies to JSON → .env output so files can be sourced in bash/zsh.",
          default: false,
        },
        inferTypes: {
          kind: "toggle",
          label: "Infer booleans & numbers",
          help: "Applies to .env → JSON output: parses true/false, null, and numbers.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "env-to-json",
      toolId: "devtools.env-to-json",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const dir = strSetting(settings, "direction", "auto");
      const dirLabel = dir === "env-to-json" ? ".env → JSON" : dir === "json-to-env" ? "JSON → .env" : "Auto";
      return boolSetting(settings, "redactSecrets", false) ? `${dirLabel} · Redact` : dirLabel;
    },
  }),

  // -------------------------------------------------------------------------
  // Code (9 nodes)
  // -------------------------------------------------------------------------
  defineNode({
    typeId: "data.json-to-typescript",
    name: "JSON to TypeScript",
    shortName: "JSON → TS",
    family: "data",
    group: "Code",
    description: "Infer TypeScript interfaces and types from a sample JSON payload.",
    keywords: ["json", "typescript", "ts", "interface", "types", "codegen", "schema"],
    iconName: "code2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        repairMode: {
          kind: "select",
          label: "Auto-fix broken JSON",
          help: "Fix trailing commas, comments, and single quotes before inferring types.",
          default: "remove",
          choices: JSON_REPAIR_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "json-to-typescript",
      toolId: "devtools.json-to-typescript",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `Interfaces · ${repairModeLabel(strSetting(settings, "repairMode", "remove"))}`;
    },
  }),

  defineNode({
    typeId: "data.json-schema",
    name: "JSON Schema Generator",
    shortName: "JSON Schema",
    family: "data",
    group: "Code",
    description: "Infer a JSON Schema (types, properties, required fields, arrays) from sample JSON.",
    keywords: ["json", "schema", "infer", "generate", "validation", "types"],
    iconName: "braces",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        repairMode: {
          kind: "select",
          label: "Auto-fix broken JSON",
          help: "How to handle missing or unparseable properties before inferring schema.",
          default: "remove",
          choices: JSON_REPAIR_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "json-schema-generator",
      toolId: "devtools.json-schema-generator",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `Schema · ${repairModeLabel(strSetting(settings, "repairMode", "remove"))}`;
    },
  }),

  defineNode({
    typeId: "data.docker-compose",
    name: "Docker Compose Converter",
    shortName: "Docker Compose",
    family: "data",
    group: "Code",
    description: "Convert between docker run CLI commands and multi-service docker-compose.yml YAML.",
    keywords: ["docker", "compose", "composerize", "decomposerize", "container", "yaml", "devops"],
    iconName: "box",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        direction: {
          kind: "select",
          label: "Conversion direction",
          help: "Auto-detect inspects input and converts docker run or docker-compose.yml automatically.",
          default: "auto",
          choices: [
            { label: "Auto-detect", value: "auto" },
            { label: "docker run → docker-compose.yml", value: "run-to-compose" },
            { label: "docker-compose.yml → docker run", value: "compose-to-run" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "docker-compose-converter",
      toolId: "devtools.docker-compose-converter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const dir = strSetting(settings, "direction", "auto");
      if (dir === "run-to-compose") return "run → compose";
      if (dir === "compose-to-run") return "compose → run";
      return "Auto-detect";
    },
  }),

  defineNode({
    typeId: "data.css-format",
    name: "CSS Formatter",
    shortName: "CSS Format",
    family: "data",
    group: "Code",
    description: "Pretty-print CSS with configurable indentation, line wrapping, and optional alphabetical properties.",
    keywords: ["css", "format", "beautify", "pretty", "indent", "sort", "stylesheet"],
    iconName: "sparkles",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        indentWidth: {
          kind: "select",
          label: "Indent width",
          help: "Choose two spaces, four spaces, or tabs for each nesting level.",
          default: "2",
          choices: INDENT_WIDTH_CHOICES,
        },
        printWidth: {
          kind: "select",
          label: "Print width",
          help: "Wrap long declaration values at spaces, or leave unwrapped.",
          default: "unlimited",
          choices: PRINT_WIDTH_CHOICES,
        },
        propertyOrder: {
          kind: "select",
          label: "Property order",
          help: "Keep source order or sort declarations alphabetically within each block.",
          default: "preserve",
          choices: [
            { label: "Preserve source", value: "preserve" },
            { label: "Alphabetical", value: "alphabetical" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "css-formatter",
      toolId: "devtools.css-formatter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const indent = indentLabel(strSetting(settings, "indentWidth", "2"));
      const order = strSetting(settings, "propertyOrder", "preserve") === "alphabetical" ? " · A–Z" : "";
      return `${indent}${order}`;
    },
  }),

  defineNode({
    typeId: "data.css-minify",
    name: "CSS Minifier",
    shortName: "CSS Minify",
    family: "data",
    group: "Code",
    description: "Compact CSS whitespace and punctuation with optional color shortening and adjacent rule merging.",
    keywords: ["css", "minify", "compress", "compact", "stylesheet", "optimize"],
    iconName: "minimize2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        browserCompatibility: {
          kind: "select",
          label: "Browser compatibility",
          help: "Keep HEX alpha colors or convert them to rgba() for legacy browsers.",
          default: "modern",
          choices: [
            { label: "Modern browsers", value: "modern" },
            { label: "Legacy rgba() colors", value: "legacy" },
          ],
        },
        mergeRules: {
          kind: "toggle",
          label: "Merge rules",
          help: "Combine adjacent selectors with identical declaration blocks.",
          default: false,
        },
        normalizeColors: {
          kind: "toggle",
          label: "Normalize colors",
          help: "Shorten reducible 6- and 8-digit HEX colors (e.g. #ffffff → #fff).",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "css-minifier",
      toolId: "devtools.css-minifier",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const parts = [strSetting(settings, "browserCompatibility", "modern") === "legacy" ? "Legacy rgba" : "Modern"];
      if (boolSetting(settings, "mergeRules", false)) parts.push("Merge");
      if (boolSetting(settings, "normalizeColors", false)) parts.push("Short hex");
      return parts.join(" · ");
    },
  }),

  defineNode({
    typeId: "data.html-format",
    name: "HTML Formatter",
    shortName: "HTML Format",
    family: "data",
    group: "Code",
    description: "Indent HTML markup with configurable print width and attribute wrapping.",
    keywords: ["html", "format", "beautify", "pretty", "indent", "markup"],
    iconName: "filecode2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        indentWidth: {
          kind: "select",
          label: "Indent width",
          help: "Choose two spaces, four spaces, or tabs for each nesting level.",
          default: "2",
          choices: INDENT_WIDTH_CHOICES,
        },
        printWidth: {
          kind: "select",
          label: "Print width",
          help: "Wrap long start tags at this column when attribute wrapping is Auto.",
          default: "unlimited",
          choices: PRINT_WIDTH_CHOICES,
        },
        attributeWrapping: {
          kind: "select",
          label: "Attribute wrapping",
          help: "Wrap by print width, preserve input wrapping, or place one attribute per line.",
          default: "auto",
          choices: [
            { label: "Auto", value: "auto" },
            { label: "Preserve input", value: "preserve" },
            { label: "One per line", value: "one-per-line" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "html-formatter",
      toolId: "devtools.html-formatter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const indent = indentLabel(strSetting(settings, "indentWidth", "2"));
      const wrap = strSetting(settings, "attributeWrapping", "auto");
      return wrap === "one-per-line" ? `${indent} · 1 attr/line` : indent;
    },
  }),

  defineNode({
    typeId: "data.js-format",
    name: "JavaScript Formatter",
    shortName: "JS Format",
    family: "data",
    group: "Code",
    description: "Pretty-print JavaScript code with 2-space, 4-space, or tab indentation.",
    keywords: ["javascript", "js", "format", "beautify", "pretty", "indent", "code"],
    iconName: "code2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        indentWidth: {
          kind: "select",
          label: "Indent width",
          help: "Choose two spaces, four spaces, or tabs for each nesting level.",
          default: "2",
          choices: INDENT_WIDTH_CHOICES,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "javascript-formatter",
      toolId: "devtools.javascript-formatter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      return `Indent ${indentLabel(strSetting(settings, "indentWidth", "2"))}`;
    },
  }),

  defineNode({
    typeId: "data.js-minify",
    name: "JavaScript Minifier",
    shortName: "JS Minify",
    family: "data",
    group: "Code",
    description: "Strip comments and redundant whitespace from JavaScript while preserving ASI boundaries.",
    keywords: ["javascript", "js", "minify", "compress", "strip", "comments", "code"],
    iconName: "minimize2",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-main",
      toolKey: "javascript-minifier",
      toolId: "devtools.javascript-minifier",
      batchMode: "text",
      outputKind: "text",
    },
    summarize: () => "Strip comments & space",
  }),

  defineNode({
    typeId: "data.graphql-format",
    name: "GraphQL Formatter",
    shortName: "GraphQL",
    family: "data",
    group: "Code",
    description:
      "Format, minify, sort fields, or build an HTTP JSON request payload from GraphQL queries or SDL schemas.",
    keywords: ["graphql", "gql", "format", "minify", "sdl", "query", "mutation", "payload"],
    iconName: "braces",
    inputs: TEXT_INPUTS,
    outputs: TEXT_OUTPUTS,
    settingsSpec: {
      fields: {
        mode: {
          kind: "select",
          label: "Mode",
          default: "format",
          choices: [
            { label: "Format", value: "format" },
            { label: "Minify", value: "minify" },
            { label: "JSON Payload (HTTP body)", value: "json-payload" },
          ],
        },
        indent: {
          kind: "select",
          label: "Indentation",
          default: "2",
          choices: INDENT_WIDTH_CHOICES,
        },
        sortFields: {
          kind: "toggle",
          label: "Sort fields alphabetically",
          default: false,
        },
        variablesJson: {
          kind: "text",
          label: "Variables JSON (optional)",
          default: "",
          placeholder: '{"id": "usr_42", "limit": 10}',
          visibleWhen: { key: "mode", equals: "json-payload" },
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "graphql-formatter",
      toolId: "devtools.graphql-formatter",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const mode = strSetting(settings, "mode", "format");
      const modeLabel = mode === "minify" ? "Minify" : mode === "json-payload" ? "JSON payload" : "Format";
      return boolSetting(settings, "sortFields", false) ? `${modeLabel} · Sorted` : modeLabel;
    },
  }),
];

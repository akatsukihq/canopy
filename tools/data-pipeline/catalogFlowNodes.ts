import type { SettingsSpec } from "../../lib/tool-framework/settings.ts";
import type { WorkflowNodeDefinition } from "../../lib/workflow/workflowTypes.ts";

const FILE_SEPARATOR_LABELS: Readonly<Record<string, string>> = {
  "double-newline": "Blank line",
  newline: "Newline",
  none: "Concat",
};

const MERGE_SEPARATOR_LABELS: Readonly<Record<string, string>> = {
  "double-newline": "Blank line",
  newline: "Newline",
  comma: "Comma",
  space: "Space",
  none: "Concat",
  custom: "Custom",
};

const FILTER_MODE_LABELS: Readonly<Record<string, string>> = {
  contains: "Contains",
  "not-contains": "Excludes",
  regex: "Regex",
  extension: "Ext",
  "non-empty": "Non-empty",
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

function truncate(value: string, maxLength: number): string {
  const singleLine = value.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLength) return singleLine;
  return `${singleLine.slice(0, maxLength - 1)}…`;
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
// Workflow-Native Flow & Bridge Glue Nodes (6 nodes)
// ---------------------------------------------------------------------------

export const FLOW_GLUE_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "flow.file-to-text",
    name: "File → Text",
    shortName: "File → Text",
    family: "data",
    group: "Flow & Bridges",
    description: "Read one or more local files as UTF-8 text so text, JSON, CSV, or code nodes can process them.",
    keywords: ["file", "read", "text", "utf-8", "bridge", "load", "contents", "convert"],
    iconName: "file-text",
    inputs: [{ id: "in", label: "Files", kind: "any-file", multiple: true }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        separator: {
          kind: "select",
          label: "File separator",
          help: "Text inserted between files when reading multiple files.",
          default: "double-newline",
          choices: [
            { label: "Blank line (\\n\\n)", value: "double-newline" },
            { label: "Newline (\\n)", value: "newline" },
            { label: "None (concatenate)", value: "none" },
          ],
        },
        includeFileHeaders: {
          kind: "toggle",
          label: "Include file headers",
          help: "Prepend --- filename --- before each file's contents.",
          default: false,
        },
      },
    },
    binding: {
      kind: "native",
      handlerId: "file-to-text",
    },
    summarize(settings) {
      const sep = FILE_SEPARATOR_LABELS[strSetting(settings, "separator", "double-newline")] ?? "Blank line";
      const headers = boolSetting(settings, "includeFileHeaders", false);
      return headers ? `${sep} · With headers` : `UTF-8 · ${sep}`;
    },
  }),

  defineNode({
    typeId: "flow.text-to-file",
    name: "Text → File",
    shortName: "Text → File",
    family: "data",
    group: "Flow & Bridges",
    description: "Package text or byte output as a named file so it can connect to Bundle ZIP or file outputs.",
    keywords: ["text", "file", "export", "save", "bridge", "download", "zip", "blob", "mime"],
    iconName: "file-output",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "File", kind: "any-file" }],
    settingsSpec: {
      fields: {
        fileName: {
          kind: "text",
          label: "File name",
          help: "Output filename including extension (sanitized automatically).",
          default: "output.txt",
          placeholder: "report.md",
        },
        mimeType: {
          kind: "select",
          label: "MIME type",
          help: "Auto infers the MIME type from the filename extension or content.",
          default: "auto",
          choices: [
            { label: "Auto (from extension)", value: "auto" },
            { label: "Plain text (text/plain)", value: "text/plain" },
            { label: "JSON (application/json)", value: "application/json" },
            { label: "CSV (text/csv)", value: "text/csv" },
            { label: "Markdown (text/markdown)", value: "text/markdown" },
            { label: "HTML (text/html)", value: "text/html" },
            { label: "CSS (text/css)", value: "text/css" },
            { label: "JavaScript (application/javascript)", value: "application/javascript" },
            { label: "XML (application/xml)", value: "application/xml" },
            { label: "SVG (image/svg+xml)", value: "image/svg+xml" },
          ],
        },
      },
    },
    binding: {
      kind: "native",
      handlerId: "text-to-file",
    },
    summarize(settings) {
      const fileName = strSetting(settings, "fileName", "output.txt").trim() || "output.txt";
      const mimeType = strSetting(settings, "mimeType", "auto");
      return mimeType === "auto" ? truncate(fileName, 26) : `${truncate(fileName, 18)} · ${mimeType}`;
    },
  }),

  defineNode({
    typeId: "flow.template",
    name: "Text Template",
    shortName: "Template",
    family: "data",
    group: "Flow & Bridges",
    description: "Wrap or format incoming text using placeholder tokens like {{input}}, {{secondary}}, and {{date}}.",
    keywords: ["template", "format", "interpolate", "wrap", "placeholders", "mustache", "string", "bridge"],
    iconName: "braces",
    inputs: [
      { id: "in", label: "Primary", kind: "text" },
      { id: "secondary", label: "Secondary", kind: "text", optional: true },
    ],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        template: {
          kind: "textarea",
          label: "Template",
          help: "Supported tokens: {{input}}, {{secondary}}, {{date}} (YYYY-MM-DD), {{timestamp}} (ISO UTC), {{length}} (characters), {{lines}} (line count).",
          default: "{{input}}",
          rows: 5,
        },
        secondaryFallback: {
          kind: "text",
          label: "Secondary fallback",
          help: "Used for {{secondary}} when the Secondary port is not connected.",
          default: "",
          placeholder: "Optional default value",
        },
      },
    },
    binding: {
      kind: "native",
      handlerId: "text-template",
    },
    summarize(settings) {
      const template = strSetting(settings, "template", "{{input}}").trim();
      if (!template || template === "{{input}}") return "{{input}}";
      return truncate(template, 28);
    },
  }),

  defineNode({
    typeId: "flow.merge-text",
    name: "Merge Text",
    shortName: "Merge Text",
    family: "data",
    group: "Flow & Bridges",
    description: "Join multiple incoming text branches into a single output in order using a configurable separator.",
    keywords: ["merge", "join", "concat", "combine", "text", "branches", "separator"],
    iconName: "merge",
    inputs: [{ id: "in", label: "Texts", kind: "text", multiple: true }],
    outputs: [{ id: "out", label: "Merged", kind: "text" }],
    settingsSpec: {
      fields: {
        separator: {
          kind: "select",
          label: "Separator",
          help: "Delimiter placed between each connected text input.",
          default: "double-newline",
          choices: [
            { label: "Blank line (\\n\\n)", value: "double-newline" },
            { label: "Newline (\\n)", value: "newline" },
            { label: "Comma (, )", value: "comma" },
            { label: "Space", value: "space" },
            { label: "None", value: "none" },
            { label: "Custom", value: "custom" },
          ],
        },
        customSeparator: {
          kind: "text",
          label: "Custom separator",
          default: " | ",
          placeholder: " | ",
          visibleWhen: { key: "separator", equals: "custom" },
        },
        trimItems: {
          kind: "toggle",
          label: "Trim each input",
          help: "Remove leading and trailing whitespace from each incoming text before joining.",
          default: false,
        },
        skipEmpty: {
          kind: "toggle",
          label: "Skip empty inputs",
          help: "Ignore empty incoming texts so duplicate separators are not inserted.",
          default: true,
        },
      },
    },
    binding: {
      kind: "native",
      handlerId: "merge-text",
    },
    summarize(settings) {
      const sepKey = strSetting(settings, "separator", "double-newline");
      const sepLabel =
        sepKey === "custom"
          ? `Custom "${truncate(strSetting(settings, "customSeparator", " | "), 10)}"`
          : (MERGE_SEPARATOR_LABELS[sepKey] ?? "Blank line");
      const parts = [sepLabel];
      if (boolSetting(settings, "trimItems", false)) parts.push("Trim");
      if (boolSetting(settings, "skipEmpty", true)) parts.push("Skip empty");
      return parts.join(" · ");
    },
  }),

  defineNode({
    typeId: "flow.rename-files",
    name: "Batch File Rename",
    shortName: "Rename Files",
    family: "data",
    group: "Flow & Bridges",
    description:
      "Rename incoming files using pattern tokens, zero-padded numbering, and casing rules while keeping bytes intact.",
    keywords: ["rename", "batch", "files", "filename", "pattern", "index", "slug", "numbering"],
    iconName: "replace",
    inputs: [{ id: "in", label: "Files", kind: "any-file", multiple: true }],
    outputs: [{ id: "out", label: "Files", kind: "any-file" }],
    settingsSpec: {
      fields: {
        pattern: {
          kind: "text",
          label: "Filename pattern",
          help: "Tokens: {name} (original base name), {ext} (extension), {index} (padded number), {date} (YYYY-MM-DD).",
          default: "{name}-{index}.{ext}",
          placeholder: "{name}-{index}.{ext}",
        },
        startIndex: {
          kind: "number",
          label: "Start index",
          help: "Starting number for the {index} token.",
          default: 1,
          min: 0,
          max: 99999,
          step: 1,
        },
        padWidth: {
          kind: "number",
          label: "Index padding",
          help: "Minimum digit width for {index} (for example 2 produces 01, 02).",
          default: 2,
          min: 1,
          max: 6,
          step: 1,
        },
        caseMode: {
          kind: "select",
          label: "Case",
          help: "Transform the resulting filename casing.",
          default: "keep",
          choices: [
            { label: "Keep original", value: "keep" },
            { label: "lowercase", value: "lower" },
            { label: "UPPERCASE", value: "upper" },
            { label: "url-slug", value: "slug" },
          ],
        },
      },
    },
    binding: {
      kind: "native",
      handlerId: "rename-files",
    },
    summarize(settings) {
      const pattern = truncate(strSetting(settings, "pattern", "{name}-{index}.{ext}"), 22);
      const caseMode = strSetting(settings, "caseMode", "keep");
      return caseMode === "keep" ? pattern : `${pattern} · ${caseMode}`;
    },
  }),

  defineNode({
    typeId: "flow.filter",
    name: "Branch Filter",
    shortName: "Filter",
    family: "data",
    group: "Flow & Bridges",
    description: "Filter files by name, extension, or size — or filter text lines and conditionally gate a branch.",
    keywords: ["filter", "branch", "gate", "condition", "regex", "contains", "extension", "lines", "routing"],
    iconName: "filter",
    inputs: [{ id: "in", label: "Input", kind: "any", multiple: true }],
    outputs: [{ id: "out", label: "Filtered", kind: "any" }],
    settingsSpec: {
      fields: {
        mode: {
          kind: "select",
          label: "Match mode",
          help: "Condition applied to each filename, line, or whole text.",
          default: "contains",
          choices: [
            { label: "Contains", value: "contains" },
            { label: "Does not contain", value: "not-contains" },
            { label: "Matches regex", value: "regex" },
            { label: "File extension", value: "extension" },
            { label: "Non-empty", value: "non-empty" },
          ],
        },
        pattern: {
          kind: "text",
          label: "Pattern",
          help: "Substring, regex pattern, or comma-separated extensions (ignored for Non-empty).",
          default: "",
          placeholder: "e.g. error or jpg,png",
        },
        caseSensitive: {
          kind: "toggle",
          label: "Case sensitive",
          help: "Require exact letter casing for Contains, Does not contain, and Regex.",
          default: false,
        },
        textScope: {
          kind: "select",
          label: "Text behavior",
          help: "When input is text, either keep matching lines or pass/stop the entire branch.",
          default: "lines",
          choices: [
            { label: "Keep matching lines", value: "lines" },
            { label: "Gate entire text (pass/stop)", value: "gate" },
          ],
        },
      },
    },
    binding: {
      kind: "native",
      handlerId: "branch-filter",
    },
    summarize(settings) {
      const mode = strSetting(settings, "mode", "contains");
      const pattern = strSetting(settings, "pattern", "").trim();
      const scope = strSetting(settings, "textScope", "lines");
      const modeLabel = FILTER_MODE_LABELS[mode] ?? "Contains";
      const prefix = scope === "gate" ? "Gate · " : "";
      if (mode === "non-empty") return `${prefix}${modeLabel}`;
      return pattern ? `${prefix}${modeLabel} "${truncate(pattern, 14)}"` : `${prefix}${modeLabel}`;
    },
  }),
];

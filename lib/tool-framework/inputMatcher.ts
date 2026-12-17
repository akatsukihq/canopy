import type { ToolApp as PublicToolApp } from "../tool-catalog/index.ts";
import type { CategoryKey } from "./categories.ts";
import type { ResolvedIcon } from "./icons.ts";
import type { ToolFileEngine, ToolInputSpec, ToolSyntaxLanguage } from "./spec.ts";
import type { DetectedInput, DetectedInputKind, ImageSubtype } from "./inputDetector.ts";

/** Serializable, DB-backed tool summary with input capability metadata. */
export type MatchableToolInput = {
  readonly kind: ToolInputSpec["kind"];
  readonly language?: ToolSyntaxLanguage;
  readonly accept?: string;
  readonly engine?: ToolFileEngine;
  readonly acceptFiles?: string;
  readonly multiple?: boolean;
};

export type MatchableTool = {
  readonly toolId: string;
  readonly definitionKey: string;
  readonly app: PublicToolApp;
  readonly name: string;
  readonly description: string;
  readonly href: string;
  readonly category: string;
  readonly categoryKey: CategoryKey | null;
  readonly icon: ResolvedIcon;
  readonly keywords: readonly string[];
  readonly input: MatchableToolInput;
};

export type MatchedTool = MatchableTool & {
  readonly actionHint: string;
  readonly score: number;
  readonly group: "convert" | "format" | "inspect" | "edit" | "run" | "encode";
};

export type MatchedToolGroups = {
  readonly effectiveKind: DetectedInputKind;
  readonly primary: readonly MatchedTool[];
  readonly secondary: readonly MatchedTool[];
};

const ACTION_HINTS: Readonly<Record<string, { hint: string; group: MatchedTool["group"] }>> = {
  // JSON
  "json-formatter": { hint: "Prettify & fix indentation", group: "format" },
  "json-validator": { hint: "Check syntax & pinpoint errors", group: "inspect" },
  "json-viewer": { hint: "Explore collapsible tree", group: "inspect" },
  "json-editor": { hint: "Edit interactively with validation", group: "edit" },
  "json-minifier": { hint: "Strip whitespace for compact payload", group: "format" },
  "json-to-yaml": { hint: "Convert to clean YAML", group: "convert" },
  "json-to-csv": { hint: "Export rows as CSV", group: "convert" },
  "json-to-typescript": { hint: "Generate TypeScript interfaces", group: "convert" },
  "json-to-xml": { hint: "Convert structure to XML", group: "convert" },
  "json-array-to-table": { hint: "Render array as visual table", group: "inspect" },
  "json-schema-generator": { hint: "Infer JSON Schema automatically", group: "convert" },
  "json-schema-validator": { hint: "Validate against a schema", group: "inspect" },
  "json-path-tester": { hint: "Query nested values with JSONPath", group: "inspect" },
  "json-key-extractor": { hint: "Extract every key path", group: "inspect" },
  "json-sorter": { hint: "Sort object keys deterministically", group: "format" },
  "json-diff": { hint: "Compare against another JSON", group: "inspect" },
  "json-escape": { hint: "Escape for embedding in strings", group: "encode" },
  "json-unescape": { hint: "Unescape stringified JSON", group: "encode" },

  // YAML & XML
  "yaml-to-json": { hint: "Convert YAML to JSON", group: "convert" },
  "xml-to-json": { hint: "Convert XML to JSON", group: "convert" },

  // CSV & TSV
  "csv-viewer": { hint: "Browse as interactive table", group: "inspect" },
  "csv-to-json": { hint: "Convert rows into JSON objects", group: "convert" },
  "csv-to-markdown-table": { hint: "Convert into Markdown table", group: "convert" },
  "csv-to-table": { hint: "Render structured table", group: "inspect" },
  "csv-to-tsv": { hint: "Switch commas to tabs", group: "convert" },
  "tsv-to-csv": { hint: "Convert tabs to CSV", group: "convert" },
  "csv-formatter": { hint: "Normalize quoting & columns", group: "format" },
  "csv-validator": { hint: "Verify consistent columns & rows", group: "inspect" },
  "csv-filter": { hint: "Filter rows by column rules", group: "edit" },
  "csv-sorter": { hint: "Sort rows by any column", group: "edit" },
  "csv-column-extractor": { hint: "Pull out specific columns", group: "edit" },
  "csv-delimiter-converter": { hint: "Change separator character", group: "convert" },
  "csv-duplicate-remover": { hint: "Deduplicate matching rows", group: "edit" },

  // PDF
  "split-pdf": { hint: "Split into separate PDFs", group: "edit" },
  "compress-pdf": { hint: "Shrink PDF file size", group: "edit" },
  "merge-pdf": { hint: "Combine with other PDFs", group: "edit" },
  "pdf-to-png": { hint: "Export pages as PNG images", group: "convert" },
  "pdf-to-jpg": { hint: "Export pages as JPG images", group: "convert" },
  "extract-pdf-pages": { hint: "Keep only selected pages", group: "edit" },
  "delete-pdf-pages": { hint: "Remove unwanted pages", group: "edit" },
  "reorder-pdf-pages": { hint: "Drag to rearrange page order", group: "edit" },
  "rotate-pdf-pages": { hint: "Fix sideways or upside-down pages", group: "edit" },
  "crop-pdf": { hint: "Trim page margins", group: "edit" },
  "resize-pdf-pages": { hint: "Resize to A4, Letter, or custom", group: "edit" },
  "watermark-pdf": { hint: "Stamp text or logo watermark", group: "edit" },
  "add-page-numbers": { hint: "Number every page cleanly", group: "edit" },
  "redact-pdf": { hint: "Permanently black out sensitive info", group: "edit" },
  "protect-pdf": { hint: "Encrypt with password & permissions", group: "edit" },
  "unlock-pdf": { hint: "Remove password or restrictions", group: "edit" },

  // Image
  "png-to-webp": { hint: "Convert PNG → lightweight WebP", group: "convert" },
  "png-to-jpg": { hint: "Convert PNG → JPG", group: "convert" },
  "jpg-to-webp": { hint: "Convert JPG → WebP", group: "convert" },
  "jpg-to-png": { hint: "Convert JPG → lossless PNG", group: "convert" },
  "webp-to-png": { hint: "Convert WebP → PNG", group: "convert" },
  "webp-to-jpg": { hint: "Convert WebP → JPG", group: "convert" },
  "heic-to-jpg": { hint: "Convert iPhone HEIC → JPG", group: "convert" },
  "heic-to-png": { hint: "Convert iPhone HEIC → PNG", group: "convert" },
  "compress-image": { hint: "Reduce file size with quality control", group: "edit" },
  "resize-image": { hint: "Scale width & height cleanly", group: "edit" },
  "crop-image": { hint: "Crop framing or aspect ratio", group: "edit" },
  "rotate-image": { hint: "Rotate 90°, 180°, or custom angle", group: "edit" },
  "flip-image": { hint: "Mirror horizontally or vertically", group: "edit" },
  "remove-image-metadata": { hint: "Strip EXIF, GPS & camera data", group: "edit" },
  "image-color-picker": { hint: "Sample exact HEX/RGB colors", group: "inspect" },
  "image-to-pdf": { hint: "Turn image into a PDF", group: "convert" },
  "social-media-image-resizer": { hint: "Fit to social media presets", group: "edit" },
  "combine-images": { hint: "Stitch multiple images together", group: "edit" },

  // JWT / Auth / API / URL
  "jwt-decoder": { hint: "Inspect header & payload claims", group: "inspect" },
  "jwt-expiration-checker": { hint: "Check token validity & expiry", group: "inspect" },
  "bearer-token-parser": { hint: "Extract & parse Bearer token", group: "inspect" },
  "curl-to-fetch": { hint: "Convert to JavaScript fetch()", group: "convert" },
  "curl-to-axios": { hint: "Convert to Axios request", group: "convert" },
  "url-query-parser": { hint: "Break query params into a table", group: "inspect" },
  "url-encoder": { hint: "Percent-encode special characters", group: "encode" },
  "url-decoder": { hint: "Decode percent-encoded URL", group: "encode" },
  "utm-builder": { hint: "Edit or append UTM campaign tags", group: "edit" },
  "open-graph-preview": { hint: "Preview social share card", group: "inspect" },
  "qr-code-generator": { hint: "Generate scannable QR code", group: "convert" },

  // Color
  "color-converter": { hint: "Convert HEX, RGB, HSL & more", group: "convert" },
  "hex-to-rgb": { hint: "Convert HEX → RGB", group: "convert" },
  "hex-to-hsl": { hint: "Convert HEX → HSL", group: "convert" },
  "rgb-to-hex": { hint: "Convert RGB → HEX", group: "convert" },
  "contrast-checker": { hint: "Check WCAG AA / AAA contrast", group: "inspect" },
  "palette-generator": { hint: "Build matching color palette", group: "convert" },
  "color-picker": { hint: "Fine-tune shade & opacity", group: "edit" },

  // Cron & Time
  "cron-parser": { hint: "Explain schedule & next runs", group: "inspect" },
  "timestamp-converter": { hint: "Convert Unix time & timezones", group: "convert" },
  "iso-date-converter": { hint: "Format ISO-8601 dates", group: "convert" },

  // Base64 & Encodings
  "base64-decoder": { hint: "Decode to text, image, or file", group: "encode" },
  "base64-encoder": { hint: "Encode into Base64", group: "encode" },
  "html-formatter": { hint: "Beautify HTML indentation", group: "format" },
  "html-viewer": { hint: "Preview rendered HTML safely", group: "inspect" },
  "html-compiler": { hint: "Run & edit live HTML", group: "run" },
  "react-compiler": { hint: "Run & preview live React JSX/TSX", group: "run" },
  "html-encoder": { hint: "Escape HTML entities", group: "encode" },
  "html-decoder": { hint: "Unescape HTML entities", group: "encode" },
  "css-formatter": { hint: "Format stylesheet cleanly", group: "format" },
  "css-minifier": { hint: "Compress CSS for production", group: "format" },
  "javascript-formatter": { hint: "Format JavaScript code", group: "format" },
  "javascript-minifier": { hint: "Minify JavaScript bundle", group: "format" },
  "javascript-compiler": { hint: "Run JavaScript & view output", group: "run" },
  "typescript-compiler": { hint: "Run TypeScript & check output", group: "run" },
  "sql-compiler": { hint: "Execute SQL in browser", group: "run" },
  "markdown-editor": { hint: "Edit in rich or split Markdown studio", group: "edit" },
  "markdown-previewer": { hint: "Preview formatted Markdown", group: "inspect" },
  "markdown-to-html": { hint: "Export clean HTML markup", group: "convert" },
  "diagram-generator": { hint: "Render & export Mermaid diagram", group: "inspect" },
  "regex-tester": { hint: "Test pattern & capture groups", group: "inspect" },

  // Text & Hash
  "word-counter": { hint: "Words, reading time & density", group: "inspect" },
  "character-counter": { hint: "Characters, bytes & limits", group: "inspect" },
  "text-case-converter": { hint: "camelCase, snake_case, Title Case", group: "edit" },
  "text-diff-checker": { hint: "Compare against another version", group: "inspect" },
  "text-sorter": { hint: "Sort lines alphabetically", group: "edit" },
  "duplicate-line-remover": { hint: "Remove duplicate lines", group: "edit" },
  "whitespace-remover": { hint: "Trim extra spaces & blank lines", group: "edit" },
  "find-and-replace": { hint: "Bulk find & replace text", group: "edit" },
  "slug-generator": { hint: "Turn into a clean URL slug", group: "convert" },
  "sha256-generator": { hint: "Compute SHA-256 digest", group: "encode" },
  "md5-generator": { hint: "Compute MD5 checksum", group: "encode" },
};

/** Ordered priority keys per detected kind. Only tools present in the live DB catalog can ever be returned. */
const KIND_PRIORITY_KEYS: Readonly<Record<DetectedInputKind, readonly string[]>> = {
  json: [
    "json-formatter",
    "json-viewer",
    "json-to-yaml",
    "json-to-csv",
    "json-to-typescript",
    "json-minifier",
    "json-validator",
    "json-array-to-table",
    "json-schema-generator",
    "json-path-tester",
    "json-key-extractor",
    "json-to-xml",
    "json-editor",
    "json-sorter",
    "json-diff",
    "json-schema-validator",
    "json-escape",
    "json-unescape",
  ],
  "json-invalid": [
    "json-validator",
    "json-formatter",
    "json-editor",
    "json-unescape",
    "json-viewer",
    "json-minifier",
    "json-to-yaml",
    "json-diff",
  ],
  yaml: ["yaml-to-json", "text-diff-checker", "whitespace-remover"],
  xml: ["xml-to-json", "html-encoder", "text-diff-checker"],
  csv: [
    "csv-viewer",
    "csv-to-json",
    "csv-to-markdown-table",
    "csv-formatter",
    "csv-filter",
    "csv-sorter",
    "csv-column-extractor",
    "csv-validator",
    "csv-duplicate-remover",
    "csv-to-table",
    "csv-to-tsv",
    "csv-delimiter-converter",
  ],
  tsv: ["tsv-to-csv", "csv-to-json", "csv-viewer", "csv-delimiter-converter"],
  jwt: ["jwt-decoder", "jwt-expiration-checker", "bearer-token-parser", "base64-decoder"],
  curl: ["curl-to-fetch", "curl-to-axios", "url-query-parser"],
  url: ["url-query-parser", "url-encoder", "url-decoder", "utm-builder", "open-graph-preview", "qr-code-generator"],
  color: [
    "color-converter",
    "hex-to-rgb",
    "hex-to-hsl",
    "rgb-to-hex",
    "contrast-checker",
    "palette-generator",
    "color-picker",
  ],
  cron: ["cron-parser", "cron-builder"],
  timestamp: ["timestamp-converter", "iso-date-converter", "date-difference"],
  base64: ["base64-decoder", "base64-encoder", "url-decoder", "sha256-generator"],
  html: ["html-formatter", "html-viewer", "html-compiler", "html-encoder", "html-decoder"],
  css: ["css-formatter", "css-minifier", "css-unit-converter"],
  javascript: [
    "javascript-formatter",
    "javascript-minifier",
    "javascript-compiler",
    "react-compiler",
    "text-diff-checker",
  ],
  typescript: [
    "typescript-compiler",
    "react-compiler",
    "javascript-formatter",
    "javascript-minifier",
    "text-diff-checker",
  ],
  sql: ["sql-compiler", "whitespace-remover", "text-diff-checker"],
  markdown: ["markdown-editor", "markdown-previewer", "markdown-to-html", "word-counter", "slug-generator"],
  mermaid: ["diagram-generator", "markdown-previewer"],
  regex: ["regex-tester", "regex-generator"],
  pdf: [
    "split-pdf",
    "compress-pdf",
    "merge-pdf",
    "pdf-to-png",
    "pdf-to-jpg",
    "extract-pdf-pages",
    "rotate-pdf-pages",
    "watermark-pdf",
    "reorder-pdf-pages",
    "delete-pdf-pages",
    "crop-pdf",
    "resize-pdf-pages",
    "add-page-numbers",
    "redact-pdf",
    "protect-pdf",
    "unlock-pdf",
  ],
  image: [
    "compress-image",
    "resize-image",
    "crop-image",
    "remove-image-metadata",
    "image-color-picker",
    "image-to-pdf",
    "rotate-image",
    "flip-image",
    "social-media-image-resizer",
    "combine-images",
  ],
  text: [
    "word-counter",
    "character-counter",
    "text-case-converter",
    "text-diff-checker",
    "whitespace-remover",
    "text-sorter",
    "duplicate-line-remover",
    "find-and-replace",
    "slug-generator",
    "base64-encoder",
    "sha256-generator",
    "url-encoder",
  ],
};

const SECONDARY_TEXT_KEYS = [
  "sha256-generator",
  "base64-encoder",
  "text-diff-checker",
  "word-counter",
  "url-encoder",
  "md5-generator",
] as const;

const IMAGE_CONVERTER_BY_SUBTYPE: Readonly<Record<ImageSubtype, readonly string[]>> = {
  png: ["png-to-webp", "png-to-jpg"],
  jpeg: ["jpg-to-webp", "jpg-to-png"],
  webp: ["webp-to-png", "webp-to-jpg"],
  heic: ["heic-to-jpg", "heic-to-png"],
  gif: [],
  svg: [],
  other: [],
};

const ALL_FORMAT_SPECIFIC_IMAGE_CONVERTERS = new Set([
  "png-to-webp",
  "png-to-jpg",
  "jpg-to-webp",
  "jpg-to-png",
  "webp-to-png",
  "webp-to-jpg",
  "heic-to-jpg",
  "heic-to-png",
]);

function inferGroup(tool: MatchableTool): MatchedTool["group"] {
  const mapped = ACTION_HINTS[tool.definitionKey];
  if (mapped) return mapped.group;
  if (tool.definitionKey.includes("-to-")) return "convert";
  if (tool.definitionKey.includes("compiler")) return "run";
  if (tool.definitionKey.includes("formatter") || tool.definitionKey.includes("minifier")) return "format";
  if (
    tool.definitionKey.includes("encode") ||
    tool.definitionKey.includes("decode") ||
    tool.definitionKey.includes("sha") ||
    tool.definitionKey.includes("md5")
  ) {
    return "encode";
  }
  if (
    tool.definitionKey.includes("viewer") ||
    tool.definitionKey.includes("validator") ||
    tool.definitionKey.includes("parser") ||
    tool.definitionKey.includes("checker")
  ) {
    return "inspect";
  }
  return "edit";
}

function getActionHint(tool: MatchableTool): string {
  const mapped = ACTION_HINTS[tool.definitionKey];
  if (mapped) return mapped.hint;
  return tool.description.length > 58 ? `${tool.description.slice(0, 55).trimEnd()}…` : tool.description;
}

function acceptMatchesMimeOrExt(accept: string | undefined, mime: string, ext: string): boolean {
  if (!accept) return false;
  const tokens = accept
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const lowerMime = mime.toLowerCase();
  const dottedExt = ext ? `.${ext.toLowerCase()}` : "";
  for (const token of tokens) {
    if (token === "*/*") return true;
    if (token.endsWith("/*") && lowerMime.startsWith(token.slice(0, -1))) return true;
    if (lowerMime && token === lowerMime) return true;
    if (dottedExt && token === dottedExt) return true;
  }
  return false;
}

function matchesLanguageFromSpec(kind: DetectedInputKind, language: ToolSyntaxLanguage | undefined): boolean {
  if (!language) return false;
  if (kind === "json" || kind === "json-invalid") return language === "json";
  if (kind === "curl") return language === "bash";
  return language === kind;
}

export function matchToolsForInput(
  detected: DetectedInput,
  tools: readonly MatchableTool[],
  overrideKind?: DetectedInputKind,
): MatchedToolGroups {
  const effectiveKind = overrideKind ?? detected.kind;
  const multiFile = (detected.fileMeta?.count ?? 1) > 1;

  // Build ordered priority list for effectiveKind
  let priorityKeys: string[] = [...(KIND_PRIORITY_KEYS[effectiveKind] ?? [])];

  if (effectiveKind === "json" && detected.jsonShape === "array-of-objects") {
    priorityKeys = [
      "json-formatter",
      "json-array-to-table",
      "json-to-csv",
      "json-to-typescript",
      "json-to-yaml",
      "json-viewer",
      "json-schema-generator",
      ...priorityKeys.filter(
        (key) =>
          ![
            "json-formatter",
            "json-array-to-table",
            "json-to-csv",
            "json-to-typescript",
            "json-to-yaml",
            "json-viewer",
            "json-schema-generator",
          ].includes(key),
      ),
    ];
  } else if (effectiveKind === "pdf" && multiFile) {
    priorityKeys = ["merge-pdf", ...priorityKeys.filter((key) => key !== "merge-pdf")];
  } else if (effectiveKind === "image") {
    const subtype = detected.imageSubtype ?? "other";
    const matchingConverters = IMAGE_CONVERTER_BY_SUBTYPE[subtype] ?? [];
    priorityKeys = multiFile
      ? [
          "combine-images",
          "image-to-pdf",
          ...matchingConverters,
          ...priorityKeys.filter((k) => k !== "combine-images" && k !== "image-to-pdf"),
        ]
      : [...matchingConverters, ...priorityKeys];
  }

  const priorityIndex = new Map<string, number>(priorityKeys.map((key, idx) => [key, idx]));
  const allowedImageConverters =
    effectiveKind === "image" ? new Set(IMAGE_CONVERTER_BY_SUBTYPE[detected.imageSubtype ?? "other"] ?? []) : null;

  const primary: MatchedTool[] = [];
  const primaryIds = new Set<string>();

  for (const tool of tools) {
    // Never suggest generators with kind: "none" as input transforms (except qr-code-generator if explicitly prioritized)
    if (tool.input.kind === "none" && !priorityIndex.has(tool.definitionKey)) continue;

    // Exclude format-mismatched image converters (e.g., never offer `jpg-to-png` for a PNG!)
    if (
      effectiveKind === "image" &&
      ALL_FORMAT_SPECIFIC_IMAGE_CONVERTERS.has(tool.definitionKey) &&
      !allowedImageConverters?.has(tool.definitionKey)
    ) {
      continue;
    }

    // Files vs text compatibility guard
    if (effectiveKind === "pdf") {
      if (tool.input.kind !== "files" || tool.input.engine !== "pdf") continue;
    } else if (effectiveKind === "image") {
      if (tool.input.kind !== "files" || tool.input.engine !== "image") continue;
      // Check spec accept when we have file metadata
      if (detected.fileMeta && tool.input.accept) {
        const ext = detected.fileMeta.name.split(".").pop() ?? "";
        const acceptsFile = acceptMatchesMimeOrExt(tool.input.accept, detected.fileMeta.type, ext);
        if (!acceptsFile && !allowedImageConverters?.has(tool.definitionKey)) continue;
      }
    } else {
      // Text-based input should not match binary image/pdf file-only tools
      if (tool.input.kind === "files") continue;
    }

    const rank = priorityIndex.get(tool.definitionKey);
    const specLangMatch = matchesLanguageFromSpec(effectiveKind, tool.input.language);

    if (rank !== undefined) {
      primaryIds.add(tool.toolId);
      primary.push({
        ...tool,
        actionHint: getActionHint(tool),
        group: inferGroup(tool),
        score: 1000 - rank * 10,
      });
    } else if (effectiveKind === "pdf" && tool.input.engine === "pdf") {
      primaryIds.add(tool.toolId);
      primary.push({
        ...tool,
        actionHint: getActionHint(tool),
        group: inferGroup(tool),
        score: 500,
      });
    } else if (effectiveKind === "image" && tool.input.engine === "image") {
      primaryIds.add(tool.toolId);
      primary.push({
        ...tool,
        actionHint: getActionHint(tool),
        group: inferGroup(tool),
        score: 500,
      });
    } else if (specLangMatch) {
      primaryIds.add(tool.toolId);
      primary.push({
        ...tool,
        actionHint: getActionHint(tool),
        group: inferGroup(tool),
        score: 600,
      });
    }
  }

  primary.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  // Secondary "Also works with" tools for text-based inputs
  const secondary: MatchedTool[] = [];
  if (effectiveKind !== "pdf" && effectiveKind !== "image" && effectiveKind !== "text") {
    const secondaryRank = new Map<string, number>(SECONDARY_TEXT_KEYS.map((key, idx) => [key, idx]));
    for (const tool of tools) {
      if (primaryIds.has(tool.toolId)) continue;
      const idx = secondaryRank.get(tool.definitionKey);
      if (idx === undefined) continue;
      secondary.push({
        ...tool,
        actionHint: getActionHint(tool),
        group: inferGroup(tool),
        score: 200 - idx * 10,
      });
    }
    secondary.sort((a, b) => b.score - a.score);
  }

  return {
    effectiveKind,
    primary,
    secondary,
  };
}

import { sanitizeFileName } from "../../lib/tool-framework/media/validation.ts";
import { ToolError } from "../../lib/tool-framework/run.ts";
import { detectValueSummary } from "./detect.ts";
import { describeFileFormat, describePayload } from "./nodeErrors.ts";
import { textValue, toArrayBuffer, toBytes, toText, type PipelineValue } from "./operations.ts";
import { detectFilePortKind, type NodePayload, type PortKind } from "../../lib/workflow/workflowTypes.ts";

export type FlowHandlerId =
  "file-to-text" | "text-to-file" | "text-template" | "merge-text" | "rename-files" | "branch-filter";

const FLOW_HANDLER_IDS: ReadonlySet<string> = new Set<FlowHandlerId>([
  "file-to-text",
  "text-to-file",
  "text-template",
  "merge-text",
  "rename-files",
  "branch-filter",
]);

export function isFlowHandlerId(id: string): id is FlowHandlerId {
  return FLOW_HANDLER_IDS.has(id);
}

type FilePortKind = Exclude<PortKind, "text" | "any">;
type TextPayload = Extract<NodePayload, { kind: "text" }>;
type FilesPayload = Extract<NodePayload, { kind: "files" }>;

const EXTENSION_TO_LANGUAGE: Readonly<Record<string, string>> = {
  json: "json",
  csv: "csv",
  md: "markdown",
  markdown: "markdown",
  html: "html",
  htm: "html",
  css: "css",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  xml: "xml",
  svg: "xml",
  yaml: "yaml",
  yml: "yaml",
  sql: "sql",
};

const EXTENSION_TO_MIME: Readonly<Record<string, string>> = {
  txt: "text/plain",
  log: "text/plain",
  json: "application/json",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  md: "text/markdown",
  markdown: "text/markdown",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "application/javascript",
  mjs: "application/javascript",
  cjs: "application/javascript",
  ts: "text/typescript",
  mts: "text/typescript",
  cts: "text/typescript",
  xml: "application/xml",
  svg: "image/svg+xml",
  yaml: "text/yaml",
  yml: "text/yaml",
  sql: "application/sql",
};

const LANGUAGE_TO_MIME: Readonly<Record<string, string>> = {
  json: "application/json",
  csv: "text/csv",
  markdown: "text/markdown",
  html: "text/html",
  css: "text/css",
  javascript: "application/javascript",
  xml: "application/xml",
  yaml: "text/yaml",
};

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

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function splitFileNameParts(fileName: string): { readonly base: string; readonly ext: string } {
  const leaf = fileName.split(/[\\/]/).at(-1) ?? "";
  const dot = leaf.lastIndexOf(".");
  if (dot > 0 && dot < leaf.length - 1) {
    return { base: leaf.slice(0, dot), ext: leaf.slice(dot + 1) };
  }
  return { base: leaf, ext: "" };
}

function extensionOf(fileName: string): string {
  return splitFileNameParts(fileName).ext.toLowerCase();
}

function inferLanguageFromFiles(files: readonly File[], fallbackValue: PipelineValue): string | undefined {
  if (files.length === 0) return detectValueSummary(fallbackValue).language;
  const languages = files.map((file) => EXTENSION_TO_LANGUAGE[extensionOf(file.name)]);
  const first = languages[0];
  if (first && languages.every((lang) => lang === first)) {
    return first;
  }
  return detectValueSummary(fallbackValue).language;
}

function inferFilesKind(files: readonly File[]): FilePortKind {
  if (files.length === 0) return "any-file";
  const first = detectFilePortKind(files[0]);
  for (let index = 1; index < files.length; index += 1) {
    if (detectFilePortKind(files[index]) !== first) return "any-file";
  }
  return first;
}

function resolveCombinedFileKind(payloads: readonly FilesPayload[], files: readonly File[]): FilePortKind {
  if (payloads.length > 0) {
    const firstKind = payloads[0].fileKind;
    if (firstKind !== "any-file" && payloads.every((payload) => payload.fileKind === firstKind)) {
      return firstKind;
    }
  }
  return inferFilesKind(files);
}

function extractFilePayloads(
  payloads: readonly NodePayload[],
  nodeName: string,
): {
  readonly filePayloads: readonly FilesPayload[];
  readonly files: readonly File[];
} {
  const filePayloads: FilesPayload[] = [];
  const files: File[] = [];
  for (const payload of payloads) {
    if (payload.kind !== "files") {
      throw new ToolError(
        "incompatible-input",
        `"${nodeName}" expects file inputs on its "Files" port, but received ${describePayload(payload)}.`,
        `Connect a File Input node — or insert a Text → File node before "${nodeName}" to package text as a file.`,
      );
    }
    filePayloads.push(payload);
    files.push(...payload.files);
  }
  return { filePayloads, files };
}

function extractTextPayloads(
  payloads: readonly NodePayload[],
  nodeName: string,
  portLabel?: string,
): readonly TextPayload[] {
  const textPayloads: TextPayload[] = [];
  for (const payload of payloads) {
    if (payload.kind !== "text") {
      const target = portLabel ? `"${nodeName}" ("${portLabel}" port)` : `"${nodeName}"`;
      const firstFile = payload.files[0];
      const fmt = firstFile ? describeFileFormat(firstFile) : undefined;
      const recovery =
        fmt?.family === "pdf"
          ? `Connect a Text / Data Input node — or insert a PDF to Text (or PDF / Image OCR) node before "${nodeName}".`
          : fmt?.family === "image"
            ? `Connect a Text / Data Input node — or insert a PDF / Image OCR (or Image to Base64) node before "${nodeName}".`
            : fmt?.family === "video" || fmt?.family === "audio" || fmt?.family === "archive"
              ? `Connect a Text / Data Input node or an upstream text-producing node to "${nodeName}".`
              : `Insert a File → Text node before "${nodeName}" to read the file as UTF-8 text, or connect a Text / Data Input node.`;
      throw new ToolError(
        "incompatible-input",
        `${target} expects text data, but received ${describePayload(payload)}.`,
        recovery,
      );
    }
    textPayloads.push(payload);
  }
  return textPayloads;
}

function resolveTextSeparator(separator: string, customSeparator = ""): string {
  switch (separator) {
    case "double-newline":
      return "\n\n";
    case "newline":
      return "\n";
    case "comma":
      return ", ";
    case "space":
      return " ";
    case "none":
      return "";
    case "custom":
      return customSeparator;
    default:
      return "\n\n";
  }
}

function slugifySegment(input: string): string {
  const slug = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "file";
}

function applyCaseMode(base: string, ext: string, caseMode: string): { readonly base: string; readonly ext: string } {
  switch (caseMode) {
    case "lower":
      return { base: base.toLowerCase(), ext: ext.toLowerCase() };
    case "upper":
      return { base: base.toUpperCase(), ext: ext.toUpperCase() };
    case "slug":
      return { base: slugifySegment(base), ext: ext.toLowerCase() };
    default:
      return { base, ext };
  }
}

function uniqueFileName(candidate: string, usedNames: Set<string>): string {
  const lower = candidate.toLowerCase();
  if (!usedNames.has(lower)) {
    usedNames.add(lower);
    return candidate;
  }
  const { base, ext } = splitFileNameParts(candidate);
  const suffixExt = ext ? `.${ext}` : "";
  let counter = 2;
  while (usedNames.has(`${base}-${counter}${suffixExt}`.toLowerCase())) {
    counter += 1;
  }
  const unique = `${base}-${counter}${suffixExt}`;
  usedNames.add(unique.toLowerCase());
  return unique;
}

async function runFileToText(
  primaryPayloads: readonly NodePayload[],
  settings: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<NodePayload> {
  const { files } = extractFilePayloads(primaryPayloads, "File → Text");
  if (files.length === 0) {
    throw new ToolError(
      "missing-input",
      "File → Text requires at least one file.",
      "Connect a File Input or upstream file-producing node to File → Text.",
    );
  }

  const separatorMode = strSetting(settings, "separator", "double-newline");
  const includeFileHeaders = boolSetting(settings, "includeFileHeaders", false);
  const separator = resolveTextSeparator(separatorMode);

  const chunks: string[] = [];
  for (const file of files) {
    signal?.throwIfAborted();
    const content = await file.text();
    chunks.push(includeFileHeaders ? `--- ${file.name} ---\n${content}` : content);
  }

  const combined = chunks.join(separator);
  const value = textValue(combined);
  const previewLanguage = inferLanguageFromFiles(files, value);
  const downloadName = files.length === 1 ? sanitizeFileName(files[0].name, "file-output.txt") : "merged-files.txt";

  return {
    kind: "text",
    value,
    previewLanguage,
    downloadName,
  };
}

function resolveMimeType(requestedMime: string, fileName: string, value: PipelineValue): string {
  const trimmed = requestedMime.trim();
  if (trimmed && trimmed !== "auto") {
    return trimmed;
  }
  const ext = extensionOf(fileName);
  if (ext && EXTENSION_TO_MIME[ext]) {
    return EXTENSION_TO_MIME[ext];
  }
  if (value.kind === "bytes") {
    return "application/octet-stream";
  }
  const detectedLang = detectValueSummary(value).language;
  if (detectedLang && LANGUAGE_TO_MIME[detectedLang]) {
    return LANGUAGE_TO_MIME[detectedLang];
  }
  return "text/plain";
}

function runTextToFile(
  primaryPayloads: readonly NodePayload[],
  settings: Readonly<Record<string, unknown>>,
): NodePayload {
  if (primaryPayloads.length === 0) {
    throw new ToolError(
      "missing-input",
      "Text → File requires a text or data input.",
      "Connect a Text Input or upstream data node to Text → File.",
    );
  }

  const textPayloads = extractTextPayloads(primaryPayloads, "Text → File");
  const combinedValue: PipelineValue =
    textPayloads.length === 1
      ? textPayloads[0].value
      : textValue(textPayloads.map((payload) => toText(payload.value)).join("\n\n"));

  const configuredName = strSetting(settings, "fileName", "output.txt").trim();
  const rawName = configuredName || textPayloads[0]?.downloadName || "output.txt";
  const safeName = sanitizeFileName(rawName, "output.txt");
  const requestedMime = strSetting(settings, "mimeType", "auto");
  const mimeType = resolveMimeType(requestedMime, safeName, combinedValue);

  const bytes = toBytes(combinedValue);
  const file = new File([toArrayBuffer(bytes)], safeName, {
    type: mimeType,
    lastModified: Date.now(),
  });

  return {
    kind: "files",
    fileKind: detectFilePortKind(file),
    files: [file],
  };
}

function runTextTemplate(
  primaryPayloads: readonly NodePayload[],
  secondaryPayloads: readonly NodePayload[],
  settings: Readonly<Record<string, unknown>>,
): NodePayload {
  if (primaryPayloads.length === 0) {
    throw new ToolError(
      "missing-input",
      "Text Template requires a primary text input.",
      "Connect a Text Input or upstream data node to the Primary port.",
    );
  }

  const primaryTexts = extractTextPayloads(primaryPayloads, "Text Template", "Primary");
  const primaryText = primaryTexts.map((payload) => toText(payload.value)).join("\n\n");

  const secondaryFallback = strSetting(settings, "secondaryFallback", "");
  let secondaryText = secondaryFallback;
  if (secondaryPayloads.length > 0) {
    const secondaryTexts = extractTextPayloads(secondaryPayloads, "Text Template", "Secondary");
    secondaryText = secondaryTexts.map((payload) => toText(payload.value)).join("\n\n");
  }

  const template = strSetting(settings, "template", "{{input}}");
  const isoTimestamp = new Date().toISOString();
  const tokens: Readonly<Record<string, string>> = {
    input: primaryText,
    secondary: secondaryText,
    date: isoTimestamp.slice(0, 10),
    timestamp: isoTimestamp,
    length: String(primaryText.length),
    lines: primaryText.length === 0 ? "0" : String(primaryText.split(/\r?\n/).length),
  };

  // Single-pass function replacer ensures `$&`/`$$` in input text are never interpreted
  // and prevents tokens inside `{{input}}` from being re-expanded.
  const rendered = template.replace(
    /\{\{\s*(input|secondary|date|timestamp|length|lines)\s*\}\}/g,
    (_match, key: string) => tokens[key] ?? "",
  );

  const value = textValue(rendered);
  return {
    kind: "text",
    value,
    previewLanguage: detectValueSummary(value).language,
    downloadName: "template-output.txt",
  };
}

function runMergeText(
  primaryPayloads: readonly NodePayload[],
  settings: Readonly<Record<string, unknown>>,
): NodePayload {
  if (primaryPayloads.length === 0) {
    throw new ToolError(
      "missing-input",
      "Merge Text requires at least one text input.",
      "Connect one or more text-producing nodes to Merge Text.",
    );
  }

  const textPayloads = extractTextPayloads(primaryPayloads, "Merge Text");
  const separatorMode = strSetting(settings, "separator", "double-newline");
  const customSeparator = strSetting(settings, "customSeparator", " | ");
  const trimItems = boolSetting(settings, "trimItems", false);
  const skipEmpty = boolSetting(settings, "skipEmpty", true);
  const separator = resolveTextSeparator(separatorMode, customSeparator);

  const items: string[] = [];
  for (const payload of textPayloads) {
    const raw = toText(payload.value);
    const normalized = trimItems ? raw.trim() : raw;
    if (skipEmpty && normalized.length === 0) continue;
    items.push(normalized);
  }

  const merged = items.join(separator);
  const value = textValue(merged);
  const firstLang = textPayloads[0]?.previewLanguage;
  const sharedLang =
    firstLang && textPayloads.every((payload) => payload.previewLanguage === firstLang)
      ? firstLang
      : detectValueSummary(value).language;

  return {
    kind: "text",
    value,
    previewLanguage: sharedLang,
    downloadName: "merged-text.txt",
  };
}

async function runRenameFiles(
  primaryPayloads: readonly NodePayload[],
  settings: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<NodePayload> {
  const { filePayloads, files } = extractFilePayloads(primaryPayloads, "Batch File Rename");
  if (files.length === 0) {
    throw new ToolError(
      "missing-input",
      "Batch File Rename requires at least one file.",
      "Connect a File Input or upstream file-producing node to Batch File Rename.",
    );
  }

  const pattern = strSetting(settings, "pattern", "{name}-{index}.{ext}").trim() || "{name}-{index}.{ext}";
  const startIndex = clampInt(numSetting(settings, "startIndex", 1), 0, 99999);
  const padWidth = clampInt(numSetting(settings, "padWidth", 2), 1, 6);
  const caseMode = strSetting(settings, "caseMode", "keep");
  const dateStamp = new Date().toISOString().slice(0, 10);

  const usedNames = new Set<string>();
  const renamedFiles: File[] = [];

  for (let i = 0; i < files.length; i += 1) {
    signal?.throwIfAborted();
    const file = files[i];
    const { base: rawBase, ext: rawExt } = splitFileNameParts(file.name);
    const indexStr = String(startIndex + i).padStart(padWidth, "0");

    const tokens: Readonly<Record<string, string>> = {
      name: rawBase || "file",
      ext: rawExt,
      index: indexStr,
      date: dateStamp,
    };

    let rendered = pattern.replace(/\{(name|ext|index|date)\}/g, (_match, key: string) => tokens[key] ?? "");
    if (!rawExt) {
      rendered = rendered.replace(/\.+$/, "");
    }

    const { base: renderedBase, ext: renderedExt } = splitFileNameParts(rendered);
    const cased = applyCaseMode(renderedBase, renderedExt, caseMode);
    const recombined = cased.ext ? `${cased.base}.${cased.ext}` : cased.base;
    const sanitized = sanitizeFileName(recombined, `file-${indexStr}`);
    const uniqueName = uniqueFileName(sanitized, usedNames);

    const bytes = await file.arrayBuffer();
    renamedFiles.push(
      new File([bytes], uniqueName, {
        type: file.type,
        lastModified: file.lastModified || Date.now(),
      }),
    );
  }

  return {
    kind: "files",
    fileKind: resolveCombinedFileKind(filePayloads, renamedFiles),
    files: renamedFiles,
  };
}

type FilterMode = "contains" | "not-contains" | "regex" | "extension" | "non-empty";

function parseExtensionSet(pattern: string): ReadonlySet<string> {
  const extensions = pattern
    .split(/[,;\s]+/)
    .map((entry) => entry.trim().replace(/^\.+/, "").toLowerCase())
    .filter(Boolean);
  return new Set(extensions);
}

function describeFilterCondition(mode: FilterMode, pattern: string): string {
  switch (mode) {
    case "non-empty":
      return "non-empty";
    case "contains":
      return `contains "${pattern}"`;
    case "not-contains":
      return `does not contain "${pattern}"`;
    case "regex":
      return `regex /${pattern}/`;
    case "extension":
      return `extension in [${pattern}]`;
  }
}

function normalizeFilterMode(raw: string): FilterMode {
  switch (raw) {
    case "contains":
    case "not-contains":
    case "regex":
    case "extension":
    case "non-empty":
      return raw;
    default:
      return "contains";
  }
}

function buildTextMatcher(
  mode: FilterMode,
  pattern: string,
  caseSensitive: boolean,
): {
  readonly matchString: (candidate: string) => boolean;
  readonly extensionSet?: ReadonlySet<string>;
} {
  if (mode === "non-empty") {
    return { matchString: (candidate) => candidate.trim().length > 0 };
  }

  if (mode === "extension") {
    const extensionSet = parseExtensionSet(pattern);
    if (extensionSet.size === 0) {
      throw new ToolError(
        "invalid-pattern",
        'Branch Filter ("File extension" mode) requires at least one file extension.',
        'Open the Configure tab and enter comma-separated extensions such as "jpg,png,webp" in the Pattern field.',
      );
    }
    return {
      extensionSet,
      matchString: (candidate) => extensionSet.has(extensionOf(candidate.trim())),
    };
  }

  if (mode === "regex") {
    if (!pattern) {
      throw new ToolError(
        "invalid-pattern",
        'Branch Filter ("Matches regex" mode) requires a regular expression pattern.',
        'Open the Configure tab and enter a regex in the Pattern field, or switch Match mode to "Non-empty".',
      );
    }
    let regex: RegExp;
    try {
      regex = new RegExp(pattern, caseSensitive ? "" : "i");
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Syntax error";
      throw new ToolError(
        "invalid-pattern",
        `Invalid regular expression in Branch Filter: ${detail}`,
        "Open the Configure tab and fix brackets, parentheses, or escape sequences in the Pattern field.",
      );
    }
    return { matchString: (candidate) => regex.test(candidate) };
  }

  if (!pattern) {
    throw new ToolError(
      "invalid-pattern",
      `Branch Filter ("${mode === "contains" ? "Contains" : "Does not contain"}" mode) requires a pattern to match.`,
      'Open the Configure tab and enter text in the Pattern field, or switch Match mode to "Non-empty".',
    );
  }

  const needle = caseSensitive ? pattern : pattern.toLowerCase();
  if (mode === "contains") {
    return {
      matchString: (candidate) => (caseSensitive ? candidate : candidate.toLowerCase()).includes(needle),
    };
  }
  return {
    matchString: (candidate) => !(caseSensitive ? candidate : candidate.toLowerCase()).includes(needle),
  };
}

function runBranchFilter(
  primaryPayloads: readonly NodePayload[],
  settings: Readonly<Record<string, unknown>>,
): NodePayload {
  if (primaryPayloads.length === 0) {
    throw new ToolError(
      "missing-input",
      "Branch Filter requires an input.",
      "Connect a text or file source to Branch Filter.",
    );
  }

  const mode = normalizeFilterMode(strSetting(settings, "mode", "contains"));
  const pattern = strSetting(settings, "pattern", "");
  const caseSensitive = boolSetting(settings, "caseSensitive", false);
  const textScope = strSetting(settings, "textScope", "lines") === "gate" ? "gate" : "lines";

  const hasFiles = primaryPayloads.some((payload) => payload.kind === "files");
  const hasText = primaryPayloads.some((payload) => payload.kind === "text");
  if (hasFiles && hasText) {
    throw new ToolError(
      "incompatible-input",
      "Branch Filter cannot mix text and file inputs together.",
      "Connect only file inputs or only text inputs to this Branch Filter.",
    );
  }

  const matcher = buildTextMatcher(mode, pattern, caseSensitive);
  const conditionLabel = describeFilterCondition(mode, pattern);

  if (hasFiles) {
    const filePayloads = primaryPayloads as readonly FilesPayload[];
    const allFiles: File[] = [];
    for (const payload of filePayloads) {
      allFiles.push(...payload.files);
    }
    if (allFiles.length === 0) {
      throw new ToolError(
        "filtered-empty",
        "No files were provided to filter.",
        "Add one or more files to the upstream File Input node.",
      );
    }

    const matchedFiles = allFiles.filter((file) => {
      if (mode === "non-empty") return file.size > 0;
      if (mode === "extension") return matcher.extensionSet?.has(extensionOf(file.name)) ?? false;
      return matcher.matchString(file.name);
    });

    if (matchedFiles.length === 0) {
      const sample = allFiles
        .slice(0, 3)
        .map((file) => `"${file.name}"`)
        .join(", ");
      const extra = allFiles.length > 3 ? `, +${allFiles.length - 3} more` : "";
      throw new ToolError(
        "filtered-empty",
        `0 of ${allFiles.length} ${allFiles.length === 1 ? "file" : "files"} matched the filter (${conditionLabel}); received ${sample}${extra}.`,
        "Open the Configure tab to adjust Match mode or Pattern, or provide files that satisfy the filter.",
      );
    }

    return {
      kind: "files",
      fileKind: resolveCombinedFileKind(filePayloads, matchedFiles),
      files: matchedFiles,
    };
  }

  const textPayloads = primaryPayloads as readonly TextPayload[];
  const rawText = textPayloads.map((payload) => toText(payload.value)).join("\n");

  if (textScope === "gate") {
    const gateTarget = mode === "extension" && textPayloads[0]?.downloadName ? textPayloads[0].downloadName : rawText;
    const passed = matcher.matchString(gateTarget);
    if (!passed) {
      throw new ToolError(
        "gate-blocked",
        `Branch stopped: text did not pass gate (${conditionLabel}).`,
        "Downstream nodes on this branch were skipped. Open the Configure tab to adjust the filter condition, or check the upstream text.",
      );
    }
    if (textPayloads.length === 1) {
      return textPayloads[0];
    }
    const value = textValue(rawText);
    return {
      kind: "text",
      value,
      previewLanguage: detectValueSummary(value).language,
      downloadName: textPayloads[0]?.downloadName,
    };
  }

  const lines = rawText.split(/\r?\n/);
  const matchedLines = lines.filter((line) => matcher.matchString(line));
  if (matchedLines.length === 0) {
    throw new ToolError(
      "filtered-empty",
      `0 of ${lines.length} ${lines.length === 1 ? "line" : "lines"} matched the filter (${conditionLabel}).`,
      "Open the Configure tab to adjust Match mode, Pattern, or Case sensitive, or inspect the upstream text.",
    );
  }

  const value = textValue(matchedLines.join("\n"));
  const previewLanguage =
    (textPayloads.length === 1 ? textPayloads[0].previewLanguage : undefined) ?? detectValueSummary(value).language;

  return {
    kind: "text",
    value,
    previewLanguage,
    downloadName: textPayloads[0]?.downloadName,
  };
}

export async function runFlowNativeNode(params: {
  readonly handlerId: FlowHandlerId;
  readonly primaryPayloads: readonly NodePayload[];
  readonly secondaryPayloads: readonly NodePayload[];
  readonly settings: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
}): Promise<NodePayload> {
  const { handlerId, primaryPayloads, secondaryPayloads, settings, signal } = params;
  signal?.throwIfAborted();

  switch (handlerId) {
    case "file-to-text":
      return runFileToText(primaryPayloads, settings, signal);
    case "text-to-file":
      return runTextToFile(primaryPayloads, settings);
    case "text-template":
      return runTextTemplate(primaryPayloads, secondaryPayloads, settings);
    case "merge-text":
      return runMergeText(primaryPayloads, settings);
    case "rename-files":
      return runRenameFiles(primaryPayloads, settings, signal);
    case "branch-filter":
      return runBranchFilter(primaryPayloads, settings);
  }
}

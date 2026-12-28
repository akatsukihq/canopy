import { zipSync } from "fflate";

import { base64ToBytes, bytesToBase64 } from "../../lib/devtools/shared/encoding.ts";
import {
  cleanupArtifactJobWithRetry,
  createArtifactWriter,
  readArtifact,
  type StoredToolArtifact,
} from "../../lib/tool-framework/artifacts.ts";
import { isFrameworkToolApp, type CategoryKey, type ToolApp } from "../../lib/tool-framework/categories.ts";
import { assertRunnableFiles } from "../../lib/tool-framework/fileGuard.ts";
import { getRuntimeLimits } from "../../lib/tool-framework/limits.ts";
import { createOutputFilename, sanitizeBaseName, sanitizeFileName } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun, type ToolRunFile } from "../../lib/tool-framework/run.ts";
import { parseSettings, type FieldSpec, type SettingsSpec } from "../../lib/tool-framework/settings.ts";
import type { ToolSpec } from "../../lib/tool-framework/spec.ts";
import {
  createToolRunFile,
  createToolWorkerRequest,
  isToolWorkerResponse,
} from "../../lib/tool-framework/workerProtocol.ts";
import { describeFileFormat, describePayload } from "./nodeErrors.ts";
import { textValue, toArrayBuffer, toText } from "./operations.ts";
import type { NodeExecutionBinding, NodePayload, WorkflowNodeDefinition } from "../../lib/workflow/workflowTypes.ts";

export type ToolStepBinding = Extract<NodeExecutionBinding, { kind: "tool-worker" | "tool-main" }>;
export type NativeHandlerId = Extract<NodeExecutionBinding, { kind: "native" }>["handlerId"];

export type ToolStepProgress = {
  readonly completed: number;
  readonly total: number;
  readonly stage: string;
};

export type ToolStepResult = {
  readonly files: readonly File[];
  readonly text?: string;
  readonly language?: string;
  readonly downloadName?: string;
  readonly opfsJobIds: readonly string[];
};

export type RunToolStepParams = {
  readonly definition: WorkflowNodeDefinition;
  readonly binding: ToolStepBinding;
  readonly files: readonly File[];
  readonly text?: string;
  readonly secondary?: string;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: ToolStepProgress) => void;
};

const WORKFLOW_MAX_FILES = 50;
const WORKFLOW_MAX_BYTES = 100 * 1024 * 1024;

function defaultCategoryForApp(app: ToolApp): CategoryKey {
  if (app === "pdf") return "pdf-conversion";
  if (app === "devtools") return "text-tools";
  if (app === "design") return "svg-vector-tools";
  if (app === "downloaders") return "cloud-storage-downloaders";
  return "image-editing";
}

/**
 * Applies tool-specific setting guards and builds the minimal valid `ToolSpec`
 * expected by `tool.worker.ts`'s `readSpec(message.spec, message.key)` and
 * `assertRunnableFiles`.
 */
function prepareToolInvocation(
  definition: WorkflowNodeDefinition,
  binding: ToolStepBinding,
  rawSettings: Readonly<Record<string, unknown>>,
): {
  readonly spec: ToolSpec;
  readonly settings: Record<string, unknown>;
} {
  const fields: Record<string, FieldSpec> = { ...definition.settingsSpec.fields };
  const settings: Record<string, unknown> = { ...definition.defaultSettings, ...rawSettings };

  if (binding.batchMode === "text-pair") {
    // `secondaryText` is a workflow-only inline fallback for the `secondary` port;
    // strip it before `parseSettings` so the underlying tool spec matches cleanly.
    delete fields.secondaryText;
    delete settings.secondaryText;
  }

  if (binding.toolKey === "compress-pdf") {
    if (!Object.hasOwn(fields, "confirmed")) {
      fields.confirmed = { kind: "toggle", label: "Confirm", default: true };
    }
    if (settings.mode === "strong") {
      settings.confirmed = true;
    }
  } else if (binding.toolKey === "protect-pdf") {
    if (!Object.hasOwn(fields, "confirmPassword")) {
      fields.confirmPassword = { kind: "password", label: "Confirm", default: "" };
    }
    settings.confirmPassword = typeof settings.userPassword === "string" ? settings.userPassword : "";
  }

  const [rawApp, rawKey] = binding.toolId.split(".");
  const app: ToolApp = isFrameworkToolApp(rawApp) ? rawApp : "media";
  const toolId = rawKey === binding.toolKey ? binding.toolId : `${app}.${binding.toolKey}`;
  const settingsSpec: SettingsSpec = { fields };

  const inputSpec: ToolSpec["input"] =
    binding.batchMode === "generator"
      ? { kind: "none" }
      : binding.batchMode === "text" || binding.batchMode === "text-pair"
        ? {
            kind: "text",
            label: "Input",
            required: definition.inputs[0]?.optional ? false : true,
          }
        : {
            kind: "files",
            label: "Input",
            accept: binding.accept ?? "*/*",
            multiple: true,
            engine: binding.engine ?? "image",
            maxFiles: WORKFLOW_MAX_FILES,
            maxBytes: WORKFLOW_MAX_BYTES,
            maxTotalBytes: WORKFLOW_MAX_BYTES,
          };

  const spec: ToolSpec = {
    toolId,
    app,
    slug: binding.toolKey,
    category: defaultCategoryForApp(app),
    keywords: [],
    name: definition.name,
    description: definition.description,
    input: inputSpec,
    settings: settingsSpec,
    trigger: { mode: "manual", actionLabel: "Run" },
    capabilities: { cancel: true, progress: true, download: true },
    labels: { empty: "", ready: "", running: "" },
    content: { howToUse: [] },
  };

  return { spec, settings };
}

function toToolRunFiles(jobId: string, files: readonly File[]): ToolRunFile[] {
  return files.map((file, index) => createToolRunFile(`${jobId}-file-${index + 1}`, file));
}

function collectOpfsJobIds(artifacts: readonly StoredToolArtifact[]): string[] {
  const seen = new Set<string>();
  for (const artifact of artifacts) {
    if (artifact.storage === "opfs") {
      seen.add(artifact.jobId);
    }
  }
  return [...seen];
}

async function extractToolResult(result: ToolResult, signal?: AbortSignal): Promise<ToolStepResult> {
  if (result.render === "files") {
    const opfsJobIds = collectOpfsJobIds(result.files);
    // Strip the companion ZIP archive when a tool returns both individual files
    // and a convenience ZIP wrapper (e.g. pdf-to-png, pdf-to-jpg, split-pdf, avif-converter).
    const nonZipArtifacts = result.files.filter((artifact) => artifact.mime !== "application/zip");
    const artifactsToRead = result.files.length > 1 && nonZipArtifacts.length > 0 ? nonZipArtifacts : result.files;

    const files: File[] = [];
    for (const artifact of artifactsToRead) {
      signal?.throwIfAborted();
      files.push(await readArtifact(artifact));
    }
    return { files, opfsJobIds };
  }

  if (result.render === "text") {
    return {
      files: [],
      text: result.text,
      language: result.language,
      downloadName: result.downloadName,
      opfsJobIds: [],
    };
  }

  if (result.render === "code") {
    return {
      files: [],
      text: result.code,
      language: result.language,
      downloadName: result.downloadName,
      opfsJobIds: [],
    };
  }

  if (result.render === "json-tree") {
    return {
      files: [],
      text: result.text ?? JSON.stringify(result.value, null, 2),
      language: "json",
      downloadName: result.downloadName,
      opfsJobIds: [],
    };
  }

  if (result.render === "html") {
    return {
      files: [],
      text: result.html,
      language: "html",
      downloadName: result.downloadName,
      opfsJobIds: [],
    };
  }

  if (result.render === "list") {
    return {
      files: [],
      text: result.items.join("\n"),
      downloadName: result.downloadName,
      opfsJobIds: [],
    };
  }

  if (result.render === "key-value") {
    const parts: string[] = [];
    if (result.verdict?.label) {
      parts.push(result.verdict.detail ? `${result.verdict.label} — ${result.verdict.detail}` : result.verdict.label);
    }
    if (result.entries.length > 0) {
      parts.push(result.entries.map((entry) => `${entry.label}: ${entry.value}`).join("\n"));
    }
    for (const section of result.sections ?? []) {
      if (section.body.render === "table") {
        const tableLines = [section.body.columns.join("\t"), ...section.body.rows.map((row) => row.join("\t"))];
        parts.push(`\n${section.title}\n${tableLines.join("\n")}`);
      } else if (section.body.render === "key-value") {
        const kvLines = section.body.entries.map((entry) => `${entry.label}: ${entry.value}`);
        parts.push(`\n${section.title}\n${kvLines.join("\n")}`);
      } else if (section.body.render === "text") {
        parts.push(`\n${section.title}\n${section.body.text}`);
      }
    }
    return {
      files: [],
      text: parts.join("\n").trim(),
      opfsJobIds: [],
    };
  }

  if (result.render === "diff") {
    const formatted = result.lines
      .map((line) => {
        const prefix = line.kind === "added" ? "+ " : line.kind === "removed" ? "- " : "  ";
        return `${prefix}${line.text}`;
      })
      .join("\n");
    return {
      files: [],
      text: formatted,
      language: "diff",
      downloadName: result.downloadName ?? "diff.txt",
      opfsJobIds: [],
    };
  }

  if (result.render === "table") {
    const lines = [result.columns.join("\t"), ...result.rows.map((row) => row.join("\t"))];
    return {
      files: [],
      text: lines.join("\n"),
      downloadName: result.downloadName,
      opfsJobIds: [],
    };
  }

  if (result.render === "image") {
    const file = await imageSrcToFile(result.src, result.mime, result.downloadName ?? "output.png");
    return {
      files: [file],
      downloadName: file.name,
      opfsJobIds: [],
    };
  }

  return { files: [], opfsJobIds: [] };
}

async function imageSrcToFile(src: string, fallbackMime: string, fallbackName: string): Promise<File> {
  let mime = fallbackMime || "image/png";
  let bytes: Uint8Array;
  if (src.startsWith("data:")) {
    const comma = src.indexOf(",");
    if (comma === -1) {
      throw new ToolError("invalid-image", "Tool returned an unreadable image data URL.");
    }
    const header = src.slice(5, comma);
    const payload = src.slice(comma + 1);
    const isBase64 = header.includes(";base64");
    mime = header.split(";")[0]?.trim() || mime;
    bytes = isBase64 ? base64ToBytes(payload) : new TextEncoder().encode(decodeURIComponent(payload));
  } else {
    const response = await fetch(src);
    const blob = await response.blob();
    mime = blob.type || mime;
    bytes = new Uint8Array(await blob.arrayBuffer());
  }
  const ext = mime === "image/svg+xml" ? "svg" : mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png";
  const safeName = fallbackName.includes(".")
    ? sanitizeFileName(fallbackName)
    : `${sanitizeBaseName(fallbackName)}.${ext}`;
  return new File([toArrayBuffer(bytes)], safeName, { type: mime, lastModified: Date.now() });
}

/**
 * Executes a worker-hosted Canopy tool inside an isolated Web Worker using the
 * shared `lib/tool-framework/tool.worker.ts` protocol.
 */
export async function runWorkerToolStep(params: RunToolStepParams): Promise<ToolStepResult> {
  const { definition, binding, files, text, settings: rawSettings, signal, onProgress } = params;
  signal?.throwIfAborted();

  if (typeof Worker === "undefined") {
    throw new ToolError(
      "worker-unavailable",
      `Cannot run "${definition.name}" because Web Workers are not available in this environment.`,
      "Run this workflow inside a modern browser window.",
    );
  }

  const jobId = crypto.randomUUID();
  const { spec, settings } = prepareToolInvocation(definition, binding, rawSettings);
  const runFiles = toToolRunFiles(jobId, files);

  const worker = new Worker(new URL("../../lib/tool-framework/tool.worker.ts", import.meta.url), {
    name: "canopy-workflow-worker",
  });

  const rawResult = await new Promise<ToolResult>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      worker.removeEventListener("messageerror", handleMessageError);
      signal?.removeEventListener("abort", handleAbort);
      worker.terminate();
    };

    const finishResolve = (value: ToolResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const finishReject = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const handleAbort = () => {
      try {
        worker.postMessage({ type: "cancel", jobId });
      } catch {
        // Ignore postMessage failure if worker is already tearing down.
      }
      finishReject(new DOMException("Workflow canceled.", "AbortError"));
    };

    const handleMessage = (event: MessageEvent<unknown>) => {
      const response = event.data;
      if (!isToolWorkerResponse(response) || response.jobId !== jobId) return;
      if (response.type === "progress") {
        onProgress?.({
          completed: response.completed,
          total: response.total,
          stage: response.stage,
        });
        return;
      }
      if (response.type === "success") {
        finishResolve(response.result);
        return;
      }
      if (response.type === "canceled") {
        finishReject(new DOMException("Workflow canceled.", "AbortError"));
        return;
      }
      if (response.type === "failure") {
        finishReject(new ToolError(response.code, response.message, response.recovery, response.details));
      }
    };

    const handleError = (event: ErrorEvent) => {
      finishReject(
        new ToolError(
          "worker-error",
          event.message || `"${definition.name}" stopped unexpectedly in the background worker.`,
          "Retry the workflow or check that the input file is not corrupted.",
        ),
      );
    };

    const handleMessageError = () => {
      finishReject(
        new ToolError(
          "worker-message-error",
          `Could not receive the result from "${definition.name}".`,
          "Retry the workflow or process fewer files at once.",
        ),
      );
    };

    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
    worker.addEventListener("messageerror", handleMessageError);
    signal?.addEventListener("abort", handleAbort, { once: true });

    if (signal?.aborted) {
      handleAbort();
      return;
    }

    try {
      const request = createToolWorkerRequest({
        jobId,
        key: binding.toolKey,
        spec,
        limits: getRuntimeLimits(),
        text: binding.batchMode === "text" ? (text ?? "") : undefined,
        files: runFiles,
        settings,
      });
      worker.postMessage(request);
    } catch (error) {
      finishReject(error);
    }
  });

  try {
    return await extractToolResult(rawResult, signal);
  } catch (error) {
    await cleanupArtifactJobWithRetry(jobId).catch(() => undefined);
    throw error;
  }
}

async function loadMainThreadToolRun(toolKey: string): Promise<ToolRun<unknown>> {
  let loaded: unknown;
  switch (toolKey) {
    case "background-remover":
      loaded = await import("../background-remover/run.ts");
      break;
    case "pdf-ocr":
      loaded = await import("../pdf-ocr/run.ts");
      break;
    case "trim-video":
      loaded = await import("../trim-video/run.ts");
      break;
    case "compress-video":
      loaded = await import("../compress-video/run.ts");
      break;
    case "extract-audio":
      loaded = await import("../extract-audio/run.ts");
      break;
    case "video-to-gif":
      loaded = await import("../video-to-gif/run.ts");
      break;
    case "audio-converter":
      loaded = await import("../audio-converter/run.ts");
      break;
    // Extra Image / Vector / Code / CSV / Utility / Generator runners
    case "favicon-generator":
      loaded = await import("../favicon-generator/run.ts");
      break;
    case "svg-optimizer":
      loaded = await import("../svg-optimizer/run.ts");
      break;
    case "qr-code-generator":
      loaded = await import("../qr-code-generator/run.ts");
      break;
    case "barcode-generator":
      loaded = await import("../barcode-generator/run.ts");
      break;
    case "csv-sorter":
      loaded = await import("../csv-sorter/run.ts");
      break;
    case "csv-duplicate-remover":
      loaded = await import("../csv-duplicate-remover/run.ts");
      break;
    case "markdown-to-html":
      loaded = await import("../markdown-to-html/run.ts");
      break;
    case "xml-to-json":
      loaded = await import("../xml-to-json/run.ts");
      break;
    case "json-to-xml":
      loaded = await import("../json-to-xml/run.ts");
      break;
    case "json-to-typescript":
      loaded = await import("../json-to-typescript/run.ts");
      break;
    case "json-schema-generator":
      loaded = await import("../json-schema-generator/run.ts");
      break;
    case "json-key-extractor":
      loaded = await import("../json-key-extractor/run.ts");
      break;
    case "env-to-json":
      loaded = await import("../env-to-json/run.ts");
      break;
    case "docker-compose-converter":
      loaded = await import("../docker-compose-converter/run.ts");
      break;
    case "css-formatter":
      loaded = await import("../css-formatter/run.ts");
      break;
    case "css-minifier":
      loaded = await import("../css-minifier/run.ts");
      break;
    case "html-formatter":
      loaded = await import("../html-formatter/run.ts");
      break;
    case "javascript-formatter":
      loaded = await import("../javascript-formatter/run.ts");
      break;
    case "javascript-minifier":
      loaded = await import("../javascript-minifier/run.ts");
      break;
    case "graphql-formatter":
      loaded = await import("../graphql-formatter/run.ts");
      break;
    case "slug-generator":
      loaded = await import("../slug-generator/run.ts");
      break;
    case "whitespace-remover":
      loaded = await import("../whitespace-remover/run.ts");
      break;
    case "duplicate-word-remover":
      loaded = await import("../duplicate-word-remover/run.ts");
      break;
    case "text-reverser":
      loaded = await import("../text-reverser/run.ts");
      break;
    case "word-counter":
      loaded = await import("../word-counter/run.ts");
      break;
    case "character-counter":
      loaded = await import("../character-counter/run.ts");
      break;
    case "text-to-binary":
      loaded = await import("../text-to-binary/run.ts");
      break;
    case "binary-to-text":
      loaded = await import("../binary-to-text/run.ts");
      break;
    case "bcrypt-generator":
      loaded = await import("../bcrypt-generator/run.ts");
      break;
    case "jwt-generator":
      loaded = await import("../jwt-generator/run.ts");
      break;
    case "bearer-token-parser":
      loaded = await import("../bearer-token-parser/run.ts");
      break;
    case "timestamp-converter":
      loaded = await import("../timestamp-converter/run.ts");
      break;
    case "iso-date-converter":
      loaded = await import("../iso-date-converter/run.ts");
      break;
    case "curl-to-fetch":
      loaded = await import("../curl-to-fetch/run.ts");
      break;
    case "curl-to-axios":
      loaded = await import("../curl-to-axios/run.ts");
      break;
    case "curl-to-code":
      loaded = await import("../curl-to-code/run.ts");
      break;
    case "color-converter":
      loaded = await import("../color-converter/run.ts");
      break;
    case "robots-txt-generator":
      loaded = await import("../robots-txt-generator/run.ts");
      break;
    case "sitemap-generator":
      loaded = await import("../sitemap-generator/run.ts");
      break;
    case "uuid-generator":
      loaded = await import("../uuid-generator/run.ts");
      break;
    case "nanoid-generator":
      loaded = await import("../nanoid-generator/run.ts");
      break;
    case "password-generator":
      loaded = await import("../password-generator/run.ts");
      break;
    case "api-key-generator":
      loaded = await import("../api-key-generator/run.ts");
      break;
    case "lorem-ipsum-generator":
      loaded = await import("../lorem-ipsum-generator/run.ts");
      break;
    case "random-number-generator":
      loaded = await import("../random-number-generator/run.ts");
      break;
    case "random-string-generator":
      loaded = await import("../random-string-generator/run.ts");
      break;
    case "gitignore-generator":
      loaded = await import("../gitignore-generator/run.ts");
      break;
    // Group A single-input & generator runners
    case "qr-code-scanner":
      loaded = await import("../qr-code-scanner/run.ts");
      break;
    case "json-path-tester":
      loaded = await import("../json-path-tester/run.ts");
      break;
    case "json-array-to-table":
      loaded = await import("../json-array-to-table/run.ts");
      break;
    case "jwt-expiration-checker":
      loaded = await import("../jwt-expiration-checker/run.ts");
      break;
    case "cron-parser":
      loaded = await import("../cron-parser/run.ts");
      break;
    case "cidr-calculator":
      loaded = await import("../cidr-calculator/run.ts");
      break;
    case "chmod-calculator":
      loaded = await import("../chmod-calculator/run.ts");
      break;
    case "css-unit-converter":
      loaded = await import("../css-unit-converter/run.ts");
      break;
    case "contrast-checker":
      loaded = await import("../contrast-checker/run.ts");
      break;
    case "palette-generator":
      loaded = await import("../palette-generator/run.ts");
      break;
    case "utm-builder":
      loaded = await import("../utm-builder/run.ts");
      break;
    // Group B two-input pair runners
    case "date-difference":
      loaded = await import("../date-difference/run.ts");
      break;
    case "json-diff":
      loaded = await import("../json-diff/run.ts");
      break;
    case "text-diff-checker":
      loaded = await import("../text-diff-checker/run.ts");
      break;
    case "json-schema-validator":
      loaded = await import("../json-schema-validator/run.ts");
      break;
    case "regex-tester":
      loaded = await import("../regex-tester/run.ts");
      break;
    case "bcrypt-compare":
      loaded = await import("../bcrypt-compare/run.ts");
      break;
    case "hash-compare":
      loaded = await import("../hash-compare/run.ts");
      break;
    case "url-query-builder":
      loaded = await import("../url-query-builder/run.ts");
      break;
    case "basic-auth-generator":
      loaded = await import("../basic-auth-generator/run.ts");
      break;
    default:
      throw new ToolError(
        "unknown-tool",
        `Main-thread tool "${toolKey}" is not supported in workflows.`,
        "Remove this node or replace it with another node from the catalog.",
      );
  }

  const candidate =
    typeof loaded === "object" && loaded !== null
      ? ((loaded as Record<string, unknown>).default ?? (loaded as Record<string, unknown>).run)
      : undefined;
  if (typeof candidate !== "function") {
    throw new ToolError("unknown-tool", `Could not load runner for "${toolKey}".`);
  }
  return candidate as ToolRun<unknown>;
}

/**
 * Executes a curated main-thread Canopy tool (AI/FFmpeg/OCR) directly in the
 * browser tab with OPFS-backed artifact storage and cleanup on error.
 */
export async function runMainThreadToolStep(params: RunToolStepParams): Promise<ToolStepResult> {
  const { definition, binding, files, text, secondary, settings: rawSettings, signal, onProgress } = params;
  const fallbackController = signal ? null : new AbortController();
  const effectiveSignal = signal ?? fallbackController!.signal;
  effectiveSignal.throwIfAborted();

  const jobId = crypto.randomUUID();
  const { spec, settings } = prepareToolInvocation(definition, binding, rawSettings);
  const runFiles = toToolRunFiles(jobId, files);
  const writer = createArtifactWriter(jobId, { signal: effectiveSignal });

  try {
    if (binding.batchMode !== "text" && binding.batchMode !== "text-pair" && binding.batchMode !== "generator") {
      await assertRunnableFiles(spec, runFiles, effectiveSignal);
    }
    const toolRun = await loadMainThreadToolRun(binding.toolKey);
    effectiveSignal.throwIfAborted();

    const parsedSettings = parseSettings(spec.settings, settings);
    const result = await toolRun({
      input: {
        text: text ?? "",
        ...(binding.batchMode === "text-pair" ? { secondary: secondary ?? "" } : {}),
        files: runFiles,
      },
      settings: parsedSettings,
      signal: effectiveSignal,
      progress: (update) => {
        if (effectiveSignal.aborted) return;
        onProgress?.({
          completed: update.completed,
          total: update.total,
          stage: update.stage,
        });
      },
      writeArtifact: writer.write,
    });
    effectiveSignal.throwIfAborted();
    return await extractToolResult(result, effectiveSignal);
  } catch (error) {
    await cleanupArtifactJobWithRetry(jobId).catch(() => undefined);
    throw error;
  }
}

// =========================================================================
// Native Browser Node Handlers
// =========================================================================

type ImageMimeSpec = {
  readonly mime: string;
  readonly ext: string;
};

const FORMAT_TO_MIME: Readonly<Record<string, ImageMimeSpec>> = {
  png: { mime: "image/png", ext: "png" },
  "image/png": { mime: "image/png", ext: "png" },
  jpeg: { mime: "image/jpeg", ext: "jpg" },
  jpg: { mime: "image/jpeg", ext: "jpg" },
  "image/jpeg": { mime: "image/jpeg", ext: "jpg" },
  webp: { mime: "image/webp", ext: "webp" },
  "image/webp": { mime: "image/webp", ext: "webp" },
  gif: { mime: "image/gif", ext: "gif" },
  "image/gif": { mime: "image/gif", ext: "gif" },
  avif: { mime: "image/avif", ext: "avif" },
  "image/avif": { mime: "image/avif", ext: "avif" },
  bmp: { mime: "image/bmp", ext: "bmp" },
  "image/bmp": { mime: "image/bmp", ext: "bmp" },
  "image/svg+xml": { mime: "image/svg+xml", ext: "svg" },
};

function resolveBlurOutputSpec(rawFormat: unknown, sourceMime: string): ImageMimeSpec {
  if (typeof rawFormat === "string") {
    const normalized = rawFormat.trim().toLowerCase();
    if (normalized && normalized !== "original" && normalized !== "auto") {
      const match = FORMAT_TO_MIME[normalized];
      if (match && (match.mime === "image/png" || match.mime === "image/jpeg" || match.mime === "image/webp")) {
        return match;
      }
    }
  }
  const sourceLower = sourceMime.trim().toLowerCase();
  if (sourceLower === "image/jpeg" || sourceLower === "image/webp" || sourceLower === "image/png") {
    return FORMAT_TO_MIME[sourceLower];
  }
  return { mime: "image/png", ext: "png" };
}

function readBlurRadius(settings: Readonly<Record<string, unknown>>): number {
  const candidate = settings.radius ?? settings.blurRadius ?? settings.strength ?? 8;
  const parsed = typeof candidate === "number" ? candidate : Number(candidate);
  if (!Number.isFinite(parsed)) return 8;
  return Math.max(0, Math.min(100, parsed));
}

function readQualityFraction(settings: Readonly<Record<string, unknown>>): number {
  const candidate = settings.quality ?? 90;
  const parsed = typeof candidate === "number" ? candidate : Number(candidate);
  if (!Number.isFinite(parsed)) return 0.9;
  if (parsed > 0 && parsed <= 1) return parsed;
  return Math.max(0.1, Math.min(1, parsed / 100));
}

type DecodedBitmap = {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  readonly close: () => void;
};

async function decodeImageForBlur(file: File): Promise<DecodedBitmap> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    };
  }
  if (typeof Image !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    const objectUrl = URL.createObjectURL(file);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error("Could not decode image."));
        element.src = objectUrl;
      });
      return {
        source: image,
        width: image.naturalWidth || image.width,
        height: image.naturalHeight || image.height,
        close: () => URL.revokeObjectURL(objectUrl),
      };
    } catch (error) {
      URL.revokeObjectURL(objectUrl);
      throw error;
    }
  }
  throw new ToolError(
    "canvas-unavailable",
    "Image decoding is not available in this environment.",
    "Run Blur Image in a modern browser window.",
  );
}

async function renderBlurredImageFile(
  file: File,
  radius: number,
  outputSpec: ImageMimeSpec,
  quality: number,
  signal?: AbortSignal,
): Promise<File> {
  signal?.throwIfAborted();
  const decoded = await decodeImageForBlur(file);
  try {
    signal?.throwIfAborted();
    const { width, height } = decoded;
    if (width < 1 || height < 1) {
      throw new ToolError("invalid-image", `"${file.name}" has invalid image dimensions.`);
    }

    let blob: Blob;
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new ToolError("canvas-unavailable", "Could not initialize 2D canvas for Blur Image.");
      }
      if (outputSpec.mime === "image/jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
      }
      ctx.filter = radius > 0 ? `blur(${radius}px)` : "none";
      ctx.drawImage(decoded.source, 0, 0, width, height);
      blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (encoded) => {
            if (encoded) resolve(encoded);
            else reject(new ToolError("encode-failed", `Could not encode blurred "${file.name}".`));
          },
          outputSpec.mime,
          outputSpec.mime === "image/png" ? undefined : quality,
        );
      });
      canvas.width = 0;
      canvas.height = 0;
    } else if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new ToolError("canvas-unavailable", "Could not initialize OffscreenCanvas for Blur Image.");
      }
      if (outputSpec.mime === "image/jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
      }
      ctx.filter = radius > 0 ? `blur(${radius}px)` : "none";
      ctx.drawImage(decoded.source, 0, 0, width, height);
      blob = await canvas.convertToBlob({
        type: outputSpec.mime,
        ...(outputSpec.mime === "image/png" ? {} : { quality }),
      });
      canvas.width = 0;
      canvas.height = 0;
    } else {
      throw new ToolError(
        "canvas-unavailable",
        "Canvas rendering is not available in this environment.",
        "Run Blur Image in a browser window.",
      );
    }

    const outName = createOutputFilename(file.name, outputSpec.ext, "blurred");
    return new File([blob], outName, { type: outputSpec.mime, lastModified: Date.now() });
  } finally {
    decoded.close();
  }
}

function detectImageSpecFromBytes(bytes: Uint8Array): ImageMimeSpec | null {
  if (bytes.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return { mime: "image/png", ext: "png" };
    }
  }
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { mime: "image/gif", ext: "gif" };
  }
  // AVIF: ....ftyp followed by avif / avis brand
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const head = String.fromCharCode(...bytes.slice(8, Math.min(bytes.length, 32)));
    if (head.includes("avif") || head.includes("avis")) {
      return { mime: "image/avif", ext: "avif" };
    }
  }
  // BMP: 42 4D
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return { mime: "image/bmp", ext: "bmp" };
  }
  // SVG text check
  if (bytes.length >= 4) {
    const sample = new TextDecoder("utf-8", { fatal: false })
      .decode(bytes.slice(0, Math.min(bytes.length, 256)))
      .trimStart()
      .toLowerCase();
    if (sample.startsWith("<svg") || (sample.startsWith("<?xml") && sample.includes("<svg"))) {
      return { mime: "image/svg+xml", ext: "svg" };
    }
  }
  return null;
}

function shouldIncludeDataUri(settings: Readonly<Record<string, unknown>>): boolean {
  if (typeof settings.includeDataUri === "boolean") return settings.includeDataUri;
  if (typeof settings.dataUri === "boolean") return settings.dataUri;
  if (typeof settings.outputFormat === "string") {
    const mode = settings.outputFormat.trim().toLowerCase();
    if (mode === "raw" || mode === "base64" || mode === "plain") return false;
    if (mode === "data-uri" || mode === "dataurl" || mode === "data-url") return true;
  }
  if (typeof settings.format === "string") {
    const mode = settings.format.trim().toLowerCase();
    if (mode === "raw" || mode === "base64" || mode === "plain") return false;
    if (mode === "data-uri" || mode === "dataurl" || mode === "data-url") return true;
  }
  return true;
}

function splitBase64Entries(rawText: string): string[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > 1 && lines.every((line) => /^data:[^;,]+;base64,/i.test(line))) {
    return lines;
  }
  return [trimmed];
}

/**
 * Executes lightweight native browser workflow nodes that do not require a
 * dedicated worker tool (`blur-image-full`, `image-to-base64`, `base64-to-image`).
 */
export async function runNativeNodeStep(
  handlerId: NativeHandlerId,
  payload: NodePayload,
  settings: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<NodePayload> {
  signal?.throwIfAborted();

  if (handlerId === "blur-image-full") {
    if (payload.kind !== "files") {
      throw new ToolError(
        "incompatible-input",
        `"Blur Image" expects PNG, JPG, WebP, GIF, or AVIF image files on its "Images" port, but received ${describePayload(payload)}.`,
        "Connect a File Input node with an image — or insert a Base64 to Image node if the text is a Base64 image.",
      );
    }
    if (payload.files.length === 0) {
      throw new ToolError(
        "missing-input",
        '"Blur Image" needs at least one image file on its "Images" port.',
        'Connect a File Input or upstream Image node to the "Images" port.',
      );
    }
    const radius = readBlurRadius(settings);
    const quality = readQualityFraction(settings);
    const requestedFormat = settings.outputFormat ?? settings.format;
    const outputs: File[] = [];
    for (const file of payload.files) {
      signal?.throwIfAborted();
      const fmt = describeFileFormat(file);
      if (fmt.family !== "image" && fmt.family !== "svg") {
        throw new ToolError(
          "unsupported-type",
          `"Blur Image" does not support ${fmt.label} files (received "${file.name}").`,
          undefined,
          { values: { fileName: file.name, fileMime: file.type } },
        );
      }
      const outputSpec = resolveBlurOutputSpec(requestedFormat, file.type);
      try {
        outputs.push(await renderBlurredImageFile(file, radius, outputSpec, quality, signal));
      } catch (error) {
        if (error instanceof ToolError || (error instanceof DOMException && error.name === "AbortError")) {
          throw error;
        }
        throw new ToolError(
          "decode-failed",
          `Could not decode "${file.name}" (${fmt.label}) as an image.`,
          "Check that the file is not corrupted and provide a valid PNG, JPG, WebP, GIF, or AVIF image.",
          { values: { fileName: file.name, fileMime: file.type } },
        );
      }
    }
    return {
      kind: "files",
      fileKind: "image",
      files: outputs,
    };
  }

  if (handlerId === "image-to-base64") {
    if (payload.kind !== "files") {
      throw new ToolError(
        "incompatible-input",
        `"Image to Base64" expects an image file on its "Image" port, but received ${describePayload(payload)}.`,
        "Connect a File Input or upstream Image node — or use the Base64 Encode data node for text.",
      );
    }
    if (payload.files.length === 0) {
      throw new ToolError(
        "missing-input",
        '"Image to Base64" needs at least one image file on its "Image" port.',
        'Connect a File Input or upstream Image node to the "Image" port.',
      );
    }
    const includeDataUri = shouldIncludeDataUri(settings);
    const encodedLines: string[] = [];
    for (const file of payload.files) {
      signal?.throwIfAborted();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const base64 = bytesToBase64(bytes);
      if (includeDataUri) {
        const detected = detectImageSpecFromBytes(bytes);
        const mime =
          file.type && file.type !== "application/octet-stream"
            ? file.type
            : (detected?.mime ?? "application/octet-stream");
        encodedLines.push(`data:${mime};base64,${base64}`);
      } else {
        encodedLines.push(base64);
      }
    }
    return {
      kind: "text",
      value: textValue(encodedLines.join("\n")),
      downloadName: "image-base64.txt",
    };
  }

  if (handlerId === "base64-to-image") {
    if (payload.kind !== "text") {
      throw new ToolError(
        "incompatible-input",
        `"Base64 to Image" expects a Base64 string or Data URI on its "Base64" port, but received ${describePayload(payload)}.`,
        "Connect a Text / Data Input node with Base64 image text, or insert a File → Text node if the file contains Base64 text.",
      );
    }
    const rawText = toText(payload.value);
    const entries = splitBase64Entries(rawText);
    if (entries.length === 0) {
      throw new ToolError(
        "empty-input",
        "Base64 input is empty.",
        "Paste or connect a Base64 string or Data URI representing an image.",
      );
    }

    const baseNameRaw =
      typeof settings.fileName === "string"
        ? settings.fileName
        : typeof settings.filename === "string"
          ? settings.filename
          : "decoded-image";
    const baseName = sanitizeBaseName(baseNameRaw.replace(/\.[a-z0-9]{1,8}$/i, ""), "decoded-image");

    const files: File[] = [];
    for (let index = 0; index < entries.length; index += 1) {
      signal?.throwIfAborted();
      const entry = entries[index];
      const dataUriMatch = /^data:([^;,]+)(?:;[^;,]*)*;base64,([\s\S]+)$/i.exec(entry);
      const declaredMime = dataUriMatch ? dataUriMatch[1].trim().toLowerCase() : "";
      const base64Body = (dataUriMatch ? dataUriMatch[2] : entry).replace(/\s+/g, "");

      let bytes: Uint8Array;
      try {
        bytes = base64ToBytes(base64Body);
      } catch {
        throw new ToolError(
          "invalid-base64",
          "Input is not valid Base64 data.",
          "Check for missing characters, stray quotes, or non-Base64 text.",
        );
      }
      if (bytes.byteLength === 0) {
        throw new ToolError(
          "empty-input",
          "Decoded Base64 image is empty (0 bytes).",
          "Provide a complete Base64 image payload.",
        );
      }

      const detected = detectImageSpecFromBytes(bytes);
      const declaredSpec = declaredMime ? FORMAT_TO_MIME[declaredMime] : undefined;
      const spec =
        detected ??
        declaredSpec ??
        (declaredMime.startsWith("image/")
          ? {
              mime: declaredMime,
              ext: declaredMime.slice("image/".length).replace(/[^a-z0-9]/gi, "") || "bin",
            }
          : null);

      if (!spec) {
        throw new ToolError(
          "invalid-image",
          "Decoded Base64 bytes do not match a recognized image format (PNG, JPEG, WebP, GIF, or AVIF).",
          "Check that the Base64 input encodes an image file or include a data:image/...;base64, prefix.",
        );
      }

      const fileName = entries.length === 1 ? `${baseName}.${spec.ext}` : `${baseName}-${index + 1}.${spec.ext}`;
      files.push(new File([toArrayBuffer(bytes)], fileName, { type: spec.mime, lastModified: Date.now() }));
    }

    return {
      kind: "files",
      fileKind: "image",
      files,
    };
  }

  throw new ToolError("unknown-handler", `Unsupported native node handler "${String(handlerId)}".`);
}

// =========================================================================
// Bundle ZIP Builder
// =========================================================================

function uniqueZipEntryName(input: string, used: Set<string>): string {
  const name = sanitizeFileName(input, "file");
  const lower = name.toLowerCase();
  if (!used.has(lower)) {
    used.add(lower);
    return name;
  }
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  let index = 2;
  while (used.has(`${base}-${index}${extension}`.toLowerCase())) {
    index += 1;
  }
  const unique = `${base}-${index}${extension}`;
  used.add(unique.toLowerCase());
  return unique;
}

/**
 * Bundles one or more `File` objects into a single downloadable ZIP archive,
 * cleanly deduplicating colliding filenames (e.g. `photo-2.webp`).
 */
export async function buildBundleZip(files: readonly File[], archiveName = "workflow-output.zip"): Promise<File> {
  if (files.length === 0) {
    throw new ToolError(
      "no-files",
      "There are no files to bundle into a ZIP archive.",
      "Connect one or more file outputs to Bundle ZIP before running.",
    );
  }

  const usedNames = new Set<string>();
  const entries: Record<string, Uint8Array> = {};

  for (const file of files) {
    const entryName = uniqueZipEntryName(file.name, usedNames);
    const bytes = new Uint8Array(await file.arrayBuffer());
    entries[entryName] = bytes;
  }

  const zipped = zipSync(entries, { level: 6 });
  const rawName = archiveName.trim() || "workflow-output.zip";
  const withZipExt = /\.zip$/i.test(rawName) ? rawName : `${rawName}.zip`;
  const safeArchiveName = sanitizeFileName(withZipExt, "workflow-output.zip");

  return new File([toArrayBuffer(zipped)], safeArchiveName, {
    type: "application/zip",
    lastModified: Date.now(),
  });
}

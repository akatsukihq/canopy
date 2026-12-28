import { formatBytes } from "../../utils/bytes.ts";
import { ArtifactStorageError, cleanupArtifactJobWithRetry } from "../../lib/tool-framework/artifacts.ts";
import { ToolError } from "../../lib/tool-framework/run.ts";
import { detectValueSummary } from "./detect.ts";
import { isFlowHandlerId, runFlowNativeNode } from "./flowHandlers.ts";
import { buildMissingInputError, buildWrongKindError, formatNodeError, isLikelyBinaryFile } from "./nodeErrors.ts";
import { getNodeDefinition } from "./nodeCatalog.ts";
import {
  bytesValue,
  getDefaultParams,
  getOperation,
  PipelineOperationError,
  textValue,
  toArrayBuffer,
  toBytes,
  toText,
  valueByteLength,
  type OperationParams,
  type PipelineValue,
} from "./operations.ts";
import {
  buildBundleZip,
  runMainThreadToolStep,
  runNativeNodeStep,
  runWorkerToolStep,
  type ToolStepProgress,
} from "./toolAdapter.ts";
import {
  detectFilePortKind,
  topologicalSort,
  type NodeExecutionBinding,
  type NodePayload,
  type NodeProgressInfo,
  type NodeRunResult,
  type PortKind,
  type WorkflowEdgeRecord,
  type WorkflowGraph,
  type WorkflowNodeDefinition,
  type WorkflowNodeRecord,
  type WorkflowRunSnapshot,
} from "../../lib/workflow/workflowTypes.ts";

export { buildBundleZip } from "./toolAdapter.ts";

export type WorkflowCacheEntry = {
  readonly cacheKey: string;
  readonly result: NodeRunResult;
};

export type WorkflowCache = Map<string, WorkflowCacheEntry>;

export type WorkflowRunOptions = {
  readonly graph: WorkflowGraph;
  readonly fileInputs: Readonly<Record<string, readonly File[]>>;
  readonly fallbackText?: string;
  readonly cache?: WorkflowCache;
  readonly startFromNodeId?: string;
  readonly signal?: AbortSignal;
  readonly onSnapshot?: (snapshot: WorkflowRunSnapshot) => void;
};

type FilePortKind = Exclude<PortKind, "text" | "any">;

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true;
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

function fnv1aString(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function fnv1aBytes(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  // For very large buffers, sample deterministically while keeping small/medium buffers exact.
  const step = bytes.byteLength > 262_144 ? Math.floor(bytes.byteLength / 65_536) : 1;
  for (let index = 0; index < bytes.byteLength; index += step) {
    hash ^= bytes[index];
    hash = Math.imul(hash, 0x01000193);
  }
  if (step > 1 && bytes.byteLength > 0) {
    hash ^= bytes[bytes.byteLength - 1];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
}

function fileSignature(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}:${file.type}`;
}

function pipelineValueSignature(value: PipelineValue): string {
  if (value.kind === "text") {
    return `t:${value.text.length}:${fnv1aString(value.text)}`;
  }
  return `b:${value.bytes.byteLength}:${fnv1aBytes(value.bytes)}`;
}

function payloadSignature(payload: NodePayload | undefined): string {
  if (!payload) return "none";
  if (payload.kind === "text") {
    return `text:${pipelineValueSignature(payload.value)}`;
  }
  return `files:${payload.fileKind}:${payload.files.map(fileSignature).join("|")}`;
}

function payloadByteLength(payload: NodePayload | undefined): number {
  if (!payload) return 0;
  if (payload.kind === "text") return valueByteLength(payload.value);
  let total = 0;
  for (const file of payload.files) total += file.size;
  return total;
}

function summarizePayload(payload: NodePayload | undefined): string | undefined {
  if (!payload) return undefined;
  const bytes = payloadByteLength(payload);
  if (payload.kind === "text") {
    const detected = detectValueSummary(payload.value);
    return `${detected.label} · ${formatBytes(bytes)}`;
  }
  const count = payload.files.length;
  return `${count} ${count === 1 ? "file" : "files"} · ${formatBytes(bytes)}`;
}

function inferFilesKind(files: readonly File[]): FilePortKind {
  if (files.length === 0) return "any-file";
  const first = detectFilePortKind(files[0]);
  for (let index = 1; index < files.length; index += 1) {
    if (detectFilePortKind(files[index]) !== first) return "any-file";
  }
  return first;
}

function payloadToFile(payload: Extract<NodePayload, { kind: "text" }>, fallbackIndex: number): File {
  const bytes = toBytes(payload.value);
  const name = payload.downloadName || `text-output-${fallbackIndex + 1}.txt`;
  const mime = payload.value.kind === "bytes" ? "application/octet-stream" : "text/plain;charset=utf-8";
  return new File([toArrayBuffer(bytes)], name, { type: mime, lastModified: Date.now() });
}

const BINARY_CAPABLE_DATA_OPS: ReadonlySet<string> = new Set([
  "base64-encode",
  "hex-encode",
  "utf8-decode",
  "gzip",
  "gunzip",
  "deflate",
  "inflate",
  "zlib-compress",
  "zlib-decompress",
  "sha256",
  "sha512",
  "sha1",
  "md5",
  "hmac-sha256",
  "xor",
]);

function collectDownstreamIds(
  startNodeId: string,
  outgoingByNode: ReadonlyMap<string, readonly string[]>,
): Set<string> {
  const visited = new Set<string>([startNodeId]);
  const queue: string[] = [startNodeId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of outgoingByNode.get(current) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited;
}

function resolveInputText(
  node: WorkflowNodeRecord,
  mergedSettings: Readonly<Record<string, unknown>>,
  fallbackText?: string,
): string {
  const explicit = typeof node.settings.text === "string" ? node.settings.text : undefined;
  if (explicit && explicit.length > 0) return explicit;
  if (typeof fallbackText === "string" && fallbackText.length > 0) return fallbackText;
  return typeof mergedSettings.text === "string" ? mergedSettings.text : "";
}

function gatherIncomingPayloads(
  edges: readonly WorkflowEdgeRecord[],
  results: Readonly<Record<string, NodeRunResult>>,
  handleFilter?: (targetHandle: string) => boolean,
): NodePayload[] {
  const payloads: NodePayload[] = [];
  for (const edge of edges) {
    if (handleFilter && !handleFilter(edge.targetHandle)) continue;
    const sourcePayload = results[edge.source]?.outputPayload;
    if (sourcePayload) payloads.push(sourcePayload);
  }
  return payloads;
}

function mergePayloadsForPreview(payloads: readonly NodePayload[]): NodePayload | undefined {
  if (payloads.length === 0) return undefined;
  if (payloads.length === 1) return payloads[0];

  const allText = payloads.every((payload) => payload.kind === "text");
  if (allText) {
    const textPayloads = payloads as Extract<NodePayload, { kind: "text" }>[];
    const combined = textPayloads.map((entry) => toText(entry.value)).join("\n\n");
    return {
      kind: "text",
      value: textValue(combined),
      previewLanguage: textPayloads[0]?.previewLanguage,
      downloadName: textPayloads[0]?.downloadName,
    };
  }

  const files: File[] = [];
  let textIndex = 0;
  for (const payload of payloads) {
    if (payload.kind === "files") {
      files.push(...payload.files);
    } else {
      files.push(payloadToFile(payload, textIndex));
      textIndex += 1;
    }
  }
  return {
    kind: "files",
    fileKind: inferFilesKind(files),
    files,
  };
}

function collectFilesFromPayloads(
  payloads: readonly NodePayload[],
  nodeLabel: string,
  allowTextConversion = false,
  definition?: WorkflowNodeDefinition,
  portId?: string,
): File[] {
  const files: File[] = [];
  let textIndex = 0;
  for (const payload of payloads) {
    if (payload.kind === "files") {
      files.push(...payload.files);
    } else if (allowTextConversion) {
      files.push(payloadToFile(payload, textIndex));
      textIndex += 1;
    } else {
      throw buildWrongKindError({
        definition,
        nodeLabel,
        portId,
        expected: "files",
        receivedPayload: payload,
      });
    }
  }
  return files;
}

function isJobReferenced(
  jobId: string,
  results: Readonly<Record<string, NodeRunResult>>,
  cache?: WorkflowCache,
): boolean {
  for (const result of Object.values(results)) {
    if (result.opfsJobIds?.includes(jobId)) return true;
  }
  if (cache) {
    for (const entry of cache.values()) {
      if (entry.result.opfsJobIds?.includes(jobId)) return true;
    }
  }
  return false;
}

function cleanupUnreferencedJobIds(
  candidateIds: readonly string[] | undefined,
  results: Readonly<Record<string, NodeRunResult>>,
  cache?: WorkflowCache,
): void {
  if (!candidateIds || candidateIds.length === 0) return;
  for (const jobId of candidateIds) {
    if (!isJobReferenced(jobId, results, cache)) {
      void cleanupArtifactJobWithRetry(jobId).catch(() => undefined);
    }
  }
}

/**
 * Builds an initial idle snapshot with deterministic topological ordering.
 */
export function createIdleSnapshot(graph: WorkflowGraph): WorkflowRunSnapshot {
  const sorted = topologicalSort(graph.nodes, graph.edges);
  const executionOrder = sorted.ok ? sorted.order : graph.nodes.map((node) => node.id);
  const results: Record<string, NodeRunResult> = {};
  for (const node of graph.nodes) {
    results[node.id] = {
      nodeId: node.id,
      status: node.disabled ? "disabled" : "idle",
      durationMs: 0,
      inputBytes: 0,
      outputBytes: 0,
    };
  }
  return {
    status: "idle",
    startedAt: null,
    totalDurationMs: 0,
    results,
    executionOrder,
    failedNodeId: null,
  };
}

/**
 * Deletes every OPFS artifact job directory tracked by a snapshot and/or cache.
 * Safe to call repeatedly; errors are swallowed so UI teardown never crashes.
 */
export async function cleanupWorkflowArtifacts(
  snapshot?: WorkflowRunSnapshot | null,
  cache?: WorkflowCache | null,
): Promise<void> {
  const jobIds = new Set<string>();
  if (snapshot) {
    for (const result of Object.values(snapshot.results)) {
      for (const jobId of result.opfsJobIds ?? []) {
        jobIds.add(jobId);
      }
    }
  }
  if (cache) {
    for (const entry of cache.values()) {
      for (const jobId of entry.result.opfsJobIds ?? []) {
        jobIds.add(jobId);
      }
    }
  }
  if (jobIds.size === 0) return;
  await Promise.allSettled([...jobIds].map((jobId) => cleanupArtifactJobWithRetry(jobId)));
}

async function executeToolNode(params: {
  readonly nodeLabel: string;
  readonly definition: WorkflowNodeDefinition;
  readonly binding: Extract<NodeExecutionBinding, { kind: "tool-worker" | "tool-main" }>;
  readonly incomingEdges: readonly WorkflowEdgeRecord[];
  readonly results: Readonly<Record<string, NodeRunResult>>;
  readonly mergedSettings: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
  readonly onProgress: (info: NodeProgressInfo) => void;
  readonly onActiveInput?: (files: readonly File[], portId?: string) => void;
}): Promise<{
  readonly inputPayload: NodePayload | undefined;
  readonly outputPayload: NodePayload;
  readonly opfsJobIds: readonly string[];
}> {
  const { nodeLabel, definition, binding, incomingEdges, results, mergedSettings, signal, onProgress, onActiveInput } =
    params;
  const runner = binding.kind === "tool-worker" ? runWorkerToolStep : runMainThreadToolStep;

  if (binding.batchMode === "text" || binding.batchMode === "text-pair" || binding.batchMode === "generator") {
    let inputPayload: NodePayload | undefined;
    let inputText = "";
    let secondaryText: string | undefined;

    if (binding.batchMode === "text") {
      const incomingPayloads = gatherIncomingPayloads(incomingEdges, results);
      const isOptional = definition.inputs[0]?.optional === true;
      if (incomingPayloads.length === 0 && !isOptional) {
        throw buildMissingInputError(definition, definition.inputs[0]?.id, nodeLabel);
      }
      if (incomingPayloads.length > 0) {
        inputPayload = mergePayloadsForPreview(incomingPayloads);
        if (inputPayload?.kind === "text") {
          inputText = toText(inputPayload.value);
        } else if (inputPayload?.kind === "files" && inputPayload.files[0]) {
          const firstFile = inputPayload.files[0];
          if (isLikelyBinaryFile(firstFile)) {
            throw buildWrongKindError({
              definition,
              nodeLabel,
              portId: definition.inputs[0]?.id,
              expected: "text",
              receivedPayload: inputPayload,
            });
          }
          inputText = await firstFile.text();
        }
      }
    } else if (binding.batchMode === "text-pair") {
      const primaryPayloads = gatherIncomingPayloads(incomingEdges, results, (handle) => handle !== "secondary");
      const secondaryPayloads = gatherIncomingPayloads(incomingEdges, results, (handle) => handle === "secondary");
      const isPrimaryOptional = definition.inputs[0]?.optional === true;
      if (primaryPayloads.length === 0 && !isPrimaryOptional) {
        throw buildMissingInputError(definition, definition.inputs[0]?.id, nodeLabel);
      }
      if (primaryPayloads.length > 0) {
        const primaryMerged = mergePayloadsForPreview(primaryPayloads);
        inputPayload = primaryMerged;
        if (primaryMerged?.kind === "text") {
          inputText = toText(primaryMerged.value);
        } else if (primaryMerged?.kind === "files" && primaryMerged.files[0]) {
          const firstFile = primaryMerged.files[0];
          if (isLikelyBinaryFile(firstFile)) {
            throw buildWrongKindError({
              definition,
              nodeLabel,
              portId: definition.inputs[0]?.id,
              expected: "text",
              receivedPayload: primaryMerged,
            });
          }
          inputText = await firstFile.text();
        }
      }
      if (secondaryPayloads.length > 0) {
        const secondaryMerged = mergePayloadsForPreview(secondaryPayloads);
        if (secondaryMerged?.kind === "text") {
          secondaryText = toText(secondaryMerged.value);
        } else if (secondaryMerged?.kind === "files" && secondaryMerged.files[0]) {
          const firstFile = secondaryMerged.files[0];
          if (isLikelyBinaryFile(firstFile)) {
            throw buildWrongKindError({
              definition,
              nodeLabel,
              portId: "secondary",
              expected: "text",
              receivedPayload: secondaryMerged,
            });
          }
          secondaryText = await firstFile.text();
        }
      } else if (typeof mergedSettings.secondaryText === "string") {
        secondaryText = mergedSettings.secondaryText;
      } else {
        secondaryText = "";
      }
    }

    onProgress({
      completed: 0,
      total: 1,
      label: `Running ${definition.name}…`,
    });

    const stepResult = await runner({
      definition,
      binding,
      files: [],
      text: inputText,
      secondary: secondaryText,
      settings: mergedSettings,
      signal,
      onProgress: (stepProgress) => {
        onProgress({
          completed: stepProgress.completed,
          total: Math.max(1, stepProgress.total),
          label: stepProgress.stage,
        });
      },
    });

    if (binding.outputKind === "text") {
      const value = textValue(stepResult.text ?? "");
      return {
        inputPayload,
        outputPayload: {
          kind: "text",
          value,
          previewLanguage: stepResult.language ?? detectValueSummary(value).language,
          downloadName: stepResult.downloadName,
        },
        opfsJobIds: stepResult.opfsJobIds,
      };
    }

    return {
      inputPayload,
      outputPayload: {
        kind: "files",
        fileKind: binding.outputKind,
        files: stepResult.files,
      },
      opfsJobIds: stepResult.opfsJobIds,
    };
  }

  if (binding.batchMode === "watermark-pdf") {
    const primaryPayloads = gatherIncomingPayloads(incomingEdges, results, (handle) => handle !== "watermark");
    const watermarkPayloads = gatherIncomingPayloads(incomingEdges, results, (handle) => handle === "watermark");
    const pdfFiles = collectFilesFromPayloads(primaryPayloads, nodeLabel, false, definition, "in");
    if (pdfFiles.length === 0) {
      throw buildMissingInputError(definition, "in", nodeLabel);
    }

    const watermarkFiles = collectFilesFromPayloads(watermarkPayloads, nodeLabel, false, definition, "watermark");
    const isImageWatermark = mergedSettings.watermarkKind === "image";
    const watermarkImage = watermarkFiles[0];
    if (isImageWatermark && !watermarkImage) {
      throw new ToolError(
        "missing-watermark",
        `"${nodeLabel}" is set to Image watermark, so it needs a JPG or PNG image on its "Image" port.`,
        'Connect a JPG or PNG image to the "Image" port, or open the Configure tab and switch Watermark to "Text".',
      );
    }

    const outputFiles: File[] = [];
    const opfsJobIds: string[] = [];

    for (let index = 0; index < pdfFiles.length; index += 1) {
      signal?.throwIfAborted();
      const pdfFile = pdfFiles[index];
      onProgress({
        completed: index,
        total: pdfFiles.length,
        label:
          pdfFiles.length > 1
            ? `Watermarking ${index + 1} of ${pdfFiles.length}: ${pdfFile.name}`
            : `Watermarking ${pdfFile.name}`,
      });

      const batchFiles = isImageWatermark && watermarkImage ? [pdfFile, watermarkImage] : [pdfFile];
      onActiveInput?.(batchFiles, "in");
      try {
        const stepResult = await runner({
          definition,
          binding,
          files: batchFiles,
          settings: mergedSettings,
          signal,
          onProgress: (stepProgress: ToolStepProgress) => {
            onProgress({
              completed: index,
              total: pdfFiles.length,
              label:
                pdfFiles.length > 1 ? `(${index + 1}/${pdfFiles.length}) ${stepProgress.stage}` : stepProgress.stage,
            });
          },
        });

        outputFiles.push(...stepResult.files);
        opfsJobIds.push(...stepResult.opfsJobIds);
      } catch (error) {
        if (
          isImageWatermark &&
          watermarkImage &&
          error instanceof ToolError &&
          error.details?.values?.fileName === watermarkImage.name
        ) {
          onActiveInput?.([watermarkImage], "watermark");
        }
        throw error;
      }
    }

    const inputPayload: NodePayload = {
      kind: "files",
      fileKind: "pdf",
      files: isImageWatermark && watermarkImage ? [...pdfFiles, watermarkImage] : pdfFiles,
    };

    return {
      inputPayload,
      outputPayload: {
        kind: "files",
        fileKind: "pdf",
        files: outputFiles,
      },
      opfsJobIds: [...new Set(opfsJobIds)],
    };
  }

  const incomingPayloads = gatherIncomingPayloads(incomingEdges, results);
  const inputFiles = collectFilesFromPayloads(incomingPayloads, nodeLabel, false, definition, definition.inputs[0]?.id);
  if (inputFiles.length === 0) {
    throw buildMissingInputError(definition, definition.inputs[0]?.id, nodeLabel);
  }

  const inputPayload: NodePayload = {
    kind: "files",
    fileKind: inferFilesKind(inputFiles),
    files: inputFiles,
  };

  if (binding.batchMode === "collect") {
    onActiveInput?.(inputFiles, definition.inputs[0]?.id);
    onProgress({
      completed: 0,
      total: inputFiles.length,
      label: `Running ${definition.name} on ${inputFiles.length} ${inputFiles.length === 1 ? "file" : "files"}`,
    });

    const stepResult = await runner({
      definition,
      binding,
      files: inputFiles,
      settings: mergedSettings,
      signal,
      onProgress: (stepProgress) => {
        onProgress({
          completed: stepProgress.completed,
          total: Math.max(1, stepProgress.total),
          label: stepProgress.stage,
        });
      },
    });

    if (binding.outputKind === "text") {
      const text = stepResult.text ?? "";
      return {
        inputPayload,
        outputPayload: {
          kind: "text",
          value: textValue(text),
          previewLanguage: stepResult.language,
          downloadName: stepResult.downloadName,
        },
        opfsJobIds: stepResult.opfsJobIds,
      };
    }

    return {
      inputPayload,
      outputPayload: {
        kind: "files",
        fileKind: binding.outputKind,
        files: stepResult.files,
      },
      opfsJobIds: stepResult.opfsJobIds,
    };
  }

  // Default: "per-file" fan-out so each input file stays an individual output file.
  const outputFiles: File[] = [];
  const extractedTexts: string[] = [];
  const opfsJobIds: string[] = [];
  let previewLanguage: string | undefined;
  let downloadName: string | undefined;

  for (let index = 0; index < inputFiles.length; index += 1) {
    signal?.throwIfAborted();
    const file = inputFiles[index];
    onActiveInput?.([file], definition.inputs[0]?.id);
    onProgress({
      completed: index,
      total: inputFiles.length,
      label:
        inputFiles.length > 1
          ? `Processing ${index + 1} of ${inputFiles.length}: ${file.name}`
          : `Processing ${file.name}`,
    });

    const stepResult = await runner({
      definition,
      binding,
      files: [file],
      settings: mergedSettings,
      signal,
      onProgress: (stepProgress) => {
        onProgress({
          completed: inputFiles.length === 1 ? stepProgress.completed : index,
          total: inputFiles.length === 1 ? Math.max(1, stepProgress.total) : inputFiles.length,
          label:
            inputFiles.length > 1 ? `(${index + 1}/${inputFiles.length}) ${stepProgress.stage}` : stepProgress.stage,
        });
      },
    });

    opfsJobIds.push(...stepResult.opfsJobIds);
    if (binding.outputKind === "text") {
      if (typeof stepResult.text === "string") {
        extractedTexts.push(stepResult.text);
      }
      previewLanguage ??= stepResult.language;
      downloadName ??= stepResult.downloadName;
    } else {
      outputFiles.push(...stepResult.files);
    }
  }

  if (binding.outputKind === "text") {
    return {
      inputPayload,
      outputPayload: {
        kind: "text",
        value: textValue(extractedTexts.join("\n\n")),
        previewLanguage,
        downloadName,
      },
      opfsJobIds: [...new Set(opfsJobIds)],
    };
  }

  return {
    inputPayload,
    outputPayload: {
      kind: "files",
      fileKind: binding.outputKind,
      files: outputFiles,
    },
    opfsJobIds: [...new Set(opfsJobIds)],
  };
}

/**
 * Executes a v2 Visual Workflow DAG in deterministic topological order with
 * branch-isolated failure handling, disabled-node passthrough, deterministic
 * per-node caching, live progress snapshots, and abort support.
 */
export async function runWorkflow(options: WorkflowRunOptions): Promise<WorkflowRunSnapshot> {
  const { graph, fileInputs, fallbackText, cache, startFromNodeId, signal, onSnapshot } = options;
  const wallStartedAt = Date.now();
  const perfStart = nowMs();

  const sorted = topologicalSort(graph.nodes, graph.edges);
  if (!sorted.ok) {
    const errorResults: Record<string, NodeRunResult> = {};
    for (const node of graph.nodes) {
      errorResults[node.id] = {
        nodeId: node.id,
        status: "error",
        durationMs: 0,
        inputBytes: 0,
        outputBytes: 0,
        error: {
          message: sorted.error,
          recovery: "Remove one of the circular edges so data flows left to right.",
        },
      };
    }
    const cycleSnapshot: WorkflowRunSnapshot = {
      status: "error",
      startedAt: wallStartedAt,
      totalDurationMs: Math.max(0, nowMs() - perfStart),
      results: errorResults,
      executionOrder: graph.nodes.map((node) => node.id),
      failedNodeId: graph.nodes[0]?.id ?? null,
    };
    onSnapshot?.(cycleSnapshot);
    return cycleSnapshot;
  }

  const executionOrder = sorted.order;
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const incomingByNode = new Map<string, WorkflowEdgeRecord[]>();
  const outgoingByNode = new Map<string, string[]>();

  for (const node of graph.nodes) {
    incomingByNode.set(node.id, []);
    outgoingByNode.set(node.id, []);
  }
  for (const edge of graph.edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue;
    incomingByNode.get(edge.target)!.push(edge);
    outgoingByNode.get(edge.source)!.push(edge.target);
  }

  const forceRerunIds =
    startFromNodeId && nodeById.has(startFromNodeId)
      ? collectDownstreamIds(startFromNodeId, outgoingByNode)
      : new Set<string>();

  const results: Record<string, NodeRunResult> = {};
  for (const node of graph.nodes) {
    results[node.id] = {
      nodeId: node.id,
      status: node.disabled ? "disabled" : "queued",
      durationMs: 0,
      inputBytes: 0,
      outputBytes: 0,
    };
  }

  let failedNodeId: string | null = null;

  const emit = (status: WorkflowRunSnapshot["status"]): WorkflowRunSnapshot => {
    const snapshot: WorkflowRunSnapshot = {
      status,
      startedAt: wallStartedAt,
      totalDurationMs: Math.max(0, nowMs() - perfStart),
      results: { ...results },
      executionOrder,
      failedNodeId,
    };
    onSnapshot?.(snapshot);
    return snapshot;
  };

  if (signal?.aborted) {
    return emit("canceled");
  }

  emit("running");

  for (const nodeId of executionOrder) {
    if (signal?.aborted) {
      return emit("canceled");
    }

    const node = nodeById.get(nodeId)!;
    const incomingEdges = incomingByNode.get(nodeId) ?? [];

    // Branch isolation: if any connected upstream node failed or was skipped,
    // skip this node while allowing independent branches to continue running.
    const blockedByUpstream = incomingEdges.some((edge) => {
      const upstreamStatus = results[edge.source]?.status;
      return upstreamStatus === "error" || upstreamStatus === "skipped";
    });

    if (blockedByUpstream) {
      results[nodeId] = {
        nodeId,
        status: "skipped",
        durationMs: 0,
        inputBytes: 0,
        outputBytes: 0,
        outputSummary: "Skipped (upstream node failed)",
      };
      emit("running");
      continue;
    }

    const definition = getNodeDefinition(node.typeId);
    const mergedSettings: Record<string, unknown> = definition
      ? { ...definition.defaultSettings, ...node.settings }
      : { ...node.settings };

    // Disabled transform node acts as a clean passthrough.
    if (node.disabled) {
      const incomingPayloads = gatherIncomingPayloads(incomingEdges, results);
      const passthroughPayload = mergePayloadsForPreview(incomingPayloads);
      const bytes = payloadByteLength(passthroughPayload);
      const summary = summarizePayload(passthroughPayload);
      results[nodeId] = {
        nodeId,
        status: "disabled",
        durationMs: 0,
        inputBytes: bytes,
        outputBytes: bytes,
        inputSummary: summary,
        outputSummary: summary ? `Passthrough · ${summary}` : "Disabled",
        inputPayload: passthroughPayload,
        outputPayload: passthroughPayload,
      };
      emit("running");
      continue;
    }

    if (!definition) {
      failedNodeId ??= nodeId;
      results[nodeId] = {
        nodeId,
        status: "error",
        durationMs: 0,
        inputBytes: 0,
        outputBytes: 0,
        error: {
          message: `Unknown workflow node "${node.typeId}".`,
          recovery: "Remove this node or replace it with a node from the catalog.",
        },
      };
      emit("running");
      continue;
    }

    // Build deterministic cache key from typeId + merged settings + upstream signatures.
    let upstreamSignature: string;
    if (definition.binding.kind === "input-files") {
      const files = fileInputs[nodeId] ?? [];
      upstreamSignature = `input-files:${files.map(fileSignature).join("|")}`;
    } else if (definition.binding.kind === "input-text") {
      const text = resolveInputText(node, mergedSettings, fallbackText);
      upstreamSignature = `input-text:${text.length}:${fnv1aString(text)}`;
    } else {
      upstreamSignature = incomingEdges
        .map(
          (edge) =>
            `${edge.targetHandle}<-${edge.source}:${edge.sourceHandle}:${payloadSignature(results[edge.source]?.outputPayload)}`,
        )
        .join(";");
    }

    const cacheKey = `${node.typeId}|${stableStringify(mergedSettings)}|${upstreamSignature}`;

    if (cache && !forceRerunIds.has(nodeId)) {
      const cached = cache.get(nodeId);
      if (
        cached &&
        cached.cacheKey === cacheKey &&
        (cached.result.status === "done" || cached.result.status === "cached")
      ) {
        results[nodeId] = {
          ...cached.result,
          status: "cached",
          durationMs: 0,
          progress: undefined,
          error: undefined,
        };
        emit("running");
        continue;
      }
    }

    // Mark node as running before executing.
    const incomingPreviewPayload = mergePayloadsForPreview(gatherIncomingPayloads(incomingEdges, results));
    results[nodeId] = {
      nodeId,
      status: "running",
      durationMs: 0,
      inputBytes: payloadByteLength(incomingPreviewPayload),
      outputBytes: 0,
      inputSummary: summarizePayload(incomingPreviewPayload),
      inputPayload: incomingPreviewPayload,
      progress: { completed: 0, total: 1, label: `Running ${definition.name}…` },
    };
    emit("running");

    const nodeStart = nowMs();
    const nodeLabel = node.label?.trim() || definition.name;
    let activeFiles: readonly File[] | undefined;
    let activePortId: string | undefined;

    try {
      let inputPayload: NodePayload | undefined = incomingPreviewPayload;
      let outputPayload: NodePayload;
      let opfsJobIds: readonly string[] = [];

      const binding = definition.binding;

      if (binding.kind === "input-text") {
        const text = resolveInputText(node, mergedSettings, fallbackText);
        const value = textValue(text);
        inputPayload = undefined;
        outputPayload = {
          kind: "text",
          value,
          previewLanguage: detectValueSummary(value).language,
        };
      } else if (binding.kind === "input-files") {
        const files = fileInputs[nodeId] ?? [];
        if (files.length === 0) {
          throw new ToolError(
            "no-files",
            `No files selected for "${nodeLabel}".`,
            "Open the Configure tab (or Workflow results) to drop or choose one or more files, then run again.",
          );
        }
        inputPayload = undefined;
        outputPayload = {
          kind: "files",
          fileKind: inferFilesKind(files),
          files: [...files],
        };
      } else if (binding.kind === "data-op") {
        const operation = getOperation(binding.opId);
        if (!operation) {
          throw new ToolError(
            "unknown-operation",
            `Unknown data operation "${binding.opId}".`,
            "Remove this node or replace it with another data operation from the catalog.",
          );
        }
        const incomingPayloads = gatherIncomingPayloads(incomingEdges, results);
        if (incomingPayloads.length === 0) {
          throw buildMissingInputError(definition, definition.inputs[0]?.id, nodeLabel);
        }
        inputPayload = mergePayloadsForPreview(incomingPayloads)!;
        let inputValue: PipelineValue;
        if (inputPayload.kind === "text") {
          inputValue = inputPayload.value;
        } else {
          const firstFile = inputPayload.files[0];
          if (!firstFile) {
            throw new ToolError(
              "empty-input",
              `"${nodeLabel}" received an empty file batch on its "${definition.inputs[0]?.label ?? "Input"}" port.`,
              "Provide a non-empty file or connect a Text / Data Input node.",
            );
          }
          if (!BINARY_CAPABLE_DATA_OPS.has(binding.opId) && isLikelyBinaryFile(firstFile)) {
            throw buildWrongKindError({
              definition,
              nodeLabel,
              portId: definition.inputs[0]?.id,
              expected: "text",
              receivedPayload: inputPayload,
            });
          }
          inputValue = bytesValue(new Uint8Array(await firstFile.arrayBuffer()));
        }

        const params: OperationParams = { ...getDefaultParams(operation) };
        for (const [key, value] of Object.entries(mergedSettings)) {
          if (
            typeof value === "string" ||
            (typeof value === "number" && Number.isFinite(value)) ||
            typeof value === "boolean"
          ) {
            params[key] = value;
          }
        }
        signal?.throwIfAborted();
        const nextValue = await operation.execute(inputValue, params);
        signal?.throwIfAborted();
        outputPayload = {
          kind: "text",
          value: nextValue,
          previewLanguage: detectValueSummary(nextValue).language,
        };
      } else if (binding.kind === "native") {
        if (isFlowHandlerId(binding.handlerId)) {
          const primaryPayloads = gatherIncomingPayloads(incomingEdges, results, (handle) => handle !== "secondary");
          const secondaryPayloads = gatherIncomingPayloads(incomingEdges, results, (handle) => handle === "secondary");
          if (primaryPayloads.length === 0) {
            throw buildMissingInputError(definition, definition.inputs[0]?.id, nodeLabel);
          }
          inputPayload = mergePayloadsForPreview([...primaryPayloads, ...secondaryPayloads])!;
          outputPayload = await runFlowNativeNode({
            handlerId: binding.handlerId,
            primaryPayloads,
            secondaryPayloads,
            settings: mergedSettings,
            signal,
          });
        } else {
          const incomingPayloads = gatherIncomingPayloads(incomingEdges, results);
          if (incomingPayloads.length === 0) {
            throw buildMissingInputError(definition, definition.inputs[0]?.id, nodeLabel);
          }
          inputPayload = mergePayloadsForPreview(incomingPayloads)!;
          if (inputPayload.kind === "files") {
            activeFiles = inputPayload.files;
            activePortId = definition.inputs[0]?.id;
          }
          outputPayload = await runNativeNodeStep(binding.handlerId, inputPayload, mergedSettings, signal);
        }
      } else if (binding.kind === "tool-worker" || binding.kind === "tool-main") {
        const toolOutcome = await executeToolNode({
          nodeLabel,
          definition,
          binding,
          incomingEdges,
          results,
          mergedSettings,
          signal,
          onActiveInput: (files, portId) => {
            activeFiles = files;
            activePortId = portId;
          },
          onProgress: (info) => {
            if (signal?.aborted) return;
            results[nodeId] = {
              ...results[nodeId],
              progress: info,
            };
            emit("running");
          },
        });
        inputPayload = toolOutcome.inputPayload;
        outputPayload = toolOutcome.outputPayload;
        opfsJobIds = toolOutcome.opfsJobIds;
      } else if (binding.kind === "output-zip") {
        const incomingPayloads = gatherIncomingPayloads(incomingEdges, results);
        const filesToZip = collectFilesFromPayloads(incomingPayloads, nodeLabel, true, definition, "in");
        if (filesToZip.length === 0) {
          throw buildMissingInputError(definition, "in", nodeLabel);
        }
        inputPayload = {
          kind: "files",
          fileKind: inferFilesKind(filesToZip),
          files: filesToZip,
        };
        const rawArchiveName =
          typeof mergedSettings.archiveName === "string"
            ? mergedSettings.archiveName
            : typeof mergedSettings.fileName === "string"
              ? mergedSettings.fileName
              : typeof mergedSettings.name === "string"
                ? mergedSettings.name
                : "workflow-bundle.zip";
        const zipFile = await buildBundleZip(filesToZip, rawArchiveName);
        outputPayload = {
          kind: "files",
          fileKind: "any-file",
          files: [zipFile],
        };
      } else {
        // binding.kind === "output-preview"
        const incomingPayloads = gatherIncomingPayloads(incomingEdges, results);
        const merged = mergePayloadsForPreview(incomingPayloads);
        if (!merged) {
          throw buildMissingInputError(definition, "in", nodeLabel);
        }
        inputPayload = merged;
        outputPayload = merged;
      }

      if (signal?.aborted) {
        cleanupUnreferencedJobIds(opfsJobIds, results, cache);
        return emit("canceled");
      }

      const durationMs = Math.max(0, nowMs() - nodeStart);
      const inputBytes = payloadByteLength(inputPayload);
      const outputBytes = payloadByteLength(outputPayload);

      const nodeResult: NodeRunResult = {
        nodeId,
        status: "done",
        durationMs,
        inputBytes,
        outputBytes,
        inputSummary: summarizePayload(inputPayload),
        outputSummary: summarizePayload(outputPayload),
        inputPayload,
        outputPayload,
        cacheKey,
        ...(opfsJobIds.length > 0 ? { opfsJobIds } : {}),
      };

      const previousCached = cache?.get(nodeId);
      results[nodeId] = nodeResult;
      cache?.set(nodeId, { cacheKey, result: nodeResult });
      if (previousCached) {
        cleanupUnreferencedJobIds(previousCached.result.opfsJobIds, results, cache);
      }

      emit("running");
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) {
        results[nodeId] = {
          ...results[nodeId],
          status: "idle",
          progress: undefined,
        };
        return emit("canceled");
      }

      const durationMs = Math.max(0, nowMs() - nodeStart);
      failedNodeId ??= nodeId;
      const previousCached = cache?.get(nodeId);
      cache?.delete(nodeId);
      const hasSecondaryConnection = incomingEdges.some((edge) => edge.targetHandle === "secondary");

      results[nodeId] = {
        nodeId,
        status: "error",
        durationMs,
        inputBytes: payloadByteLength(incomingPreviewPayload),
        outputBytes: 0,
        inputSummary: summarizePayload(incomingPreviewPayload),
        inputPayload: incomingPreviewPayload,
        error: formatNodeError(error, {
          node,
          definition,
          incomingPayload: incomingPreviewPayload,
          activeFiles,
          activePortId,
          mergedSettings,
          hasSecondaryConnection,
        }),
      };

      if (previousCached) {
        cleanupUnreferencedJobIds(previousCached.result.opfsJobIds, results, cache);
      }

      emit("running");
    }
  }

  return emit(failedNodeId ? "error" : "done");
}

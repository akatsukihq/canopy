import { formatBytes } from "../../utils/bytes.ts";
import type { StoredToolArtifact } from "../../lib/tool-framework/artifacts.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun, type ToolRunContext } from "../../lib/tool-framework/run.ts";
import { detectValueSummary } from "./detect.ts";
import { parseRecipeJson, runPipeline } from "./engine.ts";
import { getNodeDefinition } from "./nodeCatalog.ts";
import { bytesValue, formatHexDump, textValue, type PipelineValue } from "./operations.ts";
import { cleanupWorkflowArtifacts, runWorkflow } from "./workflowEngine.ts";
import {
  parseWorkflowJson,
  type NodePayload,
  type WorkflowGraph,
  type WorkflowRunSnapshot,
} from "../../lib/workflow/workflowTypes.ts";

export type DataPipelineSettings = {
  readonly recipeJson?: string;
  readonly workflowJson?: string;
};

function downloadNameForLanguage(language?: string): string {
  if (language === "json") return "pipeline-output.json";
  if (language === "yaml") return "pipeline-output.yaml";
  if (language === "csv") return "pipeline-output.csv";
  if (language === "html") return "pipeline-output.html";
  if (language === "markdown") return "pipeline-output.md";
  return "pipeline-output.txt";
}

function isV2WorkflowJson(raw: unknown): boolean {
  if (raw === undefined || raw === null || raw === "") return false;
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || !trimmed.startsWith("{")) return false;
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return false;
    }
  }
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    !Array.isArray(candidate) &&
    Array.isArray((candidate as { nodes?: unknown }).nodes)
  );
}

function selectPrimaryOutputPayload(graph: WorkflowGraph, snapshot: WorkflowRunSnapshot): NodePayload | undefined {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));

  // Prefer the last executed explicit output node (output.zip / output.preview).
  for (let index = snapshot.executionOrder.length - 1; index >= 0; index -= 1) {
    const nodeId = snapshot.executionOrder[index];
    const node = nodeById.get(nodeId);
    const result = snapshot.results[nodeId];
    if (!node || !result?.outputPayload) continue;
    const binding = getNodeDefinition(node.typeId)?.binding;
    if (
      binding?.kind === "output-preview" ||
      binding?.kind === "output-zip" ||
      node.typeId === "output.preview" ||
      node.typeId === "output.zip"
    ) {
      return result.outputPayload;
    }
  }

  // Fallback: last executed node in topological order that produced output.
  for (let index = snapshot.executionOrder.length - 1; index >= 0; index -= 1) {
    const result = snapshot.results[snapshot.executionOrder[index]];
    if (result?.outputPayload) return result.outputPayload;
  }

  return undefined;
}

async function runV2Workflow(ctx: ToolRunContext<DataPipelineSettings>, rawWorkflow: unknown): Promise<ToolResult> {
  const parsed = parseWorkflowJson(rawWorkflow);
  if (!parsed.ok) {
    throw new ToolError("invalid-workflow", parsed.error, "Check the workflow JSON syntax or reset the workflow.");
  }

  const graph = parsed.graph;
  const sourceFiles = ctx.input.files.map((entry) => entry.source);
  const fileInputs: Record<string, readonly File[]> = {};
  for (const node of graph.nodes) {
    const binding = getNodeDefinition(node.typeId)?.binding;
    if (binding?.kind === "input-files" || node.typeId === "input.files") {
      fileInputs[node.id] = sourceFiles;
    }
  }

  ctx.signal.throwIfAborted();
  const snapshot = await runWorkflow({
    graph,
    fileInputs,
    fallbackText: ctx.input.text,
    signal: ctx.signal,
  });

  try {
    ctx.signal.throwIfAborted();

    if (snapshot.status === "canceled") {
      throw new DOMException("Workflow canceled.", "AbortError");
    }

    if (snapshot.status === "error") {
      const failedNode = snapshot.failedNodeId ? snapshot.results[snapshot.failedNodeId] : undefined;
      const nodeRecord = snapshot.failedNodeId
        ? graph.nodes.find((entry) => entry.id === snapshot.failedNodeId)
        : undefined;
      const nodeLabel =
        nodeRecord?.label ?? (nodeRecord ? getNodeDefinition(nodeRecord.typeId)?.name : undefined) ?? "Workflow node";
      const reason = failedNode?.error?.message ?? "Workflow execution failed.";
      throw new ToolError("workflow-node-failed", `${nodeLabel}: ${reason}`, failedNode?.error?.recovery);
    }

    const completedNodes = Object.values(snapshot.results).filter(
      (result) => result.status === "done" || result.status === "cached",
    ).length;
    const payload = selectPrimaryOutputPayload(graph, snapshot);

    const inputBytes =
      ctx.input.files.reduce((sum, file) => sum + file.size, 0) || new TextEncoder().encode(ctx.input.text).byteLength;

    if (!payload) {
      return {
        render: "text",
        text: ctx.input.text,
        downloadName: "workflow-output.txt",
        stats: [
          { label: "Nodes run", value: `${completedNodes} / ${graph.nodes.length}` },
          { label: "Duration", value: `${snapshot.totalDurationMs.toFixed(1)} ms` },
        ],
      };
    }

    if (payload.kind === "files") {
      const artifacts: StoredToolArtifact[] = [];
      let outputBytes = 0;
      for (const file of payload.files) {
        ctx.signal.throwIfAborted();
        const written = await ctx.writeArtifact({
          name: file.name,
          mime: file.type || "application/octet-stream",
          source: file,
        });
        artifacts.push(written);
        outputBytes += written.size;
      }

      return {
        render: "files",
        files: artifacts,
        inputBytes,
        outputBytes,
        stats: [
          { label: "Nodes run", value: `${completedNodes} / ${graph.nodes.length}` },
          { label: "Output files", value: `${artifacts.length}` },
          { label: "Output size", value: formatBytes(outputBytes) },
          { label: "Duration", value: `${snapshot.totalDurationMs.toFixed(1)} ms` },
        ],
      };
    }

    if (payload.value.kind === "bytes") {
      const detected = detectValueSummary(payload.value);
      const outputBytes = payload.value.bytes.byteLength;
      const artifact = await ctx.writeArtifact({
        name: payload.downloadName || "workflow-output.bin",
        mime: "application/octet-stream",
        source: payload.value.bytes,
      });
      return {
        render: "files",
        files: [artifact],
        inputBytes,
        outputBytes,
        stats: [
          { label: "Nodes run", value: `${completedNodes} / ${graph.nodes.length}` },
          { label: "Input size", value: formatBytes(inputBytes) },
          { label: "Output size", value: formatBytes(outputBytes) },
          { label: "Duration", value: `${snapshot.totalDurationMs.toFixed(1)} ms` },
        ],
        verdict: {
          level: "ok",
          label: `${detected.label} output`,
          detail: `${formatBytes(outputBytes)} binary output ready to download. Hex preview shown below.`,
        },
        sections: [
          {
            title: "Hex dump preview",
            body: {
              render: "text",
              text: formatHexDump(payload.value.bytes),
              downloadName: "workflow-hexdump.txt",
            },
          },
        ],
      };
    }

    const detected = detectValueSummary(payload.value);
    const language = payload.previewLanguage ?? detected.language;
    const outputBytes = new TextEncoder().encode(payload.value.text).byteLength;

    return {
      render: "text",
      text: payload.value.text,
      language,
      downloadName: payload.downloadName ?? downloadNameForLanguage(language),
      stats: [
        { label: "Nodes run", value: `${completedNodes} / ${graph.nodes.length}` },
        { label: "Input size", value: formatBytes(inputBytes) },
        { label: "Output size", value: formatBytes(outputBytes) },
        { label: "Duration", value: `${snapshot.totalDurationMs.toFixed(1)} ms` },
      ],
    };
  } finally {
    await cleanupWorkflowArtifacts(snapshot);
  }
}

export const run: ToolRun<DataPipelineSettings> = async (ctx): Promise<ToolResult> => {
  const workflowJson = ctx.settings?.workflowJson;
  if (typeof workflowJson === "string" && workflowJson.trim().length > 0) {
    return runV2Workflow(ctx, workflowJson);
  }
  if (isV2WorkflowJson(ctx.settings?.recipeJson)) {
    return runV2Workflow(ctx, ctx.settings?.recipeJson);
  }

  const parsed = parseRecipeJson(ctx.settings?.recipeJson);
  if (!parsed.ok) {
    throw new ToolError("invalid-recipe", parsed.error, "Check the recipe JSON syntax or reset the pipeline.");
  }

  let inputValue: PipelineValue;
  const firstFile = ctx.input.files[0];
  if (firstFile && !ctx.input.text) {
    const buffer = await firstFile.source.arrayBuffer();
    inputValue = bytesValue(new Uint8Array(buffer));
  } else {
    inputValue = textValue(ctx.input.text);
  }

  ctx.signal.throwIfAborted();
  const trace = await runPipeline(inputValue, parsed.steps, ctx.signal);
  ctx.signal.throwIfAborted();

  if (trace.failedStepId) {
    const failed = trace.steps.find((step) => step.stepId === trace.failedStepId);
    const stepName = failed?.opName ?? "Pipeline step";
    const reason = failed?.error?.message ?? "Operation failed.";
    throw new ToolError("pipeline-step-failed", `${stepName}: ${reason}`, failed?.error?.recovery);
  }

  const stats = [
    { label: "Steps run", value: `${trace.executedCount} / ${parsed.steps.length}` },
    { label: "Input size", value: formatBytes(trace.inputBytes) },
    { label: "Output size", value: formatBytes(trace.finalBytes) },
    { label: "Duration", value: `${trace.totalDurationMs.toFixed(1)} ms` },
  ] as const;

  const breakpointStep = trace.stoppedAtBreakpointStepId
    ? trace.steps.find((step) => step.stepId === trace.stoppedAtBreakpointStepId)
    : undefined;

  if (trace.finalValue.kind === "bytes") {
    const detected = detectValueSummary(trace.finalValue);
    const artifact = await ctx.writeArtifact({
      name: "pipeline-output.bin",
      mime: "application/octet-stream",
      source: trace.finalValue.bytes,
    });
    return {
      render: "files",
      files: [artifact],
      inputBytes: trace.inputBytes,
      outputBytes: trace.finalBytes,
      stats,
      verdict: {
        level: breakpointStep ? "warn" : "ok",
        label: breakpointStep ? `Stopped at breakpoint (${breakpointStep.opName})` : `${detected.label} output`,
        detail: `${formatBytes(trace.finalBytes)} binary output ready to download. Hex preview shown below.`,
      },
      sections: [
        {
          title: "Hex dump preview",
          body: {
            render: "text",
            text: formatHexDump(trace.finalValue.bytes),
            downloadName: "pipeline-hexdump.txt",
          },
        },
      ],
    };
  }

  const detected = detectValueSummary(trace.finalValue);
  return {
    render: "text",
    text: trace.finalValue.text,
    language: detected.language,
    downloadName: downloadNameForLanguage(detected.language),
    stats,
    ...(breakpointStep
      ? {
          verdict: {
            level: "warn" as const,
            label: `Stopped at breakpoint (${breakpointStep.opName})`,
            detail: "Remaining pipeline steps were skipped so you can inspect this intermediate output.",
          },
        }
      : {}),
  };
};

export default run;

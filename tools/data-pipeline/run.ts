import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { detectValueSummary } from "./detect.ts";
import { parseRecipeJson, runPipeline } from "./engine.ts";
import { bytesValue, formatBytes, formatHexDump, textValue, type PipelineValue } from "./operations.ts";

export type DataPipelineSettings = {
  readonly recipeJson?: string;
};

function downloadNameForLanguage(language?: string): string {
  if (language === "json") return "pipeline-output.json";
  if (language === "yaml") return "pipeline-output.yaml";
  if (language === "csv") return "pipeline-output.csv";
  if (language === "html") return "pipeline-output.html";
  return "pipeline-output.txt";
}

export const run: ToolRun<DataPipelineSettings> = async (ctx): Promise<ToolResult> => {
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

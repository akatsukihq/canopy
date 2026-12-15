/**
 * The main-thread host: turns a tool's spec plus its `run.ts` into the
 * `execute` member of the existing `ToolRuntimeSpec`, so `useToolRuntime` and
 * `UniversalWorkbench` consume it unchanged. No new runtime.
 *
 * The runtime holds settings as flat scalars; `parseSettings` is what turns
 * them into the tool's declared setting types, so a run never sees raw UI
 * state. Nothing here may import a worker-only dependency: this module is
 * bundled into the main thread.
 */

import type { ToolExecutionOutcome, ToolRuntimeSpec, ToolSettings } from "@/lib/tool-runtime/types";

import { cleanupArtifactJobWithRetry, createArtifactWriter } from "./artifacts";
import { assertRunnableFiles } from "./fileGuard";
import { assertRunnableText } from "./inputGuard";
import type { ToolResult } from "./result";
import type { ToolRun, ToolRunInput, ToolRunProgress } from "./run";
import { parseSettings, type SettingsOf, type SettingsSpec } from "./settings";
import type { ToolSpec } from "./spec";

export type ToolExecute = ToolRuntimeSpec<ToolRunInput, ToolSettings, ToolResult>["execute"];

export function createExecute<S extends SettingsSpec>(spec: ToolSpec<S>, run: ToolRun<SettingsOf<S>>): ToolExecute {
  return async (
    input: ToolRunInput,
    settings: ToolSettings,
    signal: AbortSignal,
    onProgress?: (progress: ToolRunProgress) => void,
  ): Promise<ToolExecutionOutcome<ToolResult>> => {
    signal.throwIfAborted();
    if (spec.input.kind === "files") {
      await assertRunnableFiles(spec, input.files, signal);
    } else {
      assertRunnableText(spec, input);
    }
    const jobId = crypto.randomUUID();
    const writer = createArtifactWriter(jobId, { signal });
    const reportProgress = (progress: ToolRunProgress): void => {
      if (!signal.aborted) onProgress?.(progress);
    };
    try {
      const result = await run({
        input,
        settings: parseSettings(spec.settings, settings),
        signal,
        progress: reportProgress,
        writeArtifact: writer.write,
      });
      signal.throwIfAborted();
      return { result, artifacts: result.artifacts, facts: result.stats };
    } catch (error) {
      await cleanupArtifactJobWithRetry(jobId).catch(() => undefined);
      throw error;
    }
  };
}

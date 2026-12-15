import { ToolError } from "../../lib/tool-framework/run.ts";
import {
  getDefaultParams,
  getOperation,
  PipelineOperationError,
  valueByteLength,
  type OperationParams,
  type OperationParamValue,
  type PipelineValue,
} from "./operations.ts";

export type RecipeStep = {
  readonly id: string;
  readonly opId: string;
  readonly params: OperationParams;
  readonly disabled?: boolean;
  readonly breakpoint?: boolean;
};

export type StepStatus = "ok" | "error" | "disabled" | "skipped";

export type StepError = {
  readonly message: string;
  readonly recovery?: string;
};

export type StepTrace = {
  readonly stepId: string;
  readonly opId: string;
  readonly opName: string;
  readonly status: StepStatus;
  readonly durationMs: number;
  readonly inputBytes: number;
  readonly outputBytes: number;
  readonly inputKind: PipelineValue["kind"];
  readonly outputKind: PipelineValue["kind"];
  readonly inputValue?: PipelineValue;
  readonly value?: PipelineValue;
  readonly error?: StepError;
  readonly hitBreakpoint?: boolean;
};

export type PipelineTrace = {
  readonly input: PipelineValue;
  readonly inputBytes: number;
  readonly steps: readonly StepTrace[];
  readonly finalValue: PipelineValue;
  readonly finalBytes: number;
  readonly totalDurationMs: number;
  readonly executedCount: number;
  readonly failedStepId: string | null;
  readonly stoppedAtBreakpointStepId: string | null;
};

let stepCounter = 0;

export function nextStepId(): string {
  stepCounter += 1;
  return `step-${Date.now().toString(36)}-${stepCounter.toString(36)}`;
}

export function createRecipeStep(
  opId: string,
  paramsOverride?: Partial<OperationParams>,
  options?: { id?: string; disabled?: boolean; breakpoint?: boolean },
): RecipeStep {
  const operation = getOperation(opId);
  const defaults = operation ? getDefaultParams(operation) : {};
  const params: OperationParams = { ...defaults };
  if (paramsOverride) {
    for (const [key, value] of Object.entries(paramsOverride)) {
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        params[key] = value;
      }
    }
  }
  return {
    id: options?.id ?? nextStepId(),
    opId,
    params,
    ...(options?.disabled ? { disabled: true } : {}),
    ...(options?.breakpoint ? { breakpoint: true } : {}),
  };
}

export type ParsedRecipeResult =
  { readonly ok: true; readonly steps: RecipeStep[] } | { readonly ok: false; readonly error: string };

function isParamValue(value: unknown): value is OperationParamValue {
  return (
    typeof value === "string" || (typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean"
  );
}

export function parseRecipeJson(raw: unknown): ParsedRecipeResult {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, steps: [] };
  }

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, steps: [] };
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: "Recipe JSON is not valid JSON. Check brackets, quotes, and commas." };
    }
  }

  const candidateSteps = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { steps?: unknown }).steps)
      ? (parsed as { steps: unknown[] }).steps
      : null;

  if (!candidateSteps) {
    return { ok: false, error: 'Recipe JSON must be an array of steps or an object with a "steps" array.' };
  }

  const steps: RecipeStep[] = [];
  const usedIds = new Set<string>();

  for (let index = 0; index < candidateSteps.length; index += 1) {
    const entry = candidateSteps[index];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { ok: false, error: `Step #${index + 1} must be an object with an "opId" string.` };
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.opId !== "string" || !record.opId.trim()) {
      return { ok: false, error: `Step #${index + 1} is missing a valid "opId".` };
    }
    const opId = record.opId.trim();
    const operation = getOperation(opId);
    const params: OperationParams = operation ? getDefaultParams(operation) : {};
    if (record.params && typeof record.params === "object" && !Array.isArray(record.params)) {
      for (const [key, value] of Object.entries(record.params as Record<string, unknown>)) {
        if (isParamValue(value)) params[key] = value;
      }
    }

    let id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : `step-${index + 1}`;
    while (usedIds.has(id)) {
      id = `${id}-${index + 1}`;
    }
    usedIds.add(id);

    steps.push({
      id,
      opId,
      params,
      ...(record.disabled === true ? { disabled: true } : {}),
      ...(record.breakpoint === true ? { breakpoint: true } : {}),
    });
  }

  return { ok: true, steps };
}

export function serializeRecipe(steps: readonly RecipeStep[]): string {
  const compact = steps.map((step) => ({
    id: step.id,
    opId: step.opId,
    params: step.params,
    ...(step.disabled ? { disabled: true } : {}),
    ...(step.breakpoint ? { breakpoint: true } : {}),
  }));
  return JSON.stringify(compact);
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function extractStepError(error: unknown): StepError {
  if (error instanceof PipelineOperationError) {
    return { message: error.message, recovery: error.recovery };
  }
  if (error instanceof ToolError) {
    return { message: error.message, recovery: error.recovery };
  }
  if (error instanceof Error) {
    return {
      message: error.message || "Operation failed.",
      recovery: "Check the step parameters and inspect the previous step's output.",
    };
  }
  return {
    message: "Operation failed unexpectedly.",
    recovery: "Check the step parameters and inspect the previous step's output.",
  };
}

export async function runPipeline(
  input: PipelineValue,
  steps: readonly RecipeStep[],
  signal?: AbortSignal,
): Promise<PipelineTrace> {
  const startedAt = nowMs();
  const inputBytes = valueByteLength(input);
  let currentValue: PipelineValue = input;
  let currentBytes = inputBytes;

  const traces: StepTrace[] = [];
  let executedCount = 0;
  let failedStepId: string | null = null;
  let stoppedAtBreakpointStepId: string | null = null;

  for (const step of steps) {
    signal?.throwIfAborted();
    const operation = getOperation(step.opId);
    const opName = operation?.name ?? step.opId;

    if (failedStepId !== null || stoppedAtBreakpointStepId !== null) {
      traces.push({
        stepId: step.id,
        opId: step.opId,
        opName,
        status: "skipped",
        durationMs: 0,
        inputBytes: currentBytes,
        outputBytes: currentBytes,
        inputKind: currentValue.kind,
        outputKind: currentValue.kind,
      });
      continue;
    }

    if (step.disabled) {
      traces.push({
        stepId: step.id,
        opId: step.opId,
        opName,
        status: "disabled",
        durationMs: 0,
        inputBytes: currentBytes,
        outputBytes: currentBytes,
        inputKind: currentValue.kind,
        outputKind: currentValue.kind,
        inputValue: currentValue,
        value: currentValue,
      });
      continue;
    }

    if (!operation) {
      failedStepId = step.id;
      traces.push({
        stepId: step.id,
        opId: step.opId,
        opName,
        status: "error",
        durationMs: 0,
        inputBytes: currentBytes,
        outputBytes: currentBytes,
        inputKind: currentValue.kind,
        outputKind: currentValue.kind,
        inputValue: currentValue,
        error: {
          message: `Unknown operation "${step.opId}".`,
          recovery: "Remove this step or replace it with an operation from the catalog.",
        },
      });
      continue;
    }

    const mergedParams: OperationParams = { ...getDefaultParams(operation), ...step.params };
    const stepStart = nowMs();
    try {
      const nextValue = await operation.execute(currentValue, mergedParams);
      const durationMs = Math.max(0, nowMs() - stepStart);
      const nextBytes = valueByteLength(nextValue);
      const hitBreakpoint = step.breakpoint === true;

      executedCount += 1;
      traces.push({
        stepId: step.id,
        opId: step.opId,
        opName: operation.name,
        status: "ok",
        durationMs,
        inputBytes: currentBytes,
        outputBytes: nextBytes,
        inputKind: currentValue.kind,
        outputKind: nextValue.kind,
        inputValue: currentValue,
        value: nextValue,
        ...(hitBreakpoint ? { hitBreakpoint: true } : {}),
      });

      currentValue = nextValue;
      currentBytes = nextBytes;
      if (hitBreakpoint) {
        stoppedAtBreakpointStepId = step.id;
      }
    } catch (error) {
      const durationMs = Math.max(0, nowMs() - stepStart);
      failedStepId = step.id;
      traces.push({
        stepId: step.id,
        opId: step.opId,
        opName: operation.name,
        status: "error",
        durationMs,
        inputBytes: currentBytes,
        outputBytes: currentBytes,
        inputKind: currentValue.kind,
        outputKind: currentValue.kind,
        inputValue: currentValue,
        error: extractStepError(error),
      });
    }
  }

  return {
    input,
    inputBytes,
    steps: traces,
    finalValue: currentValue,
    finalBytes: currentBytes,
    totalDurationMs: Math.max(0, nowMs() - startedAt),
    executedCount,
    failedStepId,
    stoppedAtBreakpointStepId,
  };
}

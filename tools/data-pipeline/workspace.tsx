"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowRight,
  Binary,
  Check,
  ChevronDown,
  CircleAlert,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileJson,
  FileUp,
  GripVertical,
  PauseCircle,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { type ChangeEvent, type CSSProperties, type DragEvent, useEffect, useRef, useState } from "react";

import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Caption,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Muted,
  Popover,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Select,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { diffLines } from "@/lib/devtools/shared/line-diff";
import type { ToolDiffLine } from "@/lib/tool-framework/result";

import { detectValueSummary, STARTER_RECIPES, suggestNextOperations, type NextStepSuggestion } from "./detect";
import {
  createRecipeStep,
  parseRecipeJson,
  runPipeline,
  serializeRecipe,
  type PipelineTrace,
  type RecipeStep,
  type StepTrace,
} from "./engine";
import {
  bytesValue,
  formatBytes,
  formatHexDump,
  getOperation,
  OPERATION_GROUPS,
  OPERATIONS,
  textValue,
  toArrayBuffer,
  valueByteLength,
  type OperationDefinition,
  type OperationGroup,
  type OperationParamValue,
  type PipelineValue,
} from "./operations";

const MAX_FILE_BYTES = 5 * 1024 * 1024;

type InspectorTab = "final" | "step" | "diff";

type BinaryInputState = {
  readonly name: string;
  readonly bytes: Uint8Array;
};

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 100);
}

function downloadPipelineValue(value: PipelineValue, language?: string) {
  if (value.kind === "bytes") {
    const blob = new Blob([toArrayBuffer(value.bytes)], { type: "application/octet-stream" });
    downloadBlob(blob, "pipeline-output.bin");
    return;
  }
  const ext =
    language === "json"
      ? "json"
      : language === "yaml"
        ? "yaml"
        : language === "csv"
          ? "csv"
          : language === "html"
            ? "html"
            : "txt";
  const blob = new Blob([value.text], { type: "text/plain;charset=utf-8" });
  downloadBlob(blob, `pipeline-output.${ext}`);
}

function isLikelyBinaryBytes(bytes: Uint8Array): boolean {
  const sampleLength = Math.min(bytes.length, 4096);
  if (sampleLength === 0) return false;
  let nonPrintable = 0;
  for (let index = 0; index < sampleLength; index += 1) {
    const byte = bytes[index];
    if (byte === 0) return true;
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) nonPrintable += 1;
  }
  if (nonPrintable / sampleLength > 0.1) return true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, sampleLength));
    return false;
  } catch {
    return true;
  }
}

function valueToDisplayText(value: PipelineValue): string {
  return value.kind === "text" ? value.text : formatHexDump(value.bytes);
}

function StepStatusPill({ trace }: { trace?: StepTrace }) {
  if (!trace) return null;
  if (trace.status === "error") {
    return (
      <Badge className="h-5 px-1.5 text-[10px]" variant="destructive">
        Error
      </Badge>
    );
  }
  if (trace.status === "disabled") {
    return (
      <Badge className="h-5 px-1.5 text-[10px] text-muted-foreground" variant="outline">
        Disabled
      </Badge>
    );
  }
  if (trace.status === "skipped") {
    return (
      <Badge className="h-5 px-1.5 text-[10px] text-muted-foreground" variant="outline">
        Skipped
      </Badge>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
      {trace.hitBreakpoint ? <span className="font-sans font-semibold text-amber-700">Paused ·</span> : null}
      <span>{formatBytes(trace.outputBytes)}</span>
      {trace.outputKind === "bytes" ? <span className="font-sans font-semibold text-primary">BIN</span> : null}
      <span className="text-muted-foreground/70">{trace.durationMs.toFixed(1)}ms</span>
    </span>
  );
}

function SortableStepCard({
  index,
  step,
  trace,
  selected,
  disabledWorkspace,
  onSelect,
  onParamChange,
  onToggleDisabled,
  onToggleBreakpoint,
  onRemove,
}: {
  index: number;
  step: RecipeStep;
  trace?: StepTrace;
  selected: boolean;
  disabledWorkspace?: boolean;
  onSelect: () => void;
  onParamChange: (key: string, value: OperationParamValue) => void;
  onToggleDisabled: () => void;
  onToggleBreakpoint: () => void;
  onRemove: () => void;
}) {
  const { attributes, isDragging, listeners, setActivatorNodeRef, setNodeRef, transform, transition } = useSortable({
    disabled: disabledWorkspace,
    id: step.id,
  });

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 20 : undefined,
  };

  const operation = getOperation(step.opId);
  const isError = trace?.status === "error";
  const isDisabled = step.disabled === true;
  const isSkipped = trace?.status === "skipped";

  return (
    <li className="list-none" ref={setNodeRef} style={style}>
      <div
        className={cn(
          "rounded-lg border bg-card transition-[border-color,box-shadow,opacity]",
          selected
            ? "border-primary ring-1 ring-primary/35 shadow-xs"
            : isError
              ? "border-destructive/60 bg-destructive/[0.03]"
              : "border-border hover:border-border/90",
          (isDisabled || isSkipped) && !selected && "opacity-65",
          isDragging && "shadow-md ring-2 ring-primary/30",
        )}
        onClick={onSelect}
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            onSelect();
          }
        }}
        role="button"
        tabIndex={0}
      >
        <div className="flex items-center gap-1.5 px-2 py-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                {...attributes}
                {...listeners}
                aria-label={`Reorder step ${index + 1}: ${operation?.name ?? step.opId}`}
                className="grid size-6 shrink-0 cursor-grab touch-none place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
                disabled={disabledWorkspace}
                onClick={(event) => event.stopPropagation()}
                ref={setActivatorNodeRef}
                type="button"
              >
                <GripVertical aria-hidden="true" className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Drag to reorder step</TooltipContent>
          </Tooltip>

          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-muted font-mono text-[10px] font-semibold text-muted-foreground tabular-nums">
            {index + 1}
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={cn("truncate text-xs font-semibold text-foreground", isDisabled && "line-through")}>
                {operation?.name ?? step.opId}
              </span>
              <StepStatusPill trace={trace} />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5" onClick={(event) => event.stopPropagation()}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={isDisabled ? "Enable step" : "Disable step"}
                  aria-pressed={isDisabled}
                  className={cn("size-6", isDisabled && "text-muted-foreground")}
                  disabled={disabledWorkspace}
                  onClick={onToggleDisabled}
                  size="icon-xs"
                  variant="ghost"
                >
                  {isDisabled ? (
                    <EyeOff aria-hidden="true" className="size-3.5" />
                  ) : (
                    <Eye aria-hidden="true" className="size-3.5" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{isDisabled ? "Enable step" : "Bypass (disable) step"}</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={step.breakpoint ? "Remove breakpoint" : "Pause after this step"}
                  aria-pressed={Boolean(step.breakpoint)}
                  className={cn(
                    "size-6",
                    step.breakpoint ? "bg-amber-500/15 text-amber-700 hover:bg-amber-500/20" : "text-muted-foreground",
                  )}
                  disabled={disabledWorkspace}
                  onClick={onToggleBreakpoint}
                  size="icon-xs"
                  variant="ghost"
                >
                  <PauseCircle aria-hidden="true" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {step.breakpoint ? "Remove breakpoint" : "Breakpoint: pause pipeline after this step"}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={`Remove step ${index + 1}`}
                  className="size-6 text-muted-foreground hover:text-destructive"
                  disabled={disabledWorkspace}
                  onClick={onRemove}
                  size="icon-xs"
                  variant="ghost"
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Remove step</TooltipContent>
            </Tooltip>
          </div>
        </div>

        {operation && operation.params.length > 0 ? (
          <div
            className="grid grid-cols-1 gap-2 border-t border-border/70 bg-muted/25 px-2.5 py-2 sm:grid-cols-2"
            onClick={(event) => event.stopPropagation()}
          >
            {operation.params.map((param) => {
              const current = step.params[param.key] ?? param.default;
              const fieldId = `${step.id}-${param.key}`;
              if (param.kind === "toggle") {
                return (
                  <label
                    className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-card px-2 py-1 text-[11px] font-medium text-foreground"
                    htmlFor={fieldId}
                    key={param.key}
                  >
                    <span className="truncate">{param.label}</span>
                    <Switch
                      checked={Boolean(current)}
                      disabled={disabledWorkspace}
                      id={fieldId}
                      onCheckedChange={(checked) => onParamChange(param.key, checked)}
                      size="sm"
                    />
                  </label>
                );
              }
              if (param.kind === "select") {
                return (
                  <div className="flex flex-col gap-1" key={param.key}>
                    <label className="text-[10px] font-medium text-muted-foreground" htmlFor={fieldId}>
                      {param.label}
                    </label>
                    <Select
                      disabled={disabledWorkspace}
                      id={fieldId}
                      onChange={(event) => onParamChange(param.key, event.target.value)}
                      size="xs"
                      value={String(current)}
                    >
                      {param.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                );
              }
              if (param.kind === "number") {
                return (
                  <div className="flex flex-col gap-1" key={param.key}>
                    <label className="text-[10px] font-medium text-muted-foreground" htmlFor={fieldId}>
                      {param.label}
                    </label>
                    <Input
                      disabled={disabledWorkspace}
                      id={fieldId}
                      max={param.max}
                      min={param.min}
                      onChange={(event) => {
                        const parsed = Number(event.target.value);
                        if (Number.isFinite(parsed)) onParamChange(param.key, parsed);
                      }}
                      size="xs"
                      step={param.step ?? 1}
                      type="number"
                      value={String(current)}
                    />
                  </div>
                );
              }
              return (
                <div className="flex flex-col gap-1 sm:col-span-2" key={param.key}>
                  <label className="text-[10px] font-medium text-muted-foreground" htmlFor={fieldId}>
                    {param.label}
                  </label>
                  <Input
                    code
                    disabled={disabledWorkspace}
                    id={fieldId}
                    onChange={(event) => onParamChange(param.key, event.target.value)}
                    placeholder={param.placeholder}
                    size="xs"
                    type="text"
                    value={String(current)}
                  />
                </div>
              );
            })}
          </div>
        ) : null}

        {isError && trace?.error ? (
          <div className="border-t border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
            <div className="flex items-start gap-1.5 font-medium">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span>{trace.error.message}</span>
            </div>
            {trace.error.recovery ? (
              <p className="mt-1 pl-5 text-[11px] text-foreground/80">{trace.error.recovery}</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function ValueViewer({
  value,
  emptyMessage,
  onQuickAdd,
}: {
  value: PipelineValue;
  emptyMessage: string;
  onQuickAdd?: (opId: string) => void;
}) {
  const detected = detectValueSummary(value);

  if (value.kind === "bytes") {
    if (value.bytes.length === 0) {
      return <Muted className="p-4 text-xs text-muted-foreground">{emptyMessage}</Muted>;
    }
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs">
          <div className="flex items-center gap-1.5 text-foreground">
            <Binary aria-hidden="true" className="size-3.5 text-primary" />
            <span className="font-medium">{detected.label}</span>
            <span className="text-muted-foreground">({formatBytes(value.bytes.length)} — Hex dump preview)</span>
          </div>
          {onQuickAdd ? (
            <div className="flex items-center gap-1">
              <Button onClick={() => onQuickAdd("utf8-decode")} size="xs" variant="outline">
                + UTF-8 Decode
              </Button>
              <Button onClick={() => onQuickAdd("base64-encode")} size="xs" variant="outline">
                + Base64
              </Button>
            </div>
          ) : null}
        </div>
        <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-foreground select-text">
          {formatHexDump(value.bytes)}
        </pre>
      </div>
    );
  }

  if (!value.text) {
    return <Muted className="p-4 text-xs text-muted-foreground">{emptyMessage}</Muted>;
  }

  return (
    <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed text-foreground whitespace-pre-wrap break-words select-text">
      {detected.language ? <SyntaxHighlight code={value.text} language={detected.language} /> : value.text}
    </pre>
  );
}

function StepDiffViewer({ trace }: { trace?: StepTrace }) {
  if (!trace) {
    return (
      <div className="p-4 text-xs text-muted-foreground">
        Select a step in the Pipeline column to compare its input and output line by line.
      </div>
    );
  }
  if (trace.status === "skipped") {
    return (
      <div className="p-4 text-xs text-muted-foreground">
        This step was skipped because an earlier step failed or hit a breakpoint.
      </div>
    );
  }
  if (trace.status === "error") {
    return (
      <div className="p-3">
        <Alert variant="destructive">
          <AlertDescription>
            <span className="font-semibold">{trace.opName} failed:</span> {trace.error?.message}
            {trace.error?.recovery ? (
              <span className="mt-1 block text-xs opacity-90">{trace.error.recovery}</span>
            ) : null}
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  if (!trace.inputValue || !trace.value) {
    return <div className="p-4 text-xs text-muted-foreground">No diff data available for this step.</div>;
  }

  const leftText = valueToDisplayText(trace.inputValue);
  const rightText = valueToDisplayText(trace.value);

  if (leftText === rightText) {
    return (
      <div className="p-4 text-xs text-muted-foreground">
        No changes — this step&apos;s output is identical to its input ({formatBytes(trace.outputBytes)}).
      </div>
    );
  }

  let lines: ToolDiffLine[];
  try {
    lines = diffLines(leftText, rightText);
  } catch (error) {
    return (
      <div className="p-3">
        <Alert>
          <AlertDescription>
            {error instanceof Error ? error.message : "Diff is too large to align safely. Inspect Step Output instead."}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  let addedCount = 0;
  let removedCount = 0;
  for (const line of lines) {
    if (line.kind === "added") addedCount += 1;
    else if (line.kind === "removed") removedCount += 1;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-[11px]">
        <span className="font-medium text-foreground">
          {trace.opName}: {formatBytes(trace.inputBytes)} → {formatBytes(trace.outputBytes)}
        </span>
        <div className="flex items-center gap-2 font-mono tabular-nums">
          <span className="font-medium text-emerald-700">+{addedCount} added</span>
          <span className="font-medium text-destructive">-{removedCount} removed</span>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto font-mono text-[11px] leading-relaxed">
        {lines.map((line, idx) => (
          <div
            className={cn(
              "flex gap-2 border-l-2 border-transparent px-3 py-0.5 whitespace-pre-wrap break-all",
              line.kind === "added" && "border-emerald-600 bg-emerald-500/12 text-emerald-900",
              line.kind === "removed" && "border-destructive bg-destructive/10 text-destructive",
              line.kind === "context" && "text-muted-foreground",
            )}
            key={idx}
          >
            <span aria-hidden="true" className="w-3 shrink-0 select-none font-semibold">
              {line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " "}
            </span>
            <span className="min-w-0 flex-1">{line.text || " "}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DataPipelineWorkspace(props: WorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importRecipeRef = useRef<HTMLInputElement>(null);

  const [binaryInput, setBinaryInput] = useState<BinaryInputState | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("final");
  const [opSearch, setOpSearch] = useState("");
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [activeCatalogGroup, setActiveCatalogGroup] = useState<OperationGroup | "all">("all");
  const [copiedOutput, setCopiedOutput] = useState(false);
  const [trace, setTrace] = useState<PipelineTrace | null>(null);

  const onToolbarActionsChange = props.onToolbarActionsChange;
  useEffect(() => {
    if (!onToolbarActionsChange) return;
    onToolbarActionsChange({
      onExample: () => {
        setBinaryInput(null);
        setInspectorTab("final");
      },
    });
    return () => onToolbarActionsChange(null);
  }, [onToolbarActionsChange]);

  const parsedRecipe = parseRecipeJson(props.settings.recipeJson);
  const steps: readonly RecipeStep[] = parsedRecipe.ok ? parsedRecipe.steps : [];

  const activeInputValue: PipelineValue = binaryInput ? bytesValue(binaryInput.bytes) : textValue(props.input.text);
  const inputSummary = detectValueSummary(activeInputValue);
  const inputBytes = valueByteLength(activeInputValue);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Execute the pipeline whenever input or recipeJson changes.
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const currentInput: PipelineValue = binaryInput ? bytesValue(binaryInput.bytes) : textValue(props.input.text);
    const currentParsed = parseRecipeJson(props.settings.recipeJson);
    const currentSteps = currentParsed.ok ? currentParsed.steps : [];

    void runPipeline(currentInput, currentSteps, controller.signal)
      .then((nextTrace) => {
        if (!cancelled) {
          setTrace(nextTrace);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [binaryInput, props.input.text, props.settings.recipeJson]);

  function commitSteps(nextSteps: readonly RecipeStep[], nextSelectedId?: string | null) {
    props.onSettingChange("recipeJson", serializeRecipe(nextSteps));
    if (nextSelectedId !== undefined) {
      setSelectedStepId(nextSelectedId);
    }
  }

  function addOperation(opId: string, paramsOverride?: Record<string, OperationParamValue>) {
    const step = createRecipeStep(opId, paramsOverride);
    commitSteps([...steps, step], step.id);
    setOpSearch("");
    setCatalogOpen(false);
  }

  function updateStepParam(stepId: string, key: string, value: OperationParamValue) {
    const nextSteps = steps.map((step) =>
      step.id === stepId ? { ...step, params: { ...step.params, [key]: value } } : step,
    );
    commitSteps(nextSteps);
  }

  function toggleStepDisabled(stepId: string) {
    const nextSteps = steps.map((step) => (step.id === stepId ? { ...step, disabled: !step.disabled } : step));
    commitSteps(nextSteps);
  }

  function toggleStepBreakpoint(stepId: string) {
    const nextSteps = steps.map((step) => (step.id === stepId ? { ...step, breakpoint: !step.breakpoint } : step));
    commitSteps(nextSteps);
  }

  function removeStep(stepId: string) {
    const nextSteps = steps.filter((step) => step.id !== stepId);
    commitSteps(nextSteps, selectedStepId === stepId ? (nextSteps.at(-1)?.id ?? null) : selectedStepId);
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const oldIndex = steps.findIndex((step) => step.id === String(active.id));
    const newIndex = steps.findIndex((step) => step.id === String(over.id));
    if (oldIndex === -1 || newIndex === -1) return;
    commitSteps(arrayMove([...steps], oldIndex, newIndex));
  }

  function loadStarterRecipe(recipeId: string) {
    const starter = STARTER_RECIPES.find((item) => item.id === recipeId);
    if (!starter) return;
    setBinaryInput(null);
    props.onInputChange({ ...props.input, files: [], text: starter.sampleInput });
    commitSteps(starter.steps, starter.steps.at(-1)?.id ?? null);
    setInspectorTab("final");
    toast.success(`Loaded "${starter.name}".`);
  }

  function clearPipeline() {
    commitSteps([], null);
    toast.success("Cleared pipeline steps.");
  }

  async function handleCopyRecipeJson() {
    try {
      const formatted = JSON.stringify(steps, null, 2);
      await navigator.clipboard.writeText(formatted);
      toast.success("Copied recipe JSON to clipboard.");
    } catch {
      toast.error("Could not access the clipboard.");
    }
  }

  function handleDownloadRecipeJson() {
    const blob = new Blob([JSON.stringify({ version: 1, steps }, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    downloadBlob(blob, "data-pipeline-recipe.json");
    toast.success("Downloaded recipe JSON.");
  }

  async function handlePasteRecipeJson() {
    try {
      const raw = await navigator.clipboard.readText();
      const parsed = parseRecipeJson(raw);
      if (!parsed.ok) {
        toast.error(parsed.error);
        return;
      }
      commitSteps(parsed.steps, parsed.steps.at(-1)?.id ?? null);
      toast.success(`Imported ${parsed.steps.length} pipeline step${parsed.steps.length === 1 ? "" : "s"}.`);
    } catch {
      toast.error("Could not read recipe JSON from clipboard.");
    }
  }

  async function handleImportRecipeFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = parseRecipeJson(raw);
      if (!parsed.ok) {
        toast.error(parsed.error);
        return;
      }
      commitSteps(parsed.steps, parsed.steps.at(-1)?.id ?? null);
      toast.success(`Imported ${parsed.steps.length} step${parsed.steps.length === 1 ? "" : "s"} from ${file.name}.`);
    } catch {
      toast.error(`Could not read ${file.name}.`);
    }
  }

  async function loadInputFile(file: File) {
    if (file.size > MAX_FILE_BYTES) {
      toast.error(`File must be ${formatBytes(MAX_FILE_BYTES)} or smaller.`);
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (isLikelyBinaryBytes(bytes)) {
        setBinaryInput({ name: file.name, bytes });
        props.onInputChange({ ...props.input, files: [file], text: "" });
        toast.success(`Loaded binary file "${file.name}" (${formatBytes(bytes.length)}).`);
      } else {
        const decoded = new TextDecoder("utf-8").decode(bytes);
        setBinaryInput(null);
        props.onInputChange({ ...props.input, files: [file], text: decoded });
        toast.success(`Loaded "${file.name}" (${formatBytes(bytes.length)}).`);
      }
    } catch {
      toast.error(`Could not read "${file.name}".`);
    }
  }

  async function handleUploadInput(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) await loadInputFile(file);
  }

  async function handleDropInput(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragOver(false);
    if (props.disabled) return;
    const file = event.dataTransfer.files?.[0];
    if (file) await loadInputFile(file);
  }

  async function handlePasteInput() {
    try {
      const text = await navigator.clipboard.readText();
      setBinaryInput(null);
      props.onInputChange({ ...props.input, files: [], text: text.slice(0, MAX_FILE_BYTES) });
    } catch {
      toast.error("Could not read from the clipboard.");
    }
  }

  const finalValue: PipelineValue = trace?.finalValue ?? activeInputValue;
  const finalSummary = detectValueSummary(finalValue);
  const activeStepTraces = trace?.steps ?? [];
  const selectedStepTrace = activeStepTraces.find((item) => item.stepId === selectedStepId) ?? activeStepTraces.at(-1);
  const selectedStepIndex = selectedStepTrace ? steps.findIndex((step) => step.id === selectedStepTrace.stepId) : -1;

  const recentOpIds = steps.filter((step) => !step.disabled).map((step) => step.opId);
  const suggestions: NextStepSuggestion[] =
    trace?.failedStepId == null ? suggestNextOperations(finalValue, recentOpIds) : [];

  const searchNeedle = opSearch.trim().toLowerCase();

  const filteredOperations: readonly OperationDefinition[] = OPERATIONS.filter((op) => {
    if (activeCatalogGroup !== "all" && op.group !== activeCatalogGroup) return false;
    if (!searchNeedle) return true;
    return (
      op.name.toLowerCase().includes(searchNeedle) ||
      op.id.toLowerCase().includes(searchNeedle) ||
      op.group.toLowerCase().includes(searchNeedle) ||
      op.description.toLowerCase().includes(searchNeedle) ||
      (op.keywords?.some((kw) => kw.toLowerCase().includes(searchNeedle)) ?? false)
    );
  });

  async function handleCopyOutput() {
    const targetValue = inspectorTab === "step" && selectedStepTrace?.value ? selectedStepTrace.value : finalValue;
    const textToCopy =
      targetValue.kind === "text" ? targetValue.text : formatHexDump(targetValue.bytes, targetValue.bytes.length);
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedOutput(true);
      toast.success(targetValue.kind === "bytes" ? "Copied hex dump to clipboard." : "Copied output to clipboard.");
      window.setTimeout(() => setCopiedOutput(false), 1600);
    } catch {
      toast.error("Could not access the clipboard.");
    }
  }

  function handleDownloadOutput() {
    const targetValue = inspectorTab === "step" && selectedStepTrace?.value ? selectedStepTrace.value : finalValue;
    const summary = detectValueSummary(targetValue);
    downloadPipelineValue(targetValue, summary.language);
    toast.success(targetValue.kind === "bytes" ? "Downloaded binary output (.bin)." : "Downloaded output.");
  }

  const failedTrace = trace?.failedStepId
    ? activeStepTraces.find((item) => item.stepId === trace.failedStepId)
    : undefined;
  const breakpointTrace = trace?.stoppedAtBreakpointStepId
    ? activeStepTraces.find((item) => item.stepId === trace.stoppedAtBreakpointStepId)
    : undefined;

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-[560px] flex-col overflow-hidden rounded-xl border border-border bg-card">
        <input
          accept=".json,application/json"
          aria-label="Import recipe JSON file"
          className="sr-only"
          onChange={(event) => void handleImportRecipeFile(event)}
          ref={importRecipeRef}
          tabIndex={-1}
          type="file"
        />

        {/* 3-Column Resizable Workbench */}
        <ResizablePanelGroup
          className="min-h-0 flex-1 max-[64rem]:!flex-col max-[64rem]:divide-y max-[64rem]:divide-border max-[64rem]:overflow-y-auto max-[64rem]:[&>[data-slot=resizable-handle]]:!hidden"
          defaultLayout={{ input: 30, pipeline: 36, output: 34 }}
          id="data-pipeline-panes"
          orientation="horizontal"
          resizeTargetMinimumSize={{ coarse: 44, fine: 24 }}
        >
          {/* Column 1: Input Pane */}
          <ResizablePanel
            className="min-h-[260px] min-w-0 overflow-hidden lg:min-h-0"
            defaultSize="30%"
            id="input"
            minSize="18%"
          >
            <WorkspaceSurface
              actions={
                <div className="flex items-center gap-1">
                  <input
                    aria-label="Upload input file"
                    className="sr-only"
                    disabled={props.disabled}
                    onChange={(event) => void handleUploadInput(event)}
                    ref={fileInputRef}
                    tabIndex={-1}
                    type="file"
                  />
                  <Button disabled={props.disabled} onClick={() => void handlePasteInput()} size="xs" variant="ghost">
                    <ClipboardPaste aria-hidden="true" />
                    Paste
                  </Button>
                  <Button
                    disabled={props.disabled}
                    onClick={() => fileInputRef.current?.click()}
                    size="xs"
                    variant="ghost"
                  >
                    <Upload aria-hidden="true" />
                    File
                  </Button>
                  {props.input.text || binaryInput ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label="Clear input"
                          disabled={props.disabled}
                          onClick={() => {
                            setBinaryInput(null);
                            props.onInputChange({ ...props.input, files: [], text: "" });
                          }}
                          size="icon-xs"
                          variant="ghost"
                        >
                          <X aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Clear input</TooltipContent>
                    </Tooltip>
                  ) : null}
                </div>
              }
              className="h-full min-h-[260px] lg:min-h-0"
              contentClassName="min-h-0 flex-1"
              purpose="source"
              title="1. Input"
            >
              <div
                className={cn(
                  "relative flex min-h-0 flex-1 flex-col transition-colors",
                  isDragOver && "bg-primary/5 ring-2 ring-inset ring-primary/40",
                )}
                onDragLeave={() => setIsDragOver(false)}
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragOver(true);
                }}
                onDrop={(event) => void handleDropInput(event)}
              >
                {binaryInput ? (
                  <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Binary aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                        <span className="truncate font-semibold text-foreground">{binaryInput.name}</span>
                        <Badge className="h-5 px-1.5 text-[10px]" variant="secondary">
                          {formatBytes(binaryInput.bytes.length)}
                        </Badge>
                      </div>
                      <Button
                        onClick={() => {
                          setBinaryInput(null);
                          props.onInputChange({ ...props.input, files: [], text: "" });
                        }}
                        size="xs"
                        variant="outline"
                      >
                        Switch to text
                      </Button>
                    </div>
                    <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-foreground">
                      {formatHexDump(binaryInput.bytes)}
                    </pre>
                  </div>
                ) : (
                  <Textarea
                    aria-label="Pipeline input"
                    className="min-h-0 flex-1 resize-none rounded-none border-0 bg-transparent px-3 py-2.5 font-mono text-xs leading-relaxed shadow-none focus-visible:border-transparent focus-visible:ring-0"
                    disabled={props.disabled}
                    onChange={(event) => props.onInputChange({ ...props.input, text: event.target.value })}
                    placeholder="Paste text, Base64, JWT, JSON, CSV, logs — or drag & drop any text/binary file here…"
                    spellCheck={false}
                    value={props.input.text}
                  />
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/25 px-3 py-1.5 text-[11px] text-muted-foreground">
                  <div className="flex items-center gap-1.5">
                    <Badge className="h-5 px-2 text-[10px]" variant="tag">
                      {inputSummary.label}
                    </Badge>
                    <span className="truncate">{inputSummary.detail}</span>
                  </div>
                  <span className="font-mono tabular-nums">{formatBytes(inputBytes)}</span>
                </div>
              </div>
            </WorkspaceSurface>
          </ResizablePanel>

          <ResizableHandle aria-label="Resize input and pipeline panes" className="z-20" withHandle />

          {/* Column 2: Pipeline ("Recipe") Column */}
          <ResizablePanel
            className="min-h-[320px] min-w-0 overflow-hidden lg:min-h-0"
            defaultSize="36%"
            id="pipeline"
            minSize="22%"
          >
            <WorkspaceSurface
              actions={
                <div className="flex items-center gap-1">
                  <DropdownMenu>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <DropdownMenuTrigger asChild>
                          <Button
                            aria-label="Import or export recipe JSON"
                            disabled={props.disabled}
                            size="icon-xs"
                            variant="ghost"
                          >
                            <FileJson aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                      </TooltipTrigger>
                      <TooltipContent>Import / Export Recipe JSON</TooltipContent>
                    </Tooltip>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem disabled={steps.length === 0} onSelect={() => void handleCopyRecipeJson()}>
                        <Copy aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Copy Recipe JSON
                      </DropdownMenuItem>
                      <DropdownMenuItem disabled={steps.length === 0} onSelect={handleDownloadRecipeJson}>
                        <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Export Recipe (.json)
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => void handlePasteRecipeJson()}>
                        <ClipboardPaste aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Import from Clipboard
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => importRecipeRef.current?.click()}>
                        <FileUp aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Import Recipe File…
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {steps.length > 0 ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label="Clear pipeline steps"
                          disabled={props.disabled}
                          onClick={clearPipeline}
                          size="icon-xs"
                          variant="ghost"
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Clear pipeline</TooltipContent>
                    </Tooltip>
                  ) : null}

                  <Popover.Root
                    onOpenChange={(next) => {
                      setCatalogOpen(next);
                      if (!next) setOpSearch("");
                    }}
                    open={catalogOpen}
                  >
                    <Popover.Trigger asChild>
                      <Button disabled={props.disabled} size="xs" variant="outline">
                        <Plus aria-hidden="true" />
                        Add step
                        <ChevronDown aria-hidden="true" className="size-3 text-muted-foreground" />
                      </Button>
                    </Popover.Trigger>
                    <Popover.Portal>
                      <Popover.Content
                        align="end"
                        className="z-50 flex w-[340px] max-w-[92vw] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg outline-none"
                        sideOffset={6}
                      >
                        <div className="flex flex-col gap-2 border-b border-border bg-muted/30 p-2.5">
                          <Input
                            aria-label="Search pipeline operations"
                            autoFocus
                            leadingIcon={<Search aria-hidden="true" />}
                            onChange={(event) => setOpSearch(event.target.value)}
                            placeholder="Search 46 ops (base64, gunzip, json, jwt)…"
                            size="sm"
                            type="search"
                            value={opSearch}
                          />
                          <Select
                            aria-label="Filter operations by category"
                            onChange={(event) => setActiveCatalogGroup(event.target.value as OperationGroup | "all")}
                            size="sm"
                            value={activeCatalogGroup}
                          >
                            <option value="all">All categories ({OPERATIONS.length})</option>
                            {OPERATION_GROUPS.map((group) => (
                              <option key={group} value={group}>
                                {group}
                              </option>
                            ))}
                          </Select>
                        </div>

                        <div className="max-h-72 overflow-y-auto divide-y divide-border/60">
                          {filteredOperations.length === 0 ? (
                            <div className="p-3 text-xs text-muted-foreground">
                              No operations match &ldquo;{opSearch}&rdquo;. Try base64, gunzip, json, csv, regex, or
                              sha256.
                            </div>
                          ) : (
                            filteredOperations.map((op) => (
                              <button
                                className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                                key={op.id}
                                onClick={() => addOperation(op.id)}
                                type="button"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-semibold text-foreground">{op.name}</span>
                                    {activeCatalogGroup === "all" ? (
                                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                        {op.group}
                                      </span>
                                    ) : null}
                                  </div>
                                  <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                                    {op.description}
                                  </p>
                                </div>
                                <Plus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
                              </button>
                            ))
                          )}
                        </div>
                      </Popover.Content>
                    </Popover.Portal>
                  </Popover.Root>
                </div>
              }
              className="h-full min-h-[320px] lg:min-h-0"
              contentClassName="min-h-0 flex-1"
              meta={
                <Caption className="font-mono text-muted-foreground tabular-nums">
                  {steps.length} step{steps.length === 1 ? "" : "s"}
                </Caption>
              }
              purpose="editor"
              title="2. Pipeline"
            >
              {!parsedRecipe.ok ? (
                <div className="p-3">
                  <Alert variant="destructive">
                    <AlertDescription>{parsedRecipe.error}</AlertDescription>
                  </Alert>
                </div>
              ) : null}

              {/* Sortable Step List + Smart Next-Step Suggestions */}
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {steps.length === 0 ? (
                  <div className="flex flex-col gap-3 rounded-lg border border-dashed border-border bg-muted/20 p-4">
                    <div>
                      <p className="text-xs font-semibold text-foreground">Build your transformation recipe</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Search above to add operations, click a suggested step below, or try a realistic starter recipe:
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {STARTER_RECIPES.slice(0, 3).map((recipe) => (
                        <Button
                          key={recipe.id}
                          onClick={() => loadStarterRecipe(recipe.id)}
                          size="xs"
                          variant="outline"
                        >
                          <ArrowRight aria-hidden="true" className="text-primary" />
                          {recipe.name}
                        </Button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <DndContext collisionDetection={closestCenter} onDragEnd={handleDragEnd} sensors={sensors}>
                    <SortableContext items={steps.map((step) => step.id)} strategy={verticalListSortingStrategy}>
                      <ul aria-label="Pipeline steps" className="flex flex-col gap-2">
                        {steps.map((step, index) => {
                          const stepTrace = activeStepTraces.find((item) => item.stepId === step.id);
                          return (
                            <SortableStepCard
                              disabledWorkspace={props.disabled}
                              index={index}
                              key={step.id}
                              onParamChange={(key, value) => updateStepParam(step.id, key, value)}
                              onRemove={() => removeStep(step.id)}
                              onSelect={() => {
                                setSelectedStepId(step.id);
                                if (inspectorTab === "final") setInspectorTab("step");
                              }}
                              onToggleBreakpoint={() => toggleStepBreakpoint(step.id)}
                              onToggleDisabled={() => toggleStepDisabled(step.id)}
                              selected={selectedStepTrace?.stepId === step.id}
                              step={step}
                              trace={stepTrace}
                            />
                          );
                        })}
                      </ul>
                    </SortableContext>
                  </DndContext>
                )}

                {/* Smart Next-Step Recommender */}
                {suggestions.length > 0 ? (
                  <div className="mt-3 rounded-lg border border-primary/20 bg-primary/[0.03] p-2.5">
                    <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                      <Sparkles aria-hidden="true" className="size-3.5" />
                      <span>Smart Next-Step Suggestions</span>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      {suggestions.map((suggestion) => (
                        <button
                          className="flex w-full items-center justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-left text-xs transition-colors hover:border-primary/50 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          key={suggestion.id}
                          onClick={() => addOperation(suggestion.opId, suggestion.params)}
                          type="button"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-foreground">{suggestion.label}</div>
                            <div className="truncate text-[11px] text-muted-foreground">{suggestion.reason}</div>
                          </div>
                          <Plus aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </WorkspaceSurface>
          </ResizablePanel>

          <ResizableHandle aria-label="Resize pipeline and output panes" className="z-20" withHandle />

          {/* Column 3: Output & Inspector Pane */}
          <ResizablePanel
            className="min-h-[280px] min-w-0 overflow-hidden lg:min-h-0"
            defaultSize="34%"
            id="output"
            minSize="20%"
          >
            <WorkspaceSurface
              actions={
                <div className="flex items-center gap-1.5">
                  <Tabs onValueChange={(next) => setInspectorTab(next as InspectorTab)} value={inspectorTab}>
                    <TabsList variant="pills">
                      <TabsTrigger value="final">Final</TabsTrigger>
                      <TabsTrigger value="step">
                        Step{selectedStepIndex >= 0 ? ` #${selectedStepIndex + 1}` : ""}
                      </TabsTrigger>
                      <TabsTrigger value="diff">Diff</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <div className="flex items-center gap-0.5 border-l border-border pl-1.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={copiedOutput ? "Copied output" : "Copy output"}
                          disabled={valueByteLength(finalValue) === 0}
                          onClick={() => void handleCopyOutput()}
                          size="icon-xs"
                          variant="ghost"
                        >
                          {copiedOutput ? (
                            <Check aria-hidden="true" className="text-emerald-700" />
                          ) : (
                            <Copy aria-hidden="true" />
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{copiedOutput ? "Copied!" : "Copy output"}</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={finalValue.kind === "bytes" ? "Download binary output" : "Download output"}
                          disabled={valueByteLength(finalValue) === 0}
                          onClick={handleDownloadOutput}
                          size="icon-xs"
                          variant="ghost"
                        >
                          <Download aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {finalValue.kind === "bytes" ? "Download .bin" : "Download output"}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              }
              className="h-full min-h-[280px] lg:min-h-0"
              contentClassName="min-h-0 flex-1"
              purpose="result"
              title="3. Output"
            >
              {/* Plain-language outcome banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/25 px-3 py-1.5 text-[11px]">
                {failedTrace ? (
                  <span className="font-medium text-destructive">
                    Stopped at Step #{steps.findIndex((s) => s.id === failedTrace.stepId) + 1} ({failedTrace.opName}) —
                    showing last valid snapshot.
                  </span>
                ) : breakpointTrace ? (
                  <span className="font-medium text-amber-700">
                    Paused at breakpoint on Step #{steps.findIndex((s) => s.id === breakpointTrace.stepId) + 1} (
                    {breakpointTrace.opName}).
                  </span>
                ) : (
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Badge className="h-5 px-2 text-[10px]" variant="tag">
                      {finalSummary.label}
                    </Badge>
                    <span>
                      {steps.length === 0
                        ? "Pass-through (add steps to transform)"
                        : `${trace?.executedCount ?? 0} of ${steps.length} step${steps.length === 1 ? "" : "s"} ran`}
                    </span>
                  </div>
                )}
                <span className="font-mono text-muted-foreground tabular-nums">
                  {formatBytes(trace?.finalBytes ?? inputBytes)}
                </span>
              </div>

              {inspectorTab === "final" ? (
                <ValueViewer
                  emptyMessage="Output appears here live as you enter input or build your pipeline."
                  onQuickAdd={(opId) => addOperation(opId)}
                  value={finalValue}
                />
              ) : inspectorTab === "step" ? (
                selectedStepTrace ? (
                  selectedStepTrace.status === "error" ? (
                    <div className="p-3">
                      <Alert variant="destructive">
                        <AlertDescription>
                          <span className="font-semibold">
                            Step #{selectedStepIndex + 1} ({selectedStepTrace.opName}) failed:
                          </span>{" "}
                          {selectedStepTrace.error?.message}
                          {selectedStepTrace.error?.recovery ? (
                            <span className="mt-1 block text-xs opacity-90">{selectedStepTrace.error.recovery}</span>
                          ) : null}
                        </AlertDescription>
                      </Alert>
                    </div>
                  ) : selectedStepTrace.status === "skipped" ? (
                    <div className="p-4 text-xs text-muted-foreground">
                      Step #{selectedStepIndex + 1} ({selectedStepTrace.opName}) was skipped because execution stopped
                      at an earlier step.
                    </div>
                  ) : selectedStepTrace.value ? (
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/20 px-3 py-1.5 text-[11px] text-muted-foreground">
                        <span className="font-medium text-foreground">
                          Step #{selectedStepIndex + 1}: {selectedStepTrace.opName}
                          {selectedStepTrace.status === "disabled" ? " (Disabled — pass-through)" : ""}
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatBytes(selectedStepTrace.inputBytes)} → {formatBytes(selectedStepTrace.outputBytes)} ·{" "}
                          {selectedStepTrace.durationMs.toFixed(1)} ms
                        </span>
                      </div>
                      <ValueViewer
                        emptyMessage="This step produced an empty output."
                        onQuickAdd={(opId) => addOperation(opId)}
                        value={selectedStepTrace.value}
                      />
                    </div>
                  ) : null
                ) : (
                  <div className="p-4 text-xs text-muted-foreground">
                    Add and click a step in the Pipeline column to inspect its intermediate output.
                  </div>
                )
              ) : (
                <StepDiffViewer trace={selectedStepTrace} />
              )}
            </WorkspaceSurface>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </TooltipProvider>
  );
}

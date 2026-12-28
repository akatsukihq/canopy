"use client";

/**
 * The single renderer for every tool.
 *
 * It knows nothing about any individual tool. Everything it needs arrives as
 * data (`spec`, resolved by `lib/tool-framework/catalog.ts` from the database
 * row), and the two dynamic imports below are bundler context modules over
 * `tools/*` — a lookup by folder name, never an enumeration.
 *
 * The folder key is `definitionKey`, which the catalogue derives from `toolId`.
 * It is never derived from the public slug: a slug is admin-owned and plenty of
 * live tools have one that differs from their folder name.
 *
 * EXECUTION HOST. A tool declares its host by which run file it ships, so the
 * host is resolved by trying to load one, not by consulting a list:
 *
 *   `tools/<key>/run.ts`        -> main thread, through `createExecute`
 *   `tools/<key>/run.worker.ts` -> the one tool worker, through `useToolRun`
 *   `tools/<key>/run.server.ts` -> `POST /api/tools/<key>`
 *
 * The main-thread import template ends in the static suffix `/run`, so the
 * context module it creates contains `run.ts` and nothing else: neither
 * `run.worker` nor `run.server` matches `^\./.*\/run$`, so neither is reachable
 * from this module — a worker tool's run function cannot be pulled onto the
 * main thread even by mistake.
 */

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Select,
  Toaster,
  toast,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  useNavSession,
} from "@/components/ui/index.tsx";
import { Link2, Loader2, MoreHorizontal, RotateCcw, Sparkles, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Locale } from "@/lib/i18n/config";
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";

import { UniversalWorkbench } from "@/components/UniversalWorkbench";
import { ToolIcon } from "@/components/ToolIcon";
import { downloadResultContent, firstStoredArtifact, resultArtifact } from "@/components/ResultView";
import { useMobileWorkbench } from "@/components/ui/components/mobile-workbench-dock";
import { readArtifact } from "@/lib/tool-framework/artifacts";
import type { ResolvedIcon } from "@/lib/tool-framework/icons";
import { workspaceFileId } from "@/components/FileInput";
import { resolveImageConversion } from "@/lib/tool-framework/media/imageConversion";
import {
  ToolWorkspace,
  type WorkspaceInputState,
  type WorkspaceProps,
  type WorkspaceSaveContext,
  type WorkspaceToolbarActions,
} from "@/components/ToolWorkspace";
import { createExecute } from "@/lib/tool-framework/host";
import { translateToolResult, type ToolResult } from "@/lib/tool-framework/result";
import {
  ToolError,
  parseToolErrorDetails,
  translateToolError,
  type ToolRun,
  type ToolRunInput,
  type ToolRunProgress,
} from "@/lib/tool-framework/run";
import type { SettingsOf, SettingsSpec } from "@/lib/tool-framework/settings";
import { setRuntimeLimits, type RuntimeLimits } from "@/lib/tool-framework/limits";
import type { ToolInputSpec, ToolSpec } from "@/lib/tool-framework/spec";
import { isLargeTextFile, readTextFileForEditor } from "@/lib/tool-framework/textFileInput";
import { clearToolHandoffAsync, readToolHandoffAsync } from "@/lib/tool-framework/handoff";
import { useToolRun } from "@/lib/tool-framework/useToolRun";
import { useToolShare } from "@/lib/tool-framework/useToolShare";
import type { ToolShareState } from "@/lib/tool-framework/toolShare";
import type { ToolSavePayload } from "@/db/schema";
import type { ToolSaveRecord } from "@/lib/tool-saves/repository";
import { isToolSaveEligible } from "@/lib/tool-saves/validation";
import { SavePopover } from "@/components/tool-saves/SavePopover";
import { MySavesDrawer } from "@/components/tool-saves/MySavesDrawer";
import { useToolSave } from "@/components/tool-saves/useToolSave";
import { cleanupArtifactJobWithRetry, sweepStaleArtifactJobsOnce } from "@/lib/tool-framework/artifacts";
import { createToolRunFile, type ToolRunRequestInput } from "@/lib/tool-framework/workerProtocol";
import { useToolRuntime } from "@/lib/tool-runtime/useToolRuntime";
import type {
  ToolDefinition,
  ToolExecutionOutcome,
  ToolRuntimeSpec,
  ToolSettings,
  ToolValidationIssue,
} from "@/lib/tool-runtime/types";

/** A run function whose settings type is only known at runtime. */
type LoadedRun = ToolRun<SettingsOf<SettingsSpec>>;

type RuntimeSettings = Readonly<Record<string, unknown>>;

const EMPTY_INPUT: WorkspaceInputState = { files: [], text: "" };
/** The tool's own settings live in `ToolPage`; the runtime holds none. */
const RUNTIME_SETTINGS: ToolSettings = {};
const NO_ISSUES: readonly ToolValidationIssue[] = [];

// ---------------------------------------------------------------------------
// Module resolution by folder name.
// ---------------------------------------------------------------------------

function isMissingModule(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code: unknown = (error as { code?: unknown }).code;
  return code === "MODULE_NOT_FOUND" || code === "ERR_MODULE_NOT_FOUND" || /cannot find module/i.test(error.message);
}

function readExport(module: unknown, name: string): unknown {
  if (typeof module !== "object" || module === null) return undefined;
  // Own properties only — never read a value through a poisoned prototype.
  return Object.hasOwn(module, name) ? (module as Record<string, unknown>)[name] : undefined;
}

/**
 * Loads a tool's main-thread run function, or `null` when it ships none.
 *
 * A folder without `run.ts` is the normal case for the worker and server hosts,
 * not an error; a `run.ts` that throws while evaluating is a bug and rethrows.
 */
async function loadMainThreadRun(key: string): Promise<LoadedRun | null> {
  let module: unknown;
  try {
    module = await import(`../tools/${key}/run`);
  } catch (error: unknown) {
    if (isMissingModule(error)) return null;
    throw error;
  }
  const run = readExport(module, "default") ?? readExport(module, "run");
  return typeof run === "function" ? (run as LoadedRun) : null;
}

const resolvedWorkspaces = new Map<string, ComponentType<WorkspaceProps>>();

/**
 * The tool's own workspace when it ships one, otherwise the shared workspace.
 *
 * A missing file, or one that does not default-export a workspace, falls back
 * rather than throwing — most tools ship no `workspace.tsx` at all.
 */
function resolveWorkspace(key: string): ComponentType<WorkspaceProps> {
  const cached = resolvedWorkspaces.get(key);
  if (cached) return cached;
  const fallback: { default: ComponentType<WorkspaceProps> } = {
    default: ToolWorkspace,
  };
  const component = lazy(async () => {
    let module: unknown;
    try {
      module = await import(`../tools/${key}/workspace`);
    } catch (error: unknown) {
      if (isMissingModule(error)) return fallback;
      resolvedWorkspaces.delete(key);
      throw error;
    }
    const workspace = readExport(module, "default");
    return typeof workspace === "function" ? { default: workspace as ComponentType<WorkspaceProps> } : fallback;
  });
  resolvedWorkspaces.set(key, component);
  return component;
}

// ---------------------------------------------------------------------------
// Input adapters.
// ---------------------------------------------------------------------------

function isEmptyInput(spec: ToolInputSpec, input: WorkspaceInputState): boolean {
  switch (spec.kind) {
    // Every value comes from the settings, so there is nothing to be empty of.
    case "none":
      return false;
    case "files":
      return input.files.length === 0;
    case "text":
      return spec.required !== false && input.text.trim() === "" && input.files.length === 0;
    default:
      return input.text.trim() === "" && input.files.length === 0;
  }
}

function toRunInput(input: WorkspaceInputState): ToolRunInput {
  return {
    files: input.files.map((file) => createToolRunFile(workspaceFileId(file), file)),
    secondary: input.secondary,
    text: input.text,
  };
}

function toWorkerFiles(files: readonly File[]): ToolRunInput["files"] {
  return files.map((file) => createToolRunFile(workspaceFileId(file), file));
}

function toOutcome(result: ToolResult): ToolExecutionOutcome<ToolResult> {
  return { artifacts: result.artifacts, facts: result.stats, result };
}

// ---------------------------------------------------------------------------
// Hosts.
// ---------------------------------------------------------------------------

/** Turns the worker's job state into the promise the runtime's `execute` needs. */
function useWorkerHost(spec: ToolSpec) {
  const { cancel, cleanupArtifacts, reset, state, start } = useToolRun(spec);
  const pending = useRef<{
    jobId: string | null;
    reject: (reason: unknown) => void;
    resolve: (result: ToolResult) => void;
  } | null>(null);

  useEffect(() => {
    const waiter = pending.current;
    if (!waiter || waiter.jobId !== state.jobId || state.status === "idle" || state.status === "running") return;
    pending.current = null;
    if (state.status === "completed" && state.result) {
      waiter.resolve(state.result);
      return;
    }
    if (state.status === "failed") {
      waiter.reject(
        new ToolError(
          state.error?.code ?? "processing-failed",
          state.error?.message ?? "This tool could not finish.",
          state.error?.recovery,
          state.error?.details,
        ),
      );
      return;
    }
    waiter.reject(new DOMException("Aborted", "AbortError"));
  }, [state]);

  const run = useCallback(
    (request: ToolRunRequestInput, signal: AbortSignal) =>
      new Promise<ToolResult>((resolve, reject) => {
        if (signal.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        const finish = () => {
          signal.removeEventListener("abort", onAbort);
          if (pending.current === waiter) pending.current = null;
        };
        const waiter = {
          jobId: null as string | null,
          reject: (reason: unknown) => {
            finish();
            reject(reason);
          },
          resolve: (result: ToolResult) => {
            finish();
            resolve(result);
          },
        };
        const onAbort = () => {
          if (pending.current === waiter) cancel();
          if (waiter.jobId) cleanupArtifacts(waiter.jobId);
          waiter.reject(new DOMException("Aborted", "AbortError"));
        };
        pending.current = waiter;
        signal.addEventListener("abort", onAbort, { once: true });
        try {
          waiter.jobId = start(request);
        } catch (error) {
          waiter.reject(error);
        }
      }),
    [cancel, cleanupArtifacts, start],
  );

  return {
    cleanupArtifacts,
    reset,
    progress: state.status === "running" ? state.progress : null,
    run,
  };
}

function readServerResult(payload: unknown): ToolResult {
  const result = readExport(payload, "result");
  if (typeof result === "object" && result !== null && "render" in result) {
    return result as ToolResult;
  }
  const error = readExport(payload, "error");
  const code = readExport(error, "code");
  const message = readExport(error, "message");
  const recovery = readExport(error, "recovery");
  throw new ToolError(
    typeof code === "string" ? code : "processing-failed",
    typeof message === "string" ? message : "This tool could not finish.",
    typeof recovery === "string" ? recovery : undefined,
    parseToolErrorDetails(readExport(error, "details")),
  );
}

async function runOnServer(
  key: string,
  input: WorkspaceInputState,
  settings: RuntimeSettings,
  signal: AbortSignal,
): Promise<ToolResult> {
  const response = await fetch(`/api/tools/${encodeURIComponent(key)}`, {
    body: JSON.stringify({
      secondary: input.secondary,
      settings,
      text: input.text,
    }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal,
  });
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    throw new ToolError("processing-failed", "This tool returned an invalid response.");
  }
  return readServerResult(payload);
}

// ---------------------------------------------------------------------------
// Chrome shared with the workbench's toolbar and workspace slots.
// ---------------------------------------------------------------------------

interface CleanBaseline {
  readonly text: string;
  readonly secondary: string;
  readonly settings: RuntimeSettings;
}

interface ToolChrome {
  readonly cleanBaseline: CleanBaseline;
  readonly extraDirty: boolean;
  readonly seedBaseline: (input: WorkspaceInputState, settings?: Readonly<Record<string, unknown>>) => void;
  readonly setExtraDirty: (dirty: boolean) => void;
  readonly markSavedClean: (payload: ToolSavePayload, save?: ToolSaveRecord) => void;
  readonly markSaveDeleted: () => void;
  readonly errorLocation?: { line: number; column: number };
  readonly cleanupWorkerArtifacts: () => void;
  readonly onSettingChange: (key: string, value: unknown) => void;
  readonly onValidationChange: (reason: string | null) => void;
  readonly progress: WorkspaceProps["progress"];
  readonly resetPageState: () => void;
  readonly settings: RuntimeSettings;
  readonly spec: ToolSpec;
  readonly conversions?: readonly ToolSpec[];
  readonly setToolbarActions: (actions: WorkspaceToolbarActions | null) => void;
  readonly toolbarActions: WorkspaceToolbarActions | null;
  readonly validationReason: string | null;
  readonly Workspace: ComponentType<WorkspaceProps>;
  readonly workspaceKey: number;
  readonly shareInitialized: boolean;
  readonly initializeSharing: (state: ToolShareState | null) => void;
  readonly completedShare: { current: { input: WorkspaceInputState; settings: RuntimeSettings } | null };
  readonly initialSave: ToolSaveRecord | null;
  readonly activeSave: ToolSaveRecord | null;
  readonly hasSavedSnapshot: boolean;
  readonly toolSlug?: string;
  readonly isAuthenticated: boolean;
  readonly returnTo: string;
  readonly triggerSaveRef: { current: (() => void) | null };
}

function isWorkspaceDirty(chrome: ToolChrome, input: WorkspaceInputState): boolean {
  return (
    chrome.extraDirty ||
    input.files.length > 0 ||
    input.text !== chrome.cleanBaseline.text ||
    (input.secondary ?? "") !== chrome.cleanBaseline.secondary ||
    Object.keys(chrome.spec.settings.fields).some(
      (key) => JSON.stringify(chrome.settings[key]) !== JSON.stringify(chrome.cleanBaseline.settings[key]),
    )
  );
}

const ToolChromeContext = createContext<ToolChrome | null>(null);

function useToolChrome(): ToolChrome {
  const chrome = useContext(ToolChromeContext);
  if (!chrome) throw new Error("Tool chrome is only available inside ToolPage.");
  return chrome;
}

function useRuntime() {
  return useToolRuntime<WorkspaceInputState, ToolSettings, ToolResult>();
}

function usePrimaryAction(): WorkspaceProps["primaryAction"] {
  const t = useTranslations("Workbench");
  const chrome = useToolChrome();
  const runtime = useRuntime();
  const running = runtime.lifecycle === "running";

  const maxEditableBytes =
    chrome.spec.input.kind === "text" ? chrome.spec.input.acceptFiles?.maxEditableBytes : undefined;
  const largeFile = isLargeTextFile(runtime.input.files[0], maxEditableBytes);
  const hasPrimaryAction = chrome.spec.trigger.mode === "manual" || largeFile;

  return useMemo(
    () =>
      hasPrimaryAction
        ? {
            disabled:
              running ||
              chrome.validationReason !== null ||
              runtime.lifecycle === "empty" ||
              runtime.lifecycle === "invalid",
            label: chrome.spec.trigger.mode === "manual" ? chrome.spec.trigger.actionLabel : t("run"),
            onCancel: runtime.cancelRun,
            onRun: runtime.run,
            running,
          }
        : null,
    [
      chrome.spec.trigger,
      t,
      chrome.validationReason,
      hasPrimaryAction,
      running,
      runtime.cancelRun,
      runtime.lifecycle,
      runtime.run,
    ],
  );
}

function ToolSaveHeaderActions(): ReactElement | null {
  const chrome = useToolChrome();
  const runtime = useRuntime();
  const [mySavesOpen, setMySavesOpen] = useState(false);
  const toolSave = useToolSave({
    spec: chrome.spec,
    toolSlug: chrome.toolSlug,
    isAuthenticated: chrome.isAuthenticated,
    initialSave: chrome.initialSave,
    input: runtime.input,
    settings: chrome.settings,
    onSaved: chrome.markSavedClean,
    onDeletedActiveSave: chrome.markSaveDeleted,
  });

  if (!toolSave.eligible) return null;
  const signInHref = `/auth?returnTo=${encodeURIComponent(chrome.returnTo)}`;

  return (
    <>
      <SavePopover
        activeSave={toolSave.activeSave}
        isDirty={toolSave.isDirty}
        onCreate={toolSave.createSave}
        onOpenMySaves={() => {
          void toolSave.refreshSaves();
          setMySavesOpen(true);
        }}
        onReport={toolSave.reportSave}
        onUpdate={toolSave.updateSave}
        quota={toolSave.quota}
        saveTriggerRef={chrome.triggerSaveRef}
        shareUrl={toolSave.shareUrl}
        signInHref={signInHref}
        submitting={toolSave.submitting}
      />
      <MySavesDrawer
        buildShareUrl={toolSave.buildShareUrl}
        loading={toolSave.loadingList}
        onDelete={toolSave.deleteSave}
        onOpenChange={setMySavesOpen}
        open={mySavesOpen}
        quota={toolSave.quota}
        saves={toolSave.mySaves}
        signInHref={signInHref}
      />
    </>
  );
}

function ToolUnsavedStatus(): ReactElement | null {
  const t = useTranslations("Workbench");
  const chrome = useToolChrome();
  const runtime = useRuntime();
  const [shortcut, setShortcut] = useState("⌘S");

  useEffect(() => {
    setShortcut(/Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘S" : "Ctrl S");
  }, []);

  if (!isToolSaveEligible(chrome.spec)) return null;
  if (!isWorkspaceDirty(chrome, runtime.input)) return null;

  return (
    <Button
      aria-keyshortcuts="Meta+S Control+S"
      className="-me-1.5 px-2 text-xs font-medium text-warning hover:bg-warning-soft/70 hover:text-warning"
      data-testid="tool-unsaved-indicator"
      onClick={() => chrome.triggerSaveRef.current?.()}
      size="xs"
      type="button"
      variant="ghost"
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
      <span>{t("saveUnsavedChanges")}</span>
      <kbd
        aria-hidden="true"
        className="rounded border border-border bg-card px-1 py-0.5 font-caption text-[10px] leading-none font-semibold text-muted-foreground"
      >
        {shortcut}
      </kbd>
    </Button>
  );
}

function ToolToolbar(): ReactElement {
  const t = useTranslations("Workbench");
  const chrome = useToolChrome();
  const runtime = useRuntime();
  const primaryAction = usePrimaryAction();
  const examples = chrome.spec.content.examples ?? [];
  const exampleIcon = chrome.toolbarActions?.exampleIcon;
  const exampleLabel = chrome.toolbarActions?.exampleLabel ?? t("example");
  const exampleVariant = chrome.toolbarActions?.exampleVariant ?? "link";
  const running = runtime.lifecycle === "running";
  const [resetSnapshot, setResetSnapshot] = useState<{
    input: WorkspaceInputState;
    settings: RuntimeSettings;
  } | null>(null);
  const initializeShare = useCallback(
    (state: ToolShareState | null) => {
      if (chrome.hasSavedSnapshot && !state) return;
      if (state || chrome.shareInitialized)
        runtime.setInput({ ...state?.input, text: state?.input.text ?? "", files: [] });
      chrome.initializeSharing(state);
      setResetSnapshot(null);
    },
    [chrome.hasSavedSnapshot, chrome.initializeSharing, chrome.shareInitialized, runtime.setInput],
  );
  const sharing = useToolShare({
    spec: chrome.spec,
    disabled: chrome.hasSavedSnapshot,
    input: runtime.input,
    settings: chrome.settings,
    lifecycle: runtime.lifecycle,
    completed: chrome.completedShare.current,
    initialize: initializeShare,
    run: runtime.run,
    onError: () => toast.error(t("shareUnavailable"), { description: t("shareUnavailableHint") }),
  });

  const loadExample = (index: number) => {
    const example = examples[index];
    if (!example) return;
    setResetSnapshot(null);
    chrome.toolbarActions?.onExample?.();
    runtime.setInput({
      files: [],
      secondary: example.secondary,
      text: example.text,
    });
    for (const [key, value] of Object.entries(example.settings ?? {})) {
      chrome.onSettingChange(key, value);
    }
  };

  const reset = () => {
    sharing.clear();
    setResetSnapshot({ input: runtime.input, settings: chrome.settings });
    runtime.setInput({ files: [], text: "" });
    if (chrome.toolbarActions?.onReset) {
      chrome.toolbarActions.onReset();
      return;
    }
    chrome.resetPageState();
  };

  const undoReset = () => {
    if (!resetSnapshot) return;
    runtime.setInput(resetSnapshot.input);
    for (const [key, value] of Object.entries(resetSnapshot.settings)) {
      chrome.onSettingChange(key, value);
    }
    setResetSnapshot(null);
  };

  const copyShareUrl = async () => {
    if (!sharing.url) return;
    try {
      await navigator.clipboard.writeText(sharing.url);
      toast.success(t("shareCopied"), {
        description: t("shareVisibility"),
      });
    } catch {
      toast.error(t("shareCopyFailed"), {
        description: t("shareCopyHint"),
      });
    }
  };

  const mobileOverflowActions = chrome.toolbarActions?.mobileOverflowActions ?? [];
  const mobileDock = useMobileWorkbench();
  // Without examples/toolbar slots/overflow actions the sheet would only hold Reset + Undo; show those in the dock bar.
  // Decided on the maximum (no sharing => 2 buttons) so the layout doesn't flip when Undo appears.
  const inlineMobileActions =
    examples.length === 0 &&
    mobileOverflowActions.length === 0 &&
    !chrome.spec.sharing &&
    chrome.toolbarActions?.before === undefined &&
    chrome.toolbarActions?.exampleControl === undefined &&
    chrome.toolbarActions?.afterExample === undefined;
  const isMobileDockView = Boolean(mobileDock?.isMobile);
  const wasRunningRef = useRef(false);

  // Sync mobile dock labels + More tab presence.
  const setHasMoreContent = mobileDock?.setHasMoreContent;
  const setViewLabels = mobileDock?.setViewLabels;
  useEffect(() => {
    if (!isMobileDockView || !setHasMoreContent || !setViewLabels) return;
    setHasMoreContent(!inlineMobileActions);
    setViewLabels({
      input: chrome.spec.input.kind === "files" ? "Files" : t("input"),
      output: "Output",
    });
    return () => setHasMoreContent(false);
  }, [chrome.spec.input.kind, inlineMobileActions, isMobileDockView, setHasMoreContent, setViewLabels, t]);

  // Auto-switch canvas to Output when a manual/file tool completes a run on mobile.
  const setActiveView = mobileDock?.setActiveView;
  useEffect(() => {
    if (!isMobileDockView || !setActiveView) {
      wasRunningRef.current = running;
      return;
    }
    if (wasRunningRef.current && runtime.lifecycle === "completed" && chrome.spec.trigger.mode === "manual") {
      setActiveView("preview");
    }
    wasRunningRef.current = running;
  }, [chrome.spec.trigger.mode, isMobileDockView, running, runtime.lifecycle, setActiveView]);

  // Wire the context-smart Cobalt Circle FAB on mobile.
  const setFabAction = mobileDock?.setFabAction;
  useEffect(() => {
    if (!isMobileDockView || !setFabAction) return;

    if (primaryAction && primaryAction.running && primaryAction.onCancel) {
      setFabAction({
        kind: "cancel",
        label: t("cancel"),
        onAction: chrome.toolbarActions?.onCancel ?? primaryAction.onCancel,
      });
      return () => setFabAction(null);
    }

    const canRunPrimary = Boolean(primaryAction && !chrome.toolbarActions?.primaryActionInWorkspace);
    const hasCompletedResult = runtime.lifecycle === "completed" && runtime.result !== null;

    if (canRunPrimary && primaryAction && (!hasCompletedResult || runtime.lifecycle === "running")) {
      setFabAction({
        kind: "run",
        label: chrome.toolbarActions?.primaryActionLabel ?? primaryAction.label,
        disabled: primaryAction.disabled,
        running: primaryAction.running,
        onAction: primaryAction.onRun,
      });
      return () => setFabAction(null);
    }

    if (hasCompletedResult && runtime.result) {
      const currentResult = runtime.result;
      const artifact = resultArtifact(currentResult, t);
      const stored = firstStoredArtifact(currentResult);
      const preferDownload =
        currentResult.render === "files" ||
        currentResult.render === "image" ||
        (Boolean(stored) && artifact?.copy === undefined);

      if (preferDownload && (stored || artifact?.download)) {
        setFabAction({
          kind: "download",
          label: t("download"),
          onAction: () => {
            if (stored) {
              void readArtifact(stored)
                .then((file) => {
                  const url = URL.createObjectURL(file);
                  const link = document.createElement("a");
                  link.download = stored.name;
                  link.href = url;
                  link.click();
                  window.setTimeout(() => URL.revokeObjectURL(url), 0);
                })
                .catch(() => {
                  toast.error(t("downloadFailed"), { description: t("fileUnavailable") });
                });
            } else if (artifact?.download) {
              const dl = artifact.download;
              if (dl.href) {
                const link = document.createElement("a");
                link.download = dl.name;
                link.href = dl.href;
                link.click();
              } else if (dl.content !== undefined) {
                downloadResultContent(dl.content, dl.mime, dl.name, chrome.spec.toolId);
              }
            }
          },
        });
        return () => setFabAction(null);
      }

      if (artifact?.copy !== undefined && chrome.spec.capabilities?.copy !== false) {
        const copyText = artifact.copy;
        setFabAction({
          kind: "copy",
          label: artifact.copyLabel ?? t("copy"),
          onAction: () => {
            void navigator.clipboard
              .writeText(copyText)
              .then(() => {
                toast.success(t("copied"));
              })
              .catch(() => {
                toast.error(t("copyFailed"));
              });
          },
        });
        return () => setFabAction(null);
      }
    }

    if (canRunPrimary && primaryAction) {
      setFabAction({
        kind: "run",
        label: chrome.toolbarActions?.primaryActionLabel ?? primaryAction.label,
        disabled: primaryAction.disabled,
        running: primaryAction.running,
        onAction: primaryAction.onRun,
      });
      return () => setFabAction(null);
    }

    setFabAction(null);
    return () => setFabAction(null);
  }, [
    chrome.spec.capabilities?.copy,
    chrome.spec.toolId,
    chrome.toolbarActions?.onCancel,
    chrome.toolbarActions?.primaryActionInWorkspace,
    chrome.toolbarActions?.primaryActionLabel,
    isMobileDockView,
    primaryAction,
    runtime.lifecycle,
    runtime.result,
    setFabAction,
    t,
  ]);

  const mobileInlinePortal =
    isMobileDockView && inlineMobileActions && mobileDock?.inlineActionsHost
      ? createPortal(
          <TooltipProvider>
            {resetSnapshot ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label={t("undo")}
                    className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                    disabled={running}
                    onClick={undoReset}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <Undo2 aria-hidden="true" className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("undo")}</TooltipContent>
              </Tooltip>
            ) : null}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={t("reset")}
                  className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                  disabled={running || resetSnapshot !== null}
                  onClick={reset}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <RotateCcw aria-hidden="true" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("reset")}</TooltipContent>
            </Tooltip>
          </TooltipProvider>,
          mobileDock.inlineActionsHost,
        )
      : null;

  const mobileMorePortal =
    isMobileDockView && !inlineMobileActions && mobileDock?.morePortalHost
      ? createPortal(
          <div className="flex flex-col gap-3 p-3.5">
            {examples.length > 0 ? (
              <div className="flex flex-col gap-2">
                <span className="font-caption text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  {exampleLabel}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {examples.map((example, index) => (
                    <Button
                      className="h-8 max-w-full justify-start bg-muted/50 px-2.5 text-xs font-medium hover:bg-accent hover:text-primary"
                      disabled={running}
                      key={`${example.label}-${index}`}
                      onClick={() => {
                        loadExample(index);
                        mobileDock.closeSheet();
                      }}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <Sparkles aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                      <span className="truncate">{example.label}</span>
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}

            {chrome.toolbarActions?.before ||
            chrome.toolbarActions?.exampleControl !== undefined ||
            chrome.toolbarActions?.afterExample ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                {chrome.toolbarActions?.before}
                {chrome.toolbarActions?.exampleControl}
                {chrome.toolbarActions?.afterExample}
              </div>
            ) : null}

            {mobileOverflowActions.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 border-t border-border pt-3">
                {mobileOverflowActions.map((item) => (
                  <Button
                    className="h-8 max-w-full justify-start px-2.5 text-xs font-medium"
                    disabled={item.disabled}
                    key={item.id}
                    onClick={() => {
                      mobileDock.closeSheet();
                      item.onSelect();
                    }}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </Button>
                ))}
              </div>
            ) : null}

            <div
              className={`grid gap-2 ${examples.length > 0 || mobileOverflowActions.length > 0 ? "border-t border-border pt-3" : ""} ${
                (chrome.spec.sharing ? 1 : 0) + (resetSnapshot ? 1 : 0) + 1 >= 2 ? "grid-cols-2" : "grid-cols-1"
              }`}
            >
              {chrome.spec.sharing ? (
                <Button
                  className="h-9 justify-center text-xs font-medium"
                  disabled={!sharing.canCopy}
                  onClick={() => {
                    mobileDock.closeSheet();
                    void copyShareUrl();
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Link2 aria-hidden="true" className="size-3.5 shrink-0" />
                  <span>{t("copyLink")}</span>
                </Button>
              ) : null}

              {resetSnapshot ? (
                <Button
                  className="h-9 justify-center text-xs font-medium"
                  disabled={running}
                  onClick={() => {
                    undoReset();
                    mobileDock.closeSheet();
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Undo2 aria-hidden="true" className="size-3.5 shrink-0" />
                  <span>{t("undo")}</span>
                </Button>
              ) : null}

              <Button
                className="h-9 justify-center border-destructive/25 text-xs font-medium text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={running || resetSnapshot !== null}
                onClick={() => {
                  reset();
                  mobileDock.closeSheet();
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                <RotateCcw aria-hidden="true" className="size-3.5 shrink-0" />
                <span>{t("reset")}</span>
              </Button>
            </div>
          </div>,
          mobileDock.morePortalHost,
        )
      : null;

  if (isMobileDockView) {
    return (
      <>
        {mobileInlinePortal}
        {mobileMorePortal}
      </>
    );
  }

  return (
    <>
      {chrome.toolbarActions?.before}
      {chrome.toolbarActions?.exampleControl !== undefined ? (
        chrome.toolbarActions.exampleControl
      ) : examples.length === 1 ? (
        <Button
          className={exampleVariant === "link" ? "no-underline hover:no-underline" : undefined}
          disabled={running}
          onClick={() => loadExample(0)}
          size="xs"
          type="button"
          variant={exampleVariant}
        >
          {exampleIcon}
          {exampleLabel}
        </Button>
      ) : examples.length > 1 ? (
        <Select
          aria-label={t("example")}
          className={
            exampleVariant === "outline"
              ? "w-auto"
              : "w-auto border-transparent bg-transparent text-primary [&>svg]:text-primary"
          }
          disabled={running}
          onChange={(event) => loadExample(Number(event.target.value))}
          size="xs"
          value=""
        >
          <option disabled hidden value="">
            {exampleIcon}
            {exampleLabel}
          </option>
          {examples.map((example, index) => (
            <option key={`${example.label}-${index}`} value={index}>
              {example.label}
            </option>
          ))}
        </Select>
      ) : null}
      {chrome.toolbarActions?.afterExample}
      {chrome.spec.sharing ? (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="hidden md:inline-flex" tabIndex={!sharing.canCopy ? 0 : undefined}>
                <Button
                  disabled={!sharing.canCopy}
                  onClick={() => void copyShareUrl()}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <Link2 aria-hidden="true" />
                  {t("copyLink")}
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{t("shareHint")}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : null}
      <Button
        className="hidden md:inline-flex"
        disabled={running || resetSnapshot !== null}
        onClick={reset}
        size="xs"
        type="button"
        variant="outline"
      >
        {t("reset")}
      </Button>
      {resetSnapshot ? (
        <Button
          className="hidden md:inline-flex"
          disabled={running}
          onClick={undoReset}
          size="xs"
          type="button"
          variant="ghost"
        >
          <Undo2 aria-hidden="true" />
          {t("undo")}
        </Button>
      ) : null}
      {primaryAction && !chrome.toolbarActions?.primaryActionInWorkspace ? (
        <Button
          aria-busy={primaryAction.running || undefined}
          disabled={primaryAction.running && primaryAction.onCancel ? false : primaryAction.disabled}
          onClick={
            primaryAction.running && primaryAction.onCancel
              ? (chrome.toolbarActions?.onCancel ?? primaryAction.onCancel)
              : primaryAction.onRun
          }
          size="xs"
          type="button"
        >
          {primaryAction.running && !primaryAction.onCancel ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : null}
          {primaryAction.running && primaryAction.onCancel
            ? t("cancel")
            : (chrome.toolbarActions?.primaryActionLabel ?? primaryAction.label)}
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={t("toolActions", { name: chrome.spec.name })}
            className="md:hidden"
            size="icon-xs"
            type="button"
            variant="outline"
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[180px]" size="sm">
          {mobileOverflowActions.map((item) => (
            <DropdownMenuItem disabled={item.disabled} key={item.id} onSelect={item.onSelect}>
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          ))}
          {mobileOverflowActions.length > 0 ? <DropdownMenuSeparator /> : null}
          {chrome.spec.sharing ? (
            <DropdownMenuItem disabled={!sharing.canCopy} onSelect={() => void copyShareUrl()}>
              <Link2 aria-hidden="true" className="size-3.5" />
              {t("copyLink")}
            </DropdownMenuItem>
          ) : null}
          {resetSnapshot ? (
            <DropdownMenuItem disabled={running} onSelect={undoReset}>
              <Undo2 aria-hidden="true" className="size-3.5" />
              {t("undo")}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem disabled={running || resetSnapshot !== null} onSelect={reset}>
            <RotateCcw aria-hidden="true" className="size-3.5" />
            {t("reset")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

function ToolWorkspaceSlot(): ReactElement {
  const t = useTranslations("Tool.runtime");
  const chrome = useToolChrome();
  const runtime = useRuntime();
  const primaryAction = usePrimaryAction();
  const Workspace = chrome.Workspace;
  const running = runtime.lifecycle === "running";
  const activeProgress = useMemo(() => {
    if (!running) return null;
    if (runtime.progress) {
      return runtime.progress.stageMessage && t.has(runtime.progress.stageMessage.key)
        ? { ...runtime.progress, stage: t(runtime.progress.stageMessage.key, runtime.progress.stageMessage.values) }
        : runtime.progress;
    }
    return chrome.progress ?? null;
  }, [chrome.progress, running, runtime.progress, t]);
  const previousResult = useRef(runtime.result);
  const notifiedResult = useRef<ToolResult | null>(null);
  const handoffApplied = useRef(false);

  useEffect(() => {
    if (handoffApplied.current || !chrome.shareInitialized || chrome.hasSavedSnapshot) return;
    if (typeof window !== "undefined" && window.location.hash.startsWith("#share=")) {
      handoffApplied.current = true;
      return;
    }

    let cancelled = false;
    const applyHandoff = async () => {
      const handoff = await readToolHandoffAsync(chrome.spec.toolId);
      if (cancelled || !handoff) return;

      if (chrome.spec.input.kind === "files") {
        const files = handoff.files ?? [];
        if (files.length === 0) return;
        const selected = chrome.spec.input.multiple ? [...files] : files.slice(0, 1);
        if (!cancelled) {
          handoffApplied.current = true;
          runtime.setInput({ text: "", files: selected });
          void clearToolHandoffAsync();
          toast.success("Input loaded", {
            description:
              selected.length === 1
                ? `${selected[0].name} is ready in ${chrome.spec.name}.`
                : `${selected.length} files are ready in ${chrome.spec.name}.`,
          });
        }
        return;
      }

      if (chrome.spec.input.kind === "text") {
        const file = handoff.files?.[0];
        if (file && chrome.spec.input.acceptFiles) {
          try {
            const read = await readTextFileForEditor(file, {
              maxEditableBytes: chrome.spec.input.acceptFiles.maxEditableBytes,
              maxLength: chrome.spec.input.maxLength,
            });
            if (!cancelled) {
              handoffApplied.current = true;
              runtime.setInput({ text: read.text, files: [file] });
              void clearToolHandoffAsync();
              toast.success("File loaded", {
                description: `${file.name} is ready in ${chrome.spec.name}.`,
              });
            }
            return;
          } catch {
            // Fall through to text payload if available.
          }
        }
        if (handoff.text) {
          const text =
            chrome.spec.input.maxLength !== undefined
              ? handoff.text.slice(0, chrome.spec.input.maxLength)
              : handoff.text;
          if (!cancelled) {
            handoffApplied.current = true;
            runtime.setInput({ text, files: [] });
            void clearToolHandoffAsync();
            toast.success("Input loaded", {
              description: handoff.sourceLabel
                ? `${handoff.sourceLabel} is ready in ${chrome.spec.name}.`
                : `Your input is ready in ${chrome.spec.name}.`,
            });
          }
        }
        return;
      }

      if (chrome.spec.input.kind === "fields" && handoff.text) {
        const primaryField =
          chrome.spec.input.fields.find((field) => field.channel === "text") ?? chrome.spec.input.fields[0];
        if (primaryField && primaryField.channel === "text") {
          const text =
            primaryField.maxLength !== undefined ? handoff.text.slice(0, primaryField.maxLength) : handoff.text;
          if (!cancelled) {
            handoffApplied.current = true;
            runtime.setInput({ text, files: [] });
            void clearToolHandoffAsync();
            toast.success("Input loaded", {
              description: handoff.sourceLabel
                ? `${handoff.sourceLabel} is ready in ${chrome.spec.name}.`
                : `Your input is ready in ${chrome.spec.name}.`,
            });
          }
        }
      }
    };

    void applyHandoff();
    return () => {
      cancelled = true;
    };
  }, [chrome.shareInitialized, chrome.spec, runtime.setInput]);
  const dirty = isWorkspaceDirty(chrome, runtime.input);

  useEffect(() => {
    const workspace = document.getElementById("tool-workspace");
    if (workspace) workspace.dataset.languageSwitchState = running ? "running" : dirty ? "dirty" : "clean";
  }, [dirty, running]);

  useEffect(() => {
    if (runtime.lifecycle !== "completed" || !runtime.result || notifiedResult.current === runtime.result) return;
    notifiedResult.current = runtime.result;
    const notification = runtime.result.notification;
    if (!notification) return;
    const notify =
      notification.level === "error" ? toast.error : notification.level === "warn" ? toast.warning : toast.success;
    notify(notification.label, { description: notification.detail });
  }, [runtime.lifecycle, runtime.result]);

  useEffect(() => {
    const previous = previousResult.current;
    if (previous !== null && previous !== runtime.result) {
      cleanupResultArtifacts(previous);
    }
    if (previous !== null && runtime.result === null) {
      chrome.cleanupWorkerArtifacts();
    }
    previousResult.current = runtime.result;
  }, [chrome.cleanupWorkerArtifacts, runtime.result]);

  useEffect(() => () => cleanupResultArtifacts(previousResult.current), []);

  const signInHref = `/auth?returnTo=${encodeURIComponent(chrome.returnTo)}`;
  const saveContext: WorkspaceSaveContext = {
    isAuthenticated: chrome.isAuthenticated,
    signInHref,
    activeSave: chrome.activeSave,
    isDirty: dirty,
    onTriggerSave: () => chrome.triggerSaveRef.current?.(),
  };

  return (
    <Suspense fallback={null}>
      <Workspace
        key={chrome.workspaceKey}
        disabled={chrome.spec.trigger.mode !== "live" && running && runtime.result === null}
        error={runtime.error || undefined}
        errorLocation={runtime.error ? chrome.errorLocation : undefined}
        hasSavedSnapshot={chrome.hasSavedSnapshot}
        input={runtime.input}
        lifecycle={runtime.lifecycle}
        onInputChange={runtime.setInput}
        onSeedBaseline={chrome.seedBaseline}
        onDirtyChange={chrome.setExtraDirty}
        onSettingChange={chrome.onSettingChange}
        onToolbarActionsChange={chrome.setToolbarActions}
        onValidationChange={chrome.onValidationChange}
        primaryAction={primaryAction}
        progress={activeProgress}
        result={runtime.result}
        running={running}
        saveContext={saveContext}
        settings={chrome.settings}
        spec={chrome.spec}
        conversions={chrome.conversions}
      />
    </Suspense>
  );
}

function cleanupResultArtifacts(result: ToolResult | null): void {
  if (!result) return;
  const jobIds = new Set<string>();
  for (const artifact of result.artifacts ?? []) {
    if (artifact.storage !== "inline") jobIds.add(artifact.jobId);
  }
  if (result.render === "files") {
    for (const artifact of result.files) jobIds.add(artifact.jobId);
  }
  for (const section of result.sections ?? []) {
    if (section.body.render !== "files") continue;
    for (const artifact of section.body.files) jobIds.add(artifact.jobId);
  }
  for (const jobId of jobIds) {
    void cleanupArtifactJobWithRetry(jobId).catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------
// The page.
// ---------------------------------------------------------------------------

function defaultSettings(spec: ToolSpec): RuntimeSettings {
  return Object.fromEntries(Object.entries(spec.settings.fields).map(([key, field]) => [key, field.default]));
}

/**
 * The legacy `ToolDefinition` the workbench frame still consumes, derived from
 * the spec rather than declared a second time. `iconKey` is empty because icons
 * are database-owned data now, and the settings list is empty because
 * `SettingsPanel` renders the spec's own typed fields.
 */
function toWorkbenchDefinition(spec: ToolSpec, definitionKey: string): ToolDefinition {
  return {
    app: spec.app,
    capabilities: spec.capabilities ?? {},
    definitionKey,
    iconKey: "",
    input: {
      // The frame reads no input field; "none" has no legacy counterpart.
      kind: spec.input.kind === "files" ? "files" : spec.input.kind === "fields" ? "fields" : "text",
      label: spec.input.kind === "none" ? spec.name : spec.input.label,
    },
    labels: {
      empty: spec.labels.empty,
      primaryAction: spec.trigger.mode === "manual" ? spec.trigger.actionLabel : undefined,
      ready: spec.labels.ready,
      running: spec.labels.running,
    },
    settings: [],
    toolId: spec.toolId,
    trigger: {
      debounceMs: spec.trigger.mode === "live" ? spec.trigger.debounceMs : undefined,
      mode: spec.trigger.mode,
    },
  };
}

export interface ToolPageProps {
  availableLocales?: readonly Locale[];
  /** Sibling image-conversion specs, so the workspace can switch output format. */
  conversions?: readonly ToolSpec[];
  account: { returnTo: string; user?: { name: string; isAdmin?: boolean } | null };
  category: string;
  /** The tool's folder under `tools/`. Never the public slug. */
  definitionKey: string;
  description: string;
  icon: ResolvedIcon;
  relatedTools: readonly { href: string; label: string }[];
  /** Resolved system limits for this request; code defaults when omitted. */
  limits?: RuntimeLimits;
  /** Hydrated server-saved snapshot when opened via `/devtools/[slug]/[saveSlug]`. */
  initialSave?: ToolSaveRecord | null;
  /** Public tool slug for building canonical save URLs. */
  toolSlug?: string;
  spec: ToolSpec;
  title: string;
}

export default function ToolPage(props: ToolPageProps): ReactElement {
  return (
    <div data-tool-locales={JSON.stringify(props.availableLocales ?? ["en"])}>
      <ToolPageState key={`${props.definitionKey}:${props.initialSave?.slug ?? "fresh"}`} {...props} />
    </div>
  );
}

function ToolPageState({
  account,
  category,
  conversions,
  definitionKey,
  description,
  icon,
  initialSave = null,
  limits,
  relatedTools,
  spec,
  title,
  toolSlug,
}: ToolPageProps): ReactElement {
  // Idempotent, and must be in place before any child reads a limit.
  if (limits) setRuntimeLimits(limits);
  const t = useTranslations("Tool.runtime");
  const framework = useTranslations("Workbench");
  const sessionUser = useNavSession(account.user);
  const [errorLocation, setErrorLocation] = useState<{ line: number; column: number }>();
  const [settings, setSettings] = useState<RuntimeSettings>(() =>
    initialSave ? { ...defaultSettings(spec), ...initialSave.payload.settings } : defaultSettings(spec),
  );
  const [cleanBaseline, setCleanBaseline] = useState<CleanBaseline>(() =>
    initialSave
      ? {
          text: initialSave.payload.input.text,
          secondary: initialSave.payload.input.secondary ?? "",
          settings: { ...defaultSettings(spec), ...initialSave.payload.settings },
        }
      : {
          text: "",
          secondary: "",
          settings: defaultSettings(spec),
        },
  );
  const starterBaselineRef = useRef<CleanBaseline | null>(null);
  const triggerSaveRef = useRef<(() => void) | null>(null);
  const [activeSave, setActiveSave] = useState<ToolSaveRecord | null>(initialSave);
  const [extraDirty, setExtraDirty] = useState(false);
  const [validationReason, setValidationReason] = useState<string | null>(null);
  const [toolbarActions, setToolbarActions] = useState<WorkspaceToolbarActions | null>(null);
  const [workspaceKey, setWorkspaceKey] = useState(0);
  const [shareInitialized, setShareInitialized] = useState(!spec.sharing || Boolean(initialSave));
  const completedShare = useRef<{ input: WorkspaceInputState; settings: RuntimeSettings } | null>(null);
  const {
    cleanupArtifacts: cleanupWorkerArtifacts,
    progress,
    reset: resetWorker,
    run: runOnWorker,
  } = useWorkerHost(spec);

  useEffect(() => {
    void sweepStaleArtifactJobsOnce().catch(() => undefined);
  }, []);

  const onSettingChange = useCallback((key: string, value: unknown) => {
    setSettings((current) => (Object.is(current[key], value) ? current : { ...current, [key]: value }));
  }, []);

  const seedBaseline = useCallback(
    (seededInput: WorkspaceInputState, seededSettings?: Readonly<Record<string, unknown>>) => {
      const baseline: CleanBaseline = {
        text: seededInput.text,
        secondary: seededInput.secondary ?? "",
        settings: seededSettings ? { ...defaultSettings(spec), ...seededSettings } : defaultSettings(spec),
      };
      starterBaselineRef.current = baseline;
      setCleanBaseline(baseline);
    },
    [spec],
  );

  const markSavedClean = useCallback(
    (payload: ToolSavePayload, save?: ToolSaveRecord) => {
      if (save) setActiveSave(save);
      setCleanBaseline({
        text: payload.input.text,
        secondary: payload.input.secondary ?? "",
        settings: { ...defaultSettings(spec), ...payload.settings },
      });
      setExtraDirty(false);
    },
    [spec],
  );

  const markSaveDeleted = useCallback(() => {
    setActiveSave(null);
    setCleanBaseline(
      starterBaselineRef.current ?? {
        text: "",
        secondary: "",
        settings: defaultSettings(spec),
      },
    );
  }, [spec]);

  const initializeSharing = useCallback(
    (state: ToolShareState | null) => {
      if (state || shareInitialized) {
        const nextSettings = state?.settings ?? defaultSettings(spec);
        setSettings(nextSettings);
        if (state) {
          setCleanBaseline({
            text: state.input.text ?? "",
            secondary: state.input.secondary ?? "",
            settings: nextSettings,
          });
          setExtraDirty(false);
        }
        completedShare.current = null;
        setValidationReason(null);
        // Only remount the workspace on subsequent hash/history navigation, not initial mount hydration.
        if (shareInitialized) {
          setWorkspaceKey((current) => current + 1);
        }
      }
      setShareInitialized(true);
    },
    [shareInitialized, spec],
  );

  const resetPageState = useCallback(() => {
    completedShare.current = null;
    const defaults = defaultSettings(spec);
    setSettings(defaults);
    starterBaselineRef.current = null;
    setCleanBaseline({ text: "", secondary: "", settings: defaults });
    setExtraDirty(false);
    setValidationReason(null);
    resetWorker();
    setWorkspaceKey((current) => current + 1);
  }, [resetWorker, spec]);

  const execute = useCallback(
    async (
      input: WorkspaceInputState,
      _runtimeSettings: ToolSettings,
      signal: AbortSignal,
      onProgress?: (progress: ToolRunProgress) => void,
    ): Promise<ToolExecutionOutcome<ToolResult>> => {
      setErrorLocation(undefined);
      try {
        const complete = (outcome: ToolExecutionOutcome<ToolResult>) => {
          signal.throwIfAborted();
          if (spec.sharing) completedShare.current = { input, settings };
          const result = translateToolResult(outcome.result, (message, fallback) =>
            t.has(message.key) ? t(message.key, message.values) : fallback,
          );
          return { ...outcome, result, facts: result.stats ?? outcome.facts };
        };
        const conversion = resolveImageConversion(spec, settings, conversions);
        const runKey = conversion.choices.length ? conversion.key : definitionKey;
        const run = await loadMainThreadRun(runKey);
        signal.throwIfAborted();
        if (run) {
          // `parseSettings` treats this as `unknown` and coerces every declared
          // field, so the runtime's flat-scalar view is not the trust boundary.
          return complete(
            await createExecute(conversion.spec, run)(
              await toRunInput(input),
              conversion.settings as ToolSettings,
              signal,
              onProgress,
            ),
          );
        }

        try {
          const result = await runOnWorker(
            {
              files: toWorkerFiles(input.files),
              key: runKey,
              secondary: input.secondary,
              settings: conversion.settings,
              spec: conversion.spec,
              text: input.text,
            },
            signal,
          );
          return complete(toOutcome(result));
        } catch (error: unknown) {
          // The worker reports a folder with no `run.worker` as an unknown tool;
          // that is the signal to fall through to the server host.
          if (!(error instanceof ToolError) || error.code !== "unknown-tool") throw error;
        }

        return complete(toOutcome(await runOnServer(runKey, input, conversion.settings, signal)));
      } catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof ToolError) {
          const { line, column } = error.details ?? {};
          if (typeof line === "number" && typeof column === "number") setErrorLocation({ line, column });
          throw translateToolError(
            error,
            (message) => (t.has(message.key) ? t(message.key, message.values) : undefined),
            (message) => (framework.has(message.key) ? framework(message.key, message.values) : undefined),
          );
        }
        throw error;
      }
    },
    [conversions, definitionKey, runOnWorker, settings, spec, t, framework],
  );

  const initialInput = useMemo<WorkspaceInputState>(
    () =>
      initialSave
        ? {
            files: [],
            text: initialSave.payload.input.text,
            ...(initialSave.payload.input.secondary !== undefined
              ? { secondary: initialSave.payload.input.secondary }
              : {}),
          }
        : EMPTY_INPUT,
    [initialSave],
  );

  // Memoised on purpose: `useToolRuntime` keys its effects on the whole spec, so
  // a new object every render would re-enter execution forever.
  const runtimeSpec = useMemo<ToolRuntimeSpec<WorkspaceInputState, ToolSettings, ToolResult>>(
    () => ({
      debounceMs: spec.trigger.mode === "live" ? spec.trigger.debounceMs : undefined,
      execute,
      initialInput,
      initialSettings: RUNTIME_SETTINGS,
      isEmpty: (input) => !shareInitialized || isEmptyInput(spec.input, input),
      refreshOnSettingsChange: settings,
      shouldAutoRun: (input) => {
        const maxEditableBytes = spec.input.kind === "text" ? spec.input.acceptFiles?.maxEditableBytes : undefined;
        return !isLargeTextFile(input.files[0], maxEditableBytes);
      },
      trigger: spec.trigger.mode,
      validate: () => NO_ISSUES,
    }),
    [execute, initialInput, settings, shareInitialized, spec],
  );

  const Workspace = resolveWorkspace(definitionKey);

  const chrome = useMemo<ToolChrome>(
    () => ({
      cleanBaseline,
      extraDirty,
      seedBaseline,
      setExtraDirty,
      markSavedClean,
      markSaveDeleted,
      errorLocation,
      cleanupWorkerArtifacts,
      onSettingChange,
      onValidationChange: setValidationReason,
      progress:
        progress?.stageMessage && t.has(progress.stageMessage.key)
          ? { ...progress, stage: t(progress.stageMessage.key, progress.stageMessage.values) }
          : progress,
      resetPageState,
      settings,
      spec,
      conversions,
      setToolbarActions,
      toolbarActions,
      validationReason,
      Workspace,
      workspaceKey,
      shareInitialized,
      initializeSharing,
      completedShare,
      initialSave,
      activeSave,
      hasSavedSnapshot: Boolean(initialSave),
      toolSlug,
      isAuthenticated: Boolean(sessionUser),
      returnTo: account.returnTo,
      triggerSaveRef,
    }),
    [
      cleanBaseline,
      extraDirty,
      seedBaseline,
      markSavedClean,
      markSaveDeleted,
      errorLocation,
      t,
      cleanupWorkerArtifacts,
      onSettingChange,
      progress,
      resetPageState,
      settings,
      spec,
      conversions,
      toolbarActions,
      validationReason,
      Workspace,
      workspaceKey,
      shareInitialized,
      initializeSharing,
      initialSave,
      activeSave,
      toolSlug,
      sessionUser,
      account.returnTo,
    ],
  );

  return (
    <ToolChromeContext.Provider value={chrome}>
      <Toaster position="bottom-right" />
      <UniversalWorkbench
        account={account}
        category={category}
        categoryKey={spec.category}
        content={spec.content}
        definition={toWorkbenchDefinition(spec, definitionKey)}
        description={description}
        relatedTools={relatedTools}
        runtimeSpec={runtimeSpec}
        completedStatus={toolbarActions?.status}
        statusMeta={toolbarActions?.statusMeta}
        StatusTrailing={ToolUnsavedStatus}
        validationReason={validationReason}
        title={title}
        BreadcrumbActions={ToolSaveHeaderActions}
        Toolbar={ToolToolbar}
        toolbarLeading={toolbarActions?.leading}
        workbenchIcon={icon.kind === "url" ? <ToolIcon icon={icon} size={28} /> : undefined}
        workbenchMark={spec.workbenchMark}
        Workspace={ToolWorkspaceSlot}
      />
    </ToolChromeContext.Provider>
  );
}

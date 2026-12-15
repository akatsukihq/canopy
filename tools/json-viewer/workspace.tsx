"use client";

import { useTranslations } from "next-intl";

import {
  FieldLabel,
  P,
  Strong,
  Muted,
  Caption,
  Button,
  ToolActionButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Toaster,
  toast,
  FileChip,
} from "@/components/ui/index.tsx";
import {
  AlignLeft,
  CircleCheckBig,
  FileText,
  FileWarning,
  Loader2,
  Minimize2,
  Trash2,
  WandSparkles,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";

import {
  type JsonEditorController,
  JsonResultRenderer,
  type JsonResultView,
  ROOT_JSON_TREE_PATH,
} from "@/components/JsonResultRenderer";
import { SplitStack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import { SourceTextarea } from "@/components/WorkspaceInput";
import type { CodeEditorHandle } from "@/components/content/CodeEditor";
import { textInputFileIssue } from "@/components/FileInput";
import { ResultView } from "@/components/ResultView";
import type { WorkspaceProps, WorkspaceToolbarActions } from "@/components/ToolWorkspace";
import { isLargeTextFile, readTextFileForEditor } from "@/lib/tool-framework/textFileInput";

import { describeJsonViewerRepair } from "./execution";

type JsonTreeResult = { text: string; value: unknown } | null;
type JsonTransformPreview = {
  input: string;
  text: string;
  value: unknown;
} | null;
type JsonViewerSnapshot = { code: string; value: unknown };
type JsonViewerDraft = JsonViewerSnapshot & {
  future: JsonViewerSnapshot[];
  past: JsonViewerSnapshot[];
};
type JsonNoticeTone = "info" | "success" | "warning";
type JsonErrorLocation = { column: number; line: number };

function prettyJson(value: unknown) {
  return JSON.stringify(value, null, 2) ?? "null";
}

function displayJsonNotice(
  dismissLabel: string,
  message: string,
  tone: JsonNoticeTone = "info",
  action?: { label: string; onClick: () => void },
) {
  const options = {
    action: action ?? {
      label: dismissLabel,
      onClick: () => toast.dismiss("json-viewer-notice"),
    },
    duration: 6_000,
    id: "json-viewer-notice",
  };
  if (tone === "success") {
    toast.success(message, options);
    return;
  }
  if (tone === "warning") {
    toast.warning(message, options);
    return;
  }
  toast.info(message, options);
}

function GoToJsonError({
  className = "",
  location,
  onClick,
}: {
  className?: string;
  location: JsonErrorLocation;
  onClick: () => void;
}) {
  const t = useTranslations("Tool.runtime");
  return (
    <Button
      size="xs"
      variant="link"
      aria-label={t("goToErrorLabel", location)}
      className={`text-destructive ${className}`}
      onClick={onClick}
      type="button"
    >
      {t("goToError", location)}
    </Button>
  );
}

const BROKEN_EXAMPLE = '[{"id":1,"name":"Alice","age":},{"id":2,"name":"Bob","age":30}]';
const JSON_VALUE_TOKEN_PATTERN =
  /"(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"|'(?:\\.|[^\\'])*'|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function risksNumericPrecisionLoss(input: string) {
  for (const match of input.matchAll(JSON_VALUE_TOKEN_PATTERN)) {
    const token = match[0];
    if (token.startsWith('"') || token.startsWith("'") || token.startsWith("//") || token.startsWith("/*")) continue;
    const value = Number(token);
    const significantDigits = token
      .split(/[eE]/, 1)[0]
      .replace("-", "")
      .replace(".", "")
      .replace(/^0+|0+$/g, "").length;
    if (
      !Number.isFinite(value) ||
      Object.is(value, -0) ||
      (Number.isInteger(value) && !Number.isSafeInteger(value)) ||
      significantDigits > 15 ||
      (value === 0 && /[1-9]/.test(token))
    )
      return true;
  }
  return false;
}

function JsonSourceEditor({
  editorId,
  editorRef,
  onNotice,
  onSourceChange,
  ...props
}: WorkspaceProps & {
  editorId: string;
  editorRef: RefObject<CodeEditorHandle | null>;
  onNotice: (message: string, tone?: JsonNoticeTone) => void;
  onSourceChange: (text: string) => void;
}) {
  const t = useTranslations("Tool.runtime");
  const inputSpec = props.spec.input;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileReadRequestRef = useRef(0);
  const selectedFile = props.input.files[0];
  const acceptedFile = inputSpec.kind === "text" ? inputSpec.acceptFiles : undefined;
  const largeFile = isLargeTextFile(selectedFile, acceptedFile?.maxEditableBytes);
  const inputBytes = useMemo(() => new TextEncoder().encode(props.input.text).length, [props.input.text]);

  useEffect(() => {
    fileReadRequestRef.current += 1;
  }, [props.input.files, props.input.text]);

  if (inputSpec.kind !== "text") return null;

  const chooseFile = async (file: File) => {
    if (!acceptedFile) return;
    const issue = textInputFileIssue(file, acceptedFile);
    if (issue) {
      onNotice(issue, "warning");
      return;
    }
    try {
      const request = ++fileReadRequestRef.current;
      const loaded = await readTextFileForEditor(file, {
        maxEditableBytes: acceptedFile.maxEditableBytes,
        maxLength: inputSpec.maxLength,
      });
      if (request !== fileReadRequestRef.current) return;
      props.onInputChange({ ...props.input, files: [file], text: loaded.text });
    } catch {
      onNotice(t("fileUnreadable", { name: file.name }), "warning");
    }
  };

  return (
    <WorkspaceSurface
      actions={
        <div className="flex items-center gap-1">
          {acceptedFile ? (
            <>
              <input
                accept={acceptedFile.accept}
                className="sr-only"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void chooseFile(file);
                }}
                ref={fileInputRef}
                type="file"
              />
              <ToolActionButton
                action="upload"
                disabled={props.disabled}
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                {t("upload")}
              </ToolActionButton>
            </>
          ) : null}
          <ToolActionButton
            action="copy"
            aria-label={largeFile ? t("copyPreviewLabel") : t("copyInputLabel")}
            disabled={props.input.text.length === 0}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(props.input.text);
                onNotice(largeFile ? t("previewCopied") : t("inputCopied"), "success");
              } catch {
                onNotice(t("copyInputFailed"), "warning");
              }
            }}
            type="button"
          >
            {largeFile ? t("copyPreview") : t("copy")}
          </ToolActionButton>
        </div>
      }
      className="h-full"
      contentClassName="bg-background"
      meta={
        selectedFile ? (
          <FileChip
            file={selectedFile}
            disabled={props.disabled}
            details={largeFile ? t("largeFileMode") : undefined}
            onRemove={() => {
              fileReadRequestRef.current += 1;
              props.onInputChange({ ...props.input, files: [], text: "" });
              editorRef.current?.focus();
            }}
          />
        ) : (
          t("inputBytes", { count: inputBytes })
        )
      }
      metaPosition={selectedFile ? "start" : "actions"}
      description={largeFile ? t("largeFileMode") : undefined}
      purpose="editor"
      title={t("inputTitle")}
    >
      <FieldLabel className="sr-only" htmlFor={editorId}>
        {inputSpec.label}
      </FieldLabel>
      <SourceTextarea
        aria-label={inputSpec.label}
        className="min-h-0 flex-1"
        disabled={props.disabled}
        editorRef={editorRef}
        id={editorId}
        language="json"
        onChange={(text) => {
          onSourceChange(text);
        }}
        placeholder={inputSpec.placeholder}
        readOnly={largeFile}
        value={props.input.text}
      />
    </WorkspaceSurface>
  );
}

function JsonResultPlaceholder({
  error,
  errorLocation,
  onGoToError,
  running,
}: Pick<WorkspaceProps, "error" | "running"> & {
  errorLocation: JsonErrorLocation | null;
  onGoToError: () => void;
}) {
  const t = useTranslations("Tool.runtime");
  const title = error ? t("treeUnavailable") : running ? t("parsing") : t("treePlaceholder");
  const description = error ?? (running ? t("parsing") : t("treeDescription"));

  return (
    <div
      className="absolute inset-x-0 top-[46px] bottom-0 z-10 flex items-center justify-center bg-card p-6 text-center"
      data-testid="json-result-placeholder"
      role="status"
    >
      <div className="max-w-sm">
        <P className="text-foreground">
          <Strong>{title}</Strong>
        </P>
        <Muted className="mt-1 text-muted-foreground">{description}</Muted>
        {error && errorLocation ? (
          <GoToJsonError className="mt-3" location={errorLocation} onClick={onGoToError} />
        ) : null}
      </div>
    </div>
  );
}

function JsonResultPane({
  editor,
  error,
  errorLocation,
  formattedValue,
  onGoToError,
  onSearchMatchIndexChange,
  onSearchQueryChange,
  onStatusChange,
  onViewChange,
  running,
  searchMatchIndex,
  searchQuery,
  source,
  tree,
  view,
}: Pick<WorkspaceProps, "error" | "running"> & {
  editor: JsonEditorController;
  errorLocation: JsonErrorLocation | null;
  formattedValue: string;
  onGoToError: () => void;
  onSearchMatchIndexChange: (index: number) => void;
  onSearchQueryChange: (query: string) => void;
  onStatusChange: (message: string, tone: JsonNoticeTone) => void;
  onViewChange: (view: JsonResultView) => void;
  searchMatchIndex: number;
  searchQuery: string;
  source: string;
  tree: JsonTreeResult;
  view: JsonResultView;
}) {
  const t = useTranslations("Tool.runtime");
  const ready = tree !== null;
  const output = tree?.text ?? source;

  return (
    <div aria-busy={running || undefined} className="relative h-full min-h-0">
      <fieldset
        aria-disabled={!ready || undefined}
        className="m-0 h-full min-w-0 border-0 p-0"
        disabled={!ready}
        inert={!ready}
      >
        <JsonResultRenderer
          artifactValue={output}
          className="h-full [&_header>div:last-child>button]:!text-muted-foreground"
          defaultOpenDepth={1}
          downloadName="smarttools-json-viewer.json"
          editor={editor}
          formattedValue={formattedValue}
          maxVisibleEntries={1_000}
          onCopy={async (value, label) => {
            try {
              await navigator.clipboard.writeText(value);
              onStatusChange(t("valueCopied", { label }), "success");
            } catch {
              onStatusChange(t("copyValueFailed"), "warning");
            }
          }}
          onSearchMatchIndexChange={onSearchMatchIndexChange}
          onSearchQueryChange={onSearchQueryChange}
          onViewChange={onViewChange}
          persistentSearch
          searchMatchIndex={searchMatchIndex}
          searchQuery={searchQuery}
          selectedPath={ROOT_JSON_TREE_PATH}
          value={tree?.value ?? null}
          view={view}
        />
      </fieldset>
      {!ready ? (
        <JsonResultPlaceholder
          error={error}
          errorLocation={errorLocation}
          onGoToError={onGoToError}
          running={running}
        />
      ) : null}
    </div>
  );
}

export default function JsonViewerWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Tool.runtime");
  const showJsonNotice = useCallback(
    (message: string, tone: JsonNoticeTone = "info", action?: { label: string; onClick: () => void }) => {
      displayJsonNotice(t("dismiss"), message, tone, action);
    },
    [t],
  );
  const editorId = useId();
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const [resultView, setResultView] = useState<JsonResultView>("code");
  const [resultSearchQuery, setResultSearchQuery] = useState("");
  const [resultSearchMatchIndex, setResultSearchMatchIndex] = useState(0);
  const pendingLargeActionRef = useRef<"format" | "minify" | "validate" | null>(null);
  const [transformPreview, setTransformPreview] = useState<JsonTransformPreview>(null);
  const [viewerDraft, setViewerDraft] = useState<JsonViewerDraft | null>(null);
  const tree = useMemo<JsonTreeResult>(
    () =>
      props.result?.render === "json-tree" && typeof props.result.text === "string"
        ? { text: props.result.text, value: props.result.value }
        : null,
    [props.result],
  );
  const acceptedFile = props.spec.input.kind === "text" ? props.spec.input.acceptFiles : undefined;
  const largeFile = isLargeTextFile(props.input.files[0], acceptedFile?.maxEditableBytes);
  const precisionWarning = useMemo(
    () => !largeFile && risksNumericPrecisionLoss(props.input.text),
    [largeFile, props.input.text],
  );
  const errorLocation = props.errorLocation ?? null;
  const displayedTree = transformPreview?.input === props.input.text ? transformPreview : tree;
  const workingOutput = precisionWarning
    ? props.input.text
    : (viewerDraft?.code ?? displayedTree?.text ?? props.input.text);
  const workingTree = viewerDraft ? { text: workingOutput, value: viewerDraft.value } : null;
  const formattedViewerValue = precisionWarning
    ? props.input.text
    : viewerDraft
      ? prettyJson(viewerDraft.value)
      : displayedTree
        ? prettyJson(displayedTree.value)
        : props.input.text;

  const goToError = useCallback(() => {
    if (!errorLocation) return;
    editorRef.current?.scrollToLine(errorLocation.line, errorLocation.column);
    editorRef.current?.focus();
  }, [errorLocation]);
  const errorIsInPreview = useMemo(() => {
    if (!errorLocation) return false;
    const lines = props.input.text.split(/\r\n|\r|\n/);
    const line = lines[errorLocation.line - 1];
    return line !== undefined && errorLocation.column <= line.length + 1;
  }, [errorLocation, props.input.text]);

  const updateSource = useCallback(
    (text: string) => props.onInputChange({ ...props.input, files: [], text }),
    [props.input, props.onInputChange],
  );
  const applySource = useCallback(
    (text: string, status: string) => {
      const previousSource = props.input.text;
      updateSource(text);
      showJsonNotice(status, "success", {
        label: t("undo"),
        onClick: () => {
          updateSource(previousSource);
          showJsonNotice(t("undone"), "success");
        },
      });
    },
    [props.input.text, updateSource, showJsonNotice, t],
  );
  const editorController = useMemo<JsonEditorController>(
    () => ({
      canRedo: Boolean(viewerDraft?.future.length),
      canUndo: Boolean(viewerDraft?.past.length),
      code: precisionWarning ? props.input.text : (viewerDraft?.code ?? ""),
      onRedo: () => {
        setViewerDraft((current) => {
          if (!current || current.future.length === 0) return current;
          const next = current.future[current.future.length - 1];
          return {
            ...current,
            ...next,
            future: current.future.slice(0, -1),
            past: [...current.past, { code: current.code, value: current.value }],
          };
        });
      },
      onUndo: () => {
        setViewerDraft((current) => {
          if (!current || current.past.length === 0) return current;
          const previous = current.past[current.past.length - 1];
          return {
            ...current,
            ...previous,
            future: [...current.future, { code: current.code, value: current.value }],
            past: current.past.slice(0, -1),
          };
        });
      },
      onValueChange: (value) => {
        if (precisionWarning) {
          showJsonNotice(t("precisionEditBlocked"), "warning");
          return;
        }
        setViewerDraft((current) => {
          if (!current) return current;
          const code = prettyJson(value);
          if (code === prettyJson(current.value)) return current;
          return {
            ...current,
            code,
            future: [],
            past: [...current.past, { code: current.code, value: current.value }],
            value,
          };
        });
      },
    }),
    [precisionWarning, props.input.text, viewerDraft, showJsonNotice, t],
  );

  useEffect(() => {
    setTransformPreview(null);
    setViewerDraft(null);
  }, [props.input.text]);

  useEffect(() => {
    if (!tree) return;
    setViewerDraft({
      code: tree.text,
      future: [],
      past: [],
      value: tree.value,
    });
  }, [tree]);
  const showTransformResult = useCallback(
    (text: string, value: unknown, status: string) => {
      setResultView("code");
      setTransformPreview({ input: props.input.text, text, value });
      setViewerDraft({
        code: text,
        future: [],
        past: [],
        value,
      });
      showJsonNotice(status, "success");
    },
    [props.input.text, showJsonNotice],
  );
  const clearSource = useCallback(() => {
    applySource("", t("inputCleared"));
  }, [applySource, t]);
  const repairSource = useCallback(() => {
    if (precisionWarning) {
      showJsonNotice(t("precisionRepairBlocked"), "warning");
      return;
    }
    const repairMode = props.settings.repairMode === "null" ? "null" : "remove";
    const repaired = describeJsonViewerRepair(props.input.text, repairMode);
    if (!repaired.ok) {
      showJsonNotice(
        t(
          repaired.error.kind === "empty"
            ? "repairEmpty"
            : repaired.error.kind === "too-large"
              ? "repairTooLarge"
              : "repairFailed",
          { limit: 2_000_000 },
        ),
        "warning",
      );
      return;
    }
    if (
      repairMode === "remove" &&
      repaired.changedPaths.length > 0 &&
      !window.confirm(
        t("repairConfirmation", { count: repaired.changedPaths.length, paths: repaired.changedPaths.join(", ") }),
      )
    ) {
      showJsonNotice(t("repairCancelled"), "warning");
      return;
    }
    showTransformResult(
      repaired.output,
      JSON.parse(repaired.output) as unknown,
      tree === null ? t("repairCompleted", { strategy: repairMode }) : t("alreadyValid"),
    );
  }, [precisionWarning, props.input.text, props.settings.repairMode, showTransformResult, tree, showJsonNotice, t]);
  const transformViewerCode = useCallback(
    (mode: "beautify" | "minify") => {
      if (precisionWarning) {
        showJsonNotice(t("precisionTransformBlocked", { mode }), "warning");
        return;
      }
      setViewerDraft((current) => {
        if (!current) return current;
        const code = mode === "minify" ? (JSON.stringify(current.value) ?? "null") : prettyJson(current.value);
        if (code === current.code) return current;
        return {
          ...current,
          code,
          future: [],
          past: [...current.past, { code: current.code, value: current.value }],
        };
      });
    },
    [precisionWarning, showJsonNotice, t],
  );
  const canTransformCode = Boolean(viewerDraft);
  const requestLargeAction = useCallback(
    (operation: "format" | "minify" | "validate") => {
      if (!props.primaryAction || props.disabled) return;
      pendingLargeActionRef.current = operation;
      props.onSettingChange("largeFileOperation", operation);
    },
    [props.disabled, props.onSettingChange, props.primaryAction],
  );

  useEffect(() => {
    const pendingLargeAction = pendingLargeActionRef.current;
    if (pendingLargeAction === null || props.settings.largeFileOperation !== pendingLargeAction || props.running)
      return;
    const timeout = window.setTimeout(() => {
      if (pendingLargeActionRef.current !== pendingLargeAction) return;
      pendingLargeActionRef.current = null;
      props.primaryAction?.onRun();
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [props.primaryAction, props.running, props.settings.largeFileOperation]);
  const loadBrokenExample = useCallback(() => {
    applySource(BROKEN_EXAMPLE, t("brokenExampleLoaded"));
  }, [applySource, t]);

  const toolbarActions = useMemo<WorkspaceToolbarActions>(
    () => ({
      exampleIcon: <FileText aria-hidden="true" />,
      exampleVariant: "outline",
      statusMeta: errorLocation ? (
        errorIsInPreview ? (
          <GoToJsonError location={errorLocation} onClick={goToError} />
        ) : (
          <span className="text-destructive">{t("errorBeyondPreview")}</span>
        )
      ) : (
        "UTF-8"
      ),
      before: (
        <div className="flex min-w-0 items-center gap-2 max-[56rem]:w-full max-[56rem]:flex-wrap max-[56rem]:justify-end">
          {largeFile ? (
            <>
              <Button
                disabled={props.disabled || !props.primaryAction}
                onClick={() => requestLargeAction("validate")}
                size="xs"
                type="button"
                variant="default"
              >
                <CircleCheckBig aria-hidden="true" />
                {t("validate")}
              </Button>
              <Button
                disabled={props.disabled || !props.primaryAction}
                onClick={() => requestLargeAction("format")}
                size="xs"
                type="button"
                variant="outline"
              >
                <AlignLeft aria-hidden="true" />
                {t("beautify")}
              </Button>
              <Button
                disabled={props.disabled || !props.primaryAction}
                onClick={() => requestLargeAction("minify")}
                size="xs"
                type="button"
                variant="outline"
              >
                <Minimize2 aria-hidden="true" />
                {t("minify")}
              </Button>
            </>
          ) : (
            <>
              <Button
                disabled={props.disabled || props.input.text.trim().length === 0}
                onClick={repairSource}
                size="xs"
                type="button"
                variant="default"
              >
                <WandSparkles aria-hidden="true" />
                {t("repair")}
              </Button>
              {resultView === "code" ? (
                <>
                  <Button
                    aria-label={t("beautifyLabel")}
                    disabled={props.disabled || !canTransformCode}
                    onClick={() => transformViewerCode("beautify")}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    <AlignLeft aria-hidden="true" />
                    {t("beautify")}
                  </Button>
                  <Button
                    aria-label={t("minifyLabel")}
                    disabled={props.disabled || !canTransformCode}
                    onClick={() => transformViewerCode("minify")}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    <Minimize2 aria-hidden="true" />
                    {t("minify")}
                  </Button>
                </>
              ) : null}
            </>
          )}
        </div>
      ),
      mobileOverflowActions: [
        ...(!largeFile
          ? [
              {
                id: "broken-example",
                label: t("brokenExample"),
                icon: <FileWarning aria-hidden="true" className="size-3.5" />,
                disabled: props.disabled,
                onSelect: loadBrokenExample,
              },
            ]
          : []),
        {
          id: "clear-source",
          label: t("clear"),
          icon: <Trash2 aria-hidden="true" className="size-3.5" />,
          disabled: props.disabled || props.input.text.length === 0,
          onSelect: clearSource,
        },
      ],
      afterExample: (
        <div className="hidden flex-wrap items-center justify-end gap-2 md:flex">
          {!largeFile ? (
            <>
              <Button
                aria-label={t("brokenExample")}
                disabled={props.disabled}
                onClick={loadBrokenExample}
                size="xs"
                type="button"
                variant="outline"
              >
                <FileWarning aria-hidden="true" />
                {t("brokenExample")}
              </Button>
              <Select
                disabled={props.disabled}
                onValueChange={(value) => props.onSettingChange("repairMode", value)}
                value={props.settings.repairMode === "null" ? "null" : "remove"}
              >
                <SelectTrigger
                  aria-label={t("repairStrategy")}
                  className="relative w-[168px] gap-1.5 after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']"
                  size="xs"
                >
                  <Caption className="text-muted-foreground">
                    <Strong>{t("repairHeading")}</Strong>
                  </Caption>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="remove">{t("removeBroken")}</SelectItem>
                  <SelectItem value="null">{t("setNull")}</SelectItem>
                </SelectContent>
              </Select>
            </>
          ) : null}
          <Button
            disabled={props.disabled || props.input.text.length === 0}
            onClick={clearSource}
            size="xs"
            type="button"
            variant="ghost"
          >
            <Trash2 aria-hidden="true" />
            {t("clear")}
          </Button>
        </div>
      ),
      exampleLabel: t("example"),
      onExample: () => {
        const previousSource = props.input.text;
        showJsonNotice(t("sampleLoaded"), "success", {
          label: t("undo"),
          onClick: () => updateSource(previousSource),
        });
      },
    }),
    [
      clearSource,
      canTransformCode,
      loadBrokenExample,
      props.disabled,
      props.input.text,
      props.onSettingChange,
      props.settings.repairMode,
      repairSource,
      requestLargeAction,
      largeFile,
      resultView,
      transformViewerCode,
      displayedTree,
      errorLocation,
      errorIsInPreview,
      goToError,
      updateSource,
      showJsonNotice,
      t,
    ],
  );

  useEffect(() => {
    props.onToolbarActionsChange?.(toolbarActions);
    return () => props.onToolbarActionsChange?.(null);
  }, [props.onToolbarActionsChange, toolbarActions]);

  useEffect(() => {
    if (!precisionWarning) return;
    showJsonNotice(t("precisionWarning"), "warning");
  }, [precisionWarning, showJsonNotice, t]);

  return (
    <>
      <Toaster position="bottom-right" />
      <SplitStack className="h-full" presentation defaultSize={40} maxSize={65} minSize={35} orientation="horizontal">
        <div className="h-full min-h-0">
          <JsonSourceEditor
            {...props}
            editorId={editorId}
            editorRef={editorRef}
            onNotice={showJsonNotice}
            onSourceChange={(text) => {
              updateSource(text);
            }}
          />
        </div>
        <div className="h-full min-h-0">
          {largeFile ? (
            <WorkspaceSurface
              className="h-full"
              contentClassName="bg-background"
              meta={t("previewMeta")}
              purpose="result"
              title={t("largeResultTitle")}
            >
              {props.result ? (
                <ResultView result={props.result} />
              ) : props.error ? (
                <div className="grid min-h-0 flex-1 place-items-center p-6 text-center">
                  <div className="max-w-md">
                    <P className="text-destructive">
                      <Strong>{t("validationFailed")}</Strong>
                    </P>
                    <Muted className="mt-1 text-muted-foreground">{props.error}</Muted>
                    {errorLocation && errorIsInPreview ? (
                      <GoToJsonError className="mt-3" location={errorLocation} onClick={goToError} />
                    ) : errorLocation ? (
                      <Muted className="mt-3 text-destructive">{t("errorBeyondPreviewDescription")}</Muted>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="grid min-h-0 flex-1 place-items-center p-6 text-center">
                  <div className="max-w-sm">
                    <P>
                      <Strong>{props.running ? t("processingCompleteFile") : t("readyToProcess")}</Strong>
                    </P>
                    <Muted className="mt-1 text-muted-foreground">
                      {props.running ? t("processingDescription") : t("largeFileDescription")}
                    </Muted>
                  </div>
                </div>
              )}
            </WorkspaceSurface>
          ) : (
            <JsonResultPane
              editor={editorController}
              error={props.error}
              errorLocation={errorLocation}
              formattedValue={formattedViewerValue}
              onGoToError={goToError}
              onSearchMatchIndexChange={setResultSearchMatchIndex}
              onSearchQueryChange={setResultSearchQuery}
              onStatusChange={showJsonNotice}
              onViewChange={setResultView}
              running={props.running}
              searchMatchIndex={resultSearchMatchIndex}
              searchQuery={resultSearchQuery}
              source={workingOutput}
              tree={workingTree}
              view={resultView}
            />
          )}
        </div>
      </SplitStack>
    </>
  );
}

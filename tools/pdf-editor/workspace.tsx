"use client";

import { useTranslations, useTranslations as useToolTranslations } from "next-intl";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  FormInput,
  Highlighter,
  Loader2,
  MousePointer2,
  Pencil,
  Redo2,
  RotateCcw,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { ArtifactDownloadButton } from "@/components/ArtifactDownloadButton";
import { validateFileSelection, workspaceFileId } from "@/components/FileInput";
import { GeneratedPdfPreview } from "@/components/GeneratedPdfPreview";
import { PdfPreviewPage, usePdfPageImages } from "@/components/PdfPagesSurface";
import { SplitStack } from "@/components/Stacks";
import { FileIntakeSurface, WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Caption,
  CheckboxControl,
  FieldLabel,
  Input,
  MediaPreview,
  Muted,
  Overline,
  P,
  PdfViewer,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  ToolActionButton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkspacePanelHeader,
  toast,
} from "@/components/ui/index.tsx";
import { ToolError, translateToolError } from "@/lib/tool-framework/run";
import { useToolRun } from "@/lib/tool-framework/useToolRun";
import { createToolRunFile, type ToolPageTextItem } from "@/lib/tool-framework/workerProtocol";
import { EditorOverlay, type ActiveAnnotateTool } from "./EditorOverlay";
import { createSampleFormPdf, inspectPdfFormFields } from "./pdfForms";
import {
  autoDetectTableRegion,
  clampAnnotation,
  cleanEmptyRowsAndCols,
  countModifiedFormFields,
  DEFAULT_COL_TOLERANCE,
  DEFAULT_HIGHLIGHT_COLOR,
  DEFAULT_INK_COLOR,
  DEFAULT_ROW_TOLERANCE,
  extractTableFromTextItems,
  HIGHLIGHT_SWATCHES,
  INK_SWATCHES,
  parseAnnotations,
  parseFormValues,
  serializeAnnotations,
  serializeFormValues,
  tableToCsv,
  tableToJson,
  tableToMarkdown,
  translateAnnotation,
  type AnnotationKind,
  type DetectedFormField,
  type FormFieldValue,
  type FormValuesMap,
  type PdfAnnotation,
  type StudioMode,
  type TableRegion,
} from "./plan";
import { TableExtractorPanel, type TableExportFormat } from "./TableExtractorPanel";

const EMPTY_SELECT_SENTINEL = "__pdf_editor_empty__";

const ANNOTATE_TOOLS: readonly {
  readonly id: ActiveAnnotateTool;
  readonly labelKey: string;
  readonly shortLabel: string;
  readonly icon: typeof MousePointer2;
  readonly dragToDraw?: boolean;
}[] = [
  { id: "select", labelKey: "workspace.toolSelect", shortLabel: "Select", icon: MousePointer2 },
  {
    id: "highlight",
    labelKey: "workspace.toolHighlight",
    shortLabel: "Highlight",
    icon: Highlighter,
    dragToDraw: true,
  },
  { id: "text", labelKey: "workspace.toolText", shortLabel: "Text", icon: Type },
  { id: "note", labelKey: "workspace.toolNote", shortLabel: "Note", icon: StickyNote },
  { id: "arrow", labelKey: "workspace.toolArrow", shortLabel: "Arrow", icon: ArrowUpRight, dragToDraw: true },
  { id: "rect", labelKey: "workspace.toolRect", shortLabel: "Rect", icon: Square, dragToDraw: true },
  { id: "ink", labelKey: "workspace.toolInk", shortLabel: "Draw", icon: Pencil, dragToDraw: true },
  { id: "checkmark", labelKey: "workspace.toolCheckmark", shortLabel: "Check", icon: Check },
];

const STROKE_OPTIONS = ["1.5", "2", "3", "4", "6"] as const;
const FONT_SIZE_OPTIONS = ["10", "12", "13", "16", "20", "24"] as const;

function annotationKindLabelKey(kind: AnnotationKind): string {
  switch (kind) {
    case "highlight":
      return "workspace.toolHighlight";
    case "text":
      return "workspace.toolText";
    case "note":
      return "workspace.toolNote";
    case "arrow":
      return "workspace.toolArrow";
    case "rect":
      return "workspace.toolRect";
    case "ink":
      return "workspace.toolInk";
    case "checkmark":
      return "workspace.toolCheckmark";
  }
}

export default function PdfEditorWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Workbench");
  const toolText = useToolTranslations("Tool.runtime");
  const id = useId();

  const file = props.input.files[0];
  const fileKey = file ? workspaceFileId(file) : "empty";
  const inputSpec = props.spec.input.kind === "files" ? props.spec.input : null;

  // PDF inspection (worker-backed previews + text extraction via pdfRender)
  const { inspect, previews, requestText, requestThumbnails, reset, state } = useToolRun(props.spec);
  const inspectedPages = usePdfPageImages(previews);
  const [inspectedFile, setInspectedFile] = useState<File>();
  const pages = inspectedFile === file ? inspectedPages : [];

  // Core studio UI state
  const [mode, setMode] = useState<StudioMode>("forms");
  const [currentPage, setCurrentPage] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [inputIssue, setInputIssue] = useState("");
  const [inspectionFailure, setInspectionFailure] = useState("");
  const [loadingSample, setLoadingSample] = useState(false);
  const [dismissedResult, setDismissedResult] = useState<WorkspaceProps["result"]>(null);
  const [cancelled, setCancelled] = useState(false);

  // Mode 1: Interactive form fields state
  const [fields, setFields] = useState<readonly DetectedFormField[]>([]);
  const [inspectingForms, setInspectingForms] = useState(false);
  const [selectedFieldName, setSelectedFieldName] = useState<string | null>(null);

  // Mode 2: Annotation state + Undo/Redo history
  const [activeAnnotateTool, setActiveAnnotateTool] = useState<ActiveAnnotateTool>("highlight");
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [highlightColor, setHighlightColor] = useState<string>(DEFAULT_HIGHLIGHT_COLOR);
  const [inkColor, setInkColor] = useState<string>(DEFAULT_INK_COLOR);
  const [strokeWidth, setStrokeWidth] = useState<number>(2);
  const [fontSize, setFontSize] = useState<number>(13);
  const [historyPast, setHistoryPast] = useState<PdfAnnotation[][]>([]);
  const [historyFuture, setHistoryFuture] = useState<PdfAnnotation[][]>([]);

  // Mode 3: Table extraction state
  const [textCache, setTextCache] = useState<Record<number, readonly ToolPageTextItem[]>>({});
  const [scanningTable, setScanningTable] = useState(false);
  const [tableRegion, setTableRegion] = useState<TableRegion | null>(null);
  const [tableRegionPage, setTableRegionPage] = useState<number | null>(null);
  const [rowTolerance, setRowTolerance] = useState<number>(DEFAULT_ROW_TOLERANCE);
  const [colTolerance, setColTolerance] = useState<number>(DEFAULT_COL_TOLERANCE);
  const [tableRows, setTableRows] = useState<string[][]>([]);
  const [hasHeader, setHasHeader] = useState<boolean>(true);
  const [tableFormat, setTableFormat] = useState<TableExportFormat>("csv");
  const [copiedTable, setCopiedTable] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const prevFileKeyRef = useRef(fileKey);

  // Parsed settings from shared runtime
  const formValues = useMemo(() => parseFormValues(props.settings.formValuesJson), [props.settings.formValuesJson]);
  const annotations = useMemo(() => parseAnnotations(props.settings.annotationsJson), [props.settings.annotationsJson]);
  const flattenForms = Boolean(props.settings.flattenForms);

  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;

  // Inspect PDF pages via worker
  useEffect(() => {
    setInspectedFile(file);
    setCurrentPage(1);
    setExpanded(false);
    setInputIssue("");
    setInspectionFailure("");
    setTextCache({});
    setTableRegion(null);
    setTableRegionPage(null);
    setTableRows([]);
    reset();
    if (file) {
      try {
        inspect({
          key: "pdf-editor",
          file: createToolRunFile(workspaceFileId(file), file),
          thumbnailWidth: 1200,
        });
      } catch {
        setInspectionFailure(t("mediaFilePdfOpenFailed"));
      }
    }
  }, [file, attempt, inspect, reset, t]);

  // Reset per-file edits & inspect interactive form fields
  useEffect(() => {
    let active = true;
    if (prevFileKeyRef.current !== fileKey) {
      prevFileKeyRef.current = fileKey;
      setSelectedFieldName(null);
      setSelectedAnnotationId(null);
      setHistoryPast([]);
      setHistoryFuture([]);
      setDismissedResult(null);
      props.onSettingChange("formValuesJson", "{}");
      props.onSettingChange("annotationsJson", "[]");
      props.onSettingChange("flattenForms", false);
    }

    if (!file) {
      setFields([]);
      setInspectingForms(false);
      return;
    }

    setInspectingForms(true);
    void file
      .arrayBuffer()
      .then((buffer) => inspectPdfFormFields(new Uint8Array(buffer)))
      .then((result) => {
        if (!active) return;
        setFields(result.fields);
        setInspectingForms(false);
      })
      .catch(() => {
        if (!active) return;
        setFields([]);
        setInspectingForms(false);
      });

    return () => {
      active = false;
    };
  }, [file, fileKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setCancelled(false);
  }, [file, props.settings]);

  useEffect(() => {
    if (props.running) setCancelled(false);
  }, [props.running]);

  const inspectionError =
    inspectionFailure ||
    (state.error
      ? translateToolError(
          new ToolError(state.error.code, state.error.message, state.error.recovery, state.error.details),
          (message) => (toolText.has(message.key) ? toolText(message.key, message.values) : undefined),
          (message) => (t.has(message.key) ? t(message.key, message.values) : undefined),
        ).message
      : undefined);

  const modifiedFieldCount = useMemo(() => countModifiedFormFields(formValues, fields), [formValues, fields]);
  const hasAnyPdfEdits = modifiedFieldCount > 0 || annotations.length > 0 || flattenForms;

  const exportReason = !file
    ? t("mediaAddPdf")
    : inspectionError
      ? t("mediaReplacePdfHint")
      : !pages.length
        ? t("mediaOpeningYourPdf")
        : !hasAnyPdfEdits
          ? toolText("errors.noEdits")
          : null;

  const onValidationChangeRef = useRef(props.onValidationChange);
  onValidationChangeRef.current = props.onValidationChange;

  useEffect(() => {
    onValidationChangeRef.current?.(exportReason);
  }, [exportReason]);

  // -------------------------------------------------------------------------
  // File intake & sample PDF generator
  // -------------------------------------------------------------------------
  const addFiles = useCallback(
    (incoming: File[]) => {
      if (!inputSpec || props.disabled) return;
      if (incoming.length !== 1) {
        setInputIssue(t("mediaOnePdfOnly"));
        return;
      }
      const selection = validateFileSelection([], incoming, inputSpec, (key, values) => t(key, values));
      setInputIssue(selection.issue);
      if (selection.files.length) {
        props.onInputChange({ ...props.input, files: selection.files });
      }
    },
    [inputSpec, props, t],
  );

  const handleLoadSamplePdf = useCallback(async () => {
    if (props.disabled || loadingSample) return;
    setLoadingSample(true);
    setInputIssue("");
    try {
      const bytes = await createSampleFormPdf();
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const sampleFile = new File([buffer], "sample-intake-form.pdf", { type: "application/pdf" });
      setMode("forms");
      props.onInputChange({ ...props.input, files: [sampleFile] });
    } catch {
      setInputIssue(t("mediaFilePdfOpenFailed"));
    } finally {
      setLoadingSample(false);
    }
  }, [loadingSample, props, t]);

  // -------------------------------------------------------------------------
  // Form value mutations
  // -------------------------------------------------------------------------
  const handleFormValueChange = useCallback(
    (name: string, value: FormFieldValue) => {
      const next: FormValuesMap = { ...formValues, [name]: value };
      props.onSettingChange("formValuesJson", serializeFormValues(next));
      setDismissedResult(props.result);
    },
    [formValues, props],
  );

  const handleResetFormFields = useCallback(() => {
    props.onSettingChange("formValuesJson", "{}");
    setSelectedFieldName(null);
  }, [props]);

  // -------------------------------------------------------------------------
  // Annotation mutations with Undo / Redo
  // -------------------------------------------------------------------------
  const commitAnnotations = useCallback(
    (next: readonly PdfAnnotation[], recordHistory = true) => {
      if (recordHistory) {
        setHistoryPast((prev) => [...prev.slice(-39), [...annotationsRef.current]]);
        setHistoryFuture([]);
      }
      props.onSettingChange("annotationsJson", serializeAnnotations(next));
      setDismissedResult(props.result);
    },
    [props],
  );

  const handleAddAnnotation = useCallback(
    (annotation: PdfAnnotation) => {
      commitAnnotations([...annotationsRef.current, annotation], true);
      setSelectedAnnotationId(annotation.id);
      if (annotation.kind === "text" || annotation.kind === "note") {
        setActiveAnnotateTool("select");
      }
    },
    [commitAnnotations],
  );

  const handleUpdateAnnotation = useCallback(
    (updated: PdfAnnotation, recordHistory = true) => {
      const next = annotationsRef.current.map((item) => (item.id === updated.id ? updated : item));
      commitAnnotations(next, recordHistory);
    },
    [commitAnnotations],
  );

  const handleDeleteAnnotation = useCallback(
    (targetId: string) => {
      const next = annotationsRef.current.filter((item) => item.id !== targetId);
      commitAnnotations(next, true);
      if (selectedAnnotationId === targetId) setSelectedAnnotationId(null);
    },
    [commitAnnotations, selectedAnnotationId],
  );

  const handleDuplicateAnnotation = useCallback(
    (source: PdfAnnotation) => {
      const copy = translateAnnotation(
        clampAnnotation({
          ...source,
          id: crypto.randomUUID(),
        }),
        0.025,
        0.025,
      );
      commitAnnotations([...annotationsRef.current, copy], true);
      setSelectedAnnotationId(copy.id);
    },
    [commitAnnotations],
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1]!;
      setHistoryFuture((future) => [[...annotationsRef.current], ...future.slice(0, 39)]);
      props.onSettingChange("annotationsJson", serializeAnnotations(previous));
      return prev.slice(0, -1);
    });
  }, [props]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((prev) => {
      if (prev.length === 0) return prev;
      const nextState = prev[0]!;
      setHistoryPast((past) => [...past.slice(-39), [...annotationsRef.current]]);
      props.onSettingChange("annotationsJson", serializeAnnotations(nextState));
      return prev.slice(1);
    });
  }, [props]);

  // Keyboard shortcuts for Undo / Redo in Annotate mode
  useEffect(() => {
    if (mode !== "annotate" || !file) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) handleRedo();
        else handleUndo();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") {
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [file, handleRedo, handleUndo, mode]);

  // -------------------------------------------------------------------------
  // Table Extraction (backed by worker text extraction)
  // -------------------------------------------------------------------------
  const ensurePageText = useCallback(
    async (pageNumber: number): Promise<readonly ToolPageTextItem[]> => {
      if (textCache[pageNumber]) return textCache[pageNumber]!;
      if (!pages.length) return [];
      setScanningTable(true);
      try {
        const extracted = await requestText([pageNumber]);
        const items = extracted.find((entry) => entry.pageNumber === pageNumber)?.items ?? [];
        setTextCache((prev) => ({ ...prev, [pageNumber]: items }));
        return items;
      } catch {
        return [];
      } finally {
        setScanningTable(false);
      }
    },
    [pages.length, requestText, textCache],
  );

  // Preload current page text when entering Extract Tables mode
  useEffect(() => {
    if (mode !== "tables" || !pages.length) return;
    if (!textCache[currentPage]) {
      void ensurePageText(currentPage);
    }
  }, [currentPage, ensurePageText, mode, pages.length, textCache]);

  const recomputeTable = useCallback(
    (items: readonly ToolPageTextItem[], region: TableRegion | null, rTol: number, cTol: number) => {
      if (!region) {
        setTableRows([]);
        return;
      }
      const extracted = extractTableFromTextItems(items, region, {
        rowTolerance: rTol,
        colTolerance: cTol,
      });
      setTableRows(extracted.rows);
    },
    [],
  );

  const handleTableRegionChange = useCallback(
    (pageNumber: number, nextRegion: TableRegion | null) => {
      setTableRegion(nextRegion);
      setTableRegionPage(nextRegion ? pageNumber : null);
      if (!nextRegion) {
        setTableRows([]);
        return;
      }
      const cached = textCache[pageNumber];
      if (cached) {
        recomputeTable(cached, nextRegion, rowTolerance, colTolerance);
      } else {
        void ensurePageText(pageNumber).then((items) => {
          recomputeTable(items, nextRegion, rowTolerance, colTolerance);
        });
      }
    },
    [colTolerance, ensurePageText, recomputeTable, rowTolerance, textCache],
  );

  const handleAutoDetectTable = useCallback(async () => {
    if (!pages.length) return;
    const items = await ensurePageText(currentPage);
    const detected = autoDetectTableRegion(items, { rowTolerance, colTolerance });
    if (!detected) {
      setTableRegion(null);
      setTableRegionPage(null);
      setTableRows([]);
      toast.info(toolText("workspace.tableNoText"));
      return;
    }
    setTableRegion(detected);
    setTableRegionPage(currentPage);
    recomputeTable(items, detected, rowTolerance, colTolerance);
  }, [colTolerance, currentPage, ensurePageText, pages.length, recomputeTable, rowTolerance, toolText]);

  const handleToleranceChange = useCallback(
    (nextRowTol: number, nextColTol: number) => {
      setRowTolerance(nextRowTol);
      setColTolerance(nextColTol);
      if (tableRegion && tableRegionPage) {
        const items = textCache[tableRegionPage];
        if (items) recomputeTable(items, tableRegion, nextRowTol, nextColTol);
      }
    },
    [recomputeTable, tableRegion, tableRegionPage, textCache],
  );

  const formattedTableOutput = useMemo(() => {
    if (tableRows.length === 0) return "";
    if (tableFormat === "csv") return tableToCsv(tableRows);
    if (tableFormat === "json") return tableToJson(tableRows, hasHeader);
    return tableToMarkdown(tableRows, hasHeader);
  }, [hasHeader, tableFormat, tableRows]);

  const handleCopyTable = useCallback(async () => {
    if (!formattedTableOutput) return;
    try {
      await navigator.clipboard.writeText(formattedTableOutput);
      setCopiedTable(true);
      toast.success(toolText("workspace.copied"));
      window.setTimeout(() => setCopiedTable(false), 1800);
    } catch {
      toast.error(t("copyFailed"));
    }
  }, [formattedTableOutput, t, toolText]);

  const handleDownloadTable = useCallback(() => {
    if (!formattedTableOutput) return;
    const ext = tableFormat === "csv" ? "csv" : tableFormat === "json" ? "json" : "md";
    const mime =
      tableFormat === "csv"
        ? "text/csv;charset=utf-8"
        : tableFormat === "json"
          ? "application/json;charset=utf-8"
          : "text/markdown;charset=utf-8";
    const baseName = (file?.name ?? "table").replace(/\.pdf$/i, "");
    const blob = new Blob([formattedTableOutput], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${baseName}-page-${tableRegionPage ?? currentPage}-table.${ext}`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [currentPage, file?.name, formattedTableOutput, tableFormat, tableRegionPage]);

  // -------------------------------------------------------------------------
  // Output state (for Fill Forms & Annotate PDF export)
  // -------------------------------------------------------------------------
  const completed = Boolean(
    props.result && props.result !== dismissedResult && !props.running && !props.error && !cancelled,
  );
  const outputPdf =
    completed && props.result?.render === "files"
      ? props.result.files.find((item) => item.mime === "application/pdf")
      : undefined;

  const onToolbarActionsChangeRef = useRef(props.onToolbarActionsChange);
  onToolbarActionsChangeRef.current = props.onToolbarActionsChange;
  const handleLoadSamplePdfRef = useRef(handleLoadSamplePdf);
  handleLoadSamplePdfRef.current = handleLoadSamplePdf;
  const handleUndoRef = useRef(handleUndo);
  handleUndoRef.current = handleUndo;
  const handleRedoRef = useRef(handleRedo);
  handleRedoRef.current = handleRedo;
  const tRef = useRef(t);
  tRef.current = t;
  const toolTextRef = useRef(toolText);
  toolTextRef.current = toolText;

  const hasFile = Boolean(file);
  const fileName = file?.name ?? "";
  const isDisabled = Boolean(props.disabled);
  const canUndo = historyPast.length > 0;
  const canRedo = historyFuture.length > 0;
  const pageCount = pages.length;
  const hasInspectionError = Boolean(inspectionError);

  useEffect(() => {
    const tr = tRef.current;
    const tt = toolTextRef.current;
    onToolbarActionsChangeRef.current?.({
      primaryActionInWorkspace: true,
      before: hasFile ? (
        <TooltipProvider>
          <div className="flex items-center gap-1.5">
            {mode === "annotate" && (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={tt("workspace.undo")}
                      className="rounded-md"
                      disabled={isDisabled || !canUndo}
                      size="icon-xs"
                      variant="outline"
                      onClick={() => handleUndoRef.current()}
                    >
                      <Undo2 aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{tt("workspace.undo")}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={tt("workspace.redo")}
                      className="rounded-md"
                      disabled={isDisabled || !canRedo}
                      size="icon-xs"
                      variant="outline"
                      onClick={() => handleRedoRef.current()}
                    >
                      <Redo2 aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{tt("workspace.redo")}</TooltipContent>
                </Tooltip>
              </>
            )}
            <ToolActionButton
              action="upload"
              disabled={isDisabled}
              onClick={() => {
                setExpanded(false);
                fileInputRef.current?.click();
              }}
            >
              {tt("workspace.replacePdf")}
            </ToolActionButton>
          </div>
        </TooltipProvider>
      ) : (
        <Button
          className="rounded-md"
          disabled={isDisabled || loadingSample}
          size="xs"
          variant="outline"
          onClick={() => void handleLoadSamplePdfRef.current()}
        >
          {loadingSample ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Sparkles aria-hidden="true" />}
          {loadingSample ? tt("workspace.loadingSample") : tt("workspace.trySample")}
        </Button>
      ),
      status: completed ? tt("workspace.exportReadyTitle") : undefined,
      statusMeta: hasFile
        ? `${fileName} · ${
            hasInspectionError
              ? tr("mediaOpenPdfFailed")
              : pageCount
                ? tr("mediaPageCount", { count: pageCount })
                : tr("mediaOpeningPdfShort")
          }`
        : tr("mediaAddOnePdf"),
    });
  }, [canRedo, canUndo, completed, fileName, hasFile, hasInspectionError, isDisabled, loadingSample, mode, pageCount]);

  useEffect(() => () => onToolbarActionsChangeRef.current?.(null), []);

  const activeColor = activeAnnotateTool === "highlight" ? highlightColor : inkColor;
  const selectedAnnotation = annotations.find((item) => item.id === selectedAnnotationId) ?? null;

  if (!inputSpec) return null;

  const renderViewer = (fullScreen: boolean) => (
    <PdfViewer
      className="h-full min-h-0 w-full"
      currentPage={currentPage}
      fileName={file?.name ?? t("mediaSourcePdf")}
      fileSize={
        file
          ? `${(file.size / (file.size < 1_048_576 ? 1024 : 1_048_576)).toFixed(2)} ${file.size < 1_048_576 ? "KiB" : "MiB"}`
          : undefined
      }
      fit="page"
      onClose={fullScreen ? () => setExpanded(false) : undefined}
      onExpand={fullScreen ? undefined : () => setExpanded(true)}
      onPageChange={setCurrentPage}
      outline={pages.map((page) => ({
        id: `page-${page.pageNumber}`,
        title: t("mediaPageNumber", { page: page.pageNumber }),
        page: page.pageNumber,
      }))}
      pageCount={pages.length}
      pages={pages.map((page) => ({
        pageNumber: page.pageNumber,
        width: page.pageWidth,
        height: page.pageHeight,
        content: (
          <div className="relative h-full w-full overflow-hidden">
            <PdfPreviewPage active={fullScreen || !expanded} page={page} requestThumbnails={requestThumbnails} />
            {page.url && (
              <EditorOverlay
                activeAnnotateTool={activeAnnotateTool}
                activeColor={activeColor}
                activeFontSize={fontSize}
                activeStrokeWidth={strokeWidth}
                annotations={annotations}
                disabled={props.disabled}
                fields={fields}
                formValues={formValues}
                mode={mode}
                pageNumber={page.pageNumber}
                pageTextItems={textCache[page.pageNumber] ?? []}
                selectedAnnotationId={selectedAnnotationId}
                selectedFieldName={selectedFieldName}
                tableRegion={tableRegion}
                tableRegionPage={tableRegionPage}
                onAddAnnotation={handleAddAnnotation}
                onDeleteAnnotation={handleDeleteAnnotation}
                onDuplicateAnnotation={handleDuplicateAnnotation}
                onFormValueChange={handleFormValueChange}
                onSelectAnnotation={setSelectedAnnotationId}
                onSelectField={setSelectedFieldName}
                onTableRegionChange={handleTableRegionChange}
                onUpdateAnnotation={handleUpdateAnnotation}
              />
            )}
          </div>
        ),
      }))}
      pagePreviewDetail={t("mediaOriginalPdfUnchanged")}
      renderPagePreview={(number) => {
        const page = pages[number - 1];
        return page ? (
          <div className="relative h-full w-full">
            <PdfPreviewPage active page={page} requestThumbnails={requestThumbnails} />
          </div>
        ) : null;
      }}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Hidden shared PDF file input */}
      <input
        accept={inputSpec.accept}
        aria-label={t("mediaSourcePdf")}
        className="sr-only"
        disabled={props.disabled}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
        onChange={(event) => {
          if (event.target.files?.length) addFiles(Array.from(event.target.files));
          event.target.value = "";
        }}
      />

      <SplitStack
        className="h-full"
        collapsible
        collapseLabel="PDF Studio Panel"
        collapseSide="secondary"
        defaultSize={68}
        maxSize={84}
        minSize={50}
        storageKey="canopy:pdf-editor-split"
      >
        {/* ================================================================= */}
        {/* LEFT PANE: Full-height PDF Studio Canvas                          */}
        {/* ================================================================= */}
        <div
          className="flex h-full min-h-0 min-w-0 flex-col bg-card"
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes("Files")) event.preventDefault();
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (file) addFiles(Array.from(event.dataTransfer.files));
          }}
        >
          {!file && (
            <WorkspacePanelHeader aria-label={toolText("workspace.sourceTitle")}>
              <Overline className="block truncate">{toolText("workspace.sourceTitle")}</Overline>
            </WorkspacePanelHeader>
          )}

          {file ? (
            <WorkspaceSurface
              className="h-[30rem] flex-none lg:h-auto lg:min-h-0 lg:flex-1"
              contentClassName="gap-0"
              header="sr-only"
              scroll="none"
              state={inspectionError ? "error" : pages.length ? "ready" : "loading"}
              stateAction={
                inspectionError ? (
                  <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
                    {t("mediaRetryPreview")}
                  </Button>
                ) : undefined
              }
              stateDescription={inspectionError ? t("mediaPdfRetryError", { error: inspectionError }) : undefined}
              stateTitle={inspectionError ? t("mediaOpenPdfFailed") : t("mediaOpeningYourPdf")}
              title={t("mediaPdfPreview")}
            >
              {outputPdf && mode !== "tables" ? (
                <GeneratedPdfPreview definitionKey="pdf-editor" file={outputPdf} fill />
              ) : (
                renderViewer(false)
              )}
            </WorkspaceSurface>
          ) : (
            <FileIntakeSurface
              accept={inputSpec.accept}
              className="min-h-72 flex-1"
              disabled={props.disabled}
              header="sr-only"
              intakeDescription={inputSpec.dropzoneDescription}
              intakeHint={t("mediaClickToBrowseOrDropAPdf")}
              intakeIcon={<Upload aria-hidden="true" />}
              intakeTitle={inputSpec.label}
              maxFiles={1}
              multiple={false}
              title={t("mediaSourcePdf")}
              onFiles={addFiles}
            />
          )}

          {inputIssue && (
            <Alert className="mx-4 my-3 w-auto" variant="destructive">
              <AlertTitle>{t("mediaPdfNotAdded")}</AlertTitle>
              <AlertDescription>{inputIssue}</AlertDescription>
            </Alert>
          )}
        </div>

        {/* ================================================================= */}
        {/* RIGHT PANE: Aligned 3-Mode Studio Panel + Sticky Export Footer    */}
        {/* ================================================================= */}
        <aside aria-label={toolText("workspace.studioTitle")} className="flex h-full min-h-0 min-w-0 flex-col bg-card">
          <WorkspacePanelHeader className="px-2.5">
            <Tabs
              className="w-full gap-0"
              value={mode}
              onValueChange={(next) => {
                const nextMode = next as StudioMode;
                setMode(nextMode);
                if (nextMode === "tables" && props.result) {
                  setDismissedResult(props.result);
                }
              }}
            >
              <TabsList className="w-full gap-0.5 p-1" variant="segmented">
                <TabsTrigger
                  className="min-w-0 gap-1 group-data-[variant=segmented]/tabs-list:px-2 group-data-[variant=segmented]/tabs-list:py-1.5 group-data-[variant=segmented]/tabs-list:text-xs"
                  value="forms"
                >
                  <FormInput aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">{toolText("workspace.modeForms")}</span>
                </TabsTrigger>
                <TabsTrigger
                  className="min-w-0 gap-1 group-data-[variant=segmented]/tabs-list:px-2 group-data-[variant=segmented]/tabs-list:py-1.5 group-data-[variant=segmented]/tabs-list:text-xs"
                  value="annotate"
                >
                  <Highlighter aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">{toolText("workspace.modeAnnotate")}</span>
                </TabsTrigger>
                <TabsTrigger
                  className="min-w-0 gap-1 group-data-[variant=segmented]/tabs-list:px-2 group-data-[variant=segmented]/tabs-list:py-1.5 group-data-[variant=segmented]/tabs-list:text-xs"
                  value="tables"
                >
                  <FileSpreadsheet aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">{toolText("workspace.modeTables")}</span>
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </WorkspacePanelHeader>

          {/* Mode Body (full-height flex column for Tables; scrollable inspector for Forms/Annotate) */}
          <div
            className={
              mode === "tables" ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "min-h-0 flex-1 overflow-y-auto"
            }
          >
            {/* --------------------------------------------------------------- */}
            {/* MODE 1: FILL FORMS                                              */}
            {/* --------------------------------------------------------------- */}
            {mode === "forms" && (
              <div className="divide-y divide-border">
                {/* Flatten toggle & summary bar */}
                <div className="flex items-center justify-between gap-2.5 p-3">
                  <div className="min-w-0">
                    <label
                      className="block cursor-pointer text-xs font-semibold text-foreground"
                      htmlFor={`${id}-flatten-forms`}
                    >
                      {toolText("workspace.flattenForms")}
                    </label>
                    <Caption className="mt-0.5 block text-muted-foreground">
                      {toolText("workspace.flattenFormsHelp")}
                    </Caption>
                  </div>
                  <Switch
                    checked={flattenForms}
                    disabled={props.disabled || !file}
                    id={`${id}-flatten-forms`}
                    onCheckedChange={(checked) => {
                      props.onSettingChange("flattenForms", checked);
                      setDismissedResult(props.result);
                    }}
                  />
                </div>

                {!file ? (
                  <div className="p-3">
                    <Muted className="text-xs leading-relaxed">{props.spec.labels.empty}</Muted>
                  </div>
                ) : inspectingForms ? (
                  <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground" role="status">
                    <Loader2 aria-hidden="true" className="size-4 animate-spin text-primary" />
                    <span>{toolText("workspace.inspectingFields")}</span>
                  </div>
                ) : fields.length === 0 ? (
                  <div className="grid gap-2.5 p-3">
                    <div className="flex items-start gap-2">
                      <FileText aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <div className="grid gap-1">
                        <P className="text-sm font-semibold text-foreground">{toolText("workspace.noFieldsTitle")}</P>
                        <Caption className="text-muted-foreground">{toolText("workspace.noFieldsBody")}</Caption>
                      </div>
                    </div>
                    <Button
                      className="w-fit rounded-md"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setMode("annotate");
                        setActiveAnnotateTool("text");
                      }}
                    >
                      {toolText("workspace.switchToAnnotate")}
                      <ArrowRight aria-hidden="true" />
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2 bg-muted/30 px-3 py-2 max-md:flex-wrap">
                      <div className="flex items-center gap-2 max-md:flex-wrap">
                        <FieldLabel>{toolText("workspace.fieldsDetected", { count: fields.length })}</FieldLabel>
                        {modifiedFieldCount > 0 && (
                          <Badge variant="tag">
                            {toolText("workspace.fieldsModified", { count: modifiedFieldCount })}
                          </Badge>
                        )}
                      </div>
                      {modifiedFieldCount > 0 && (
                        <Button
                          className="rounded-md"
                          disabled={props.disabled}
                          size="xs"
                          variant="ghost"
                          onClick={handleResetFormFields}
                        >
                          <RotateCcw aria-hidden="true" />
                          {toolText("workspace.resetFields")}
                        </Button>
                      )}
                    </div>

                    <div className="divide-y divide-border">
                      {fields.map((field) => {
                        const currentValue = Object.hasOwn(formValues, field.name)
                          ? formValues[field.name]!
                          : field.value;
                        const firstPage = (field.widgets[0]?.pageIndex ?? 0) + 1;
                        const isSelected = selectedFieldName === field.name;
                        const fieldInputId = `${id}-field-${field.name}`;

                        return (
                          <div
                            key={field.name}
                            className={`space-y-2 p-3 transition-colors ${
                              isSelected ? "bg-accent/45" : "hover:bg-muted/25"
                            }`}
                            onClick={() => {
                              setSelectedFieldName(field.name);
                              if (firstPage !== currentPage) setCurrentPage(firstPage);
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <label className="truncate text-xs font-medium text-foreground" htmlFor={fieldInputId}>
                                {field.label}
                              </label>
                              <div className="flex shrink-0 items-center gap-1">
                                {field.required && <Badge variant="tag">{toolText("workspace.requiredBadge")}</Badge>}
                                {field.readOnly && <Badge variant="tag">{toolText("workspace.readonlyBadge")}</Badge>}
                                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                                  {toolText("workspace.pageBadge", { page: firstPage })}
                                </span>
                              </div>
                            </div>

                            {field.kind === "text" &&
                              (field.multiline ? (
                                <Textarea
                                  className="min-h-14 text-xs"
                                  disabled={props.disabled || field.readOnly}
                                  id={fieldInputId}
                                  rows={2}
                                  value={typeof currentValue === "string" ? currentValue : ""}
                                  onChange={(event) => handleFormValueChange(field.name, event.target.value)}
                                  onFocus={() => {
                                    setSelectedFieldName(field.name);
                                    setCurrentPage(firstPage);
                                  }}
                                />
                              ) : (
                                <Input
                                  disabled={props.disabled || field.readOnly}
                                  id={fieldInputId}
                                  size="sm"
                                  value={typeof currentValue === "string" ? currentValue : ""}
                                  onChange={(event) => handleFormValueChange(field.name, event.target.value)}
                                  onFocus={() => {
                                    setSelectedFieldName(field.name);
                                    setCurrentPage(firstPage);
                                  }}
                                />
                              ))}

                            {field.kind === "checkbox" && (
                              <label
                                className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                                htmlFor={fieldInputId}
                              >
                                <CheckboxControl
                                  checked={Boolean(currentValue)}
                                  disabled={props.disabled || field.readOnly}
                                  id={fieldInputId}
                                  onCheckedChange={(checked) => handleFormValueChange(field.name, Boolean(checked))}
                                />
                                <span>{Boolean(currentValue) ? "Checked" : "Unchecked"}</span>
                              </label>
                            )}

                            {field.kind === "radio" && field.options && (
                              <RadioGroup
                                className="flex flex-wrap gap-2.5"
                                disabled={props.disabled || field.readOnly}
                                value={typeof currentValue === "string" ? currentValue : ""}
                                onValueChange={(val) => handleFormValueChange(field.name, val)}
                              >
                                {field.options.map((opt) => {
                                  const optId = `${fieldInputId}-${opt}`;
                                  return (
                                    <label
                                      key={opt}
                                      className="flex cursor-pointer items-center gap-1.5 text-xs text-foreground"
                                      htmlFor={optId}
                                    >
                                      <RadioGroupItem id={optId} size="sm" value={opt} />
                                      <span>{opt}</span>
                                    </label>
                                  );
                                })}
                              </RadioGroup>
                            )}

                            {(field.kind === "dropdown" || field.kind === "optionList") &&
                              field.options &&
                              (field.multiselect ? (
                                <div className="grid gap-1.5">
                                  {field.options.map((opt) => {
                                    const selectedList = Array.isArray(currentValue) ? currentValue : [];
                                    const checked = selectedList.includes(opt);
                                    return (
                                      <label
                                        key={opt}
                                        className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                                      >
                                        <CheckboxControl
                                          checked={checked}
                                          disabled={props.disabled || field.readOnly}
                                          onCheckedChange={(next) => {
                                            const updated = next
                                              ? [...selectedList, opt]
                                              : selectedList.filter((item) => item !== opt);
                                            handleFormValueChange(field.name, updated);
                                          }}
                                        />
                                        <span>{opt}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                              ) : (
                                <Select
                                  disabled={props.disabled || field.readOnly}
                                  value={
                                    (typeof currentValue === "string" ? currentValue : "") || EMPTY_SELECT_SENTINEL
                                  }
                                  onValueChange={(next) =>
                                    handleFormValueChange(field.name, next === EMPTY_SELECT_SENTINEL ? "" : next)
                                  }
                                >
                                  <SelectTrigger aria-label={field.label} id={fieldInputId} size="sm">
                                    <SelectValue placeholder={toolText("workspace.selectPlaceholder")} />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value={EMPTY_SELECT_SENTINEL}>
                                      {toolText("workspace.clearSelection")}
                                    </SelectItem>
                                    {field.options.map((opt) => (
                                      <SelectItem key={opt} value={opt}>
                                        {opt}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              ))}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* --------------------------------------------------------------- */}
            {/* MODE 2: ANNOTATE                                                */}
            {/* --------------------------------------------------------------- */}
            {mode === "annotate" && (
              <TooltipProvider>
                <div className="divide-y divide-border">
                  {/* Compact 4-Column Annotation Tool Palette (2 rows) */}
                  <div className="grid gap-2 p-3">
                    <FieldLabel>{toolText("workspace.toolsHeading")}</FieldLabel>

                    <div
                      className="grid grid-cols-4 gap-1.5"
                      role="toolbar"
                      aria-label={toolText("workspace.toolsHeading")}
                    >
                      {ANNOTATE_TOOLS.map((tool) => {
                        const Icon = tool.icon;
                        const active = activeAnnotateTool === tool.id;
                        const fullLabel = toolText(tool.labelKey);
                        const hint =
                          tool.id === "select"
                            ? fullLabel
                            : tool.dragToDraw
                              ? toolText("workspace.annotateHintDrag", { tool: fullLabel })
                              : toolText("workspace.annotateHintClick", { tool: fullLabel });
                        return (
                          <Tooltip key={tool.id}>
                            <TooltipTrigger asChild>
                              <button
                                aria-label={fullLabel}
                                aria-pressed={active}
                                className={`flex flex-col items-center justify-center gap-1 rounded-md border px-1 py-1.5 text-[10px] font-medium leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 ${
                                  active
                                    ? "border-primary bg-accent text-primary"
                                    : "border-input bg-card text-foreground hover:border-primary/40 hover:bg-accent/50"
                                }`}
                                disabled={props.disabled || !file}
                                type="button"
                                onClick={() => setActiveAnnotateTool(tool.id)}
                              >
                                <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                                <span className="max-w-full truncate">{tool.shortLabel}</span>
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>{hint}</TooltipContent>
                          </Tooltip>
                        );
                      })}
                    </div>

                    {file && activeAnnotateTool !== "select" && (
                      <Caption className="truncate text-muted-foreground">
                        {ANNOTATE_TOOLS.find((tool) => tool.id === activeAnnotateTool)?.dragToDraw
                          ? toolText("workspace.annotateHintDrag", {
                              tool: toolText(annotationKindLabelKey(activeAnnotateTool)),
                            })
                          : toolText("workspace.annotateHintClick", {
                              tool: toolText(annotationKindLabelKey(activeAnnotateTool)),
                            })}
                      </Caption>
                    )}
                  </div>

                  {/* Combined Color, Stroke & Font Controls */}
                  <div className="grid gap-2.5 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <FieldLabel>{toolText("workspace.colorHeading")}</FieldLabel>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(activeAnnotateTool === "highlight" ? HIGHLIGHT_SWATCHES : INK_SWATCHES).map((swatch) => {
                          const selected = activeColor === swatch.value;
                          return (
                            <Tooltip key={swatch.value}>
                              <TooltipTrigger asChild>
                                <button
                                  aria-label={swatch.label}
                                  aria-pressed={selected}
                                  className={`size-6 rounded-md border transition-transform ${
                                    selected
                                      ? "border-foreground ring-2 ring-primary ring-offset-1"
                                      : "border-border hover:scale-105"
                                  }`}
                                  disabled={props.disabled}
                                  style={{ backgroundColor: swatch.value }}
                                  type="button"
                                  onClick={() => {
                                    if (activeAnnotateTool === "highlight") setHighlightColor(swatch.value);
                                    else setInkColor(swatch.value);
                                  }}
                                />
                              </TooltipTrigger>
                              <TooltipContent>{swatch.label}</TooltipContent>
                            </Tooltip>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="grid gap-1">
                        <FieldLabel htmlFor={`${id}-stroke-width`}>{toolText("workspace.strokeHeading")}</FieldLabel>
                        <Select
                          disabled={props.disabled}
                          value={String(strokeWidth)}
                          onValueChange={(value) => setStrokeWidth(Number(value))}
                        >
                          <SelectTrigger id={`${id}-stroke-width`} size="sm">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {STROKE_OPTIONS.map((opt) => (
                              <SelectItem key={opt} value={opt}>
                                {opt} pt
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="grid gap-1">
                        <FieldLabel htmlFor={`${id}-font-size`}>{toolText("workspace.fontSizeHeading")}</FieldLabel>
                        <Select
                          disabled={props.disabled}
                          value={String(fontSize)}
                          onValueChange={(value) => setFontSize(Number(value))}
                        >
                          <SelectTrigger id={`${id}-font-size`} size="sm">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {FONT_SIZE_OPTIONS.map((opt) => (
                              <SelectItem key={opt} value={opt}>
                                {opt} pt
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </div>

                  {/* Selected Annotation Inspector */}
                  {selectedAnnotation && (
                    <div className="grid gap-2 bg-muted/25 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <FieldLabel>{toolText("workspace.selectedAnnotation")}</FieldLabel>
                        <Badge variant="tag">{toolText(annotationKindLabelKey(selectedAnnotation.kind))}</Badge>
                      </div>

                      {selectedAnnotation.kind === "note" && (
                        <div className="grid gap-1">
                          <FieldLabel htmlFor={`${id}-sel-note-title`}>
                            {toolText("workspace.noteTitleLabel")}
                          </FieldLabel>
                          <Input
                            disabled={props.disabled}
                            id={`${id}-sel-note-title`}
                            maxLength={80}
                            size="sm"
                            value={selectedAnnotation.title ?? ""}
                            onChange={(event) =>
                              handleUpdateAnnotation({ ...selectedAnnotation, title: event.target.value }, false)
                            }
                          />
                        </div>
                      )}

                      {(selectedAnnotation.kind === "text" || selectedAnnotation.kind === "note") && (
                        <div className="grid gap-1">
                          <FieldLabel htmlFor={`${id}-sel-text`}>{toolText("workspace.textContentLabel")}</FieldLabel>
                          <Textarea
                            className="min-h-14 text-xs"
                            disabled={props.disabled}
                            id={`${id}-sel-text`}
                            maxLength={1000}
                            placeholder={toolText("workspace.textContentPlaceholder")}
                            rows={2}
                            value={selectedAnnotation.text ?? ""}
                            onChange={(event) =>
                              handleUpdateAnnotation({ ...selectedAnnotation, text: event.target.value }, false)
                            }
                          />
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5">
                        {(selectedAnnotation.kind === "highlight" ? HIGHLIGHT_SWATCHES : INK_SWATCHES).map((swatch) => (
                          <Tooltip key={swatch.value}>
                            <TooltipTrigger asChild>
                              <button
                                aria-label={swatch.label}
                                className={`size-6 rounded-md border ${
                                  selectedAnnotation.color === swatch.value
                                    ? "border-foreground ring-2 ring-primary ring-offset-1"
                                    : "border-border"
                                }`}
                                disabled={props.disabled}
                                style={{ backgroundColor: swatch.value }}
                                type="button"
                                onClick={() =>
                                  handleUpdateAnnotation({ ...selectedAnnotation, color: swatch.value }, true)
                                }
                              />
                            </TooltipTrigger>
                            <TooltipContent>{swatch.label}</TooltipContent>
                          </Tooltip>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Placed Annotations List (flows cleanly inside scrollable panel) */}
                  <div className="grid gap-2 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <FieldLabel>{toolText("workspace.annotationsHeading")}</FieldLabel>
                        {annotations.length > 0 && <Badge variant="tag">{annotations.length}</Badge>}
                      </div>
                      {annotations.length > 0 && (
                        <Button
                          className="rounded-md"
                          disabled={props.disabled}
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            commitAnnotations([], true);
                            setSelectedAnnotationId(null);
                          }}
                        >
                          {toolText("workspace.clearAll")}
                        </Button>
                      )}
                    </div>

                    {annotations.length === 0 ? (
                      <Caption className="text-muted-foreground">{toolText("workspace.annotationsEmpty")}</Caption>
                    ) : (
                      <div className="divide-y divide-border rounded-md border border-border bg-card">
                        {[...annotations]
                          .sort((a, b) => a.pageIndex - b.pageIndex)
                          .map((item) => {
                            const isSelected = item.id === selectedAnnotationId;
                            const snippet = item.text || item.title || toolText(annotationKindLabelKey(item.kind));
                            return (
                              <div
                                key={item.id}
                                className={`flex items-center gap-1.5 px-2.5 py-1.5 transition-colors ${
                                  isSelected ? "bg-accent" : "hover:bg-muted/40"
                                }`}
                              >
                                <button
                                  className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  type="button"
                                  onClick={() => {
                                    setCurrentPage(item.pageIndex + 1);
                                    setSelectedAnnotationId(item.id);
                                  }}
                                >
                                  <span
                                    aria-hidden="true"
                                    className="size-2.5 shrink-0 rounded-[2px] border border-border"
                                    style={{ backgroundColor: item.color }}
                                  />
                                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground">
                                    {toolText("workspace.pageBadge", { page: item.pageIndex + 1 })}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate text-xs text-foreground">{snippet}</span>
                                </button>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <button
                                      aria-label={toolText("workspace.deleteAnnotation")}
                                      className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
                                      disabled={props.disabled}
                                      type="button"
                                      onClick={() => handleDeleteAnnotation(item.id)}
                                    >
                                      <Trash2 aria-hidden="true" className="size-3.5" />
                                    </button>
                                  </TooltipTrigger>
                                  <TooltipContent>{toolText("workspace.deleteAnnotation")}</TooltipContent>
                                </Tooltip>
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </div>
                </div>
              </TooltipProvider>
            )}

            {/* --------------------------------------------------------------- */}
            {/* MODE 3: EXTRACT TABLES                                          */}
            {/* --------------------------------------------------------------- */}
            {mode === "tables" && (
              <TableExtractorPanel
                colTolerance={colTolerance}
                copied={copiedTable}
                disabled={props.disabled || !file || !pages.length}
                format={tableFormat}
                hasHeader={hasHeader}
                region={tableRegion}
                rowTolerance={rowTolerance}
                rows={tableRows}
                scanning={scanningTable}
                onAutoDetect={() => void handleAutoDetectTable()}
                onCellChange={(rowIndex, colIndex, value) => {
                  setTableRows((prev) =>
                    prev.map((row, r) =>
                      r === rowIndex ? row.map((cell, c) => (c === colIndex ? value : cell)) : row,
                    ),
                  );
                }}
                onCleanEmpty={() => setTableRows((prev) => cleanEmptyRowsAndCols(prev))}
                onClearRegion={() => handleTableRegionChange(currentPage, null)}
                onColToleranceChange={(val) => handleToleranceChange(rowTolerance, val)}
                onCopy={() => void handleCopyTable()}
                onDeleteCol={(colIndex) => {
                  setTableRows((prev) => prev.map((row) => row.filter((_, c) => c !== colIndex)));
                }}
                onDeleteRow={(rowIndex) => {
                  setTableRows((prev) => prev.filter((_, r) => r !== rowIndex));
                }}
                onDownload={handleDownloadTable}
                onFormatChange={setTableFormat}
                onHasHeaderChange={setHasHeader}
                onRowToleranceChange={(val) => handleToleranceChange(val, colTolerance)}
              />
            )}
          </div>

          {/* =============================================================== */}
          {/* STICKY FOOTER: Single Primary Export / Download CTA (PDF modes) */}
          {/* =============================================================== */}
          {mode !== "tables" && (
            <div className="shrink-0 border-t border-border bg-card px-3 py-2.5">
              {props.running ? (
                <div className="grid gap-2" role="status">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-foreground">{props.spec.labels.running}</span>
                    <span className="truncate text-muted-foreground">{props.progress?.stage ?? ""}</span>
                  </div>
                  {props.primaryAction?.onCancel && (
                    <Button
                      className="w-full rounded-md"
                      variant="secondary"
                      onClick={() => {
                        setCancelled(true);
                        props.primaryAction?.onCancel?.();
                      }}
                    >
                      {t("cancel")}
                    </Button>
                  )}
                </div>
              ) : outputPdf ? (
                <div className="grid gap-2">
                  <ArtifactDownloadButton
                    className="w-full rounded-md"
                    file={outputPdf}
                    label={toolText("workspace.downloadPdf")}
                  />
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    <Button
                      className="w-full rounded-md"
                      size="sm"
                      variant="outline"
                      onClick={() => setDismissedResult(props.result)}
                    >
                      {toolText("workspace.continueEditing")}
                    </Button>
                    <Button
                      className="w-full rounded-md"
                      size="sm"
                      variant="outline"
                      onClick={() => props.onInputChange({ ...props.input, files: [] })}
                    >
                      {toolText("workspace.openAnotherPdf")}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-2">
                  {props.error && (
                    <Alert variant="destructive">
                      <AlertTitle>{t("mediaActionFailed", { action: toolText("workspace.exportPdf") })}</AlertTitle>
                      <AlertDescription>{props.error}</AlertDescription>
                    </Alert>
                  )}
                  {file && hasAnyPdfEdits && (
                    <Caption className="text-muted-foreground">
                      {toolText("workspace.exportUnsavedHint", {
                        fields: modifiedFieldCount,
                        annotations: annotations.length,
                      })}
                    </Caption>
                  )}
                  <Button
                    className="w-full rounded-md"
                    disabled={props.running || Boolean(exportReason) || props.primaryAction?.disabled}
                    loading={props.running}
                    onClick={props.primaryAction?.onRun}
                  >
                    <Download aria-hidden="true" />
                    {toolText("workspace.exportPdf")}
                  </Button>
                </div>
              )}
            </div>
          )}
        </aside>
      </SplitStack>

      {/* Fullscreen Expanded Preview Modal */}
      <MediaPreview
        description={t("mediaOriginalPdfPosition", { page: currentPage, count: pages.length })}
        hideHeader
        open={expanded}
        title={file?.name ?? t("mediaSourcePdf")}
        viewportClassName="bg-card p-0 text-foreground sm:p-0"
        onOpenChange={setExpanded}
      >
        {renderViewer(true)}
      </MediaPreview>
    </div>
  );
}

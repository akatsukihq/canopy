"use client";

import "katex/dist/katex.min.css";

import { type ChangeEvent, type DragEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ChevronDown,
  Code2,
  Columns2,
  Copy,
  Download,
  FileCode2,
  FileText,
  FileUp,
  LayoutTemplate,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Printer,
  SplitSquareHorizontal,
  Trash2,
} from "lucide-react";

import { CodeEditor } from "@/components/content/CodeEditor";
import { RichContent } from "@/components/content/RichContent";
import { FileExplorer, type FileExplorerCreateResult } from "@/components/file-explorer/FileExplorer";
import { buildFileTree } from "@/components/file-explorer/tree";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  SegmentedControl,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import type { ClientDbAdapter } from "@/lib/client-db/adapter";
import { resolveClientDbAdapter } from "@/lib/client-db/indexedDbAdapter";
import { renderMarkdown } from "@/lib/markdown/render";

import {
  type MarkdownDoc,
  type MarkdownDocState,
  MARKDOWN_TEMPLATES,
  computeMarkdownStats,
  createBlankDoc,
  createDocFromTemplate,
  createFolder,
  createInitialDocState,
  deleteDoc,
  deleteFolder,
  deleteMarkdownDocument,
  duplicateDoc,
  importMarkdownFile,
  loadMarkdownDocState,
  renameDoc,
  saveAllMarkdownDocs,
  saveMarkdownDocument,
  saveMarkdownWorkspaceMeta,
  updateDocContent,
} from "./documents";
import {
  buildStandaloneHtml,
  downloadHtmlFile,
  downloadMarkdownFile,
  exportMarkdownToPdf,
  printMarkdownDocument,
} from "./export";
import { CompareView } from "./CompareView";
import { RichMarkdownCanvas } from "./RichMarkdownCanvas";
import styles from "./MarkdownEditor.module.css";

type ViewMode = "rich" | "split" | "source" | "compare";

const ACCEPTED_IMPORT_EXTENSIONS = /\.(?:markdown|mdown|mkd|md|txt)$/i;
const MAX_IMPORT_BYTES = 512 * 1024;
const SAVE_DEBOUNCE_MS = 350;

export type MarkdownEditorWorkspaceProps = WorkspaceProps & {
  dbAdapter?: ClientDbAdapter;
};

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function isImportableFile(file: File): boolean {
  return (
    ACCEPTED_IMPORT_EXTENSIONS.test(file.name) ||
    file.type === "text/markdown" ||
    file.type === "text/plain" ||
    file.type === "text/x-markdown"
  );
}

function getScrollProgress(element: HTMLElement): number {
  const distance = element.scrollHeight - element.clientHeight;
  return distance > 0 ? Math.max(0, Math.min(1, element.scrollTop / distance)) : 0;
}

export default function MarkdownEditorWorkspace({ dbAdapter, ...props }: MarkdownEditorWorkspaceProps) {
  const instanceId = useId();
  const [docState, setDocState] = useState<MarkdownDocState>(() => createInitialDocState());
  const docStateRef = useRef(docState);
  docStateRef.current = docState;

  const adapterRef = useRef<ClientDbAdapter | null>(dbAdapter ?? null);
  const [hydrated, setHydrated] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>("rich");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [splitSyncScroll, setSplitSyncScroll] = useState(true);

  const [compareLeftId, setCompareLeftId] = useState<string>(docState.activeId);
  const [compareRightId, setCompareRightId] = useState<string>(docState.activeId);

  const [titleDraft, setTitleDraft] = useState<string>(docState.docs[0]?.title ?? "Untitled document");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const pendingRenameFocusRef = useRef(false);

  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveDocIdRef = useRef<string | null>(null);
  const lastSyncedInputRef = useRef<string>(props.input.text);
  const initialInputTextRef = useRef<string>(props.input.text);
  const initialHasSavedSnapshotRef = useRef<boolean>(Boolean(props.hasSavedSnapshot));
  const initialSaveTitleRef = useRef<string | null>(props.saveContext?.activeSave?.title ?? null);
  const onInputChangeRef = useRef(props.onInputChange);
  onInputChangeRef.current = props.onInputChange;
  const onSeedBaselineRef = useRef(props.onSeedBaseline);
  onSeedBaselineRef.current = props.onSeedBaseline;
  const onToolbarActionsChangeRef = useRef(props.onToolbarActionsChange);
  onToolbarActionsChangeRef.current = props.onToolbarActionsChange;
  const inputRef = useRef(props.input);
  inputRef.current = props.input;

  // Split mode scroll sync refs
  const splitSourceScrollRef = useRef<HTMLElement | null>(null);
  const splitPreviewScrollRef = useRef<HTMLDivElement | null>(null);
  const expectedScrollRef = useRef(new WeakMap<HTMLElement, number>());

  const activeDoc = docState.docs.find((doc) => doc.id === docState.activeId) ?? docState.docs[0]!;
  const fileTree = useMemo(
    () =>
      buildFileTree(docState.docs, {
        folders: docState.folders,
        getFolder: (doc) => doc.folder,
        getName: (doc) => doc.title,
        getPath: (doc) => doc.id,
      }),
    [docState.docs, docState.folders],
  );
  const stats = useMemo(() => computeMarkdownStats(activeDoc.content), [activeDoc.content]);
  const splitPreviewHtml = useMemo(
    () =>
      viewMode === "split" && activeDoc.content.trim()
        ? renderMarkdown(activeDoc.content, { minimumHeadingLevel: 1, breaks: false })
        : "",
    [viewMode, activeDoc.content],
  );

  // Sync top-bar title draft whenever active document or its title changes
  useEffect(() => {
    setTitleDraft(activeDoc.title);
  }, [activeDoc.id, activeDoc.title]);

  // Default sidebar open only on wider desktops (xl >= 1280px) so smaller screens stay uncluttered
  useEffect(() => {
    if (typeof window !== "undefined" && !window.matchMedia("(min-width: 1280px)").matches) {
      setSidebarOpen(false);
    }
  }, []);

  // Keep compare pane IDs valid as documents are created or deleted
  useEffect(() => {
    const ids = new Set(docState.docs.map((doc) => doc.id));
    if (!ids.has(compareLeftId)) {
      setCompareLeftId(docState.activeId);
    }
    if (!ids.has(compareRightId)) {
      const other = docState.docs.find((doc) => doc.id !== docState.activeId);
      setCompareRightId(other?.id ?? docState.activeId);
    }
  }, [docState.docs, docState.activeId, compareLeftId, compareRightId]);

  function getMeta(state: MarkdownDocState) {
    return {
      activeId: state.activeId,
      order: state.docs.map((doc) => doc.id),
      folders: state.folders ?? [],
    };
  }

  async function runPersist(work: (adapter: ClientDbAdapter) => Promise<void>) {
    const adapter = adapterRef.current;
    if (!adapter) return;
    try {
      await work(adapter);
    } catch {
      toast.error("Could not save your changes locally. Export a .md backup to keep your work.");
    }
  }

  function flushPendingSave() {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pendingId = pendingSaveDocIdRef.current;
    pendingSaveDocIdRef.current = null;
    if (!pendingId) return;
    const state = docStateRef.current;
    const doc = state.docs.find((entry) => entry.id === pendingId);
    if (!doc) return;
    void runPersist((adapter) => saveMarkdownDocument(adapter, doc, getMeta(state)));
  }

  function scheduleDocumentSave(docId: string) {
    pendingSaveDocIdRef.current = docId;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      flushPendingSave();
    }, SAVE_DEBOUNCE_MS);
  }

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, []);

  // Hydrate from ClientDbAdapter, then apply saved snapshot or workbench input handoff
  useEffect(() => {
    let active = true;

    async function hydrate() {
      const adapter = dbAdapter ?? (await resolveClientDbAdapter());
      if (!active) return;
      adapterRef.current = adapter;

      let loaded: MarkdownDocState | null = null;
      try {
        loaded = await loadMarkdownDocState(adapter);
      } catch {
        // Start with a fresh blank workspace if storage could not be read.
      }
      if (!active) return;

      let nextState = loaded ?? createInitialDocState();
      let shouldPersistNewDoc: MarkdownDoc | null = null;

      // Apply initial handoff text from saved snapshot (/devtools/markdown-editor/<slug>) or smart paste
      const handoffText = initialInputTextRef.current;
      if (handoffText.trim()) {
        const incomingTitle = initialSaveTitleRef.current?.trim() || "Imported note";
        const currentActive = nextState.docs.find((doc) => doc.id === nextState.activeId) ?? nextState.docs[0];
        const matchesCurrent =
          currentActive &&
          currentActive.content === handoffText &&
          (!initialHasSavedSnapshotRef.current || currentActive.title === incomingTitle);

        if (!matchesCurrent) {
          if (currentActive && !currentActive.content.trim() && currentActive.title === "Untitled document") {
            const populated: MarkdownDoc = {
              ...currentActive,
              title: incomingTitle,
              content: handoffText,
              updatedAt: Date.now(),
            };
            nextState = {
              ...nextState,
              docs: nextState.docs.map((doc) => (doc.id === currentActive.id ? populated : doc)),
            };
            shouldPersistNewDoc = populated;
          } else {
            const handoffDoc: MarkdownDoc = { ...createBlankDoc(incomingTitle), content: handoffText };
            nextState = {
              docs: [handoffDoc, ...nextState.docs],
              activeId: handoffDoc.id,
              folders: nextState.folders ?? [],
            };
            shouldPersistNewDoc = handoffDoc;
          }
        }
      }

      const activeAfterHydrate = nextState.docs.find((doc) => doc.id === nextState.activeId) ?? nextState.docs[0]!;
      if (!initialHasSavedSnapshotRef.current) {
        onSeedBaselineRef.current?.({ files: [], text: activeAfterHydrate.content });
      }

      docStateRef.current = nextState;
      setDocState(nextState);
      setCompareLeftId(nextState.activeId);
      setCompareRightId(nextState.docs.find((doc) => doc.id !== nextState.activeId)?.id ?? nextState.activeId);
      setHydrated(true);

      if (shouldPersistNewDoc) {
        const docToSave = shouldPersistNewDoc;
        void runPersist((db) => saveMarkdownDocument(db, docToSave, getMeta(nextState)));
      }
    }

    void hydrate();
    return () => {
      active = false;
    };
  }, [dbAdapter]);

  // Keep workbench runtime input synced with active document content (without echo loops)
  useEffect(() => {
    if (!hydrated) return;
    if (activeDoc.content === lastSyncedInputRef.current) return;
    lastSyncedInputRef.current = activeDoc.content;
    if (inputRef.current.text !== activeDoc.content) {
      onInputChangeRef.current({ ...inputRef.current, text: activeDoc.content });
    }
  }, [hydrated, activeDoc.content]);

  // Respond if the workbench externally resets or replaces input.text
  useEffect(() => {
    if (!hydrated) return;
    if (props.input.text === lastSyncedInputRef.current) return;
    lastSyncedInputRef.current = props.input.text;
    const state = docStateRef.current;
    const current = state.docs.find((doc) => doc.id === state.activeId);
    if (!current || current.content === props.input.text) return;
    const nextState = updateDocContent(state, current.id, props.input.text);
    docStateRef.current = nextState;
    setDocState(nextState);
    scheduleDocumentSave(current.id);
  }, [hydrated, props.input.text]);

  function handleDocContentChange(id: string, nextContent: string) {
    const nextState = updateDocContent(docStateRef.current, id, nextContent);
    if (nextState === docStateRef.current) return;
    docStateRef.current = nextState;
    setDocState(nextState);
    scheduleDocumentSave(id);
  }

  function handleSelectDoc(id: string) {
    if (id === docStateRef.current.activeId) return;
    flushPendingSave();
    const nextState: MarkdownDocState = { ...docStateRef.current, activeId: id };
    docStateRef.current = nextState;
    setDocState(nextState);
    void runPersist((adapter) => saveMarkdownWorkspaceMeta(adapter, getMeta(nextState)));
  }

  function handleCreateDoc(title?: string, folder?: string): MarkdownDoc {
    flushPendingSave();
    const state = docStateRef.current;
    const newDoc = createBlankDoc(title, folder);
    const nextState: MarkdownDocState = {
      docs: [newDoc, ...state.docs],
      activeId: newDoc.id,
      folders: state.folders ?? [],
    };
    docStateRef.current = nextState;
    setDocState(nextState);
    void runPersist((adapter) => saveMarkdownDocument(adapter, newDoc, getMeta(nextState)));
    return newDoc;
  }

  function handleCreateFileFromExplorer(rawName: string, parentFolder: string): FileExplorerCreateResult {
    const trimmed = rawName.trim();
    if (!trimmed) {
      return { ok: false, error: "Enter a document title." };
    }
    if (trimmed.length > 140) {
      return { ok: false, error: "Title must be 140 characters or fewer." };
    }
    handleCreateDoc(trimmed, parentFolder);
    return { ok: true };
  }

  function handleCreateFolderFromExplorer(rawName: string, parentFolder: string): FileExplorerCreateResult {
    const raw = rawName.trim().replace(/^\/+/, "");
    const combined = parentFolder && raw ? `${parentFolder}/${raw}` : raw;
    const result = createFolder(docStateRef.current, combined);
    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    docStateRef.current = result.state;
    setDocState(result.state);
    void runPersist((adapter) => saveMarkdownWorkspaceMeta(adapter, getMeta(result.state)));
    return { ok: true };
  }

  function handleDeleteFolder(folderPath: string) {
    flushPendingSave();
    const nextState = deleteFolder(docStateRef.current, folderPath);
    docStateRef.current = nextState;
    setDocState(nextState);
    void runPersist((adapter) => saveAllMarkdownDocs(adapter, nextState));
    toast.success(`Deleted folder "${folderPath}".`);
  }

  function handleCreateSecondDocForCompare() {
    const currentLeft = compareLeftId;
    const newDoc = handleCreateDoc();
    setCompareLeftId(currentLeft);
    setCompareRightId(newDoc.id);
  }

  function handleApplyTemplate(templateId: string) {
    flushPendingSave();
    const state = docStateRef.current;
    const current = state.docs.find((doc) => doc.id === state.activeId) ?? state.docs[0];
    const templateDoc = createDocFromTemplate(templateId);

    const canReuseCurrent = current && !current.content.trim() && current.title === "Untitled document";

    let savedDoc: MarkdownDoc;
    let nextState: MarkdownDocState;

    if (canReuseCurrent) {
      savedDoc = {
        ...current,
        title: templateDoc.title,
        content: templateDoc.content,
        updatedAt: Date.now(),
      };
      nextState = {
        ...state,
        docs: state.docs.map((doc) => (doc.id === current.id ? savedDoc : doc)),
      };
    } else {
      savedDoc = templateDoc;
      nextState = {
        docs: [templateDoc, ...state.docs],
        activeId: templateDoc.id,
        folders: state.folders ?? [],
      };
    }

    docStateRef.current = nextState;
    setDocState(nextState);
    void runPersist((adapter) => saveMarkdownDocument(adapter, savedDoc, getMeta(nextState)));
    toast.success(`Loaded "${savedDoc.title}" template.`);
  }

  function commitRename(id: string, nextTitle: string) {
    const nextState = renameDoc(docStateRef.current, id, nextTitle);
    const updated = nextState.docs.find((doc) => doc.id === id);
    if (nextState !== docStateRef.current && updated) {
      docStateRef.current = nextState;
      setDocState(nextState);
      void runPersist((adapter) => saveMarkdownDocument(adapter, updated, getMeta(nextState)));
    }
    if (id === activeDoc.id && updated) {
      setTitleDraft(updated.title);
    }
    setRenamingId(null);
  }

  function handleDuplicateDoc(doc: MarkdownDoc) {
    flushPendingSave();
    const copy = duplicateDoc(doc);
    const state = docStateRef.current;
    const index = state.docs.findIndex((entry) => entry.id === doc.id);
    const nextDocs = [...state.docs];
    nextDocs.splice(index >= 0 ? index + 1 : 0, 0, copy);
    const nextState: MarkdownDocState = {
      docs: nextDocs,
      activeId: copy.id,
      folders: state.folders ?? [],
    };
    docStateRef.current = nextState;
    setDocState(nextState);
    void runPersist((adapter) => saveMarkdownDocument(adapter, copy, getMeta(nextState)));
    toast.success(`Duplicated "${doc.title}".`);
  }

  function handleDeleteDoc(doc: MarkdownDoc) {
    flushPendingSave();
    const state = docStateRef.current;
    const wasLast = state.docs.length === 1;
    const nextState = deleteDoc(state, doc.id);
    docStateRef.current = nextState;
    setDocState(nextState);
    if (wasLast) {
      void runPersist((adapter) => saveAllMarkdownDocs(adapter, nextState));
    } else {
      void runPersist((adapter) => deleteMarkdownDocument(adapter, doc.id, getMeta(nextState)));
    }
    toast.success(`Deleted "${doc.title}".`);
  }

  function handleCompareWith(targetDocId: string) {
    setCompareLeftId(activeDoc.id);
    setCompareRightId(targetDocId);
    setViewMode("compare");
    if (typeof window !== "undefined" && !window.matchMedia("(min-width: 1440px)").matches) {
      setSidebarOpen(false);
    }
  }

  function handleViewModeChange(next: string) {
    const mode = next as ViewMode;
    setViewMode(mode);
    if (mode === "compare") {
      setCompareLeftId(activeDoc.id);
      const other = docStateRef.current.docs.find((doc) => doc.id !== activeDoc.id);
      setCompareRightId(other?.id ?? activeDoc.id);
      if (typeof window !== "undefined" && !window.matchMedia("(min-width: 1440px)").matches) {
        setSidebarOpen(false);
      }
    }
  }

  async function importFiles(fileList: FileList | readonly File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const importedDocs: MarkdownDoc[] = [];
    const rejected: string[] = [];

    for (const file of files) {
      if (!isImportableFile(file)) {
        rejected.push(`${file.name} is not a Markdown or text file`);
        continue;
      }
      if (file.size > MAX_IMPORT_BYTES) {
        rejected.push(`${file.name} exceeds the 512 KB import limit`);
        continue;
      }
      try {
        const text = await file.text();
        importedDocs.push(importMarkdownFile(file.name, text));
      } catch {
        rejected.push(`${file.name} could not be read`);
      }
    }

    if (importedDocs.length > 0) {
      flushPendingSave();
      const state = docStateRef.current;
      const isSingleBlank =
        state.docs.length === 1 && !state.docs[0]!.content.trim() && state.docs[0]!.title === "Untitled document";
      const nextDocs = isSingleBlank ? importedDocs : [...importedDocs, ...state.docs];
      const nextState: MarkdownDocState = {
        docs: nextDocs,
        activeId: importedDocs[0]!.id,
        folders: state.folders ?? [],
      };
      docStateRef.current = nextState;
      setDocState(nextState);
      void runPersist((adapter) => saveAllMarkdownDocs(adapter, nextState));
      toast.success(
        importedDocs.length === 1
          ? `Imported "${importedDocs[0]!.title}".`
          : `Imported ${importedDocs.length} Markdown documents.`,
      );
    }

    if (rejected.length > 0) {
      toast.error(rejected[0]!);
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;
    if (files && files.length > 0) {
      void importFiles(files);
    }
    event.target.value = "";
  }

  function hasDraggedFiles(event: DragEvent<HTMLDivElement>): boolean {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event) || props.disabled) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event) || props.disabled) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event) || props.disabled) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (event.dataTransfer.files.length > 0) {
      void importFiles(event.dataTransfer.files);
    }
  }

  function handleResetActiveDoc() {
    flushPendingSave();
    const state = docStateRef.current;
    const current = state.docs.find((doc) => doc.id === state.activeId) ?? state.docs[0];
    if (!current) return;
    const nextState = updateDocContent(state, current.id, "");
    lastSyncedInputRef.current = "";
    if (nextState !== state) {
      docStateRef.current = nextState;
      setDocState(nextState);
      const cleared = nextState.docs.find((doc) => doc.id === current.id);
      if (cleared) {
        void runPersist((adapter) => saveMarkdownDocument(adapter, cleared, getMeta(nextState)));
      }
    }
  }

  async function handleCopyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied ${label} to clipboard.`);
    } catch {
      toast.error("Could not access the clipboard.");
    }
  }

  async function handleExportPdf() {
    if (exportingPdf) return;
    if (!activeDoc.content.trim()) {
      toast.error("Add Markdown content before exporting to PDF.");
      return;
    }
    setExportingPdf(true);
    try {
      await exportMarkdownToPdf(activeDoc.title, activeDoc.content);
      toast.success("Downloaded PDF document.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export PDF.");
    } finally {
      setExportingPdf(false);
    }
  }

  function handlePrint() {
    if (!activeDoc.content.trim()) {
      toast.error("Add Markdown content before printing.");
      return;
    }
    try {
      printMarkdownDocument(activeDoc.title, activeDoc.content);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not open print dialog.");
    }
  }

  // Split mode scroll sync helpers
  function applySplitScroll(target: HTMLElement | null, progress: number) {
    if (!target || !target.clientHeight) return;
    const distance = Math.max(0, target.scrollHeight - target.clientHeight);
    const nextTop = progress * distance;
    if (Math.abs(target.scrollTop - nextTop) < 1) return;
    target.scrollTop = nextTop;
    expectedScrollRef.current.set(target, target.scrollTop);
  }

  function isProgrammaticSplitScroll(element: HTMLElement): boolean {
    const expected = expectedScrollRef.current.get(element);
    if (expected === undefined) return false;
    expectedScrollRef.current.delete(element);
    return Math.abs(element.scrollTop - expected) < 2;
  }

  function handleSplitSourceScroll(scroller: HTMLElement) {
    if (!splitSyncScroll || !scroller.clientHeight || isProgrammaticSplitScroll(scroller)) return;
    applySplitScroll(splitPreviewScrollRef.current, getScrollProgress(scroller));
  }

  function handleSplitPreviewScroll(scroller: HTMLDivElement) {
    if (!splitSyncScroll || !scroller.clientHeight || isProgrammaticSplitScroll(scroller)) return;
    applySplitScroll(splitSourceScrollRef.current, getScrollProgress(scroller));
  }

  const viewModeItems = [
    {
      value: "rich",
      label: (
        <span className="inline-flex items-center gap-1.5">
          <FileText aria-hidden="true" className="size-3.5" />
          <span>Rich</span>
        </span>
      ),
    },
    {
      value: "split",
      label: (
        <span className="inline-flex items-center gap-1.5">
          <SplitSquareHorizontal aria-hidden="true" className="size-3.5" />
          <span>Split</span>
        </span>
      ),
    },
    {
      value: "source",
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Code2 aria-hidden="true" className="size-3.5" />
          <span>Source</span>
        </span>
      ),
    },
    {
      value: "compare",
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Columns2 aria-hidden="true" className="size-3.5" />
          <span>Compare</span>
        </span>
      ),
    },
  ];

  const toolbarHandlersRef = useRef({
    commitRename,
    handleCopyText,
    handleExportPdf,
    handlePrint,
    handleResetActiveDoc,
    handleViewModeChange,
  });
  toolbarHandlersRef.current = {
    commitRename,
    handleCopyText,
    handleExportPdf,
    handlePrint,
    handleResetActiveDoc,
    handleViewModeChange,
  };

  function renderExportDropdown() {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="default"
            loading={exportingPdf}
            disabled={props.disabled || exportingPdf}
          >
            <Download aria-hidden="true" />
            <span>{exportingPdf ? "Exporting..." : "Export"}</span>
            <ChevronDown aria-hidden="true" className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto [&_[data-slot=dropdown-menu-item]]:whitespace-nowrap">
          <DropdownMenuItem onSelect={() => downloadMarkdownFile(activeDoc.title, activeDoc.content)}>
            <FileText aria-hidden="true" className="size-3.5 text-muted-foreground" />
            Download Markdown (.md)
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => downloadHtmlFile(activeDoc.title, activeDoc.content)}>
            <FileCode2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
            Download HTML (.html)
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={exportingPdf || !activeDoc.content.trim()}
            onSelect={() => void toolbarHandlersRef.current.handleExportPdf()}
          >
            <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
            Export PDF (.pdf)
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!activeDoc.content.trim()}
            onSelect={() => toolbarHandlersRef.current.handlePrint()}
          >
            <Printer aria-hidden="true" className="size-3.5 text-muted-foreground" />
            Print formatted document
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => void toolbarHandlersRef.current.handleCopyText(activeDoc.content, "Markdown")}
          >
            <Copy aria-hidden="true" className="size-3.5 text-muted-foreground" />
            Copy Markdown
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              void toolbarHandlersRef.current.handleCopyText(
                buildStandaloneHtml(activeDoc.title, activeDoc.content),
                "HTML",
              )
            }
          >
            <Copy aria-hidden="true" className="size-3.5 text-muted-foreground" />
            Copy HTML
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  function renderSidebarToggle() {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="!size-7 !min-h-0 shrink-0 text-muted-foreground hover:text-foreground"
            aria-label={sidebarOpen ? "Hide documents sidebar" : "Show documents sidebar"}
            aria-expanded={sidebarOpen}
            aria-controls={`${instanceId}-docs-sidebar`}
            onClick={() => setSidebarOpen((open) => !open)}
          >
            {sidebarOpen ? (
              <PanelLeftClose aria-hidden="true" className="size-3.5" />
            ) : (
              <PanelLeftOpen aria-hidden="true" className="size-3.5" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{sidebarOpen ? "Hide files" : "Show files"}</TooltipContent>
      </Tooltip>
    );
  }

  const comparingSameDoc = viewMode === "compare" && compareLeftId === compareRightId;

  // Merge document controls and unified status into WorkbenchShell on desktop (md+)
  useEffect(() => {
    const statusText = comparingSameDoc
      ? "Comparing one document across views"
      : !activeDoc.content.trim()
        ? "Ready to write"
        : docState.docs.length > 1
          ? `Ready · ${pluralize(docState.docs.length, "document", "documents")}`
          : "Ready";
    const readingLabel = stats.readingMinutes === 0 ? "< 1 min" : `${stats.readingMinutes} min`;
    const statDetails = `${stats.lines.toLocaleString()} ${stats.lines === 1 ? "line" : "lines"} · ${stats.headings.toLocaleString()} ${stats.headings === 1 ? "heading" : "headings"}`;

    onToolbarActionsChangeRef.current?.({
      primaryActionInWorkspace: true,
      onReset: () => toolbarHandlersRef.current.handleResetActiveDoc(),
      status: statusText,
      statusMeta: (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                tabIndex={0}
                aria-label={`Document statistics: ${stats.words} words, ${stats.characters} characters, ${readingLabel} read, ${statDetails}`}
                className="inline-flex cursor-default items-center gap-2.5 rounded-md px-1.5 py-0.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span>
                  <span className="font-medium text-foreground">{stats.words.toLocaleString()}</span>{" "}
                  {stats.words === 1 ? "word" : "words"}
                </span>
                <span aria-hidden="true" className="h-3 w-px bg-border" />
                <span>
                  <span className="font-medium text-foreground">{stats.characters.toLocaleString()}</span>{" "}
                  {stats.characters === 1 ? "char" : "chars"}
                </span>
                <span aria-hidden="true" className="h-3 w-px bg-border" />
                <span>
                  <span className="font-medium text-foreground">{readingLabel}</span> read
                </span>
              </span>
            </TooltipTrigger>
            <TooltipContent>{statDetails}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ),
      leading: (
        <Input
          size="sm"
          aria-label="Document title"
          value={titleDraft}
          disabled={props.disabled}
          maxLength={140}
          className="h-8 w-28 min-w-0 border-transparent bg-transparent px-2 text-sm font-semibold shadow-none hover:border-border/70 focus-visible:border-primary focus-visible:bg-card lg:w-44 xl:w-52"
          onChange={(event) => setTitleDraft(event.target.value)}
          onBlur={() => toolbarHandlersRef.current.commitRename(activeDoc.id, titleDraft)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              toolbarHandlersRef.current.commitRename(activeDoc.id, titleDraft);
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setTitleDraft(activeDoc.title);
              event.currentTarget.blur();
            }
          }}
        />
      ),
      before: (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <SegmentedControl
            aria-label="Editor view mode"
            size="inline"
            value={viewMode}
            onValueChange={(next) => toolbarHandlersRef.current.handleViewModeChange(next)}
            items={viewModeItems}
          />
          {renderExportDropdown()}
        </div>
      ),
    });
  }, [
    activeDoc.content,
    activeDoc.id,
    activeDoc.title,
    comparingSameDoc,
    docState.docs.length,
    exportingPdf,
    props.disabled,
    stats.characters,
    stats.headings,
    stats.lines,
    stats.readingMinutes,
    stats.words,
    titleDraft,
    viewMode,
  ]);

  useEffect(() => () => onToolbarActionsChangeRef.current?.(null), []);

  return (
    <TooltipProvider>
      <div
        className="relative flex h-full min-h-0 flex-col overflow-hidden bg-card"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain"
          multiple
          className="sr-only"
          aria-label="Import Markdown files"
          disabled={props.disabled}
          onChange={handleFileInputChange}
        />

        {/* Mobile Document Bar (desktop md+ merges these controls into WorkbenchShell's top toolbar) */}
        <header
          aria-label="Document controls"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2 md:hidden"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={sidebarOpen ? "Hide documents sidebar" : "Show documents sidebar"}
                  aria-expanded={sidebarOpen}
                  aria-controls={`${instanceId}-docs-sidebar`}
                  onClick={() => setSidebarOpen((open) => !open)}
                >
                  {sidebarOpen ? (
                    <PanelLeftClose aria-hidden="true" className="size-4" />
                  ) : (
                    <PanelLeftOpen aria-hidden="true" className="size-4" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{sidebarOpen ? "Hide documents sidebar" : "Show documents sidebar"}</TooltipContent>
            </Tooltip>

            <Input
              size="sm"
              aria-label="Document title"
              value={titleDraft}
              disabled={props.disabled}
              maxLength={140}
              className="h-8 min-w-[7rem] max-w-[14rem] border-transparent bg-transparent px-2 text-sm font-semibold shadow-none hover:border-border/70 focus-visible:border-primary focus-visible:bg-card"
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={() => commitRename(activeDoc.id, titleDraft)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitRename(activeDoc.id, titleDraft);
                  event.currentTarget.blur();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setTitleDraft(activeDoc.title);
                  event.currentTarget.blur();
                }
              }}
            />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <SegmentedControl
              aria-label="Editor view mode"
              size="inline"
              value={viewMode}
              onValueChange={handleViewModeChange}
              items={viewModeItems}
            />
            {renderExportDropdown()}
          </div>
        </header>

        {/* Main Workspace Body */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {sidebarOpen && (
            <aside
              id={`${instanceId}-docs-sidebar`}
              aria-label="Documents"
              className="flex w-[232px] shrink-0 flex-col border-r border-border bg-card max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-30 max-md:shadow-lg"
            >
              <FileExplorer<MarkdownDoc>
                title="Files"
                nodes={fileTree}
                activeFileId={activeDoc.id}
                onSelectFile={(doc) => handleSelectDoc(doc.id)}
                onDoubleClickFile={(doc) => {
                  if (props.disabled) return;
                  setRenamingId(doc.id);
                  setRenameDraft(doc.title);
                }}
                getFileId={(doc) => doc.id}
                getFileLabel={(doc) => doc.title}
                headerClassName="h-10"
                headerLeading={renderSidebarToggle()}
                filePlaceholder="Meeting Notes"
                folderPlaceholder="work or docs/specs"
                disabled={props.disabled}
                onCreateFile={handleCreateFileFromExplorer}
                onCreateFolder={handleCreateFolderFromExplorer}
                onDeleteFolder={handleDeleteFolder}
                headerActions={
                  <>
                    <DropdownMenu>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              className="text-muted-foreground hover:text-foreground"
                              disabled={props.disabled}
                              aria-label="Templates"
                            >
                              <LayoutTemplate aria-hidden="true" className="size-3.5" />
                            </Button>
                          </DropdownMenuTrigger>
                        </TooltipTrigger>
                        <TooltipContent>Start from a Markdown template</TooltipContent>
                      </Tooltip>
                      <DropdownMenuContent align="start" className="w-64">
                        {MARKDOWN_TEMPLATES.map((template) => (
                          <DropdownMenuItem
                            key={template.id}
                            className="flex flex-col items-start gap-0.5 py-2"
                            onSelect={() => handleApplyTemplate(template.id)}
                          >
                            <span className="text-xs font-semibold text-foreground">{template.label}</span>
                            <span className="line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                              {template.description}
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          className="text-muted-foreground hover:text-foreground"
                          disabled={props.disabled}
                          aria-label="Import Markdown file"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          <FileUp aria-hidden="true" className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Import .md or .txt files</TooltipContent>
                    </Tooltip>
                  </>
                }
                renderFileIcon={(doc) => (
                  <FileText
                    aria-hidden="true"
                    className={
                      doc.id === activeDoc.id
                        ? "size-3.5 shrink-0 text-primary"
                        : "size-3.5 shrink-0 text-muted-foreground"
                    }
                  />
                )}
                renderFileRow={(doc, defaultRow, context) => {
                  if (renamingId !== doc.id) return defaultRow;
                  return (
                    <div
                      className="flex h-7 items-center gap-1.5 pr-1.5"
                      style={{ paddingLeft: `${context.paddingLeft}px` }}
                    >
                      <FileText
                        aria-hidden="true"
                        className={
                          doc.id === activeDoc.id
                            ? "size-3.5 shrink-0 text-primary"
                            : "size-3.5 shrink-0 text-muted-foreground"
                        }
                      />
                      <Input
                        size="xs"
                        aria-label="Rename document"
                        autoFocus
                        value={renameDraft}
                        maxLength={140}
                        className="!h-6 !min-h-0 flex-1 rounded bg-card !px-1.5 py-0 text-xs"
                        onFocus={(event) => event.currentTarget.select()}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        onBlur={() => commitRename(doc.id, renameDraft)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            commitRename(doc.id, renameDraft);
                          } else if (event.key === "Escape") {
                            event.preventDefault();
                            setRenamingId(null);
                          }
                        }}
                      />
                    </div>
                  );
                }}
                renderFileActions={(doc) => (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={`Actions for ${doc.title}`}
                        className="!size-5 !min-h-0 !p-0 shrink-0 rounded text-muted-foreground opacity-100 transition-opacity hover:text-foreground md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 data-[state=open]:opacity-100"
                      >
                        <MoreHorizontal aria-hidden="true" className="size-3.5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="w-48"
                      onCloseAutoFocus={(event) => {
                        if (pendingRenameFocusRef.current) {
                          event.preventDefault();
                          pendingRenameFocusRef.current = false;
                        }
                      }}
                    >
                      <DropdownMenuItem
                        onSelect={() => {
                          pendingRenameFocusRef.current = true;
                          setRenamingId(doc.id);
                          setRenameDraft(doc.title);
                        }}
                      >
                        <Pencil aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => handleDuplicateDoc(doc)}>
                        <Copy aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Duplicate
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => handleCompareWith(doc.id)}>
                        <Columns2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Compare side by side
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive data-[highlighted]:text-destructive"
                        onSelect={() => handleDeleteDoc(doc)}
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              />
            </aside>
          )}

          {/* Active Editing Surface */}
          <main aria-label="Markdown workspace" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {viewMode === "rich" ? (
              <RichMarkdownCanvas
                docId={activeDoc.id}
                markdown={activeDoc.content}
                onChange={(next) => handleDocContentChange(activeDoc.id, next)}
                disabled={props.disabled}
                toolbarLeading={!sidebarOpen ? renderSidebarToggle() : undefined}
                showOutline
              />
            ) : viewMode === "split" ? (
              <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-border overflow-hidden lg:grid-cols-2 lg:divide-x lg:divide-y-0">
                <section aria-label="Markdown source" className="flex min-h-0 min-w-0 flex-col overflow-hidden">
                  <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/30 px-2.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {!sidebarOpen ? renderSidebarToggle() : null}
                      <span className="text-xs font-medium text-muted-foreground">Markdown</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch
                        id={`${instanceId}-split-sync`}
                        size="xs"
                        checked={splitSyncScroll}
                        onCheckedChange={setSplitSyncScroll}
                        disabled={props.disabled}
                      />
                      <Label
                        htmlFor={`${instanceId}-split-sync`}
                        className="cursor-pointer text-xs font-normal text-muted-foreground"
                      >
                        Sync scroll
                      </Label>
                    </div>
                  </div>
                  <div className="min-h-0 flex-1">
                    <CodeEditor
                      aria-label="Markdown source editor"
                      language="markdown"
                      value={activeDoc.content}
                      onChange={(next) => handleDocContentChange(activeDoc.id, next)}
                      disabled={props.disabled}
                      showLineNumbers
                      wrap="soft"
                      placeholder="Start writing Markdown, import a .md file, or pick a template..."
                      scrollRef={splitSourceScrollRef}
                      onScroll={handleSplitSourceScroll}
                    />
                  </div>
                </section>

                <section aria-label="Rendered preview" className="flex min-h-0 min-w-0 flex-col overflow-hidden">
                  <div className="flex h-10 shrink-0 items-center justify-between border-b border-border bg-muted/30 px-3">
                    <span className="text-xs font-medium text-muted-foreground">Preview</span>
                  </div>
                  <div
                    ref={splitPreviewScrollRef}
                    className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-card"
                    onScroll={(event) => handleSplitPreviewScroll(event.currentTarget)}
                  >
                    {splitPreviewHtml ? (
                      <article className={styles.previewDocument}>
                        <RichContent html={splitPreviewHtml} />
                      </article>
                    ) : (
                      <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 p-6 text-center">
                        <p className="text-sm font-medium text-foreground">Live preview appears here</p>
                        <p className="max-w-sm text-xs text-muted-foreground">
                          Write Markdown on the left, drop a .md file anywhere in the workspace, or open a starter
                          template from the sidebar.
                        </p>
                      </div>
                    )}
                  </div>
                </section>
              </div>
            ) : viewMode === "source" ? (
              <section aria-label="Markdown source" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/30 px-2.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {!sidebarOpen ? renderSidebarToggle() : null}
                    <span className="text-xs font-medium text-muted-foreground">Markdown</span>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="!h-7 !min-h-0 px-2 text-xs text-muted-foreground hover:text-foreground"
                    disabled={!activeDoc.content}
                    onClick={() => void handleCopyText(activeDoc.content, "Markdown")}
                  >
                    <Copy aria-hidden="true" className="size-3.5" />
                    <span>Copy</span>
                  </Button>
                </div>
                <div className="min-h-0 flex-1 overflow-hidden">
                  <CodeEditor
                    aria-label="Markdown source editor"
                    language="markdown"
                    value={activeDoc.content}
                    onChange={(next) => handleDocContentChange(activeDoc.id, next)}
                    disabled={props.disabled}
                    showLineNumbers
                    wrap="soft"
                    placeholder="Start writing Markdown, import a .md file, or pick a template..."
                  />
                </div>
              </section>
            ) : (
              <CompareView
                docs={docState.docs}
                leftDocId={compareLeftId}
                rightDocId={compareRightId}
                onSelectLeft={setCompareLeftId}
                onSelectRight={setCompareRightId}
                onChangeDoc={handleDocContentChange}
                onCreateSecondDoc={handleCreateSecondDocForCompare}
                toolbarLeading={!sidebarOpen ? renderSidebarToggle() : undefined}
                disabled={props.disabled}
              />
            )}
          </main>
        </div>

        {/* Drag-and-Drop Overlay */}
        {dragActive && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-40 grid place-items-center bg-accent/90 backdrop-blur-[1px]"
          >
            <div className="flex max-w-md flex-col items-center gap-3 rounded-xl border-2 border-dashed border-primary bg-card px-8 py-6 text-center shadow-lg">
              <span className="grid size-12 place-items-center rounded-full bg-primary text-primary-foreground">
                <ArrowDownToLine className="size-6" />
              </span>
              <div>
                <p className="text-sm font-semibold text-foreground">Drop Markdown files to import</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Supports .md, .markdown, and .txt files up to 512 KB. Files stay local in your browser.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}

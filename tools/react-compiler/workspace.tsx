"use client";

import {
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  CircleX,
  Copy,
  FileCode2,
  FileJson,
  FilePlus,
  Files,
  FileText,
  Folder,
  FolderArchive,
  FolderOpen,
  FolderPlus,
  Info,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Package,
  Palette,
  Plus,
  RotateCw,
  Smartphone,
  Sun,
  Tablet,
  Terminal,
  Trash2,
  TriangleAlert,
  WandSparkles,
  Wind,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { CodeEditor } from "@/components/content/CodeEditor";
import { downloadResultContent } from "@/components/ResultView";
import { SplitStack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Button,
  ButtonGroup,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Muted,
  Tabs,
  TabsList,
  TabsTrigger,
  ToolActionButton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import {
  browserPrefsStorage,
  DEFAULT_EDITOR_PREFS,
  EDITOR_FONT_SIZES,
  formatCodeSnippet,
  loadEditorPrefs,
  saveEditorPrefs,
  type EditorFontSize,
  type EditorPrefs,
} from "@/lib/code-execution/editorPrefs";
import { createProjectZip, toZipFileName } from "@/lib/code-execution/projectZip";
import { resolvePreviewOrigin } from "@/lib/code-execution/webPreview";
import publicConfig from "@/lib/config/public";
import { readTextFileForEditor } from "@/lib/tool-framework/textFileInput";
import {
  buildReactFileTree,
  CORE_REACT_PACKAGES,
  CURATED_REACT_PACKAGES,
  findEntryFile,
  languageForReactFile,
  MAX_REACT_FILE_BYTES,
  MAX_REACT_FILES,
  parsePackageJsonDependencies,
  parseReactProject,
  REACT_PACKAGE_JSON_FILE,
  REACT_STARTER,
  removePackageJsonDependency,
  resolvePackageSpecifier,
  stringifyReactProject,
  templateForNewFile,
  upsertPackageJsonDependency,
  validateReactFileName,
  validateReactFolderName,
  type ReactFileTreeNode,
  type ReactProject,
} from "./files";

const PREVIEW_ACK_TIMEOUT_MS = 800;
const AUTO_RUN_DEBOUNCE_MS = 400;
const DRAWER_EASE = [0.22, 1, 0.36, 1] as const;

type PreviewViewport = "full" | "tablet" | "mobile";
type SidebarPanel = "files" | "packages" | null;
type CreateDraft = { readonly kind: "file" | "folder"; readonly parentDir: string } | null;

const PREVIEW_VIEWPORTS = [
  { key: "full", label: "Full width", width: null, icon: Monitor },
  { key: "tablet", label: "Tablet (768px)", width: 768, icon: Tablet },
  { key: "mobile", label: "Mobile (375px)", width: 375, icon: Smartphone },
] as const satisfies readonly {
  key: PreviewViewport;
  label: string;
  width: number | null;
  icon: typeof Monitor;
}[];

type ConsoleLine = { readonly level: string; readonly text: string };

const CONSOLE_LEVEL_STYLES = {
  error: {
    icon: CircleX,
    iconClass: "text-destructive",
    rowClass: "bg-destructive-soft/50 text-destructive",
    label: "Error",
  },
  warn: {
    icon: TriangleAlert,
    iconClass: "text-warning",
    rowClass: "bg-warning-soft/50 text-warning",
    label: "Warning",
  },
  info: {
    icon: Info,
    iconClass: "text-primary",
    rowClass: "bg-accent/35 text-foreground",
    label: "Info",
  },
  debug: {
    icon: Bug,
    iconClass: "text-muted-foreground",
    rowClass: "text-muted-foreground",
    label: "Debug",
  },
  log: {
    icon: ChevronRight,
    iconClass: "text-muted-foreground/75",
    rowClass: "text-foreground",
    label: "Log",
  },
} as const;

function consoleLevelStyle(level: string) {
  if (level === "error" || level === "warn" || level === "info" || level === "debug") {
    return CONSOLE_LEVEL_STYLES[level];
  }
  return CONSOLE_LEVEL_STYLES.log;
}

function fileIconFor(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".css")) return { Icon: Palette, className: "text-sky-600" };
  if (lower.endsWith(".json")) return { Icon: FileJson, className: "text-amber-600" };
  if (lower.endsWith(".tsx") || lower.endsWith(".jsx")) return { Icon: FileCode2, className: "text-primary" };
  if (lower.endsWith(".ts") || lower.endsWith(".js")) return { Icon: FileCode2, className: "text-muted-foreground" };
  return { Icon: FileText, className: "text-muted-foreground" };
}

export default function ReactCompilerWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Tool.runtime");
  const prefersReducedMotion = useReducedMotion();
  const drawerTransition = prefersReducedMotion ? { duration: 0 } : { duration: 0.22, ease: DRAWER_EASE };
  const microTransition = prefersReducedMotion ? { duration: 0 } : { duration: 0.15, ease: DRAWER_EASE };
  const { error, input, onInputChange, onSeedBaseline, primaryAction, onToolbarActionsChange, result } = props;
  const starter = props.spec.content.examples?.[0]?.text || stringifyReactProject(REACT_STARTER);
  const project = parseReactProject(input.text);
  const entryFile = findEntryFile(project.files);
  const fileTree = buildReactFileTree(project.files, project.folders);

  const [activeFileName, setActiveFileName] = useState<string>(project.files[0]?.name ?? "App.tsx");
  const [openTabs, setOpenTabs] = useState<readonly string[]>(() => [project.files[0]?.name ?? "App.tsx"]);
  const [sidebar, setSidebar] = useState<SidebarPanel>("files");
  const [collapsedFolders, setCollapsedFolders] = useState<Readonly<Record<string, boolean>>>({});
  const [createDraft, setCreateDraft] = useState<CreateDraft>(null);
  const [createValue, setCreateValue] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [newPkgInput, setNewPkgInput] = useState("");
  const [newPkgError, setNewPkgError] = useState<string | null>(null);
  const [copiedPkg, setCopiedPkg] = useState<string | null>(null);
  const [lines, setLines] = useState<readonly ConsoleLine[]>([]);
  const [parentOrigin, setParentOrigin] = useState("");
  const [frameNonce, setFrameNonce] = useState(0);
  const [autoRun, setAutoRun] = useState(true);
  const [viewport, setViewport] = useState<PreviewViewport>("full");
  const [fullscreen, setFullscreen] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [editorPrefs, setEditorPrefs] = useState<EditorPrefs>(DEFAULT_EDITOR_PREFS);
  const [renderedPage, setRenderedPage] = useState<string | null>(null);

  const frame = useRef<HTMLIFrameElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const createInputRef = useRef<HTMLInputElement>(null);
  const seeded = useRef(false);
  const previewReady = useRef(false);
  const runIdRef = useRef(0);
  const ackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRunTextRef = useRef<string | null>(null);
  const latest = useRef(input);
  latest.current = input;
  const actionRef = useRef(primaryAction);
  actionRef.current = primaryAction;

  const page = result?.render === "html" ? result.html : null;
  const activePage = page ?? renderedPage;
  const latestPage = useRef<string | null>(activePage);
  latestPage.current = activePage;

  const existingFileNames = new Set(project.files.map((file) => file.name));
  const currentFile =
    project.files.find((file) => file.name === activeFileName) ?? project.files[0] ?? REACT_STARTER.files[0];
  const visibleTabs = openTabs.filter((name) => existingFileNames.has(name));
  const effectiveTabs = visibleTabs.includes(currentFile.name) ? visibleTabs : [...visibleTabs, currentFile.name];
  const currentLanguage = languageForReactFile(currentFile.name);
  const canAddFile = project.files.length < MAX_REACT_FILES;
  const runnable = Boolean(primaryAction) && !primaryAction?.disabled;
  const configuredPreviewOrigin = publicConfig.htmlPreviewOrigin.trim();
  const previewOrigin = parentOrigin ? resolvePreviewOrigin(configuredPreviewOrigin, parentOrigin) : null;

  useEffect(() => {
    setParentOrigin(window.location.origin);
    setEditorPrefs(loadEditorPrefs(browserPrefsStorage()));
  }, []);

  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    if (!latest.current.text) {
      const next = { ...latest.current, text: starter };
      onInputChange(next);
      onSeedBaseline?.(next);
    }
  }, [onInputChange, onSeedBaseline, starter]);

  useEffect(() => {
    if (createDraft) {
      createInputRef.current?.focus();
    }
  }, [createDraft]);

  const updateProject = (next: ReactProject) => {
    onInputChange({ ...latest.current, text: stringifyReactProject(next) });
  };

  const openFile = (name: string) => {
    setActiveFileName(name);
    setOpenTabs((current) => (current.includes(name) ? current : [...current, name]));
  };

  const closeTab = (name: string) => {
    const remaining = effectiveTabs.filter((tab) => tab !== name);
    if (remaining.length === 0) return;
    setOpenTabs(remaining);
    if (currentFile.name === name) {
      setActiveFileName(remaining[remaining.length - 1]);
    }
  };

  const toggleSidebar = (panel: Exclude<SidebarPanel, null>) => {
    setSidebar((current) => (current === panel ? null : panel));
  };

  const startCreate = (kind: "file" | "folder", parentDir = "") => {
    setSidebar("files");
    if (parentDir) {
      setCollapsedFolders((current) => ({ ...current, [parentDir]: false }));
    }
    setCreateError(null);
    setCreateValue("");
    setCreateDraft({ kind, parentDir });
  };

  const cancelCreate = () => {
    setCreateDraft(null);
    setCreateValue("");
    setCreateError(null);
  };

  const commitCreate = () => {
    if (!createDraft) return;
    const raw = createValue.trim().replace(/^\/+/, "");
    const combined = createDraft.parentDir && raw ? `${createDraft.parentDir}/${raw}` : raw;

    if (createDraft.kind === "folder") {
      const validation = validateReactFolderName(
        combined,
        project.folders ?? [],
        project.files.map((file) => file.name),
      );
      if (!validation.ok) {
        setCreateError(validation.error);
        return;
      }
      const nextFolders = [...(project.folders ?? []), validation.path];
      updateProject({ ...project, folders: nextFolders });
      setCollapsedFolders((current) => ({ ...current, [validation.path]: false }));
      cancelCreate();
      return;
    }

    if (!canAddFile) {
      setCreateError(`Up to ${MAX_REACT_FILES} files per project.`);
      return;
    }
    const validation = validateReactFileName(
      combined,
      project.files.map((file) => file.name),
    );
    if (!validation.ok) {
      setCreateError(validation.error);
      return;
    }
    const nextFile = { name: validation.name, content: templateForNewFile(validation.name) };
    updateProject({
      ...project,
      files: [...project.files, nextFile],
    });
    openFile(nextFile.name);
    cancelCreate();
  };

  const deleteFile = (name: string) => {
    if (entryFile && name === entryFile.name) return;
    const remaining = project.files.filter((file) => file.name !== name);
    if (remaining.length === 0) return;
    updateProject({ ...project, files: remaining });
    setOpenTabs((current) => current.filter((tab) => tab !== name));
    if (currentFile.name === name) {
      setActiveFileName(remaining[0].name);
    }
  };

  const deleteFolder = (folderPath: string) => {
    const prefix = `${folderPath.toLowerCase()}/`;
    if (entryFile && entryFile.name.toLowerCase().startsWith(prefix)) {
      toast.error(`Cannot delete ${folderPath} because it contains ${entryFile.name}.`);
      return;
    }
    const remainingFiles = project.files.filter((file) => !file.name.toLowerCase().startsWith(prefix));
    const remainingFolders = (project.folders ?? []).filter((folder) => {
      const lower = folder.toLowerCase();
      return lower !== folderPath.toLowerCase() && !lower.startsWith(prefix);
    });
    updateProject({
      ...project,
      files: remainingFiles,
      folders: remainingFolders,
    });
    setOpenTabs((current) => current.filter((tab) => !tab.toLowerCase().startsWith(prefix)));
    if (currentFile.name.toLowerCase().startsWith(prefix) && remainingFiles.length > 0) {
      setActiveFileName(remainingFiles[0].name);
    }
  };

  const clearAckTimer = () => {
    if (ackTimerRef.current) {
      clearTimeout(ackTimerRef.current);
      ackTimerRef.current = null;
    }
  };

  const sendRender = (origin: string, html: string) => {
    if (!previewReady.current || !frame.current?.contentWindow) return;
    const runId = ++runIdRef.current;
    frame.current.contentWindow.postMessage({ canopyPreview: "render", html, runId }, origin);
    clearAckTimer();
    ackTimerRef.current = setTimeout(() => {
      ackTimerRef.current = null;
      previewReady.current = false;
      setFrameNonce((current) => current + 1);
    }, PREVIEW_ACK_TIMEOUT_MS);
  };

  const lastFallbackPage = useRef<string | null>(null);

  useEffect(() => {
    if (!input.text.trim()) {
      setRenderedPage(null);
      setLines([]);
      lastFallbackPage.current = null;
      previewReady.current = false;
      clearAckTimer();
    }
  }, [input.text]);

  useEffect(() => {
    if (!page) return;
    setRenderedPage(page);
    if (previewOrigin) {
      setLines([]);
      if (previewReady.current) sendRender(previewOrigin, page);
      return;
    }
    if (lastFallbackPage.current !== page) {
      lastFallbackPage.current = page;
      setLines([]);
    }
  }, [page, previewOrigin, result]);

  useEffect(() => {
    previewReady.current = false;
    return clearAckTimer;
  }, [frameNonce, previewOrigin]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (previewOrigin && event.origin !== previewOrigin) return;
      const data = event.data as {
        canopyConsole?: boolean;
        canopyConsoleClear?: boolean;
        canopyPreview?: unknown;
        runId?: unknown;
        level?: unknown;
        text?: unknown;
      } | null;
      if (!data) return;

      if (previewOrigin && data.canopyPreview === "ready") {
        previewReady.current = true;
        if (latestPage.current) sendRender(previewOrigin, latestPage.current);
        return;
      }

      if (previewOrigin && data.canopyPreview === "rendered") {
        if (data.runId === runIdRef.current) clearAckTimer();
        return;
      }

      if (data.canopyConsoleClear === true) {
        setLines([]);
        return;
      }

      if (!data.canopyConsole) return;
      setLines((current) => [...current, { level: String(data.level), text: String(data.text) }]);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [previewOrigin]);

  const run = () => {
    const action = actionRef.current;
    if (action && !action.disabled && !action.running) {
      lastRunTextRef.current = latest.current.text;
      action.onRun();
    }
  };

  useEffect(() => {
    if (!autoRun || !runnable || !input.text) return;
    if (lastRunTextRef.current === input.text && latestPage.current) return;
    const delay = latestPage.current ? AUTO_RUN_DEBOUNCE_MS : 0;
    const timer = setTimeout(() => {
      run();
    }, delay);
    return () => clearTimeout(timer);
  }, [autoRun, input.text, runnable]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  const copyImportSnippet = async (pkgName: string, snippet: string) => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedPkg(pkgName);
      window.setTimeout(() => {
        setCopiedPkg((current) => (current === pkgName ? null : current));
      }, 1500);
    } catch {
      toast.error("Could not copy import snippet.");
    }
  };

  const declaredDeps = parsePackageJsonDependencies(project.files);
  const corePackageNames = new Set<string>(CORE_REACT_PACKAGES.map((pkg) => pkg.name));
  const extraInstalledDeps = Object.entries(declaredDeps).filter(([name]) => !corePackageNames.has(name));
  const installedNames = new Set<string>([...corePackageNames, ...Object.keys(declaredDeps)]);
  const availableCurated = CURATED_REACT_PACKAGES.filter((pkg) => {
    const depKey = pkg.name === "motion/react" ? "motion" : pkg.name;
    return !installedNames.has(pkg.name) && !installedNames.has(depKey);
  });

  const addPackageToProject = (rawName: string, explicitVersion?: string) => {
    const trimmed = rawName.trim();
    if (!trimmed) {
      setNewPkgError("Enter a package name (e.g. dayjs or zustand).");
      return;
    }
    // Split optional trailing `@version` (preserving scoped `@scope/name`).
    const atIndex = trimmed.startsWith("@") ? trimmed.indexOf("@", trimmed.indexOf("/") + 1) : trimmed.indexOf("@");
    const pkgName = atIndex > 0 ? trimmed.slice(0, atIndex) : trimmed;
    const version = explicitVersion ?? (atIndex > 0 ? trimmed.slice(atIndex + 1) : "latest");
    const resolved = resolvePackageSpecifier(pkgName);
    if (resolved.kind === "invalid") {
      setNewPkgError(resolved.reason);
      return;
    }
    const curated = CURATED_REACT_PACKAGES.find(
      (pkg) => pkg.name === pkgName || (pkg.name === "motion/react" && pkgName === "motion"),
    );
    const finalVersion = version === "latest" && curated ? curated.version : version || "latest";
    updateProject(upsertPackageJsonDependency(project, pkgName, finalVersion));
    setNewPkgInput("");
    setNewPkgError(null);
    toast.success(`Added ${pkgName} to package.json`);
  };

  const removePackageFromProject = (pkgName: string) => {
    if (corePackageNames.has(pkgName)) return;
    updateProject(removePackageJsonDependency(project, pkgName));
  };

  const reloadPreview = () => {
    if (!activePage) return;
    setLines([]);
    if (previewOrigin && previewReady.current) {
      sendRender(previewOrigin, activePage);
      return;
    }
    setFrameNonce((current) => current + 1);
  };

  useEffect(() => {
    onToolbarActionsChange?.({
      primaryActionInWorkspace: true,
      before: (
        <TooltipProvider>
          <div className="flex items-center gap-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex">
                  <Button
                    aria-pressed={autoRun}
                    className={autoRun ? "border-primary/40 bg-accent text-accent-foreground" : undefined}
                    onClick={() => setAutoRun((current) => !current)}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    <Zap aria-hidden="true" className={autoRun ? "text-primary" : "text-muted-foreground"} />
                    Auto-run
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {autoRun
                  ? "Live preview is on (updates 400ms after edits)"
                  : "Automatically update preview as you edit"}
              </TooltipContent>
            </Tooltip>

            <Button disabled={!runnable} onClick={run} size="xs" type="button">
              {props.spec.trigger.mode === "manual" ? props.spec.trigger.actionLabel : "Run"}
            </Button>
          </div>
        </TooltipProvider>
      ),
    });
    return () => onToolbarActionsChange?.(null);
  }, [autoRun, onToolbarActionsChange, props.spec.trigger, runnable]);

  const activeViewport = PREVIEW_VIEWPORTS.find((entry) => entry.key === viewport) ?? PREVIEW_VIEWPORTS[0];
  const canFormat = currentFile.content.trim().length > 0;

  const setEditorFontSize = (fontSize: EditorFontSize) => {
    const next: EditorPrefs = { ...editorPrefs, fontSize };
    setEditorPrefs(next);
    saveEditorPrefs(browserPrefsStorage(), next);
  };

  const toggleEditorTheme = () => {
    const next: EditorPrefs = {
      ...editorPrefs,
      theme: editorPrefs.theme === "dark" ? "light" : "dark",
    };
    setEditorPrefs(next);
    saveEditorPrefs(browserPrefsStorage(), next);
  };

  const formatCurrentFile = () => {
    const source = currentFile.content;
    if (source.trim().length === 0) return;
    const formatLang = currentLanguage === "tsx" || currentLanguage === "jsx" ? "javascript" : currentLanguage;
    const formatted = formatCodeSnippet(source, formatLang);
    if (formatted === null) {
      toast.error("Could not format file — check for syntax errors.");
      return;
    }
    if (formatted !== source) {
      updateProject({
        ...project,
        files: project.files.map((file) => (file.name === currentFile.name ? { ...file, content: formatted } : file)),
      });
      toast.success(`Formatted ${currentFile.name}`);
    }
  };

  const downloadProjectZip = () => {
    try {
      const archive = createProjectZip(project.files.map((file) => ({ name: file.name, content: file.content })));
      const url = URL.createObjectURL(new Blob([new Uint8Array(archive)], { type: "application/zip" }));
      try {
        const link = document.createElement("a");
        link.download = toZipFileName("react-compiler");
        link.href = url;
        document.body.append(link);
        link.click();
        link.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
      }
    } catch (zipError) {
      toast.error(zipError instanceof Error ? zipError.message : "Could not create project ZIP.");
    }
  };

  const upload = async (picked: File) => {
    if (picked.size > MAX_REACT_FILE_BYTES) {
      toast.error(t("workspace.uploadTooLarge", { name: picked.name, max: MAX_REACT_FILE_BYTES / 1024 }));
      return;
    }
    try {
      const loaded = await readTextFileForEditor(picked, {
        maxEditableBytes: MAX_REACT_FILE_BYTES,
        maxLength: MAX_REACT_FILE_BYTES,
      });
      const current = parseReactProject(latest.current.text);
      updateProject({
        ...current,
        files: current.files.map((file) => (file.name === currentFile.name ? { ...file, content: loaded.text } : file)),
      });
    } catch {
      toast.error(t("workspace.uploadFailed", { name: picked.name }));
    }
  };

  const renderTreeNodes = (nodes: readonly ReactFileTreeNode[], depth = 0) =>
    nodes.map((node) => {
      const padLeft = 8 + depth * 12;
      if (node.kind === "folder") {
        const isCollapsed = Boolean(collapsedFolders[node.path]);
        const FolderIcon = isCollapsed ? Folder : FolderOpen;
        const containsEntry = entryFile
          ? entryFile.name.toLowerCase().startsWith(`${node.path.toLowerCase()}/`)
          : false;
        return (
          <div key={`folder:${node.path}`}>
            <div
              className="group flex h-7 items-center gap-1 pr-1.5 text-xs text-foreground hover:bg-muted/60"
              style={{ paddingLeft: `${padLeft}px` }}
            >
              <button
                aria-expanded={!isCollapsed}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                onClick={() => setCollapsedFolders((current) => ({ ...current, [node.path]: !current[node.path] }))}
                type="button"
              >
                <ChevronRight
                  aria-hidden="true"
                  className={
                    isCollapsed
                      ? "size-3 shrink-0 text-muted-foreground transition-transform duration-150"
                      : "size-3 shrink-0 rotate-90 text-muted-foreground transition-transform duration-150"
                  }
                />
                <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary/80" />
                <span className="truncate font-medium">{node.name}</span>
              </button>
              <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={`New file in ${node.path}`}
                      className="size-5 text-muted-foreground hover:text-foreground"
                      disabled={!canAddFile}
                      onClick={() => startCreate("file", node.path)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <FilePlus aria-hidden="true" className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{`New file in ${node.path}`}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={`New folder in ${node.path}`}
                      className="size-5 text-muted-foreground hover:text-foreground"
                      onClick={() => startCreate("folder", node.path)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <FolderPlus aria-hidden="true" className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{`New folder in ${node.path}`}</TooltipContent>
                </Tooltip>
                {!containsEntry ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={`Delete folder ${node.path}`}
                        className="size-5 text-muted-foreground hover:text-destructive"
                        onClick={() => deleteFolder(node.path)}
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <Trash2 aria-hidden="true" className="size-3" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{`Delete ${node.path}`}</TooltipContent>
                  </Tooltip>
                ) : null}
              </div>
            </div>
            <AnimatePresence initial={false}>
              {!isCollapsed ? (
                <motion.div
                  animate={{ height: "auto", opacity: 1 }}
                  className="overflow-hidden"
                  exit={{ height: 0, opacity: 0 }}
                  initial={{ height: 0, opacity: 0 }}
                  transition={microTransition}
                >
                  {renderTreeNodes(node.children, depth + 1)}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        );
      }

      const active = node.path === currentFile.name;
      const isEntry = entryFile?.name === node.path;
      const { Icon, className: iconClass } = fileIconFor(node.name);

      return (
        <div
          className={
            active
              ? "group flex h-7 items-center gap-1 bg-accent pr-1.5 text-xs font-medium text-accent-foreground"
              : "group flex h-7 items-center gap-1 pr-1.5 text-xs text-foreground hover:bg-muted/60"
          }
          key={`file:${node.path}`}
          style={{ paddingLeft: `${padLeft + 14}px` }}
        >
          <button
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            onClick={() => openFile(node.path)}
            type="button"
          >
            <Icon aria-hidden="true" className={`size-3.5 shrink-0 ${iconClass}`} />
            <span className="truncate font-mono text-[11.5px]">{node.name}</span>
          </button>
          {!isEntry ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={`Delete ${node.path}`}
                  className="size-5 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 focus-within:opacity-100"
                  onClick={() => deleteFile(node.path)}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <Trash2 aria-hidden="true" className="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{`Delete ${node.path}`}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
      );
    });

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onKeyDownCapture={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        event.stopPropagation();
        run();
      }}
    >
      <input
        accept=".tsx,.jsx,.ts,.js,.css,.json,text/plain"
        className="sr-only"
        onChange={(event) => {
          const picked = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (picked) void upload(picked);
        }}
        ref={fileInput}
        tabIndex={-1}
        type="file"
      />
      <SplitStack className="min-h-0 flex-1" defaultSize={54} minSize={30} presentation>
        <div className="flex h-full min-h-0 min-w-0">
          {/* 36px Activity Rail */}
          <TooltipProvider>
            <aside
              aria-label="Workspace sidebar"
              className="flex w-9 shrink-0 flex-col items-center gap-1 border-r border-border bg-muted/25 py-2"
            >
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    aria-label={sidebar === "files" ? "Hide file explorer" : "Show file explorer"}
                    aria-pressed={sidebar === "files"}
                    className={
                      sidebar === "files"
                        ? "relative flex size-7 items-center justify-center rounded-md bg-accent text-primary"
                        : "relative flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    }
                    onClick={() => toggleSidebar("files")}
                    type="button"
                  >
                    {sidebar === "files" ? (
                      <motion.span
                        aria-hidden="true"
                        className="absolute -left-1 top-1 bottom-1 w-0.5 rounded-r bg-primary"
                        layoutId="react-compiler-rail-indicator"
                        transition={microTransition}
                      />
                    ) : null}
                    <Files aria-hidden="true" className="size-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">
                  {sidebar === "files" ? "Hide file explorer" : "File explorer"}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    aria-label={sidebar === "packages" ? "Hide packages" : "Show packages"}
                    aria-pressed={sidebar === "packages"}
                    className={
                      sidebar === "packages"
                        ? "relative flex size-7 items-center justify-center rounded-md bg-accent text-primary"
                        : "relative flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    }
                    onClick={() => toggleSidebar("packages")}
                    type="button"
                  >
                    {sidebar === "packages" ? (
                      <motion.span
                        aria-hidden="true"
                        className="absolute -left-1 top-1 bottom-1 w-0.5 rounded-r bg-primary"
                        layoutId="react-compiler-rail-indicator"
                        transition={microTransition}
                      />
                    ) : null}
                    <Package aria-hidden="true" className="size-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">{sidebar === "packages" ? "Hide packages" : "Packages"}</TooltipContent>
              </Tooltip>
            </aside>
          </TooltipProvider>

          {/* Animated Collapsible Drawer */}
          <AnimatePresence initial={false}>
            {sidebar !== null ? (
              <motion.aside
                animate={{ width: sidebar === "packages" ? 216 : 180, opacity: 1 }}
                aria-label={sidebar === "packages" ? "Packages" : "File explorer"}
                className="flex shrink-0 flex-col overflow-hidden border-r border-border bg-card min-h-0"
                exit={{ width: 0, opacity: 0 }}
                initial={{ width: 0, opacity: 0 }}
                transition={drawerTransition}
              >
                <AnimatePresence initial={false} mode="wait">
                  {sidebar === "files" ? (
                    <motion.div
                      animate={{ opacity: 1, y: 0 }}
                      className="flex h-full w-[180px] min-h-0 flex-col"
                      exit={{ opacity: 0, y: -4 }}
                      initial={{ opacity: 0, y: 4 }}
                      key="files-panel"
                      transition={microTransition}
                    >
                      <TooltipProvider>
                        <div className="flex h-[50px] shrink-0 items-center justify-between border-b border-border px-2.5">
                          <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                            Files
                          </span>
                          <div className="flex items-center gap-0.5">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  aria-label="New file"
                                  className="text-muted-foreground hover:text-foreground"
                                  disabled={!canAddFile}
                                  onClick={() => startCreate("file")}
                                  size="icon-xs"
                                  type="button"
                                  variant="ghost"
                                >
                                  <FilePlus aria-hidden="true" className="size-3.5" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>
                                {canAddFile ? "New file" : `Up to ${MAX_REACT_FILES} files`}
                              </TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  aria-label="New folder"
                                  className="text-muted-foreground hover:text-foreground"
                                  onClick={() => startCreate("folder")}
                                  size="icon-xs"
                                  type="button"
                                  variant="ghost"
                                >
                                  <FolderPlus aria-hidden="true" className="size-3.5" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>New folder</TooltipContent>
                            </Tooltip>
                          </div>
                        </div>

                        <AnimatePresence initial={false}>
                          {createDraft ? (
                            <motion.div
                              animate={{ height: "auto", opacity: 1 }}
                              className="overflow-hidden border-b border-border bg-muted/30"
                              exit={{ height: 0, opacity: 0 }}
                              initial={{ height: 0, opacity: 0 }}
                              transition={microTransition}
                            >
                              <div className="space-y-1.5 p-2">
                                <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                                  <span className="truncate">
                                    {createDraft.kind === "folder" ? "New folder" : "New file"}
                                    {createDraft.parentDir ? ` in ${createDraft.parentDir}/` : ""}
                                  </span>
                                  <button
                                    aria-label="Cancel creation"
                                    className="text-muted-foreground hover:text-foreground"
                                    onClick={cancelCreate}
                                    type="button"
                                  >
                                    <X aria-hidden="true" className="size-3" />
                                  </button>
                                </div>
                                <div className="flex items-center gap-1">
                                  <Input
                                    aria-invalid={createError ? true : undefined}
                                    aria-label={createDraft.kind === "folder" ? "New folder name" : "New file name"}
                                    className="min-w-0 flex-1"
                                    code
                                    onChange={(event) => {
                                      setCreateValue(event.currentTarget.value);
                                      if (createError) setCreateError(null);
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key === "Enter") {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        commitCreate();
                                      } else if (event.key === "Escape") {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        cancelCreate();
                                      }
                                    }}
                                    placeholder={createDraft.kind === "folder" ? "components" : "Badge.tsx"}
                                    ref={createInputRef}
                                    size="xs"
                                    spellCheck={false}
                                    type="text"
                                    value={createValue}
                                  />
                                  <Button
                                    aria-label="Confirm creation"
                                    onClick={commitCreate}
                                    size="icon-xs"
                                    type="button"
                                    variant="ghost"
                                  >
                                    <Check aria-hidden="true" className="size-3.5 text-primary" />
                                  </Button>
                                </div>
                                {createError ? <p className="text-[11px] text-destructive">{createError}</p> : null}
                              </div>
                            </motion.div>
                          ) : null}
                        </AnimatePresence>

                        <div className="min-h-0 flex-1 overflow-y-auto py-1">{renderTreeNodes(fileTree)}</div>
                      </TooltipProvider>
                    </motion.div>
                  ) : (
                    <motion.div
                      animate={{ opacity: 1, y: 0 }}
                      className="flex h-full w-[216px] min-h-0 flex-col"
                      exit={{ opacity: 0, y: -4 }}
                      initial={{ opacity: 0, y: 4 }}
                      key="packages-panel"
                      transition={microTransition}
                    >
                      <TooltipProvider>
                        <div className="flex h-[50px] shrink-0 items-center justify-between border-b border-border px-2.5">
                          <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                            Packages
                          </span>
                          {project.files.some((file) => file.name.toLowerCase() === REACT_PACKAGE_JSON_FILE) ? (
                            <button
                              className="rounded px-1.5 py-0.5 font-mono text-[10px] text-primary hover:bg-accent"
                              onClick={() => openFile(REACT_PACKAGE_JSON_FILE)}
                              type="button"
                            >
                              package.json
                            </button>
                          ) : null}
                        </div>

                        <div className="border-b border-border bg-muted/20 p-2 space-y-1">
                          <div className="flex items-center gap-1">
                            <Input
                              aria-invalid={newPkgError ? true : undefined}
                              aria-label="Add npm package"
                              className="min-w-0 flex-1"
                              code
                              onChange={(event) => {
                                setNewPkgInput(event.currentTarget.value);
                                if (newPkgError) setNewPkgError(null);
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  addPackageToProject(newPkgInput);
                                }
                              }}
                              placeholder="Add package (e.g. dayjs)"
                              size="xs"
                              spellCheck={false}
                              type="text"
                              value={newPkgInput}
                            />
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  aria-label="Add package to package.json"
                                  disabled={!newPkgInput.trim()}
                                  onClick={() => addPackageToProject(newPkgInput)}
                                  size="icon-xs"
                                  type="button"
                                  variant="ghost"
                                >
                                  <Plus aria-hidden="true" className="size-3.5" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Add to package.json</TooltipContent>
                            </Tooltip>
                          </div>
                          {newPkgError ? <p className="text-[10.5px] text-destructive">{newPkgError}</p> : null}
                        </div>

                        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2">
                          <div className="space-y-1">
                            <div className="px-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                              Installed
                            </div>
                            {CORE_REACT_PACKAGES.map((pkg) => {
                              const copied = copiedPkg === pkg.name;
                              return (
                                <div
                                  className="flex items-center justify-between gap-1.5 rounded-lg border border-border/70 bg-background px-2 py-1.5"
                                  key={pkg.name}
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1">
                                      {pkg.name === "tailwindcss" ? (
                                        <Wind aria-hidden="true" className="size-3 shrink-0 text-primary" />
                                      ) : null}
                                      <span className="truncate font-mono text-[11px] font-medium text-foreground">
                                        {pkg.name}
                                      </span>
                                      <span className="shrink-0 font-mono text-[9.5px] text-muted-foreground">
                                        v{pkg.version}
                                      </span>
                                    </div>
                                    <div className="truncate text-[10.5px] text-muted-foreground">
                                      {pkg.description}
                                    </div>
                                  </div>
                                  {pkg.sampleImport ? (
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button
                                          aria-label={`Copy import for ${pkg.name}`}
                                          className="size-6 shrink-0"
                                          onClick={() => void copyImportSnippet(pkg.name, pkg.sampleImport)}
                                          size="icon-xs"
                                          type="button"
                                          variant="ghost"
                                        >
                                          {copied ? (
                                            <Check aria-hidden="true" className="size-3 text-primary" />
                                          ) : (
                                            <Copy aria-hidden="true" className="size-3 text-muted-foreground" />
                                          )}
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>Copy import</TooltipContent>
                                    </Tooltip>
                                  ) : (
                                    <span className="shrink-0 rounded bg-accent px-1.5 py-0.5 text-[9.5px] font-medium text-primary">
                                      Core
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                            {extraInstalledDeps.map(([depName, depVersion]) => {
                              const curated = CURATED_REACT_PACKAGES.find(
                                (pkg) => pkg.name === depName || (pkg.name === "motion/react" && depName === "motion"),
                              );
                              const snippet =
                                curated?.sampleImport ??
                                `import ${depName.replace(/[^a-zA-Z0-9]/g, "")} from "${depName}";`;
                              const copied = copiedPkg === depName;
                              return (
                                <div
                                  className="flex items-center justify-between gap-1 rounded-lg border border-border/70 bg-background px-2 py-1.5"
                                  key={depName}
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1">
                                      <span className="truncate font-mono text-[11px] font-medium text-foreground">
                                        {depName}
                                      </span>
                                      <span className="shrink-0 font-mono text-[9.5px] text-muted-foreground">
                                        {depVersion}
                                      </span>
                                    </div>
                                    {curated ? (
                                      <div className="truncate text-[10.5px] text-muted-foreground">
                                        {curated.description}
                                      </div>
                                    ) : null}
                                  </div>
                                  <div className="flex shrink-0 items-center">
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button
                                          aria-label={`Copy import for ${depName}`}
                                          className="size-5"
                                          onClick={() => void copyImportSnippet(depName, snippet)}
                                          size="icon-xs"
                                          type="button"
                                          variant="ghost"
                                        >
                                          {copied ? (
                                            <Check aria-hidden="true" className="size-3 text-primary" />
                                          ) : (
                                            <Copy aria-hidden="true" className="size-3 text-muted-foreground" />
                                          )}
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>Copy import</TooltipContent>
                                    </Tooltip>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button
                                          aria-label={`Remove ${depName}`}
                                          className="size-5 text-muted-foreground hover:text-destructive"
                                          onClick={() => removePackageFromProject(depName)}
                                          size="icon-xs"
                                          type="button"
                                          variant="ghost"
                                        >
                                          <X aria-hidden="true" className="size-3" />
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>{`Remove ${depName}`}</TooltipContent>
                                    </Tooltip>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {availableCurated.length > 0 ? (
                            <div className="space-y-1">
                              <div className="px-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                                Popular
                              </div>
                              {availableCurated.map((pkg) => {
                                const depKey = pkg.name === "motion/react" ? "motion" : pkg.name;
                                const copied = copiedPkg === pkg.name;
                                return (
                                  <div
                                    className="flex items-center justify-between gap-1 rounded-lg border border-border/60 bg-background px-2 py-1.5"
                                    key={pkg.name}
                                  >
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1">
                                        <span className="truncate font-mono text-[11px] font-medium text-foreground">
                                          {pkg.name}
                                        </span>
                                        <span className="shrink-0 font-mono text-[9.5px] text-muted-foreground">
                                          v{pkg.version}
                                        </span>
                                      </div>
                                      <div className="truncate text-[10.5px] text-muted-foreground">
                                        {pkg.description}
                                      </div>
                                    </div>
                                    <div className="flex shrink-0 items-center">
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                            aria-label={`Add ${pkg.name} to package.json`}
                                            className="size-5 text-muted-foreground hover:text-primary"
                                            onClick={() => addPackageToProject(depKey, pkg.version)}
                                            size="icon-xs"
                                            type="button"
                                            variant="ghost"
                                          >
                                            <Plus aria-hidden="true" className="size-3" />
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>Add to package.json</TooltipContent>
                                      </Tooltip>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                            aria-label={`Copy import for ${pkg.name}`}
                                            className="size-5"
                                            onClick={() => void copyImportSnippet(pkg.name, pkg.sampleImport)}
                                            size="icon-xs"
                                            type="button"
                                            variant="ghost"
                                          >
                                            {copied ? (
                                              <Check aria-hidden="true" className="size-3 text-primary" />
                                            ) : (
                                              <Copy aria-hidden="true" className="size-3 text-muted-foreground" />
                                            )}
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>Copy import</TooltipContent>
                                      </Tooltip>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                      </TooltipProvider>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.aside>
            ) : null}
          </AnimatePresence>

          {/* Code Editor Surface */}
          <WorkspaceSurface
            actions={
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <ToolActionButton action="upload" iconOnly onClick={() => fileInput.current?.click()} type="button">
                      {t("workspace.upload", { file: currentFile.name })}
                    </ToolActionButton>
                  </TooltipTrigger>
                  <TooltipContent>{t("workspace.upload", { file: currentFile.name })}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <ToolActionButton
                      action="download"
                      disabled={!currentFile.content}
                      iconOnly
                      onClick={() => downloadResultContent(currentFile.content, "text/plain", currentFile.name)}
                      type="button"
                    >
                      {t("workspace.downloadFile", { file: currentFile.name })}
                    </ToolActionButton>
                  </TooltipTrigger>
                  <TooltipContent>{t("workspace.downloadFile", { file: currentFile.name })}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Download project (.zip)"
                      className="text-muted-foreground"
                      onClick={downloadProjectZip}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <FolderArchive aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Download project (.zip)</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            }
            className="h-full min-w-0 flex-1"
            purpose="editor"
            title={
              <div className="flex min-w-0 items-center overflow-x-auto">
                <Tabs onValueChange={(value) => setActiveFileName(value)} value={currentFile.name}>
                  <TabsList className="h-[50px] gap-0 border-b-0 normal-case tracking-normal">
                    {effectiveTabs.map((tabName) => {
                      const canCloseTab = effectiveTabs.length > 1;
                      const shortName = tabName.split("/").pop() ?? tabName;
                      return (
                        <div className="inline-flex h-full items-center" key={tabName}>
                          <TabsTrigger
                            className="h-full py-0 first:pl-0 group-data-[orientation=horizontal]/tabs:after:!bottom-0"
                            value={tabName}
                          >
                            {shortName}
                          </TabsTrigger>
                          {canCloseTab ? (
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    aria-label={`Close ${tabName} tab`}
                                    className="-ml-1.5 mr-1 size-5 text-muted-foreground hover:text-foreground"
                                    onClick={() => closeTab(tabName)}
                                    size="icon-xs"
                                    type="button"
                                    variant="ghost"
                                  >
                                    <X aria-hidden="true" className="size-3" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>{`Close ${tabName}`}</TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          ) : null}
                        </div>
                      );
                    })}
                  </TabsList>
                </Tabs>
              </div>
            }
          >
            <CodeEditor
              aria-label={t("workspace.editor", { file: currentFile.name })}
              className="h-full"
              editorTheme={editorPrefs.theme}
              fontSize={editorPrefs.fontSize}
              ide
              key={currentFile.name}
              language={currentLanguage}
              onChange={(text) =>
                updateProject({
                  ...project,
                  files: project.files.map((file) =>
                    file.name === currentFile.name ? { ...file, content: text } : file,
                  ),
                })
              }
              showLineNumbers
              toolbar={
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="inline-flex" tabIndex={canFormat ? undefined : 0}>
                        <Button
                          aria-label={`Format ${currentFile.name}`}
                          disabled={!canFormat}
                          onClick={formatCurrentFile}
                          size="icon-xs"
                          type="button"
                          variant="input-icon"
                        >
                          <WandSparkles aria-hidden="true" />
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{`Format ${currentFile.name}`}</TooltipContent>
                  </Tooltip>
                  <DropdownMenu>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <DropdownMenuTrigger asChild>
                          <Button
                            aria-label={`Editor font size ${editorPrefs.fontSize}px`}
                            className="gap-0.5 px-1.5 font-mono text-[11px] font-medium tabular-nums"
                            size="xs"
                            type="button"
                            variant="input-icon"
                          >
                            <span>{`${editorPrefs.fontSize}px`}</span>
                            <ChevronDown aria-hidden="true" className="size-3 opacity-70" />
                          </Button>
                        </DropdownMenuTrigger>
                      </TooltipTrigger>
                      <TooltipContent>{`Font size: ${editorPrefs.fontSize}px`}</TooltipContent>
                    </Tooltip>
                    <DropdownMenuContent align="end" className="min-w-24" size="sm">
                      {EDITOR_FONT_SIZES.map((size) => {
                        const active = size === editorPrefs.fontSize;
                        return (
                          <DropdownMenuItem
                            className="justify-between font-mono text-xs tabular-nums"
                            key={size}
                            onSelect={() => setEditorFontSize(size)}
                          >
                            <span>{`${size}px`}</span>
                            {active ? <Check aria-hidden="true" className="size-3.5 text-primary" /> : null}
                          </DropdownMenuItem>
                        );
                      })}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={
                          editorPrefs.theme === "dark" ? "Switch editor to light theme" : "Switch editor to dark theme"
                        }
                        aria-pressed={editorPrefs.theme === "dark"}
                        onClick={toggleEditorTheme}
                        size="icon-xs"
                        type="button"
                        variant="input-icon"
                      >
                        {editorPrefs.theme === "dark" ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {editorPrefs.theme === "dark" ? "Switch editor to light theme" : "Switch editor to dark theme"}
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              }
              value={currentFile.content}
            />
          </WorkspaceSurface>
        </div>

        <SplitStack
          className="min-h-0 flex-1"
          defaultSize={65}
          minSize={25}
          orientation="vertical"
          secondaryHidden={!consoleOpen}
        >
          <WorkspaceSurface
            actions={
              <TooltipProvider>
                <div className="flex items-center gap-1.5">
                  <ButtonGroup aria-label="Preview viewport">
                    {PREVIEW_VIEWPORTS.map((entry) => {
                      const Icon = entry.icon;
                      const active = viewport === entry.key;
                      return (
                        <Tooltip key={entry.key}>
                          <TooltipTrigger asChild>
                            <Button
                              aria-label={entry.label}
                              aria-pressed={active}
                              className={active ? "bg-accent text-primary" : "text-muted-foreground"}
                              onClick={() => setViewport(entry.key)}
                              size="icon-xs"
                              type="button"
                              variant="outline"
                            >
                              <Icon aria-hidden="true" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{entry.label}</TooltipContent>
                        </Tooltip>
                      );
                    })}
                  </ButtonGroup>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label="Reload preview"
                        className="text-muted-foreground"
                        disabled={!activePage}
                        onClick={reloadPreview}
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <RotateCw aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Reload preview (reset state)</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={consoleOpen ? "Hide console" : "Show console"}
                        aria-pressed={consoleOpen}
                        className={consoleOpen ? "relative bg-accent text-primary" : "relative text-muted-foreground"}
                        onClick={() => setConsoleOpen((open) => !open)}
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <Terminal aria-hidden="true" />
                        {!consoleOpen && lines.length > 0 ? (
                          <span
                            aria-hidden="true"
                            className={
                              lines.some((line) => line.level === "error")
                                ? "absolute top-1 right-1 size-1.5 rounded-full bg-destructive"
                                : "absolute top-1 right-1 size-1.5 rounded-full bg-primary"
                            }
                          />
                        ) : null}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {consoleOpen
                        ? "Hide console"
                        : lines.length > 0
                          ? `Show console (${lines.length})`
                          : "Show console"}
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen preview"}
                        aria-pressed={fullscreen}
                        className="text-muted-foreground"
                        onClick={() => setFullscreen((current) => !current)}
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        {fullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{fullscreen ? "Exit fullscreen (Esc)" : "Fullscreen preview"}</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <ToolActionButton
                        action="download"
                        disabled={!activePage}
                        iconOnly
                        onClick={() => activePage && downloadResultContent(activePage, "text/html", "react-app.html")}
                        type="button"
                      >
                        {t("workspace.download")}
                      </ToolActionButton>
                    </TooltipTrigger>
                    <TooltipContent>{t("workspace.download")}</TooltipContent>
                  </Tooltip>
                </div>
              </TooltipProvider>
            }
            className={fullscreen ? "fixed inset-0 z-50 flex flex-col bg-background" : "h-full"}
            purpose="result"
            title={t("workspace.preview")}
          >
            {error ? (
              <div
                className="flex items-start gap-2 border-b border-destructive/25 bg-destructive-soft/80 px-4 py-2 font-mono text-xs text-destructive"
                role="alert"
              >
                <CircleX aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <pre className="m-0 min-w-0 flex-1 whitespace-pre-wrap break-words leading-[18px]">{error}</pre>
              </div>
            ) : null}
            {activePage ? (
              <div
                className={
                  activeViewport.width
                    ? "flex min-h-0 flex-1 justify-center overflow-auto bg-muted/30 p-3"
                    : "flex min-h-0 flex-1 flex-col"
                }
              >
                <div
                  className={
                    activeViewport.width
                      ? "flex h-full min-h-0 w-full shrink-0 flex-col overflow-hidden rounded-md border border-border bg-white shadow-xs"
                      : "flex min-h-0 w-full flex-1 flex-col"
                  }
                  style={activeViewport.width ? { maxWidth: `${activeViewport.width}px` } : undefined}
                >
                  {previewOrigin ? (
                    <iframe
                      allow="fullscreen; clipboard-write"
                      allowFullScreen
                      className="h-full w-full flex-1 bg-white"
                      key={`${previewOrigin}:${frameNonce}`}
                      ref={frame}
                      sandbox="allow-scripts allow-same-origin allow-modals allow-forms allow-popups allow-downloads allow-pointer-lock allow-presentation"
                      src={`${previewOrigin}/?parentOrigin=${encodeURIComponent(parentOrigin)}`}
                      title={t("workspace.previewFrame")}
                    />
                  ) : configuredPreviewOrigin && !parentOrigin ? null : (
                    <iframe
                      allow="fullscreen; clipboard-write"
                      allowFullScreen
                      className="h-full w-full flex-1 bg-white"
                      key={`srcdoc:${frameNonce}`}
                      ref={frame}
                      sandbox="allow-scripts allow-modals allow-forms allow-popups allow-pointer-lock allow-presentation"
                      srcDoc={activePage}
                      title={t("workspace.previewFrame")}
                    />
                  )}
                </div>
              </div>
            ) : (
              <Muted className="px-4 py-3">{t("workspace.previewEmpty")}</Muted>
            )}
          </WorkspaceSurface>
          <WorkspaceSurface
            actions={
              <TooltipProvider>
                <div className="flex items-center gap-1">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={t("workspace.consoleClear")}
                        className="text-muted-foreground"
                        disabled={lines.length === 0}
                        onClick={() => setLines([])}
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("workspace.consoleClear")}</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label="Hide console"
                        className="text-muted-foreground"
                        onClick={() => setConsoleOpen(false)}
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Hide console</TooltipContent>
                  </Tooltip>
                </div>
              </TooltipProvider>
            }
            className="h-full"
            meta={<Muted>{t("workspace.consoleCount", { count: lines.length })}</Muted>}
            purpose="source"
            title={t("workspace.console")}
          >
            <div aria-live="polite" className="min-h-0 flex-1 overflow-auto font-mono text-xs" role="log">
              {lines.length === 0 ? (
                <Muted className="block px-4 py-2 text-xs">{t("workspace.consoleEmpty")}</Muted>
              ) : (
                <div className="divide-y divide-border/60">
                  {lines.map((line, index) => {
                    const style = consoleLevelStyle(line.level);
                    const LevelIcon = style.icon;
                    return (
                      <div className={`flex items-start gap-2 px-4 py-1 ${style.rowClass}`} key={index}>
                        <LevelIcon
                          aria-hidden="true"
                          className={`mt-[3px] size-3 shrink-0 ${style.iconClass}`}
                          strokeWidth={2}
                        />
                        <span className="sr-only">{`${style.label}: `}</span>
                        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words leading-[18px]">
                          {line.text}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </WorkspaceSurface>
        </SplitStack>
      </SplitStack>
    </div>
  );
}

"use client";

import {
  ArrowLeft,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  CircleX,
  FolderArchive,
  Info,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Smartphone,
  Sun,
  Tablet,
  Terminal,
  Trash2,
  TriangleAlert,
  WandSparkles,
  X,
  Zap,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { CodeEditor } from "@/components/content/CodeEditor";
import { downloadResultContent } from "@/components/ResultView";
import { SplitStack } from "@/components/Stacks";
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
import publicConfig from "@/lib/config/public";
import { readTextFileForEditor } from "@/lib/tool-framework/textFileInput";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Button,
  ButtonGroup,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Muted,
  Tabs,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  ToolActionButton,
  toast,
} from "@/components/ui/index.tsx";
import { parseWebFiles, stringifyWebFiles, type WebFiles } from "./files";
import { resolvePreviewOrigin } from "./previewOrigin";

const MAX_FILE_BYTES = 256 * 1024;
const PREVIEW_ACK_TIMEOUT_MS = 600;
const AUTO_RUN_DEBOUNCE_MS = 150;
const CONSOLE_HISTORY_LIMIT = 100;
const CONSOLE_EVAL_TIMEOUT_MS = 500;

const FILES = [
  { key: "html", name: "index.html", language: "html" },
  { key: "css", name: "style.css", language: "css" },
  { key: "js", name: "script.js", language: "javascript" },
] as const satisfies readonly { key: keyof WebFiles; name: string; language: string }[];

type PreviewViewport = "full" | "tablet" | "mobile";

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
  command: {
    icon: ChevronRight,
    iconClass: "text-primary",
    rowClass: "bg-muted/35 text-foreground",
    label: "Command",
  },
  result: {
    icon: ArrowLeft,
    iconClass: "text-muted-foreground/75",
    rowClass: "text-muted-foreground",
    label: "Result",
  },
  log: {
    icon: ChevronRight,
    iconClass: "text-muted-foreground/75",
    rowClass: "text-foreground",
    label: "Log",
  },
} as const;

function consoleLevelStyle(level: string) {
  if (
    level === "error" ||
    level === "warn" ||
    level === "info" ||
    level === "debug" ||
    level === "command" ||
    level === "result"
  ) {
    return CONSOLE_LEVEL_STYLES[level];
  }
  return CONSOLE_LEVEL_STYLES.log;
}

export default function HtmlCompilerWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Tool.runtime");
  const { input, onInputChange, onSeedBaseline, primaryAction, onToolbarActionsChange, result } = props;
  const [file, setFile] = useState<keyof WebFiles>("html");
  const [lines, setLines] = useState<readonly ConsoleLine[]>([]);
  const [parentOrigin, setParentOrigin] = useState("");
  const [frameNonce, setFrameNonce] = useState(0);
  const [autoRun, setAutoRun] = useState(true);
  const [viewport, setViewport] = useState<PreviewViewport>("full");
  const [fullscreen, setFullscreen] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleCommand, setConsoleCommand] = useState("");
  const [editorPrefs, setEditorPrefs] = useState<EditorPrefs>(DEFAULT_EDITOR_PREFS);
  const [renderedPage, setRenderedPage] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const consoleLogRef = useRef<HTMLDivElement>(null);
  const consoleInputRef = useRef<HTMLInputElement>(null);
  const commandHistoryRef = useRef<string[]>([]);
  const historyIndexRef = useRef(-1);
  const historyDraftRef = useRef("");
  const seeded = useRef(false);
  const previewReady = useRef(false);
  const previewSupportsEval = useRef(false);
  const runIdRef = useRef(0);
  const evalIdRef = useRef(0);
  const ackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const evalTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
  const lastRunTextRef = useRef<string | null>(null);
  const latest = useRef(input);
  latest.current = input;
  const actionRef = useRef(primaryAction);
  actionRef.current = primaryAction;
  const starter = props.spec.content.examples?.[0]?.text ?? "";
  const files = parseWebFiles(input.text);
  const page = result?.render === "html" ? result.html : null;
  const activePage = page ?? renderedPage;
  const latestPage = useRef<string | null>(activePage);
  latestPage.current = activePage;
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

  const clearAckTimer = () => {
    if (ackTimerRef.current) {
      clearTimeout(ackTimerRef.current);
      ackTimerRef.current = null;
    }
  };

  const clearEvalTimer = (evalId: number) => {
    const timer = evalTimersRef.current.get(evalId);
    if (timer) {
      clearTimeout(timer);
      evalTimersRef.current.delete(evalId);
    }
  };

  const clearEvalTimers = () => {
    for (const timer of evalTimersRef.current.values()) {
      clearTimeout(timer);
    }
    evalTimersRef.current.clear();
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

  // Clear the mounted preview only when the editor itself is emptied; keep the
  // preview iframe mounted while editing so `useToolRuntime` clearing `result`
  // on keystrokes never forces a full cross-origin reload.
  useEffect(() => {
    if (!input.text.trim()) {
      setRenderedPage(null);
      setLines([]);
      lastFallbackPage.current = null;
      previewReady.current = false;
      previewSupportsEval.current = false;
      clearAckTimer();
      clearEvalTimers();
    }
  }, [input.text]);

  // Each completed run resets the console and pushes the latest document to the already-mounted preview host.
  useEffect(() => {
    if (!page) return;
    setRenderedPage(page);
    if (previewOrigin) {
      setLines([]);
      clearEvalTimers();
      if (previewReady.current) sendRender(previewOrigin, page);
      return;
    }
    if (lastFallbackPage.current !== page) {
      lastFallbackPage.current = page;
      setLines([]);
      clearEvalTimers();
    }
  }, [page, previewOrigin, result]);

  useEffect(() => {
    previewReady.current = false;
    previewSupportsEval.current = false;
    return () => {
      clearAckTimer();
      clearEvalTimers();
    };
  }, [frameNonce, previewOrigin]);

  // Only accept messages from our own preview frame (and verified preview origin when cross-origin).
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (previewOrigin && event.origin !== previewOrigin) return;
      const data = event.data as {
        canopyConsole?: boolean;
        canopyConsoleClear?: boolean;
        canopyConsoleEvalDone?: boolean;
        canopyPreview?: unknown;
        consoleEval?: unknown;
        evalId?: unknown;
        runId?: unknown;
        level?: unknown;
        text?: unknown;
      } | null;
      if (!data) return;

      if (previewOrigin && data.canopyPreview === "ready") {
        previewReady.current = true;
        previewSupportsEval.current = data.consoleEval === true;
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

      if (data.canopyConsoleEvalDone === true) {
        if (typeof data.evalId === "number") clearEvalTimer(data.evalId);
        return;
      }

      if (!data.canopyConsole) return;
      if (typeof data.evalId === "number") clearEvalTimer(data.evalId);
      setLines((current) => [...current, { level: String(data.level), text: String(data.text) }]);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [previewOrigin]);

  useEffect(() => {
    const el = consoleLogRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [lines.length]);

  const runConsoleCommand = () => {
    const command = consoleCommand.trim();
    if (!command || !activePage) return;

    const history = commandHistoryRef.current;
    if (history[history.length - 1] !== command) {
      history.push(command);
      if (history.length > CONSOLE_HISTORY_LIMIT) history.shift();
    }
    historyIndexRef.current = -1;
    historyDraftRef.current = "";
    setConsoleCommand("");
    setLines((current) => [...current, { level: "command", text: command }]);

    const targetWindow = frame.current?.contentWindow;
    if (!targetWindow || (previewOrigin && !previewReady.current)) {
      setLines((current) => [
        ...current,
        { level: "warn", text: "Preview is still loading — try running the command again in a moment." },
      ]);
      return;
    }

    const evalId = ++evalIdRef.current;
    targetWindow.postMessage({ canopyConsoleEval: command, evalId }, previewOrigin ?? "*");

    if (previewOrigin && !previewSupportsEval.current) {
      const timer = setTimeout(() => {
        evalTimersRef.current.delete(evalId);
        setLines((current) => [
          ...current,
          {
            level: "warn",
            text: "The remote preview host did not respond to console commands. Redeploy workers/html-preview (pnpm preview:deploy) or run locally with pnpm preview:dev.",
          },
        ]);
      }, CONSOLE_EVAL_TIMEOUT_MS);
      evalTimersRef.current.set(evalId, timer);
    }
  };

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
                  ? "Live preview is on (updates 150ms after edits)"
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

  const current = FILES.find((entry) => entry.key === file) ?? FILES[0];
  const activeViewport = PREVIEW_VIEWPORTS.find((entry) => entry.key === viewport) ?? PREVIEW_VIEWPORTS[0];
  const canFormat = files[file].trim().length > 0;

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
    const source = files[file];
    if (source.trim().length === 0) return;
    const formatted = formatCodeSnippet(source, current.language);
    if (formatted === null) {
      toast.error("Could not format file — check for syntax errors.");
      return;
    }
    if (formatted !== source) {
      onInputChange({ ...latest.current, text: stringifyWebFiles({ ...files, [file]: formatted }) });
      toast.success(`Formatted ${current.name}`);
    }
  };

  const downloadProjectZip = () => {
    try {
      const archive = createProjectZip([
        { name: "index.html", content: files.html },
        { name: "style.css", content: files.css },
        { name: "script.js", content: files.js },
      ]);
      const url = URL.createObjectURL(new Blob([new Uint8Array(archive)], { type: "application/zip" }));
      try {
        const link = document.createElement("a");
        link.download = toZipFileName("html-compiler");
        link.href = url;
        document.body.append(link);
        link.click();
        link.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create project ZIP.");
    }
  };

  const upload = async (picked: File) => {
    if (picked.size > MAX_FILE_BYTES) {
      toast.error(t("workspace.uploadTooLarge", { name: picked.name, max: MAX_FILE_BYTES / 1024 }));
      return;
    }
    try {
      const loaded = await readTextFileForEditor(picked, {
        maxEditableBytes: MAX_FILE_BYTES,
        maxLength: MAX_FILE_BYTES,
      });
      onInputChange({
        ...latest.current,
        text: stringifyWebFiles({ ...parseWebFiles(latest.current.text), [file]: loaded.text }),
      });
    } catch {
      toast.error(t("workspace.uploadFailed", { name: picked.name }));
    }
  };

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
        accept={`.${current.name.split(".").pop()},text/plain`}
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
      <SplitStack className="min-h-0 flex-1" defaultSize={50} minSize={30} presentation>
        <WorkspaceSurface
          actions={
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <ToolActionButton action="upload" iconOnly onClick={() => fileInput.current?.click()} type="button">
                    {t("workspace.upload", { file: current.name })}
                  </ToolActionButton>
                </TooltipTrigger>
                <TooltipContent>{t("workspace.upload", { file: current.name })}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <ToolActionButton
                    action="download"
                    disabled={!files[file]}
                    iconOnly
                    onClick={() => downloadResultContent(files[file], "text/plain", current.name)}
                    type="button"
                  >
                    {t("workspace.downloadFile", { file: current.name })}
                  </ToolActionButton>
                </TooltipTrigger>
                <TooltipContent>{t("workspace.downloadFile", { file: current.name })}</TooltipContent>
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
          className="h-full"
          purpose="editor"
          title={
            <Tabs onValueChange={(value) => setFile(value as keyof WebFiles)} value={file}>
              <TabsList className="h-[50px] gap-0 border-b-0 normal-case tracking-normal">
                {FILES.map((entry) => (
                  <TabsTrigger
                    className="h-full py-0 first:pl-0 group-data-[orientation=horizontal]/tabs:after:!bottom-0"
                    key={entry.key}
                    value={entry.key}
                  >
                    {entry.name}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          }
        >
          <CodeEditor
            aria-label={t("workspace.editor", { file: current.name })}
            className="h-full"
            editorTheme={editorPrefs.theme}
            fontSize={editorPrefs.fontSize}
            ide
            key={current.key}
            language={current.language}
            onChange={(text) =>
              onInputChange({ ...latest.current, text: stringifyWebFiles({ ...files, [file]: text }) })
            }
            showLineNumbers
            toolbar={
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex" tabIndex={canFormat ? undefined : 0}>
                      <Button
                        aria-label={`Format ${current.name}`}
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
                  <TooltipContent>{`Format ${current.name}`}</TooltipContent>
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
            value={files[file]}
          />
        </WorkspaceSurface>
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
                        onClick={() => activePage && downloadResultContent(activePage, "text/html", "index.html")}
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
            <div
              aria-live="polite"
              className="min-h-0 flex-1 overflow-auto font-mono text-xs"
              onClick={() => {
                if (activePage && !window.getSelection()?.toString()) {
                  consoleInputRef.current?.focus();
                }
              }}
              ref={consoleLogRef}
              role="log"
            >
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
            <form
              className="flex shrink-0 items-center gap-2 border-t border-border bg-muted/20 px-4 py-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                runConsoleCommand();
              }}
            >
              <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <input
                aria-label="Console command input"
                autoCapitalize="off"
                autoComplete="off"
                autoCorrect="off"
                className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground/80 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!activePage}
                onChange={(event) => {
                  historyIndexRef.current = -1;
                  setConsoleCommand(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp") {
                    const history = commandHistoryRef.current;
                    if (history.length === 0) return;
                    event.preventDefault();
                    if (historyIndexRef.current === -1) {
                      historyDraftRef.current = consoleCommand;
                      historyIndexRef.current = history.length - 1;
                    } else if (historyIndexRef.current > 0) {
                      historyIndexRef.current -= 1;
                    }
                    setConsoleCommand(history[historyIndexRef.current] ?? "");
                  } else if (event.key === "ArrowDown") {
                    if (historyIndexRef.current === -1) return;
                    event.preventDefault();
                    const history = commandHistoryRef.current;
                    if (historyIndexRef.current < history.length - 1) {
                      historyIndexRef.current += 1;
                      setConsoleCommand(history[historyIndexRef.current] ?? "");
                    } else {
                      historyIndexRef.current = -1;
                      setConsoleCommand(historyDraftRef.current);
                    }
                  } else if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "l") {
                    event.preventDefault();
                    setLines([]);
                  }
                }}
                placeholder={
                  activePage ? "Run JavaScript in preview (e.g. document.title)" : "Run the page to use the console"
                }
                ref={consoleInputRef}
                spellCheck={false}
                type="text"
                value={consoleCommand}
              />
            </form>
          </WorkspaceSurface>
        </SplitStack>
      </SplitStack>
    </div>
  );
}

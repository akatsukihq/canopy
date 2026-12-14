"use client";

import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  RotateCw,
  Smartphone,
  Sun,
  Tablet,
  Upload,
  WandSparkles,
  Zap,
} from "lucide-react";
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
import { resolvePreviewOrigin } from "@/lib/code-execution/webPreview";
import publicConfig from "@/lib/config/public";
import { readTextFileForEditor } from "@/lib/tool-framework/textFileInput";
import {
  buildTailwindDocument,
  DEFAULT_TAILWIND_FILES,
  parseTailwindFiles,
  stringifyTailwindFiles,
  type TailwindFiles,
} from "./files";

const MAX_FILE_BYTES = 256 * 1024;
const AUTO_RUN_DEBOUNCE_MS = 180;
const PREVIEW_ACK_TIMEOUT_MS = 800;

const EDITOR_TABS = [
  { key: "html", name: "index.html", language: "html" },
  { key: "css", name: "custom.css", language: "css" },
] as const satisfies readonly { key: keyof TailwindFiles; name: string; language: string }[];

type PreviewViewport = "desktop" | "tablet" | "mobile";

const PREVIEW_VIEWPORTS = [
  { key: "desktop", label: "Desktop (Full width)", width: null, icon: Monitor },
  { key: "tablet", label: "Tablet (768px)", width: 768, icon: Tablet },
  { key: "mobile", label: "Mobile (375px)", width: 375, icon: Smartphone },
] as const satisfies readonly {
  key: PreviewViewport;
  label: string;
  width: number | null;
  icon: typeof Monitor;
}[];

export default function TailwindPlaygroundWorkspace(props: WorkspaceProps) {
  const { input, onInputChange, onSeedBaseline, primaryAction, onToolbarActionsChange, result } = props;
  const starter = props.spec.content.examples?.[0]?.text ?? stringifyTailwindFiles(DEFAULT_TAILWIND_FILES);

  const [activeTab, setActiveTab] = useState<keyof TailwindFiles>("html");
  const [autoRun, setAutoRun] = useState(true);
  const [viewport, setViewport] = useState<PreviewViewport>("desktop");
  const [fullscreen, setFullscreen] = useState(false);
  const [editorPrefs, setEditorPrefs] = useState<EditorPrefs>(DEFAULT_EDITOR_PREFS);
  const [parentOrigin, setParentOrigin] = useState("");
  const [frameNonce, setFrameNonce] = useState(0);
  const [renderedPage, setRenderedPage] = useState<string | null>(null);

  const frameRef = useRef<HTMLIFrameElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const seededRef = useRef(false);
  const previewReadyRef = useRef(false);
  const runIdRef = useRef(0);
  const ackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRunTextRef = useRef<string | null>(null);
  const latestInput = useRef(input);
  latestInput.current = input;
  const actionRef = useRef(primaryAction);
  actionRef.current = primaryAction;

  const files = parseTailwindFiles(input.text);
  const standaloneHtml = buildTailwindDocument(files);
  const page = result?.render === "html" ? result.html : null;
  const activePage = page ?? renderedPage;
  const latestPageRef = useRef<string | null>(activePage);
  latestPageRef.current = activePage;
  const runnable = Boolean(primaryAction) && !primaryAction?.disabled;

  const configuredPreviewOrigin = publicConfig.htmlPreviewOrigin.trim();
  const previewOrigin = parentOrigin ? resolvePreviewOrigin(configuredPreviewOrigin, parentOrigin) : null;

  useEffect(() => {
    setParentOrigin(window.location.origin);
    setEditorPrefs(loadEditorPrefs(browserPrefsStorage()));
  }, []);

  // Seed default starter template on initial load.
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    if (!latestInput.current.text) {
      const next = { ...latestInput.current, text: starter };
      onInputChange(next);
      onSeedBaseline?.(next);
    }
  }, [onInputChange, onSeedBaseline, starter]);

  function clearAckTimer() {
    if (ackTimerRef.current) {
      clearTimeout(ackTimerRef.current);
      ackTimerRef.current = null;
    }
  }

  function sendRender(origin: string, html: string) {
    if (!previewReadyRef.current || !frameRef.current?.contentWindow) return;
    const runId = ++runIdRef.current;
    frameRef.current.contentWindow.postMessage({ canopyPreview: "render", html, runId }, origin);
    clearAckTimer();
    ackTimerRef.current = setTimeout(() => {
      ackTimerRef.current = null;
      previewReadyRef.current = false;
      setFrameNonce((n) => n + 1);
    }, PREVIEW_ACK_TIMEOUT_MS);
  }

  useEffect(() => {
    if (!input.text.trim()) {
      setRenderedPage(null);
      previewReadyRef.current = false;
      clearAckTimer();
    }
  }, [input.text]);

  useEffect(() => {
    if (!page) return;
    setRenderedPage(page);
    if (previewOrigin && previewReadyRef.current) {
      sendRender(previewOrigin, page);
    }
  }, [page, previewOrigin, result]);

  useEffect(() => {
    previewReadyRef.current = false;
    return clearAckTimer;
  }, [frameNonce, previewOrigin]);

  useEffect(() => {
    if (!previewOrigin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.origin !== previewOrigin) return;
      const data = event.data as { canopyPreview?: unknown; runId?: unknown } | null;
      if (!data) return;
      if (data.canopyPreview === "ready") {
        previewReadyRef.current = true;
        if (latestPageRef.current) sendRender(previewOrigin, latestPageRef.current);
        return;
      }
      if (data.canopyPreview === "rendered" && data.runId === runIdRef.current) {
        clearAckTimer();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [previewOrigin]);

  function runPreview() {
    const action = actionRef.current;
    if (action && !action.disabled && !action.running) {
      lastRunTextRef.current = latestInput.current.text;
      action.onRun();
    }
  }

  // Auto-run preview as HTML or CSS changes.
  useEffect(() => {
    if (!autoRun || !runnable || !input.text) return;
    if (lastRunTextRef.current === input.text && latestPageRef.current) return;
    const delay = latestPageRef.current ? AUTO_RUN_DEBOUNCE_MS : 0;
    const timer = window.setTimeout(() => runPreview(), delay);
    return () => window.clearTimeout(timer);
  }, [autoRun, input.text, runnable]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  // Register top toolbar actions (Auto-run toggle, Run button). Examples live in the canonical toolbar Example menu.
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
                {autoRun ? "Live preview is on" : "Automatically refresh preview while typing"}
              </TooltipContent>
            </Tooltip>
            <Button disabled={!runnable} onClick={runPreview} size="xs" type="button">
              Run
            </Button>
          </div>
        </TooltipProvider>
      ),
    });
    return () => onToolbarActionsChange?.(null);
  }, [autoRun, onToolbarActionsChange, runnable]);

  const currentTab = EDITOR_TABS.find((tab) => tab.key === activeTab) ?? EDITOR_TABS[0];
  const activeViewport = PREVIEW_VIEWPORTS.find((entry) => entry.key === viewport) ?? PREVIEW_VIEWPORTS[0];
  const canFormat = files[activeTab].trim().length > 0;

  function setEditorFontSize(fontSize: EditorFontSize) {
    const next: EditorPrefs = { ...editorPrefs, fontSize };
    setEditorPrefs(next);
    saveEditorPrefs(browserPrefsStorage(), next);
  }

  function toggleEditorTheme() {
    const next: EditorPrefs = {
      ...editorPrefs,
      theme: editorPrefs.theme === "dark" ? "light" : "dark",
    };
    setEditorPrefs(next);
    saveEditorPrefs(browserPrefsStorage(), next);
  }

  function formatCurrentFile() {
    const source = files[activeTab];
    if (!source.trim()) return;
    const formatted = formatCodeSnippet(source, currentTab.language);
    if (formatted === null) {
      toast.error("Could not format file — check for syntax errors.");
      return;
    }
    if (formatted !== source) {
      onInputChange({ ...latestInput.current, text: stringifyTailwindFiles({ ...files, [activeTab]: formatted }) });
      toast.success(`Formatted ${currentTab.name}`);
    }
  }

  async function copyHtml() {
    const text = activeTab === "css" && files.css.trim() ? files.css : files.html;
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success(activeTab === "css" ? "Copied custom CSS" : "Copied HTML");
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  function downloadStandaloneHtml() {
    downloadResultContent(standaloneHtml, "text/html;charset=utf-8", "tailwind-playground.html");
    toast.success("Downloaded tailwind-playground.html");
  }

  async function uploadFile(picked: File) {
    if (picked.size > MAX_FILE_BYTES) {
      toast.error(`${picked.name} is larger than 256 KiB.`);
      return;
    }
    try {
      const loaded = await readTextFileForEditor(picked, {
        maxEditableBytes: MAX_FILE_BYTES,
        maxLength: MAX_FILE_BYTES,
      });
      onInputChange({
        ...latestInput.current,
        text: stringifyTailwindFiles({ ...parseTailwindFiles(latestInput.current.text), [activeTab]: loaded.text }),
      });
      toast.success(`Loaded ${picked.name}`);
    } catch {
      toast.error(`Could not read ${picked.name}.`);
    }
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onKeyDownCapture={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        event.stopPropagation();
        runPreview();
      }}
    >
      <input
        accept={activeTab === "css" ? ".css,text/css,text/plain" : ".html,.htm,text/html,text/plain"}
        className="sr-only"
        onChange={(event) => {
          const picked = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (picked) void uploadFile(picked);
        }}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />

      <SplitStack className="min-h-0 flex-1" defaultSize={48} minSize={28} presentation>
        {/* Left Pane: HTML + Custom CSS Editor */}
        <WorkspaceSurface
          actions={
            <TooltipProvider>
              <div className="flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <ToolActionButton
                      action="paste"
                      iconOnly
                      onClick={async () => {
                        try {
                          const text = await navigator.clipboard.readText();
                          onInputChange({
                            ...latestInput.current,
                            text: stringifyTailwindFiles({
                              ...parseTailwindFiles(latestInput.current.text),
                              [activeTab]: text,
                            }),
                          });
                        } catch {
                          toast.error("Could not read from the clipboard.");
                        }
                      }}
                      type="button"
                    >
                      {`Paste ${currentTab.name}`}
                    </ToolActionButton>
                  </TooltipTrigger>
                  <TooltipContent>{`Paste into ${currentTab.name}`}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <ToolActionButton
                      action="upload"
                      iconOnly
                      onClick={() => fileInputRef.current?.click()}
                      type="button"
                    >
                      {`Upload ${currentTab.name}`}
                    </ToolActionButton>
                  </TooltipTrigger>
                  <TooltipContent>{`Upload ${currentTab.name}`}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <ToolActionButton
                      action="copy"
                      disabled={!files[activeTab].trim()}
                      iconOnly
                      onClick={() => void copyHtml()}
                      type="button"
                    >
                      {activeTab === "css" ? "Copy CSS" : "Copy HTML"}
                    </ToolActionButton>
                  </TooltipTrigger>
                  <TooltipContent>
                    {activeTab === "css" ? "Copy custom CSS to clipboard" : "Copy HTML markup to clipboard"}
                  </TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      disabled={!files.html.trim()}
                      onClick={downloadStandaloneHtml}
                      size="xs"
                      type="button"
                      variant="outline"
                    >
                      <Download aria-hidden="true" className="size-3.5" />
                      .html
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Download standalone .html file</TooltipContent>
                </Tooltip>
              </div>
            </TooltipProvider>
          }
          className="h-full"
          purpose="editor"
          title={
            <Tabs onValueChange={(value) => setActiveTab(value as keyof TailwindFiles)} value={activeTab}>
              <TabsList className="h-[50px] gap-0 border-b-0 normal-case tracking-normal">
                {EDITOR_TABS.map((tab) => (
                  <TabsTrigger
                    className="h-full py-0 first:pl-0 group-data-[orientation=horizontal]/tabs:after:!bottom-0"
                    key={tab.key}
                    value={tab.key}
                  >
                    {tab.name}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          }
        >
          <CodeEditor
            aria-label={`${currentTab.name} source code`}
            className="h-full"
            editorTheme={editorPrefs.theme}
            fontSize={editorPrefs.fontSize}
            ide
            key={currentTab.key}
            language={currentTab.language}
            onChange={(text) =>
              onInputChange({ ...latestInput.current, text: stringifyTailwindFiles({ ...files, [activeTab]: text }) })
            }
            showLineNumbers
            toolbar={
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex" tabIndex={canFormat ? undefined : 0}>
                      <Button
                        aria-label={`Format ${currentTab.name}`}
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
                  <TooltipContent>{`Format ${currentTab.name}`}</TooltipContent>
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
            value={files[activeTab]}
          />
        </WorkspaceSurface>

        {/* Right Pane: Isolated Live Preview */}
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
                      onClick={() => setFrameNonce((n) => n + 1)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <RotateCw aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Reload preview</TooltipContent>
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
              </div>
            </TooltipProvider>
          }
          className={fullscreen ? "fixed inset-0 z-50 flex flex-col bg-background" : "h-full"}
          purpose="result"
          title="Live Preview"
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
                    className="h-full w-full flex-1 bg-white"
                    key={`${previewOrigin}:${frameNonce}`}
                    ref={frameRef}
                    sandbox="allow-scripts allow-same-origin allow-forms"
                    src={`${previewOrigin}/?parentOrigin=${encodeURIComponent(parentOrigin)}`}
                    title="Tailwind CSS live preview"
                  />
                ) : configuredPreviewOrigin && !parentOrigin ? null : (
                  <iframe
                    className="h-full w-full flex-1 bg-white"
                    key={`srcdoc:${frameNonce}`}
                    ref={frameRef}
                    sandbox="allow-scripts"
                    srcDoc={activePage}
                    title="Tailwind CSS live preview"
                  />
                )}
              </div>
            </div>
          ) : (
            <Muted className="px-4 py-3">Press Run or enable Auto-run to preview your Tailwind layout.</Muted>
          )}
        </WorkspaceSurface>
      </SplitStack>
    </div>
  );
}

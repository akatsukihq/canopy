"use client";

import { Check, ChevronDown, FolderArchive, Info, Moon, Plus, Sun, WandSparkles, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { CodeEditor, type CodeEditorHandle } from "@/components/content/CodeEditor";
import { downloadResultContent, ResultActions, ResultView } from "@/components/ResultView";
import { ResultSurface } from "@/components/ResultSurface";
import { SplitStack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import { SourceTextarea } from "@/components/WorkspaceInput";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Muted,
  Select,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  ToolActionButton,
  toast,
} from "@/components/ui/index.tsx";
import { browserDraftStorage, loadProjectDraft, saveProjectDraft } from "@/lib/code-execution/draft";
import {
  browserPrefsStorage,
  canFormatLanguage,
  DEFAULT_EDITOR_PREFS,
  EDITOR_FONT_SIZES,
  formatCodeSnippet,
  loadEditorPrefs,
  saveEditorPrefs,
  type EditorPrefs,
} from "@/lib/code-execution/editorPrefs";
import { extractErrorLocations, type ErrorLocation } from "@/lib/code-execution/errorLocations";
import { getCodeLanguage, type CodeLanguage } from "@/lib/code-execution/languages";
import {
  isValidProjectFileName,
  MAX_PROJECT_FILES,
  parseCliArgs,
  type CodeProjectFile,
} from "@/lib/code-execution/projectFiles";
import { createProjectZip, toZipFileName } from "@/lib/code-execution/projectZip";
import { MAX_SOURCE_BYTES } from "@/lib/code-execution/validate";
import type { ToolResult } from "@/lib/tool-framework/result";
import { readTextFileForEditor } from "@/lib/tool-framework/textFileInput";
import {
  describeInteractiveOutcome,
  ErrorLocationJumpBar,
  InteractiveConsole,
  useInteractiveCodeRun,
  type InteractiveDone,
} from "./InteractiveConsole";

const DRAFT_SAVE_DELAY_MS = 400;
const SHORTCUT = "Ctrl/Cmd+Enter";

const EXTENSION_LANGUAGES: Readonly<Record<string, string>> = {
  py: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  mts: "typescript",
  json: "json",
  c: "c",
  h: "cpp",
  hpp: "cpp",
  cpp: "cpp",
  cc: "cpp",
  java: "java",
  go: "go",
  rs: "rust",
  rb: "ruby",
  php: "php",
  cs: "csharp",
  kt: "kotlin",
  sh: "shell",
  sql: "sql",
  xml: "xml",
  html: "html",
  css: "css",
  md: "markdown",
  txt: "text",
};

function editorLanguageForFile(fileName: string, fallback: string): string {
  const ext = fileName.includes(".") ? fileName.split(".").pop()?.toLowerCase() : undefined;
  return (ext && EXTENSION_LANGUAGES[ext]) || fallback;
}

function entryFileExtension(entryFileName: string): string {
  const dot = entryFileName.lastIndexOf(".");
  return dot > 0 ? entryFileName.slice(dot) : ".txt";
}

function resolveProjectFile(file: string, entryFileName: string, extraFiles: readonly CodeProjectFile[]): string {
  const lower = file.toLowerCase();
  if (entryFileName.toLowerCase() === lower) return entryFileName;
  const matched = extraFiles.find((entry) => entry.name.toLowerCase() === lower);
  return matched ? matched.name : entryFileName;
}

function extractBatchErrorLocations(
  result: ToolResult,
  entryFileName: string,
  knownFiles: readonly string[],
): readonly ErrorLocation[] {
  const options = { entryFileName, knownFiles };
  if (result.sections && result.sections.length > 0) {
    const errorSections: string[] = [];
    for (const section of result.sections) {
      const msgKey = section.titleMessage?.key;
      const isErrorSection =
        msgKey === "codeRun.section.stderr" ||
        msgKey === "codeRun.section.compiler" ||
        /error|stderr|compiler/i.test(section.title);
      if (isErrorSection && section.body.render === "text" && section.body.text.trim() !== "") {
        errorSections.push(section.body.text);
      }
    }
    if (errorSections.length > 0) {
      const fromSections = extractErrorLocations(errorSections.join("\n"), options);
      if (fromSections.length > 0) return fromSections;
    }
  }
  if (result.render === "text" && result.text.trim() !== "") {
    return extractErrorLocations(result.text, options);
  }
  if (result.render === "code" && result.code.trim() !== "") {
    return extractErrorLocations(result.code, options);
  }
  return [];
}

/** One workspace for every `tools/*-compiler` page; the registry entry is its only configuration. */
export function CodeRunnerWorkspace(props: WorkspaceProps) {
  const language = getCodeLanguage(props.spec.toolId.split(".")[1] ?? "");
  return language ? <CodeRunner {...props} language={language} /> : null;
}

function CodeRunner({ language, ...props }: WorkspaceProps & { language: CodeLanguage }) {
  const t = useTranslations("Tool.runtime");
  const {
    input,
    onDirtyChange,
    onInputChange,
    onSeedBaseline,
    onSettingChange,
    primaryAction,
    onToolbarActionsChange,
  } = props;
  const key = language.definitionKey;
  const [cancelled, setCancelled] = useState(false);
  const [seeded, setSeeded] = useState(false);
  const [extraFiles, setExtraFiles] = useState<readonly CodeProjectFile[]>([]);
  const [activeFile, setActiveFile] = useState<string>(language.fileName);
  const [addingFile, setAddingFile] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [argsText, setArgsText] = useState("");
  const [argsError, setArgsError] = useState<string | null>(null);
  const [errorMarker, setErrorMarker] = useState<{ readonly file: string; readonly line: number } | null>(null);
  const [editorPrefs, setEditorPrefs] = useState<EditorPrefs>(DEFAULT_EDITOR_PREFS);
  const userEditedSinceSnapshot = useRef(!props.hasSavedSnapshot);
  const editorRef = useRef<CodeEditorHandle>(null);
  const pendingJumpRef = useRef<{ readonly file: string; readonly line: number; readonly column?: number } | null>(
    null,
  );
  const lastHighlightedDoneRef = useRef<InteractiveDone | null>(null);
  const lastHighlightedResultRef = useRef<ToolResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const newFileInputRef = useRef<HTMLInputElement>(null);
  const latest = useRef(input);
  latest.current = input;
  const extraFilesRef = useRef(extraFiles);
  extraFilesRef.current = extraFiles;
  const activeFileRef = useRef(activeFile);
  activeFileRef.current = activeFile;
  const argsTextRef = useRef(argsText);
  argsTextRef.current = argsText;
  const interactive = useInteractiveCodeRun();
  const running = (primaryAction?.running ?? false) || interactive.running;
  const actionRef = useRef(primaryAction);
  actionRef.current = primaryAction;
  const versionRef = useRef<string>(
    typeof props.settings.version === "string" ? props.settings.version : language.versionId,
  );
  versionRef.current = typeof props.settings.version === "string" ? props.settings.version : language.versionId;
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;

  // First paint: restore this browser's project draft unless hydrated from a saved snapshot.
  const seededOnce = useRef(false);
  const seededExtraRef = useRef<{ extraFiles: readonly CodeProjectFile[]; argsText: string }>({
    extraFiles: [],
    argsText: "",
  });
  useEffect(() => {
    if (seededOnce.current) return;
    seededOnce.current = true;
    if (!props.hasSavedSnapshot && latest.current.text === "") {
      const restored = loadProjectDraft(browserDraftStorage(), key, language.fileName);
      if (restored) {
        const next = { ...latest.current, text: restored.text };
        onInputChange(next);
        onSeedBaseline?.(next);
        seededExtraRef.current = { extraFiles: restored.extraFiles, argsText: restored.argsText };
        if (restored.extraFiles.length > 0) setExtraFiles(restored.extraFiles);
        if (restored.argsText !== "") setArgsText(restored.argsText);
      } else {
        const next = { ...latest.current, text: language.starter };
        onInputChange(next);
        onSeedBaseline?.(next);
      }
    }
    setSeeded(true);
  }, [key, language.fileName, language.starter, onInputChange, onSeedBaseline, props.hasSavedSnapshot]);

  useEffect(() => {
    if (!seeded) return;
    const base = seededExtraRef.current;
    const extraDirty = argsText !== base.argsText || JSON.stringify(extraFiles) !== JSON.stringify(base.extraFiles);
    onDirtyChange?.(extraDirty);
  }, [argsText, extraFiles, onDirtyChange, seeded]);

  useEffect(() => {
    setEditorPrefs(loadEditorPrefs(browserPrefsStorage()));
  }, []);

  useEffect(() => {
    if (!seeded || !userEditedSinceSnapshot.current) return;
    const timer = window.setTimeout(
      () => saveProjectDraft(browserDraftStorage(), key, { text: input.text, extraFiles, argsText }, language.starter),
      DRAFT_SAVE_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [argsText, extraFiles, input.text, key, language.starter, seeded]);

  useEffect(() => {
    if (running) {
      setCancelled(false);
      setErrorMarker(null);
    }
  }, [running]);

  useEffect(() => {
    if (addingFile) {
      newFileInputRef.current?.focus();
    }
  }, [addingFile]);

  const setText = (text: string) => {
    userEditedSinceSnapshot.current = true;
    setCancelled(false);
    setErrorMarker(null);
    onInputChange({ ...latest.current, files: [], text });
  };

  const activeExtraFile =
    activeFile === language.fileName ? null : (extraFiles.find((file) => file.name === activeFile) ?? null);
  const activeFileName = activeExtraFile ? activeExtraFile.name : language.fileName;
  const activeFileContent = activeExtraFile ? activeExtraFile.content : input.text;
  const activeEditorLanguage = editorLanguageForFile(activeFileName, language.editorLanguage);
  const canFormat = canFormatLanguage(activeEditorLanguage);

  const knownFiles = [language.fileName, ...extraFiles.map((file) => file.name)];
  const isInteractiveErrorOutcome =
    interactive.done?.outcome === "compile-error" ||
    interactive.done?.outcome === "runtime-error" ||
    interactive.done?.outcome === "killed";
  const interactiveErrorLocations: readonly ErrorLocation[] = (() => {
    if (!interactive.active || interactive.running || !isInteractiveErrorOutcome) return [];
    const options = { entryFileName: language.fileName, knownFiles };
    const stderrText = interactive.chunks
      .filter((chunk) => chunk.stream === "stderr")
      .map((chunk) => chunk.text)
      .join("");
    if (stderrText.trim() !== "") {
      const fromStderr = extractErrorLocations(stderrText, options);
      if (fromStderr.length > 0) return fromStderr;
    }
    const stdoutText = interactive.chunks
      .filter((chunk) => chunk.stream === "stdout")
      .map((chunk) => chunk.text)
      .join("");
    return stdoutText.trim() !== "" ? extractErrorLocations(stdoutText, options) : [];
  })();

  const batchErrorLocations: readonly ErrorLocation[] =
    !interactive.active && !running && props.result?.verdict?.level === "error"
      ? extractBatchErrorLocations(props.result, language.fileName, knownFiles)
      : [];

  const interactiveErrorLocationsRef = useRef(interactiveErrorLocations);
  interactiveErrorLocationsRef.current = interactiveErrorLocations;
  const batchErrorLocationsRef = useRef(batchErrorLocations);
  batchErrorLocationsRef.current = batchErrorLocations;

  useEffect(() => {
    if (!interactive.done) {
      lastHighlightedDoneRef.current = null;
      return;
    }
    if (!interactive.active || interactive.running) return;
    if (lastHighlightedDoneRef.current === interactive.done) return;
    lastHighlightedDoneRef.current = interactive.done;
    const first = interactiveErrorLocationsRef.current[0];
    if (first) {
      setErrorMarker({
        file: resolveProjectFile(first.file, language.fileName, extraFilesRef.current),
        line: first.line,
      });
    }
  }, [interactive.active, interactive.done, interactive.running, language.fileName]);

  useEffect(() => {
    if (!props.result) {
      lastHighlightedResultRef.current = null;
      return;
    }
    if (interactive.active || running) return;
    if (lastHighlightedResultRef.current === props.result) return;
    lastHighlightedResultRef.current = props.result;
    const first = batchErrorLocationsRef.current[0];
    if (first) {
      setErrorMarker({
        file: resolveProjectFile(first.file, language.fileName, extraFilesRef.current),
        line: first.line,
      });
    }
  }, [interactive.active, language.fileName, props.result, running]);

  useEffect(() => {
    const pending = pendingJumpRef.current;
    if (!pending || pending.file !== activeFileName) return;
    let rafId = 0;
    let attempts = 0;
    const tryJump = () => {
      if (pendingJumpRef.current !== pending) return;
      if (editorRef.current) {
        pendingJumpRef.current = null;
        editorRef.current.scrollToLine(pending.line, pending.column);
        editorRef.current.focus();
        return;
      }
      if (attempts < 10) {
        attempts += 1;
        rafId = window.requestAnimationFrame(tryJump);
      } else {
        pendingJumpRef.current = null;
      }
    };
    rafId = window.requestAnimationFrame(tryJump);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeFileName]);

  const jumpToLocation = (location: ErrorLocation) => {
    const targetFile = resolveProjectFile(location.file, language.fileName, extraFilesRef.current);
    setErrorMarker({ file: targetFile, line: location.line });
    if (activeFileRef.current === targetFile) {
      pendingJumpRef.current = null;
      editorRef.current?.scrollToLine(location.line, location.column);
      editorRef.current?.focus();
      return;
    }
    pendingJumpRef.current = { file: targetFile, line: location.line, column: location.column };
    setActiveFile(targetFile);
  };

  const setActiveFileContent = (content: string) => {
    if (activeFileRef.current === language.fileName) {
      setText(content);
      return;
    }
    const targetName = activeFileRef.current;
    userEditedSinceSnapshot.current = true;
    setCancelled(false);
    setErrorMarker(null);
    setExtraFiles((current) => current.map((file) => (file.name === targetName ? { name: file.name, content } : file)));
  };

  const updateEditorPrefs = (updater: (current: EditorPrefs) => EditorPrefs) => {
    setEditorPrefs((current) => {
      const next = updater(current);
      saveEditorPrefs(browserPrefsStorage(), next);
      return next;
    });
  };

  const toggleEditorTheme = () => {
    updateEditorPrefs((current) => ({
      ...current,
      theme: current.theme === "dark" ? "light" : "dark",
    }));
  };

  const setEditorFontSize = (fontSize: EditorPrefs["fontSize"]) => {
    updateEditorPrefs((current) => (current.fontSize === fontSize ? current : { ...current, fontSize }));
  };

  const formatActiveFile = () => {
    if (!canFormat || running || activeFileContent.trim() === "") return;
    const formatted = formatCodeSnippet(activeFileContent, activeEditorLanguage);
    if (formatted === null) {
      toast.error("Could not format code — check for syntax errors.");
      return;
    }
    if (formatted !== activeFileContent) {
      setActiveFileContent(formatted);
      toast.success("Code formatted.");
    } else {
      toast.success("Code is already formatted.");
    }
  };

  const downloadProjectZip = () => {
    try {
      const bytes = createProjectZip([
        { name: language.fileName, content: latest.current.text },
        ...extraFilesRef.current,
      ]);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const blob = new Blob([buffer], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = toZipFileName(key);
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create project ZIP archive.");
    }
  };

  const closeAddFile = () => {
    setAddingFile(false);
    setNewFileName("");
    setFileError(null);
  };

  const fileExtension = entryFileExtension(language.fileName);

  const commitNewFile = () => {
    let stem = newFileName.trim();
    if (stem.toLowerCase().endsWith(fileExtension.toLowerCase())) {
      stem = stem.slice(0, -fileExtension.length).trim();
    }
    if (1 + extraFilesRef.current.length >= MAX_PROJECT_FILES) {
      setFileError(`You can have at most ${MAX_PROJECT_FILES} files.`);
      return;
    }
    if (!stem) {
      setFileError("Enter a file name.");
      return;
    }
    const fullName = `${stem}${fileExtension}`;
    if (stem.includes(".") || !isValidProjectFileName(fullName)) {
      setFileError("Use letters, numbers, _, -, or / (no dots or leading '/').");
      return;
    }
    const lower = fullName.toLowerCase();
    const exists =
      language.fileName.toLowerCase() === lower ||
      extraFilesRef.current.some((file) => file.name.toLowerCase() === lower);
    if (exists) {
      setFileError(`"${fullName}" already exists.`);
      return;
    }
    userEditedSinceSnapshot.current = true;
    setExtraFiles((current) => [...current, { name: fullName, content: "" }]);
    setActiveFile(fullName);
    closeAddFile();
  };

  const removeExtraFile = (name: string) => {
    userEditedSinceSnapshot.current = true;
    setExtraFiles((current) => current.filter((file) => file.name !== name));
    setErrorMarker((current) => (current?.file === name ? null : current));
    if (activeFileRef.current === name) {
      setActiveFile(language.fileName);
    }
  };

  const run = () => {
    const action = actionRef.current;
    if (!action || action.disabled || action.running || interactiveRef.current.running) return;
    let parsedArgs: readonly string[];
    try {
      parsedArgs = parseCliArgs(argsTextRef.current);
      setArgsError(null);
    } catch (error) {
      setArgsError(error instanceof Error ? error.message : "Invalid CLI arguments.");
      return;
    }
    pendingJumpRef.current = null;
    setErrorMarker(null);
    const currentExtraFiles = extraFilesRef.current;
    const secondary = latest.current.secondary ?? "";
    const hasExtraFiles = currentExtraFiles.length > 0;
    const hasArgs = parsedArgs.length > 0;
    const hasStdin = secondary.length > 0;

    if (!hasExtraFiles && !hasArgs && hasStdin) {
      interactiveRef.current.reset();
      action.onRun();
      return;
    }
    setCancelled(false);
    interactiveRef.current.start({
      tool: key,
      text: latest.current.text,
      version: versionRef.current,
      files: hasExtraFiles ? currentExtraFiles : undefined,
      args: hasArgs ? parsedArgs : undefined,
      stdin: hasStdin ? secondary : undefined,
      onUnsupportedFallback: () => {
        if (hasExtraFiles || hasArgs) {
          toast.error("Multi-file and CLI argument runs require the streaming execution endpoint.");
          return;
        }
        const fallbackAction = actionRef.current;
        if (fallbackAction && !fallbackAction.disabled && !fallbackAction.running) {
          fallbackAction.onRun();
        }
      },
    });
  };
  const cancel = () => {
    setCancelled(true);
    if (interactiveRef.current.running) {
      interactiveRef.current.cancel();
      return;
    }
    actionRef.current?.onCancel?.();
  };
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    event.stopPropagation();
    run();
  };

  const upload = async (file: File) => {
    if (file.size > MAX_SOURCE_BYTES) {
      toast.error(t("codeRunner.uploadTooLarge", { name: file.name, max: MAX_SOURCE_BYTES / 1024 }));
      return;
    }
    try {
      const loaded = await readTextFileForEditor(file, {
        maxEditableBytes: MAX_SOURCE_BYTES,
        maxLength: MAX_SOURCE_BYTES,
      });
      setActiveFileContent(loaded.text);
    } catch {
      toast.error(t("codeRunner.uploadFailed", { name: file.name }));
    }
  };

  const interactiveVerdict = interactive.done ? describeInteractiveOutcome(interactive.done) : null;
  const verdict = props.result?.verdict;
  const announcement = running
    ? t("codeRunner.running")
    : cancelled
      ? t("codeRunner.cancelled")
      : interactive.active && interactiveVerdict
        ? interactiveVerdict.summary
        : verdict
          ? verdict.labelMessage && t.has(verdict.labelMessage.key)
            ? t(verdict.labelMessage.key, verdict.labelMessage.values)
            : verdict.label
          : "";
  const versionLabel = t("codeRunner.version", { language: props.spec.name.replace(/ Compiler$/, "") });
  const selectedVersion = typeof props.settings.version === "string" ? props.settings.version : language.versionId;
  const blocked = primaryAction?.disabled && !running;

  // Run lives in the page's own top bar, beside Example and Reset.
  const runnable = Boolean(primaryAction) && !primaryAction?.disabled;
  const hasActiveContent = activeFileContent !== "";
  const totalFiles = 1 + extraFiles.length;
  const canAddFile = !running && totalFiles < MAX_PROJECT_FILES;
  const editorToolbar = (
    <TooltipProvider>
      {canFormat ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex" tabIndex={!running && hasActiveContent ? undefined : 0}>
              <Button
                aria-label="Format code"
                disabled={running || !hasActiveContent}
                onClick={formatActiveFile}
                size="icon-xs"
                type="button"
                variant="input-icon"
              >
                <WandSparkles aria-hidden="true" />
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>Format code</TooltipContent>
        </Tooltip>
      ) : null}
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
            aria-label={editorPrefs.theme === "dark" ? "Switch editor to light theme" : "Switch editor to dark theme"}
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
          {editorPrefs.theme === "dark"
            ? "Editor theme: Dark · Click for light"
            : "Editor theme: Light · Click for dark"}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
  const verdictLine = !running
    ? interactive.active && interactiveVerdict?.level === "ok"
      ? `${interactiveVerdict.summary} ${interactiveVerdict.detail}`.trim()
      : !interactive.active && props.result?.verdict?.level === "ok"
        ? `${props.result.verdict.label} ${props.result.verdict.detail ?? ""}`.trim()
        : undefined
    : undefined;
  useEffect(() => {
    onToolbarActionsChange?.({
      primaryActionInWorkspace: true,
      status: verdictLine,
      before: (
        <TooltipProvider>
          {running ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex">
                  <Button aria-busy="true" onClick={cancel} size="xs" type="button" variant="outline">
                    {t("codeRunner.cancel")}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{t("codeRunner.cancelTooltip")}</TooltipContent>
            </Tooltip>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex" tabIndex={runnable ? undefined : 0}>
                  <Button disabled={!runnable} onClick={run} size="xs" type="button">
                    {t("codeRunner.run")}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{t("codeRunner.runTooltip", { shortcut: SHORTCUT })}</TooltipContent>
            </Tooltip>
          )}
        </TooltipProvider>
      ),
    });
    return () => onToolbarActionsChange?.(null);
    // run/cancel read the latest primaryAction through a ref, so only its visible state re-renders the bar.
  }, [onToolbarActionsChange, running, runnable, t, verdictLine]);

  return (
    <div className="flex h-full min-h-0 flex-col" onKeyDownCapture={onKeyDownCapture}>
      <input
        accept={`.${language.fileName.split(".").pop()},text/plain`}
        aria-label={t("upload")}
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void upload(file);
        }}
        ref={fileInput}
        tabIndex={-1}
        type="file"
      />
      <div aria-live="polite" className="sr-only" role="status">
        {announcement}
      </div>
      <SplitStack className="min-h-0 flex-1" defaultSize={60} minSize={35} presentation>
        <WorkspaceSurface
          actions={
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <ToolActionButton
                    action="upload"
                    disabled={running}
                    iconOnly
                    onClick={() => fileInput.current?.click()}
                    type="button"
                  >
                    {t("codeRunner.upload")}
                  </ToolActionButton>
                </TooltipTrigger>
                <TooltipContent>{t("codeRunner.upload")}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <ToolActionButton
                    action="download"
                    disabled={!hasActiveContent}
                    iconOnly
                    onClick={() =>
                      downloadResultContent(
                        activeFileContent,
                        "text/plain",
                        activeFileName.split("/").pop() || language.fileName,
                      )
                    }
                    type="button"
                  >
                    {t("codeRunner.download")}
                  </ToolActionButton>
                </TooltipTrigger>
                <TooltipContent>{`${t("codeRunner.download")} (${activeFileName})`}</TooltipContent>
              </Tooltip>
              {extraFiles.length > 0 ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Download all files as .zip"
                      className="text-muted-foreground"
                      onClick={downloadProjectZip}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <FolderArchive aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Download all files as .zip</TooltipContent>
                </Tooltip>
              ) : null}
            </TooltipProvider>
          }
          className="h-full"
          meta={
            <Select
              aria-label={versionLabel}
              className="w-auto"
              disabled={running || language.versions.length < 2}
              onChange={(event) => onSettingChange("version", event.currentTarget.value)}
              size="xs"
              value={selectedVersion}
            >
              {language.versions.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </Select>
          }
          purpose="editor"
          title={t("codeRunner.editor", { language: language.language })}
        >
          <div className="flex min-h-[41px] shrink-0 flex-col justify-center border-b border-border bg-muted/30 px-2 py-1">
            <div
              className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none]"
              role="tablist"
              aria-label="Project files"
            >
              <button
                aria-selected={activeFileName === language.fileName}
                className={`inline-flex h-7 shrink-0 items-center rounded-md px-2.5 font-mono text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  activeFileName === language.fileName
                    ? "bg-card font-medium text-foreground shadow-xs ring-1 ring-border"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
                onClick={() => setActiveFile(language.fileName)}
                role="tab"
                type="button"
              >
                {language.fileName}
              </button>
              <TooltipProvider>
                {extraFiles.map((file) => {
                  const isSelected = activeFileName === file.name;
                  return (
                    <div
                      className={`inline-flex h-7 shrink-0 items-center rounded-md pl-2.5 pr-1 font-mono text-xs transition-colors ${
                        isSelected
                          ? "bg-card font-medium text-foreground shadow-xs ring-1 ring-border"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                      key={file.name}
                    >
                      <button
                        aria-selected={isSelected}
                        className="outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                        onClick={() => setActiveFile(file.name)}
                        role="tab"
                        type="button"
                      >
                        {file.name}
                      </button>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            aria-label={`Remove ${file.name}`}
                            className="ml-1 size-5 text-muted-foreground hover:text-foreground"
                            disabled={running}
                            onClick={() => removeExtraFile(file.name)}
                            size="icon-xs"
                            type="button"
                            variant="ghost"
                          >
                            <X aria-hidden="true" className="size-3" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{`Remove ${file.name}`}</TooltipContent>
                      </Tooltip>
                    </div>
                  );
                })}
                {addingFile ? (
                  <div className="inline-flex shrink-0 items-center gap-1 pl-1">
                    <div className="relative inline-flex items-center">
                      <Input
                        aria-describedby={fileError ? `${key}-new-file-error` : undefined}
                        aria-invalid={fileError ? true : undefined}
                        aria-label={`New file name (${fileExtension})`}
                        className="w-40 pr-12"
                        code
                        data-suffix="true"
                        onChange={(event) => {
                          setNewFileName(event.currentTarget.value);
                          if (fileError) setFileError(null);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            event.stopPropagation();
                            commitNewFile();
                          } else if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            closeAddFile();
                          }
                        }}
                        placeholder="helper"
                        ref={newFileInputRef}
                        size="xs"
                        spellCheck={false}
                        type="text"
                        value={newFileName}
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute right-2.5 select-none font-mono text-xs text-muted-foreground"
                      >
                        {fileExtension}
                      </span>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label="Confirm add file"
                          onClick={commitNewFile}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <Check aria-hidden="true" className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Add file (Enter)</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label="Cancel add file"
                          onClick={closeAddFile}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <X aria-hidden="true" className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Cancel (Esc)</TooltipContent>
                    </Tooltip>
                  </div>
                ) : (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="inline-flex" tabIndex={canAddFile ? undefined : 0}>
                        <Button
                          aria-label="Add file"
                          className="text-muted-foreground"
                          disabled={!canAddFile}
                          onClick={() => {
                            setFileError(null);
                            setNewFileName("");
                            setAddingFile(true);
                          }}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <Plus aria-hidden="true" className="size-3.5" />
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {totalFiles >= MAX_PROJECT_FILES
                        ? `Maximum ${MAX_PROJECT_FILES} files reached`
                        : "Add file to project"}
                    </TooltipContent>
                  </Tooltip>
                )}
              </TooltipProvider>
            </div>
            {fileError ? (
              <p className="mt-1 px-1 text-xs text-validation" id={`${key}-new-file-error`} role="alert">
                {fileError}
              </p>
            ) : null}
          </div>
          <CodeEditor
            aria-label={`${t("codeRunner.editor", { language: language.language })} (${activeFileName})`}
            className="min-h-0 flex-1"
            editorRef={editorRef}
            editorTheme={editorPrefs.theme}
            errorLine={errorMarker && errorMarker.file === activeFileName ? errorMarker.line : null}
            fadeToolbar
            fontSize={editorPrefs.fontSize}
            ide
            key={activeFileName}
            language={activeEditorLanguage}
            maxLength={MAX_SOURCE_BYTES}
            onChange={setActiveFileContent}
            showLineNumbers
            toolbar={editorToolbar}
            value={activeFileContent}
          />
        </WorkspaceSurface>
        <div className="flex h-full min-h-0 flex-col">
          {blocked && input.text.trim() === "" ? (
            <Muted className="px-4 py-2" role="status">
              {t("codeRun.source.required")}
            </Muted>
          ) : cancelled ? (
            <Muted className="px-4 py-2">{t("codeRunner.cancelled")}</Muted>
          ) : null}
          <SplitStack className="min-h-0 flex-1" defaultSize={65} minSize={25} orientation="vertical">
            {interactive.active ? (
              <InteractiveConsole
                errorLocations={interactiveErrorLocations}
                onJumpToLocation={jumpToLocation}
                state={interactive}
                title={props.spec.labels.result ?? "Result"}
              />
            ) : (
              <div className="flex h-full min-h-0 flex-col">
                {batchErrorLocations.length > 0 ? (
                  <ErrorLocationJumpBar locations={batchErrorLocations} onJump={jumpToLocation} />
                ) : null}
                <div className="min-h-0 flex-1">
                  <ResultSurface
                    error={props.error}
                    renderResult={(result) => <ResultView hideStats result={{ ...result, verdict: undefined }} />}
                    renderResultActions={(result) => {
                      const stats = (result.stats ?? []).map((stat) => ({
                        label:
                          stat.labelMessage && t.has(stat.labelMessage.key) ? t(stat.labelMessage.key) : stat.label,
                        value:
                          stat.valueMessage && t.has(stat.valueMessage.key)
                            ? t(stat.valueMessage.key, stat.valueMessage.values)
                            : stat.value,
                      }));
                      return (
                        <>
                          {stats.length ? (
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    aria-label={stats.map((stat) => `${stat.label}: ${stat.value}`).join(", ")}
                                    className="text-muted-foreground"
                                    size="icon-xs"
                                    type="button"
                                    variant="ghost"
                                  >
                                    <Info aria-hidden="true" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1">
                                    {stats.map((stat) => (
                                      <div className="contents" key={stat.label}>
                                        <dt className="opacity-80">{stat.label}</dt>
                                        <dd className="text-right font-medium">{stat.value}</dd>
                                      </div>
                                    ))}
                                  </dl>
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          ) : null}
                          <ResultActions canCopy canDownload result={result} />
                        </>
                      );
                    }}
                    result={props.result}
                    running={props.running}
                    spec={props.spec}
                    title={props.spec.labels.result}
                  />
                </div>
              </div>
            )}
            <WorkspaceSurface className="h-full" purpose="source" title={t("codeRunner.stdin")}>
              <div className="shrink-0 border-b border-border bg-muted/20 px-4 py-2">
                <div className="flex items-center gap-2">
                  <label className="shrink-0 text-xs font-medium text-muted-foreground" htmlFor={`${key}-args`}>
                    Arguments
                  </label>
                  <Input
                    aria-describedby={argsError ? `${key}-args-error` : undefined}
                    aria-invalid={argsError ? true : undefined}
                    className="flex-1"
                    code
                    disabled={running}
                    id={`${key}-args`}
                    onChange={(event) => {
                      userEditedSinceSnapshot.current = true;
                      setArgsText(event.currentTarget.value);
                      if (argsError) setArgsError(null);
                    }}
                    placeholder='Optional CLI args, e.g. --flag "hello world"'
                    size="xs"
                    spellCheck={false}
                    type="text"
                    value={argsText}
                  />
                </div>
                {argsError ? (
                  <p className="mt-1 text-xs text-validation" id={`${key}-args-error`} role="alert">
                    {argsError}
                  </p>
                ) : null}
              </div>
              <SourceTextarea
                aria-label={t("codeRunner.stdin")}
                className="min-h-0 flex-1"
                id={`${key}-stdin`}
                maxLength={MAX_SOURCE_BYTES}
                onChange={(secondary) => onInputChange({ ...latest.current, secondary })}
                placeholder="Leave empty to type live in the console, or pre-fill lines here for batch stdin."
                value={input.secondary ?? ""}
              />
            </WorkspaceSurface>
          </SplitStack>
        </div>
      </SplitStack>
    </div>
  );
}

export default CodeRunnerWorkspace;

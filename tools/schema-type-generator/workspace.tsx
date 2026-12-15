"use client";

import {
  AlertTriangle,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  Download,
  FileCode2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";

import { CodeEditor } from "@/components/content/CodeEditor";
import { downloadResultContent } from "@/components/ResultView";
import { SplitStack } from "@/components/Stacks";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  Input,
  Muted,
  Popover,
  Select,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkspacePanelHeader,
  toast,
} from "@/components/ui/index.tsx";
import { generateCode, resolveGeneratorOptions } from "./generators";
import {
  computeSchemaStats,
  DEFAULT_GENERATOR_OPTIONS,
  getInputFormatMeta,
  getOutputTargetMeta,
  INPUT_FORMATS,
  OUTPUT_TARGETS,
  STARTER_EXAMPLES,
  type DrizzleDialect,
  type GeneratorOptions,
  type InputFormatOption,
  type NamingStyle,
  type OptionalityMode,
  type OutputTarget,
  type TypeScriptStyle,
} from "./ir";
import { detectInputFormat, formatSourceInput, parseInput } from "./parsers";

function readInputFormatSetting(value: unknown): InputFormatOption {
  if (value === "json" || value === "json-schema" || value === "openapi" || value === "sql") {
    return value;
  }
  return "auto";
}

function readTargetSetting(value: unknown): OutputTarget {
  if (typeof value === "string" && OUTPUT_TARGETS.some((t) => t.id === value)) {
    return value as OutputTarget;
  }
  return "typescript";
}

function readOptionsFromSettings(settings: Readonly<Record<string, unknown>>): GeneratorOptions {
  return resolveGeneratorOptions({
    rootName: typeof settings.rootName === "string" ? settings.rootName : undefined,
    namingStyle: settings.namingStyle as NamingStyle | undefined,
    optionality: settings.optionality as OptionalityMode | undefined,
    tsStyle: settings.tsStyle as TypeScriptStyle | undefined,
    readonly: typeof settings.readonly === "boolean" ? settings.readonly : undefined,
    exportKeyword: typeof settings.exportKeyword === "boolean" ? settings.exportKeyword : undefined,
    drizzleDialect: settings.drizzleDialect as DrizzleDialect | undefined,
  });
}

function countNonDefaultOptions(options: GeneratorOptions, target: OutputTarget): number {
  let count = 0;
  if (options.rootName !== DEFAULT_GENERATOR_OPTIONS.rootName) count += 1;
  if (options.namingStyle !== DEFAULT_GENERATOR_OPTIONS.namingStyle) count += 1;
  if (options.optionality !== DEFAULT_GENERATOR_OPTIONS.optionality) count += 1;
  if (target === "typescript" && options.tsStyle !== DEFAULT_GENERATOR_OPTIONS.tsStyle) count += 1;
  if (options.readonly !== DEFAULT_GENERATOR_OPTIONS.readonly) count += 1;
  if (options.exportKeyword !== DEFAULT_GENERATOR_OPTIONS.exportKeyword) count += 1;
  if (target === "drizzle" && options.drizzleDialect !== DEFAULT_GENERATOR_OPTIONS.drizzleDialect) count += 1;
  return count;
}

export default function SchemaTypeGeneratorWorkspace(props: WorkspaceProps) {
  const defaultStarter = STARTER_EXAMPLES[0];
  const hasSeededRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputFormat, setInputFormat] = useState<InputFormatOption>(() =>
    readInputFormatSetting(props.settings.inputFormat),
  );
  const [target, setTarget] = useState<OutputTarget>(() => readTargetSetting(props.settings.target));
  const [options, setOptions] = useState<GeneratorOptions>(() => readOptionsFromSettings(props.settings));
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimeoutRef = useRef<number | null>(null);

  // Sync when host restores saved settings or applies an example
  useEffect(() => {
    setInputFormat(readInputFormatSetting(props.settings.inputFormat));
    setTarget(readTargetSetting(props.settings.target));
    setOptions(readOptionsFromSettings(props.settings));
  }, [props.settings]);

  // Seed default rich JSON example on first open when empty
  useEffect(() => {
    if (hasSeededRef.current) return;
    hasSeededRef.current = true;
    if (!props.input.text.trim() && !props.hasSavedSnapshot) {
      const seeded = { ...props.input, text: defaultStarter.source };
      props.onInputChange(seeded);
      props.onSeedBaseline?.(seeded);
      if (!props.settings.rootName || props.settings.rootName === DEFAULT_GENERATOR_OPTIONS.rootName) {
        setOptions((prev) => ({ ...prev, rootName: defaultStarter.rootName }));
        props.onSettingChange("rootName", defaultStarter.rootName);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  const sourceText = props.input.text;
  const detected = useMemo(() => detectInputFormat(sourceText), [sourceText]);

  const parseResult = useMemo(() => {
    if (!sourceText.trim()) return null;
    return parseInput(sourceText, inputFormat, options.rootName);
  }, [sourceText, inputFormat, options.rootName]);

  const generatedOutput = useMemo(() => {
    if (!parseResult || !parseResult.ok) return "";
    return generateCode(parseResult.ir, target, options);
  }, [parseResult, target, options]);

  const stats = useMemo(() => {
    if (!parseResult || !parseResult.ok) return null;
    return computeSchemaStats(parseResult.ir);
  }, [parseResult]);

  const activeInputFormat = parseResult ? parseResult.format : detected.format;
  const activeSyntaxLanguage = parseResult ? parseResult.syntaxLanguage : detected.syntaxLanguage;
  const activeFormatMeta = getInputFormatMeta(activeInputFormat);
  const targetMeta = getOutputTargetMeta(target);
  const outputLineCount = generatedOutput ? generatedOutput.split("\n").length : 0;
  const warnings = parseResult?.ok ? parseResult.ir.warnings : [];
  const modifiedOptionsCount = countNonDefaultOptions(options, target);

  // Stable reset handler so top toolbar Reset clears in place without remounting/re-seeding
  const resetHandlerRef = useRef<() => void>(() => {});
  resetHandlerRef.current = () => {
    hasSeededRef.current = true;
    setOptionsOpen(false);
    setCopied(false);
    if (copyTimeoutRef.current !== null) {
      window.clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = null;
    }
    props.onInputChange({ ...props.input, text: "", files: [] });
    setInputFormat("auto");
    props.onSettingChange("inputFormat", "auto");
    setOptions(DEFAULT_GENERATOR_OPTIONS);
    for (const [key, value] of Object.entries(DEFAULT_GENERATOR_OPTIONS)) {
      props.onSettingChange(key, value);
    }
  };

  // Sync live status, file metadata, and Examples/Reset hooks to host workbench chrome
  const onToolbarActionsChange = props.onToolbarActionsChange;
  const onSettingChange = props.onSettingChange;
  useEffect(() => {
    if (!onToolbarActionsChange) return;
    const statusText = stats
      ? `${activeFormatMeta.label} → ${targetMeta.label} · ${stats.modelCount} ${stats.modelCount === 1 ? "model" : "models"}${
          stats.enumCount > 0 ? `, ${stats.enumCount} ${stats.enumCount === 1 ? "enum" : "enums"}` : ""
        } · ${stats.fieldCount} ${stats.fieldCount === 1 ? "field" : "fields"}`
      : undefined;
    const statusMeta =
      outputLineCount > 0 || warnings.length > 0 ? (
        <span className="inline-flex items-center gap-2 font-mono tabular-nums">
          {warnings.length > 0 ? (
            <>
              <span className="inline-flex items-center gap-1 font-sans font-medium text-warning">
                <AlertTriangle aria-hidden="true" className="size-3" />
                <span>
                  {warnings.length} {warnings.length === 1 ? "warning" : "warnings"}
                </span>
              </span>
              <span aria-hidden="true" className="text-border">
                ·
              </span>
            </>
          ) : null}
          <span>{targetMeta.downloadName}</span>
          {outputLineCount > 0 ? (
            <>
              <span aria-hidden="true" className="text-border">
                ·
              </span>
              <span>
                {outputLineCount} {outputLineCount === 1 ? "line" : "lines"}
              </span>
            </>
          ) : null}
        </span>
      ) : undefined;
    onToolbarActionsChange({
      exampleLabel: "Examples",
      onExample: () => {
        setInputFormat("auto");
        onSettingChange("inputFormat", "auto");
      },
      onReset: () => resetHandlerRef.current(),
      primaryActionInWorkspace: true,
      status: statusText,
      statusMeta,
    });
    return () => onToolbarActionsChange(null);
  }, [
    onToolbarActionsChange,
    onSettingChange,
    stats,
    activeFormatMeta.label,
    targetMeta.label,
    targetMeta.downloadName,
    outputLineCount,
    warnings.length,
  ]);

  function updateInputFormat(next: InputFormatOption) {
    setInputFormat(next);
    props.onSettingChange("inputFormat", next);
  }

  function updateTarget(next: OutputTarget) {
    setTarget(next);
    props.onSettingChange("target", next);
  }

  function updateOption<K extends keyof GeneratorOptions>(key: K, value: GeneratorOptions[K]) {
    setOptions((prev) => ({ ...prev, [key]: value }));
    props.onSettingChange(key, value);
  }

  function handleResetOptions() {
    setOptions(DEFAULT_GENERATOR_OPTIONS);
    for (const [key, value] of Object.entries(DEFAULT_GENERATOR_OPTIONS)) {
      props.onSettingChange(key, value);
    }
    toast.success("Generator options reset to defaults.");
  }

  function handleFormatInput() {
    const formatted = formatSourceInput(sourceText, activeInputFormat, activeSyntaxLanguage);
    if (!formatted.ok) {
      toast.error(formatted.message);
      return;
    }
    props.onInputChange({ ...props.input, text: formatted.text });
    toast.success("Input formatted.");
  }

  async function handlePasteInput() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        toast.info("Clipboard is empty.");
        return;
      }
      props.onInputChange({ ...props.input, text });
      toast.success("Pasted from clipboard.");
    } catch {
      toast.error("Clipboard read was blocked by your browser. Paste directly into the editor.");
    }
  }

  function handleUploadClick() {
    fileInputRef.current?.click();
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 1_048_576) {
      toast.error("File exceeds 1 MB limit.");
      return;
    }
    try {
      const text = await file.text();
      props.onInputChange({ ...props.input, text, files: [file] });
      toast.success(`Loaded ${file.name}`);
    } catch {
      toast.error(`Could not read ${file.name}.`);
    }
  }

  async function handleCopyOutput() {
    if (!generatedOutput) return;
    try {
      await navigator.clipboard.writeText(generatedOutput);
      setCopied(true);
      if (copyTimeoutRef.current !== null) window.clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = window.setTimeout(() => setCopied(false), 1800);
      toast.success(`Copied ${targetMeta.label} code.`);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  function handleDownloadOutput() {
    if (!generatedOutput) return;
    downloadResultContent(generatedOutput, "text/plain;charset=utf-8", targetMeta.downloadName);
    toast.success(`Downloaded ${targetMeta.downloadName}`);
  }

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-0 flex-col bg-card text-foreground">
        <input
          accept=".json,.yaml,.yml,.sql,.ddl,.txt"
          aria-label="Upload schema file"
          className="hidden"
          onChange={(e) => void handleFileChange(e)}
          ref={fileInputRef}
          type="file"
        />

        {/* Edge-to-edge resizable 50/50 split workbench */}
        <div className="min-h-0 flex-1 overflow-hidden">
          <SplitStack
            className="h-full"
            defaultSize={50}
            maxSize={75}
            minSize={25}
            orientation="horizontal"
            presentation
            storageKey="canopy:schema-type-split"
          >
            {/* LEFT PANE: Input Schema / Payload */}
            <section aria-label="Schema input pane" className="flex h-full min-h-0 min-w-0 flex-col bg-card">
              <WorkspacePanelHeader
                actions={
                  <>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          disabled={!sourceText.trim()}
                          onClick={handleFormatInput}
                          size="xs"
                          type="button"
                          variant="ghost"
                        >
                          <Sparkles aria-hidden="true" className="size-3.5" />
                          <span className="hidden sm:inline">Format</span>
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Format input source</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label="Paste from clipboard"
                          onClick={() => void handlePasteInput()}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <ClipboardPaste aria-hidden="true" className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Paste from clipboard</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label="Upload schema file"
                          onClick={handleUploadClick}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <Upload aria-hidden="true" className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Upload .json, .yaml, or .sql file</TooltipContent>
                    </Tooltip>
                  </>
                }
                aria-label="Input schema toolbar"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <div className="w-[120px] shrink-0">
                    <Select
                      aria-label="Input schema format"
                      onChange={(event) => updateInputFormat(event.target.value as InputFormatOption)}
                      size="xs"
                      value={inputFormat}
                    >
                      <option value="auto">Auto</option>
                      {INPUT_FORMATS.map((fmt) => (
                        <option key={fmt.id} value={fmt.id}>
                          {fmt.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {inputFormat === "auto" && sourceText.trim() ? (
                    <Badge
                      className="hidden max-w-[116px] min-w-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-medium @[360px]:inline-flex"
                      variant="tag"
                    >
                      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
                      <span className="truncate">{activeFormatMeta.shortLabel}</span>
                    </Badge>
                  ) : null}
                </div>
              </WorkspacePanelHeader>

              {/* Inline non-intrusive parse error banner */}
              {parseResult && !parseResult.ok ? (
                <div
                  className="flex shrink-0 items-start gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive"
                  role="alert"
                >
                  <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                  <div className="min-w-0 flex-1 leading-relaxed">
                    {parseResult.error.line ? (
                      <span className="mr-1.5 inline-flex items-center rounded-md border border-destructive/30 bg-card px-1.5 py-0.2 font-mono text-[11px] font-semibold">
                        {parseResult.error.column
                          ? `Line ${parseResult.error.line}, Col ${parseResult.error.column}`
                          : `Line ${parseResult.error.line}`}
                      </span>
                    ) : null}
                    <span className="break-words">{parseResult.error.message}</span>
                  </div>
                </div>
              ) : null}

              {/* Source Editor */}
              <div className="min-h-0 flex-1 overflow-hidden">
                <CodeEditor
                  aria-label="Input schema or sample payload"
                  errorLine={parseResult && !parseResult.ok ? (parseResult.error.line ?? null) : null}
                  fadeToolbar
                  language={activeSyntaxLanguage}
                  onChange={(nextText) => props.onInputChange({ ...props.input, text: nextText })}
                  placeholder="Paste JSON, OpenAPI, or SQL DDL…"
                  showLineNumbers
                  value={sourceText}
                />
              </div>
            </section>

            {/* RIGHT PANE: Generated Output */}
            <section aria-label="Generated types output pane" className="flex h-full min-h-0 min-w-0 flex-col bg-card">
              <WorkspacePanelHeader
                actions={
                  <>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          disabled={!generatedOutput}
                          onClick={() => void handleCopyOutput()}
                          size="xs"
                          type="button"
                          variant="outline"
                        >
                          {copied ? (
                            <Check aria-hidden="true" className="size-3.5 text-success" />
                          ) : (
                            <Copy aria-hidden="true" className="size-3.5" />
                          )}
                          <span>{copied ? "Copied" : "Copy"}</span>
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Copy generated {targetMeta.label} code</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          disabled={!generatedOutput}
                          onClick={handleDownloadOutput}
                          size="xs"
                          type="button"
                          variant="outline"
                        >
                          <Download aria-hidden="true" className="size-3.5" />
                          <span className="hidden sm:inline">Download</span>
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Download as {targetMeta.downloadName}</TooltipContent>
                    </Tooltip>

                    <Popover.Root onOpenChange={setOptionsOpen} open={optionsOpen}>
                      <Popover.Trigger asChild>
                        <Button size="xs" type="button" variant="outline">
                          <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                          <span>Options</span>
                          {modifiedOptionsCount > 0 ? (
                            <span className="inline-flex size-4 items-center justify-center rounded-md bg-accent font-mono text-[10px] font-semibold text-primary">
                              {modifiedOptionsCount}
                            </span>
                          ) : null}
                          <ChevronDown aria-hidden="true" className="size-3 opacity-70" />
                        </Button>
                      </Popover.Trigger>
                      <Popover.Portal>
                        <Popover.Content
                          align="end"
                          className="z-50 w-72 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-md outline-none"
                          collisionPadding={16}
                          sideOffset={6}
                        >
                          <div className="flex items-center justify-between border-b border-border bg-muted/30 px-3 py-2">
                            <span className="text-xs font-semibold text-foreground">Codegen Options</span>
                            <Button onClick={handleResetOptions} size="xs" type="button" variant="ghost">
                              <RotateCcw aria-hidden="true" className="size-3" />
                              <span>Reset</span>
                            </Button>
                          </div>

                          <div className="space-y-2.5 p-3">
                            {/* Root Type Name */}
                            <div className="space-y-1">
                              <label
                                className="block text-[11px] font-medium text-muted-foreground"
                                htmlFor="stg-root-name"
                              >
                                Root type name
                              </label>
                              <Input
                                code
                                id="stg-root-name"
                                onChange={(e) => updateOption("rootName", e.target.value)}
                                placeholder="Root"
                                size="xs"
                                value={options.rootName}
                              />
                            </div>

                            {/* Naming Style & Optionality */}
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <label
                                  className="block text-[11px] font-medium text-muted-foreground"
                                  htmlFor="stg-naming-style"
                                >
                                  Naming style
                                </label>
                                <Select
                                  id="stg-naming-style"
                                  onChange={(e) => updateOption("namingStyle", e.target.value as NamingStyle)}
                                  size="xs"
                                  value={options.namingStyle}
                                >
                                  <option value="preserve">Preserve</option>
                                  <option value="camelCase">camelCase</option>
                                  <option value="snake_case">snake_case</option>
                                </Select>
                              </div>

                              <div className="space-y-1">
                                <label
                                  className="block text-[11px] font-medium text-muted-foreground"
                                  htmlFor="stg-optionality"
                                >
                                  Optionality
                                </label>
                                <Select
                                  id="stg-optionality"
                                  onChange={(e) => updateOption("optionality", e.target.value as OptionalityMode)}
                                  size="xs"
                                  value={options.optionality}
                                >
                                  <option value="infer">Infer</option>
                                  <option value="all-optional">All optional</option>
                                  <option value="all-required">All required</option>
                                </Select>
                              </div>
                            </div>

                            {/* Target-specific option: TypeScript style */}
                            {target === "typescript" ? (
                              <div className="space-y-1">
                                <label
                                  className="block text-[11px] font-medium text-muted-foreground"
                                  htmlFor="stg-ts-style"
                                >
                                  TypeScript style
                                </label>
                                <Select
                                  id="stg-ts-style"
                                  onChange={(e) => updateOption("tsStyle", e.target.value as TypeScriptStyle)}
                                  size="xs"
                                  value={options.tsStyle}
                                >
                                  <option value="interface">interface</option>
                                  <option value="type">type</option>
                                </Select>
                              </div>
                            ) : null}

                            {/* Target-specific option: Drizzle dialect */}
                            {target === "drizzle" ? (
                              <div className="space-y-1">
                                <label
                                  className="block text-[11px] font-medium text-muted-foreground"
                                  htmlFor="stg-drizzle-dialect"
                                >
                                  Drizzle dialect
                                </label>
                                <Select
                                  id="stg-drizzle-dialect"
                                  onChange={(e) => updateOption("drizzleDialect", e.target.value as DrizzleDialect)}
                                  size="xs"
                                  value={options.drizzleDialect}
                                >
                                  <option value="pg">PostgreSQL</option>
                                  <option value="sqlite">SQLite</option>
                                </Select>
                              </div>
                            ) : null}

                            {/* Toggles */}
                            <div className="space-y-2 border-t border-border pt-2">
                              <div className="flex items-center justify-between gap-2.5">
                                <div className="min-w-0">
                                  <label
                                    className="block text-xs font-medium text-foreground"
                                    htmlFor="stg-readonly-toggle"
                                  >
                                    Readonly / Strict
                                  </label>
                                  <Caption className="block text-[11px] text-muted-foreground">
                                    Immutable fields &amp; strict unknown-key checks
                                  </Caption>
                                </div>
                                <Switch
                                  checked={options.readonly}
                                  id="stg-readonly-toggle"
                                  onCheckedChange={(checked) => updateOption("readonly", checked)}
                                  size="xs"
                                />
                              </div>

                              <div className="flex items-center justify-between gap-2.5">
                                <div className="min-w-0">
                                  <label
                                    className="block text-xs font-medium text-foreground"
                                    htmlFor="stg-export-toggle"
                                  >
                                    Export keyword
                                  </label>
                                  <Caption className="block text-[11px] text-muted-foreground">
                                    Prefix declarations with export / pub
                                  </Caption>
                                </div>
                                <Switch
                                  checked={options.exportKeyword}
                                  id="stg-export-toggle"
                                  onCheckedChange={(checked) => updateOption("exportKeyword", checked)}
                                  size="xs"
                                />
                              </div>
                            </div>
                          </div>
                        </Popover.Content>
                      </Popover.Portal>
                    </Popover.Root>
                  </>
                }
                aria-label="Output target toolbar"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <div className="w-[184px] shrink-0">
                    <Select
                      aria-label="Output target language"
                      onChange={(event) => updateTarget(event.target.value as OutputTarget)}
                      size="xs"
                      value={target}
                    >
                      {OUTPUT_TARGETS.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {warnings.length > 0 ? (
                    <Popover.Root>
                      <Popover.Trigger asChild>
                        <Button
                          aria-label={`${warnings.length} conversion ${warnings.length === 1 ? "warning" : "warnings"}`}
                          className="border-warning/40 bg-warning/10 text-warning hover:bg-warning/15"
                          size="xs"
                          type="button"
                          variant="outline"
                        >
                          <AlertTriangle aria-hidden="true" className="size-3" />
                          <span className="font-mono tabular-nums">{warnings.length}</span>
                        </Button>
                      </Popover.Trigger>
                      <Popover.Portal>
                        <Popover.Content
                          align="start"
                          className="z-50 w-72 overflow-hidden rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-md outline-none"
                          collisionPadding={16}
                          sideOffset={6}
                        >
                          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-warning">
                            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
                            <span>
                              {warnings.length} {warnings.length === 1 ? "Warning" : "Warnings"}
                            </span>
                          </div>
                          <ul className="max-h-48 space-y-1.5 overflow-y-auto text-xs leading-relaxed text-muted-foreground">
                            {warnings.map((warning, index) => (
                              <li key={`${index}-${warning}`}>{warning}</li>
                            ))}
                          </ul>
                        </Popover.Content>
                      </Popover.Portal>
                    </Popover.Root>
                  ) : null}
                </div>
              </WorkspacePanelHeader>

              {/* Output Code Viewer */}
              <div className="min-h-0 flex-1 overflow-hidden">
                {generatedOutput ? (
                  <CodeEditor
                    aria-label={`Generated ${targetMeta.label} output`}
                    fadeToolbar
                    language={targetMeta.highlightLanguage}
                    readOnly
                    showLineNumbers
                    value={generatedOutput}
                  />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                    <FileCode2 aria-hidden="true" className="size-7 text-muted-foreground/60" />
                    <Muted className="max-w-sm text-xs">
                      {!sourceText.trim()
                        ? "Paste JSON, JSON Schema, OpenAPI, or SQL DDL—or choose an example—to generate types."
                        : "Fix the syntax issue in the input pane to regenerate output."}
                    </Muted>
                  </div>
                )}
              </div>
            </section>
          </SplitStack>
        </div>
      </div>
    </TooltipProvider>
  );
}

"use client";

import "katex/dist/katex.min.css";

import { Check, ChevronDown, Copy, Download, Image as ImageIcon, RotateCcw } from "lucide-react";
import { type ChangeEvent, type CSSProperties, useRef, useState } from "react";

import { DesignRange } from "@/app/devtools/components/color-design/DesignWorkspace";
import { downloadResultContent } from "@/components/ResultView";
import { SettingsStack, SplitStack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Alert,
  AlertDescription,
  Button,
  Caption,
  ColorControl,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FieldRoot as Field,
  FieldLabel,
  Muted,
  Select,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  ToolActionButton,
  ToolOptionsPanel,
  toast,
} from "@/components/ui/index.tsx";
import {
  buildEquationSvg,
  DEFAULT_LATEX_SETTINGS,
  exportEquationPng,
  LATEX_STARTER_EXAMPLES,
  MATH_BACKGROUND_HEX,
  MATH_PALETTE_GROUPS,
  parseLatexSettings,
  renderLatexExpression,
  type MathBackground,
  type RenderedLatex,
} from "./model";

const TRANSPARENT_CHECKERBOARD: CSSProperties = {
  backgroundColor: "#f8fafc",
  backgroundImage:
    "linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)",
  backgroundSize: "18px 18px",
  backgroundPosition: "0 0, 0 9px, 9px -9px, -9px 0",
};

function previewStageStyle(bg: MathBackground): CSSProperties {
  if (bg === "transparent") return TRANSPARENT_CHECKERBOARD;
  return { backgroundColor: MATH_BACKGROUND_HEX[bg] ?? "#ffffff" };
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 100);
}

export default function LatexEditorWorkspace(props: WorkspaceProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mathBoxRef = useRef<HTMLDivElement>(null);
  const [activeGroup, setActiveGroup] = useState(MATH_PALETTE_GROUPS[0].id);
  const [copiedKind, setCopiedKind] = useState<"latex" | "mathml" | null>(null);
  const [exportingPng, setExportingPng] = useState(false);

  const settings = parseLatexSettings(props.settings);
  const hasInput = props.input.text.trim().length > 0;
  const activeExpression = hasInput ? props.input.text : LATEX_STARTER_EXAMPLES[0].latex;

  let rendered: RenderedLatex | null = null;
  let syntaxError = "";
  try {
    rendered = renderLatexExpression(activeExpression, settings);
  } catch (error) {
    syntaxError = error instanceof Error ? error.message : "Invalid LaTeX expression.";
  }

  function insertSnippet(snippet: string) {
    const current = props.input.text;
    const node = textareaRef.current;
    if (!node) {
      props.onInputChange({ ...props.input, text: current ? `${current} ${snippet}` : snippet });
      return;
    }
    const start = node.selectionStart ?? current.length;
    const end = node.selectionEnd ?? current.length;
    const next = `${current.slice(0, start)}${snippet}${current.slice(end)}`;
    props.onInputChange({ ...props.input, text: next });
    window.requestAnimationFrame(() => {
      node.focus();
      const caret = start + snippet.length;
      node.setSelectionRange(caret, caret);
    });
  }

  function measureEquationDimensions(): { width: number; height: number } {
    const box = mathBoxRef.current?.getBoundingClientRect();
    if (box && box.width > 0 && box.height > 0) {
      return {
        width: Math.ceil(box.width + 64),
        height: Math.ceil(box.height + 48),
      };
    }
    return { width: 480, height: 140 };
  }

  async function handleCopyText(kind: "latex" | "mathml", content: string, label: string) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedKind(kind);
      toast.success(`Copied ${label} to clipboard.`);
      window.setTimeout(() => setCopiedKind(null), 1800);
    } catch {
      toast.error("Could not access the clipboard.");
    }
  }

  function handleDownloadSvg() {
    if (!rendered) return;
    const dimensions = measureEquationDimensions();
    const svg = buildEquationSvg(rendered.mathml, settings, dimensions, activeExpression);
    downloadResultContent(svg, "image/svg+xml;charset=utf-8", "equation.svg");
  }

  async function handleDownloadPng() {
    if (!rendered || exportingPng) return;
    setExportingPng(true);
    try {
      const dimensions = measureEquationDimensions();
      const svg = buildEquationSvg(rendered.mathml, settings, dimensions, activeExpression);
      const blob = await exportEquationPng(svg, settings, dimensions, activeExpression.trim(), 3);
      downloadBlob(blob, "equation.png");
      toast.success("Downloaded high-resolution PNG.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export PNG.");
    } finally {
      setExportingPng(false);
    }
  }

  async function handlePasteLatex() {
    try {
      const text = await navigator.clipboard.readText();
      props.onInputChange({ ...props.input, files: [], text: text.slice(0, 32768) });
    } catch {
      toast.error("Could not read from the clipboard.");
    }
  }

  async function handleUploadLatex(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 256 * 1024) {
      toast.error("TeX file must be 256 KB or smaller.");
      return;
    }
    try {
      const text = await file.text();
      props.onInputChange({ ...props.input, files: [file], text: text.slice(0, 32768) });
    } catch {
      toast.error(`Could not read ${file.name}.`);
    }
  }

  function resetSettings() {
    props.onSettingChange("displayMode", DEFAULT_LATEX_SETTINGS.displayMode);
    props.onSettingChange("fontSize", DEFAULT_LATEX_SETTINGS.fontSize);
    props.onSettingChange("textColor", DEFAULT_LATEX_SETTINGS.textColor);
    props.onSettingChange("backgroundColor", DEFAULT_LATEX_SETTINGS.backgroundColor);
  }

  const currentPalette = MATH_PALETTE_GROUPS.find((group) => group.id === activeGroup) ?? MATH_PALETTE_GROUPS[0];

  return (
    <SettingsStack className="h-full" collapsible defaultSize={76} minSize={68}>
      <SplitStack className="h-full" defaultSize={48} minSize={30} presentation>
        <WorkspaceSurface
          actions={
            <>
              <input
                accept=".tex,.latex,.txt,text/plain"
                aria-label="Upload LaTeX file"
                className="sr-only"
                disabled={props.disabled}
                onChange={(event) => void handleUploadLatex(event)}
                ref={fileInputRef}
                tabIndex={-1}
                type="file"
              />
              <ToolActionButton
                action="paste"
                disabled={props.disabled}
                onClick={() => void handlePasteLatex()}
                type="button"
              >
                Paste
              </ToolActionButton>
              <ToolActionButton
                action="upload"
                disabled={props.disabled}
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                Upload
              </ToolActionButton>
            </>
          }
          className="h-full min-h-0"
          contentClassName="min-h-0 flex-1"
          purpose="editor"
          title="LaTeX Expression & Math Palette"
        >
          <div className="flex flex-col gap-2 border-b border-border bg-muted/30 px-3 py-2">
            <Tabs onValueChange={setActiveGroup} value={activeGroup}>
              <TabsList variant="pills">
                {MATH_PALETTE_GROUPS.map((group) => (
                  <TabsTrigger key={group.id} value={group.id}>
                    {group.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            <div aria-label={currentPalette.label} className="flex flex-wrap gap-1.5" role="toolbar">
              {currentPalette.items.map((item) => (
                <Button
                  aria-label={`Insert ${item.label}`}
                  className="font-mono"
                  disabled={props.disabled}
                  key={item.label}
                  onClick={() => insertSnippet(item.snippet)}
                  size="xs"
                  variant="outline"
                >
                  {item.symbol}
                </Button>
              ))}
            </div>
          </div>

          <Textarea
            aria-label="LaTeX expression"
            className="min-h-0 flex-1 resize-none rounded-none border-0 bg-transparent px-4 py-3 font-mono text-sm leading-relaxed shadow-none focus-visible:border-transparent focus-visible:ring-0"
            disabled={props.disabled}
            maxLength={32768}
            onChange={(event) => props.onInputChange({ ...props.input, text: event.target.value })}
            placeholder="Type LaTeX math here, e.g. x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}"
            ref={textareaRef}
            spellCheck={false}
            value={props.input.text}
          />
        </WorkspaceSurface>

        <WorkspaceSurface
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                onClick={() => void handleCopyText("latex", activeExpression.trim(), "LaTeX")}
                size="xs"
                variant="outline"
              >
                {copiedKind === "latex" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copiedKind === "latex" ? "Copied LaTeX" : "Copy LaTeX"}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button disabled={!rendered || exportingPng} size="xs" variant="default">
                    <Download aria-hidden="true" />
                    {exportingPng ? "Exporting…" : "Export"}
                    <ChevronDown aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    disabled={!rendered}
                    onSelect={() => rendered && void handleCopyText("mathml", rendered.mathml, "MathML")}
                  >
                    <Copy aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    {copiedKind === "mathml" ? "Copied MathML" : "Copy MathML"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={!rendered} onSelect={handleDownloadSvg}>
                    <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    Download SVG
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!rendered || exportingPng} onSelect={() => void handleDownloadPng()}>
                    <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    Download PNG
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          }
          className="h-full min-h-0"
          contentClassName="min-h-0 flex-1"
          purpose="preview"
          title="Live Equation Preview"
        >
          <div
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-6"
            style={previewStageStyle(settings.backgroundColor)}
          >
            {syntaxError ? (
              <div className="w-full max-w-xl">
                <Alert variant="destructive">
                  <AlertDescription>{syntaxError}</AlertDescription>
                </Alert>
              </div>
            ) : rendered ? (
              <div
                aria-label="Rendered mathematical equation"
                className="inline-block max-w-full overflow-x-auto px-4 py-2"
                dangerouslySetInnerHTML={{ __html: rendered.html }}
                ref={mathBoxRef}
                style={{
                  color: settings.textColor,
                  fontSize: `${settings.fontSize}px`,
                }}
              />
            ) : null}

            {!hasInput && !syntaxError ? (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-card/95 px-3 py-1 text-xs text-muted-foreground shadow-xs">
                Showing sample formula — edit on the left or insert symbols
              </div>
            ) : null}
          </div>
        </WorkspaceSurface>
      </SplitStack>

      <ToolOptionsPanel
        action={
          <Button className="w-full" disabled={props.disabled} onClick={resetSettings} size="xs" variant="outline">
            <RotateCcw aria-hidden="true" />
            Reset style
          </Button>
        }
        className="h-full min-h-0 min-w-0 overflow-y-auto bg-card"
        stickyAction
        title="Equation Style"
        variant="plain"
      >
        <div className="flex flex-col gap-5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <FieldLabel htmlFor="latex-display-mode">Display mode</FieldLabel>
              <Muted className="text-xs text-muted-foreground">
                Render centered block math with full-height operators.
              </Muted>
            </div>
            <Switch
              checked={settings.displayMode}
              disabled={props.disabled}
              id="latex-display-mode"
              onCheckedChange={(checked) => props.onSettingChange("displayMode", checked)}
              size="sm"
            />
          </div>

          <DesignRange
            disabled={props.disabled}
            label="Font size"
            max={48}
            min={16}
            onChange={(value) => props.onSettingChange("fontSize", value)}
            step={1}
            suffix="px"
            value={settings.fontSize}
          />

          <ColorControl
            disabled={props.disabled}
            label="Equation color"
            layout="stacked"
            onChange={(color) => props.onSettingChange("textColor", color)}
            value={settings.textColor}
          />

          <Field>
            <FieldLabel htmlFor="latex-background">Background</FieldLabel>
            <Select
              disabled={props.disabled}
              id="latex-background"
              onChange={(event) => props.onSettingChange("backgroundColor", event.target.value)}
              value={settings.backgroundColor}
            >
              <option value="transparent">Transparent</option>
              <option value="white">White</option>
              <option value="cream">Warm Cream</option>
            </Select>
          </Field>

          {rendered ? (
            <div className="overflow-hidden rounded-xl border border-border bg-muted/30">
              <div className="flex items-center justify-between border-b border-border/70 px-3.5 py-2">
                <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Expression summary
                </span>
                <span className="rounded-md bg-card px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border">
                  {settings.displayMode ? "Block" : "Inline"}
                </span>
              </div>
              <div className="grid grid-cols-2 divide-x divide-border/70">
                <div className="px-3.5 py-2.5">
                  <div className="text-lg leading-tight font-semibold text-foreground tabular-nums">
                    {rendered.commandCount}
                  </div>
                  <Caption className="mt-0.5 block text-xs text-muted-foreground">Commands</Caption>
                </div>
                <div className="px-3.5 py-2.5">
                  <div className="text-lg leading-tight font-semibold text-foreground tabular-nums">
                    {activeExpression.trim().length}
                  </div>
                  <Caption className="mt-0.5 block text-xs text-muted-foreground">Characters</Caption>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </ToolOptionsPanel>
    </SettingsStack>
  );
}

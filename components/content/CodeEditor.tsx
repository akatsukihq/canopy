"use client";

import dynamic from "next/dynamic";
import { WandSparkles, WrapText } from "lucide-react";
import { useState, type AriaAttributes, type CSSProperties, type ReactNode, type Ref } from "react";

import { Button } from "@/components/ui/components/button.tsx";
import { toast } from "@/components/ui/components/toast.tsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/components/tooltip.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { canFormatCodeLanguage, formatCodeSnippet } from "@/lib/devtools/shared/code-format";

export interface CodeEditorHandle {
  focus(): void;
  /** Replace the selection (or insert at the cursor) as a normal user edit, then focus. */
  insertText(text: string): void;
  readonly scrollDOM: HTMLElement;
  scrollToLine(line: number, column?: number): void;
}

/** Run affordances: a button beside each runnable range and a context menu with run and edit actions. */
export interface CodeEditorRunActions {
  /** Character ranges that can run on their own, e.g. one SQL statement each. */
  find(source: string): readonly { readonly from: number; readonly to: number }[];
  onRun(range: { readonly from: number; readonly to: number }): void;
  onRunAll(): void;
  /** Optional: show how a range would execute, without running it for real. */
  onExplain?(range: { readonly from: number; readonly to: number }, mode: "plan" | "bytecode"): void;
  labels: {
    run: string;
    runStatement: string;
    runSelection: string;
    runAll: string;
    explain?: string;
    explainPlan?: string;
    cut: string;
    copy: string;
    paste: string;
    selectAll: string;
  };
}

export interface CodeEditorProps extends Pick<
  AriaAttributes,
  "aria-label" | "aria-labelledby" | "aria-describedby" | "aria-invalid"
> {
  value: string;
  language: string;
  onChange?: (value: string) => void;
  id?: string;
  className?: string;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  maxLength?: number;
  placeholder?: string;
  showLineNumbers?: boolean;
  colorPreviews?: boolean;
  /** Render simple ICU arguments like `{name}` as atomic chips; the text itself is unchanged. */
  placeholderChips?: boolean;
  wrap?: "soft" | "hard" | "off";
  onCaretChange?: (position: { line: number; column: number }) => void;
  onScroll?: (scroller: HTMLElement) => void;
  /** Extra buttons shown beside the wrap toggle. */
  toolbar?: ReactNode;
  /** Softly fade scrolled content behind the top-right toolbar so text never collides with controls. */
  fadeToolbar?: boolean;
  /** Optional custom formatter callback (overrides built-in language formatting). */
  onFormat?: () => void;
  /** Show the built-in inline Format button when editable and formattable (default: true). */
  showFormat?: boolean;
  editorRef?: Ref<CodeEditorHandle>;
  scrollRef?: Ref<HTMLElement>;
  searchQuery?: string;
  activeMatch?: { from: number; to: number };
  /** VS Code-style hover docs, go-to-definition, signature help and, for JS/TS, type checking. */
  ide?: boolean;
  runActions?: CodeEditorRunActions;
  editorTheme?: "light" | "dark";
  /** Override editor code font size in CSS pixels (clamped to 11–22). */
  fontSize?: number;
  /** 1-based line number to highlight as an error line. */
  errorLine?: number | null;
}

const LazyCodeEditor = dynamic(() => import("./CodeEditorImpl"), {
  ssr: false,
  loading: () => (
    <div className="p-4 text-sm text-muted-foreground" role="status">
      Loading editor…
    </div>
  ),
});

const MIN_EDITOR_FONT_SIZE = 11;
const MAX_EDITOR_FONT_SIZE = 22;

export function CodeEditor({
  className,
  toolbar,
  fadeToolbar = false,
  editorTheme,
  fontSize,
  errorLine,
  onFormat,
  showFormat,
  ...props
}: CodeEditorProps) {
  const [wrapOverride, setWrapOverride] = useState<boolean | null>(null);
  const language = props.language.trim().toLowerCase();
  const delimited = language === "csv" || language === "tsv";
  const wrapped =
    wrapOverride ??
    (props.wrap
      ? props.wrap !== "off"
      : language === "jwt" || language === "qr" || language === "url" || (delimited && Boolean(props.onChange)));
  const isDark = editorTheme === "dark";
  const clampedFontSize =
    typeof fontSize === "number" && Number.isFinite(fontSize)
      ? Math.min(MAX_EDITOR_FONT_SIZE, Math.max(MIN_EDITOR_FONT_SIZE, fontSize))
      : null;
  const wrapperStyle =
    clampedFontSize !== null ? ({ "--text-code": `${clampedFontSize}px` } as CSSProperties) : undefined;
  const shouldShowFormat =
    !props.readOnly &&
    !props.disabled &&
    showFormat !== false &&
    (Boolean(onFormat) || (Boolean(props.onChange) && canFormatCodeLanguage(language)));
  const canTriggerFormat = props.value.trim().length > 0;

  function handleFormat() {
    if (!canTriggerFormat) return;
    if (onFormat) {
      onFormat();
      return;
    }
    const formatted = formatCodeSnippet(props.value, language);
    if (formatted === null) {
      toast.error("Fix syntax errors before formatting");
      return;
    }
    if (formatted !== props.value) {
      props.onChange?.(formatted);
      toast.success("Formatted");
    } else {
      toast.info("Already formatted");
    }
  }

  return (
    <div
      className={cn(
        "relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden",
        isDark && "bg-background text-foreground",
        className,
      )}
      data-editor-theme={isDark ? "dark" : undefined}
      style={wrapperStyle}
    >
      <div
        className={cn(
          "absolute z-10 flex items-center gap-1",
          fadeToolbar ? "pointer-events-none top-0 right-0 pt-2 pr-2 pb-3 pl-12" : "top-1 right-2",
        )}
      >
        {fadeToolbar ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_left,var(--card)_0%,var(--card)_calc(100%-3rem),transparent_100%)] [mask-image:linear-gradient(to_bottom,black_0%,black_calc(100%-0.75rem),transparent_100%)]"
          />
        ) : null}
        <div
          className={cn(
            "relative flex items-center gap-1 [&_button[data-size=icon-xs]]:!size-7 [&_button[data-size=icon-xs]]:!min-h-7 [&_button[data-size=icon-xs]]:!px-0 [&_button[data-size=xs]]:!h-7 [&_button[data-size=xs]]:!min-h-7 [&_button_svg:not([class*=size-])]:!size-3",
            fadeToolbar && "pointer-events-auto",
          )}
        >
          <TooltipProvider>
            {shouldShowFormat ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex" tabIndex={canTriggerFormat ? undefined : 0}>
                    <Button
                      aria-label="Format code"
                      className={
                        fadeToolbar
                          ? "rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                          : undefined
                      }
                      disabled={!canTriggerFormat}
                      onClick={handleFormat}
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
            {toolbar}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Wrap lines"
                  aria-pressed={wrapped}
                  className={
                    fadeToolbar
                      ? "rounded-md text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-muted/80 aria-pressed:text-foreground"
                      : "aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                  }
                  onClick={() => setWrapOverride(!wrapped)}
                  size="icon-xs"
                  type="button"
                  variant="input-icon"
                >
                  <WrapText aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {wrapped ? "Text wrapping on · Click to disable" : "Text wrapping off · Click to enable"}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <LazyCodeEditor {...props} editorTheme={editorTheme} errorLine={errorLine} wrap={wrapped ? "soft" : "off"} />
      </div>
    </div>
  );
}

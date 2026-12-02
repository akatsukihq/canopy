"use client";

import { CodeEditor } from "@/components/content/CodeEditor";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Muted,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { Maximize2, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useId, useState, type AriaAttributes, type ReactNode } from "react";

type ViewMode = "editor" | "preview";

const MarkdownPreview = dynamic(
  () => import("@/components/content/MarkdownPreview").then((module) => module.MarkdownPreview),
  {
    loading: () => (
      <Muted className="text-sm" role="status">
        Loading preview…
      </Muted>
    ),
  },
);

export interface MarkdownCodeEditorProps extends Pick<
  AriaAttributes,
  "aria-describedby" | "aria-errormessage" | "aria-invalid"
> {
  id?: string;
  label: string;
  /** Shown in the expanded full-size editor header. */
  description?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  maxLength?: number;
  placeholder?: string;
  /** Render the bordered input frame; disable when embedded flush inside a dedicated card. */
  framed?: boolean;
  className?: string;
}

function ModeDropdown({ mode, onChange }: { mode: ViewMode; onChange: (mode: ViewMode) => void }) {
  return (
    <Select onValueChange={(next) => onChange(next as ViewMode)} size="xs" value={mode}>
      <SelectTrigger
        aria-label="View mode"
        className="h-7 w-auto gap-1 rounded-md border-transparent bg-transparent px-2 text-xs font-medium text-muted-foreground shadow-none hover:bg-muted hover:text-foreground focus-visible:border-primary focus-visible:ring-0"
        size="xs"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value="editor">Text editor</SelectItem>
        <SelectItem value="preview">Markdown preview</SelectItem>
      </SelectContent>
    </Select>
  );
}

function MarkdownSurface({
  id,
  label,
  value,
  onChange,
  disabled,
  required,
  maxLength,
  placeholder,
  mode,
  onModeChange,
  expandButton,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: Omit<MarkdownCodeEditorProps, "className" | "description" | "framed" | "aria-errormessage"> & {
  mode: ViewMode;
  onModeChange: (mode: ViewMode) => void;
  expandButton?: ReactNode;
}) {
  const toolbar = (
    <>
      <ModeDropdown mode={mode} onChange={onModeChange} />
      <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />
      {expandButton}
    </>
  );

  if (mode === "preview") {
    return (
      <div className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
        <div className="pointer-events-none absolute top-0 right-0 z-10 flex items-center gap-1 pt-2 pr-2 pb-3 pl-12">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_left,var(--card)_0%,var(--card)_calc(100%-3rem),transparent_100%)] [mask-image:linear-gradient(to_bottom,black_0%,black_calc(100%-0.75rem),transparent_100%)]"
          />
          <div className="pointer-events-auto relative flex items-center gap-1">
            <ModeDropdown mode={mode} onChange={onModeChange} />
            {expandButton ? (
              <>
                <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />
                {expandButton}
              </>
            ) : null}
          </div>
        </div>
        <div
          aria-label={`${label} preview`}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-10 pb-4"
          role="region"
        >
          {value.trim() ? (
            <MarkdownPreview markdown={value} />
          ) : (
            <Muted className="text-sm">Nothing to preview yet.</Muted>
          )}
        </div>
      </div>
    );
  }

  return (
    <CodeEditor
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid}
      aria-label={label}
      className="[&_.cm-content]:!pt-10"
      disabled={disabled}
      fadeToolbar
      id={id}
      language="markdown"
      maxLength={maxLength}
      onChange={onChange}
      placeholder={placeholder}
      required={required}
      toolbar={toolbar}
      value={value}
      wrap="soft"
    />
  );
}

/** Markdown CodeEditor with a Text editor / Markdown preview switcher and a full-size expand dialog. */
export function MarkdownCodeEditor({
  id,
  label,
  description,
  value,
  onChange,
  disabled,
  required,
  maxLength,
  placeholder,
  framed = true,
  className = "h-80",
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: MarkdownCodeEditorProps) {
  const [mode, setMode] = useState<ViewMode>("editor");
  const [expanded, setExpanded] = useState(false);
  const helpId = useId();
  const invalid = ariaInvalid === true || ariaInvalid === "true";

  const expandButton = (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label={`Open full-size ${label.toLowerCase()} editor`}
            className="rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => setExpanded(true)}
            size="icon-xs"
            type="button"
            variant="input-icon"
          >
            <Maximize2 aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Open full-size editor</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );

  return (
    <>
      <div
        className={cn(
          "relative overflow-hidden",
          framed &&
            "rounded-lg border border-input bg-card focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20",
          framed && invalid && "border-validation focus-within:border-validation focus-within:ring-validation/15",
          className,
        )}
      >
        <MarkdownSurface
          aria-describedby={ariaDescribedBy}
          aria-invalid={ariaInvalid}
          disabled={disabled}
          expandButton={expandButton}
          id={id}
          label={label}
          maxLength={maxLength}
          mode={mode}
          onChange={onChange}
          onModeChange={setMode}
          placeholder={placeholder}
          required={required}
          value={value}
        />
      </div>
      <AlertDialog onOpenChange={setExpanded} open={expanded}>
        <AlertDialogContent
          aria-describedby={helpId}
          aria-label={`${label} editor`}
          className="flex h-[min(52rem,calc(100dvh-4rem))] w-[calc(100%-2rem)] max-w-6xl flex-col gap-0 overflow-hidden rounded-xl border border-border bg-card p-0 shadow-[0_8px_24px_rgba(0,0,0,0.08)] data-[size=default]:sm:max-w-6xl"
          role="dialog"
        >
          <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-6 py-4">
            <div className="min-w-0">
              <AlertDialogTitle className="text-base leading-6 font-semibold text-foreground">{label}</AlertDialogTitle>
              <AlertDialogDescription className="mt-1 text-sm text-muted-foreground" id={helpId}>
                {description
                  ? `${description} Changes apply as you type.`
                  : "Written in Markdown. Changes apply as you type."}
              </AlertDialogDescription>
            </div>
            <AlertDialogCancel
              aria-label={`Close ${label.toLowerCase()} editor`}
              className="text-muted-foreground hover:text-foreground"
              size="icon-sm"
              variant="ghost"
            >
              <X aria-hidden="true" className="size-4" />
            </AlertDialogCancel>
          </header>
          <div className="min-h-0 flex-1 overflow-hidden">
            <MarkdownSurface
              disabled={disabled}
              label={label}
              maxLength={maxLength}
              mode={mode}
              onChange={onChange}
              onModeChange={setMode}
              placeholder={placeholder}
              required={required}
              value={value}
            />
          </div>
          <footer className="flex shrink-0 justify-end border-t border-border bg-muted/30 px-6 py-4">
            <AlertDialogCancel size="sm" type="button" variant="default">
              Done
            </AlertDialogCancel>
          </footer>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

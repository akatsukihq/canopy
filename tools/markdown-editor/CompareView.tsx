"use client";

import "katex/dist/katex.min.css";

import { type ReactNode, useId, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";

import { CodeEditor } from "@/components/content/CodeEditor";
import { RichContent } from "@/components/content/RichContent";
import {
  Button,
  Label,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { renderMarkdown } from "@/lib/markdown/render";

import type { MarkdownDoc } from "./documents";
import { RichMarkdownCanvas } from "./RichMarkdownCanvas";
import styles from "./MarkdownEditor.module.css";

type ComparePaneMode = "rich" | "source" | "preview";

const PANE_MODE_ITEMS = [
  { value: "rich", label: "Rich" },
  { value: "source", label: "Source" },
  { value: "preview", label: "Preview" },
] as const;

export interface CompareViewProps {
  docs: readonly MarkdownDoc[];
  leftDocId: string;
  rightDocId: string;
  onSelectLeft: (id: string) => void;
  onSelectRight: (id: string) => void;
  onChangeDoc: (id: string, content: string) => void;
  onCreateSecondDoc: () => void;
  toolbarLeading?: ReactNode;
  disabled?: boolean;
}

function getScrollProgress(element: HTMLElement): number {
  const distance = element.scrollHeight - element.clientHeight;
  return distance > 0 ? Math.max(0, Math.min(1, element.scrollTop / distance)) : 0;
}

function PreviewPane({
  markdown,
  scrollRef,
  onScroll,
}: {
  markdown: string;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onScroll: (element: HTMLDivElement) => void;
}) {
  const html = useMemo(
    () => (markdown.trim() ? renderMarkdown(markdown, { minimumHeadingLevel: 1, breaks: false }) : ""),
    [markdown],
  );

  return (
    <div
      ref={scrollRef}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-card"
      onScroll={(event) => onScroll(event.currentTarget)}
    >
      {html ? (
        <article className={`${styles.previewDocument} ${styles.previewDocumentCompact}`}>
          <RichContent html={html} />
        </article>
      ) : (
        <div className="flex h-full min-h-48 items-center justify-center p-6 text-center text-sm text-muted-foreground">
          This document is empty. Switch to Rich or Source mode to start writing.
        </div>
      )}
    </div>
  );
}

export function CompareView({
  docs,
  leftDocId,
  rightDocId,
  onSelectLeft,
  onSelectRight,
  onChangeDoc,
  onCreateSecondDoc,
  toolbarLeading,
  disabled = false,
}: CompareViewProps) {
  const id = useId();
  const [leftMode, setLeftMode] = useState<ComparePaneMode>("rich");
  const [rightMode, setRightMode] = useState<ComparePaneMode>("rich");
  const [syncScroll, setSyncScroll] = useState(true);

  const leftScrollRef = useRef<HTMLDivElement | null>(null);
  const rightScrollRef = useRef<HTMLDivElement | null>(null);
  const leftCodeScrollRef = useRef<HTMLElement | null>(null);
  const rightCodeScrollRef = useRef<HTMLElement | null>(null);
  const expectedScrollRef = useRef(new WeakMap<HTMLElement, number>());

  const leftDoc = docs.find((doc) => doc.id === leftDocId) ?? docs[0];
  const rightDoc = docs.find((doc) => doc.id === rightDocId) ?? docs[Math.min(1, docs.length - 1)] ?? docs[0];

  function getPaneScroller(side: "left" | "right"): HTMLElement | null {
    const mode = side === "left" ? leftMode : rightMode;
    if (mode === "source") {
      return side === "left" ? leftCodeScrollRef.current : rightCodeScrollRef.current;
    }
    return side === "left" ? leftScrollRef.current : rightScrollRef.current;
  }

  function applyScrollProgress(target: HTMLElement | null, progress: number) {
    if (!target || !target.clientHeight) return;
    const distance = Math.max(0, target.scrollHeight - target.clientHeight);
    const nextTop = progress * distance;
    if (Math.abs(target.scrollTop - nextTop) < 1) return;
    target.scrollTop = nextTop;
    expectedScrollRef.current.set(target, target.scrollTop);
  }

  function isProgrammaticScroll(element: HTMLElement): boolean {
    const expected = expectedScrollRef.current.get(element);
    if (expected === undefined) return false;
    expectedScrollRef.current.delete(element);
    return Math.abs(element.scrollTop - expected) < 2;
  }

  function syncFrom(side: "left" | "right", source: HTMLElement) {
    if (!syncScroll || !source.clientHeight) return;
    if (isProgrammaticScroll(source)) return;
    const progress = getScrollProgress(source);
    const target = getPaneScroller(side === "left" ? "right" : "left");
    applyScrollProgress(target, progress);
  }

  function syncFromRichProgress(side: "left" | "right", progress: number) {
    if (!syncScroll) return;
    const source = getPaneScroller(side);
    if (source && isProgrammaticScroll(source)) return;
    const target = getPaneScroller(side === "left" ? "right" : "left");
    applyScrollProgress(target, progress);
  }

  if (!leftDoc || !rightDoc) return null;

  const onlyOneDoc = docs.length <= 1;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
      <div
        role="toolbar"
        aria-label="Compare controls"
        className="grid shrink-0 grid-cols-1 items-center gap-2 border-b border-border bg-muted/30 px-2.5 py-1.5 lg:h-10 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:gap-3 lg:py-0"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {toolbarLeading}
          <Select value={leftDoc.id} onValueChange={onSelectLeft} disabled={disabled}>
            <SelectTrigger
              size="xs"
              aria-label="Left document"
              className="!h-7 !min-h-7 w-40 max-w-[12rem] bg-card !px-2 text-xs [&>svg]:!size-3.5"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {docs.map((doc) => (
                <SelectItem key={doc.id} value={doc.id}>
                  {doc.folder ? `${doc.folder}/${doc.title}` : doc.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <SegmentedControl
            size="inline"
            className="my-0 py-0 [&_[data-slot=tabs-list]]:h-7 [&_[data-slot=tabs-list]]:p-0.5 [&_[data-slot=tabs-trigger]]:h-6 [&_[data-slot=tabs-trigger]]:px-2!"
            value={leftMode}
            onValueChange={(value) => setLeftMode(value as ComparePaneMode)}
            items={PANE_MODE_ITEMS}
          />
        </div>

        <div className="flex items-center justify-center gap-2">
          <Switch
            id={`${id}-sync-scroll`}
            size="xs"
            checked={syncScroll}
            onCheckedChange={setSyncScroll}
            disabled={disabled}
          />
          <Label htmlFor={`${id}-sync-scroll`} className="cursor-pointer text-xs font-medium text-muted-foreground">
            Sync scroll
          </Label>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
          <Select value={rightDoc.id} onValueChange={onSelectRight} disabled={disabled}>
            <SelectTrigger
              size="xs"
              aria-label="Right document"
              className="!h-7 !min-h-7 w-40 max-w-[12rem] bg-card !px-2 text-xs [&>svg]:!size-3.5"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {docs.map((doc) => (
                <SelectItem key={doc.id} value={doc.id}>
                  {doc.folder ? `${doc.folder}/${doc.title}` : doc.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {onlyOneDoc && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="!h-7 !min-h-7 !px-2 text-xs"
                  disabled={disabled}
                  onClick={onCreateSecondDoc}
                >
                  <Plus aria-hidden="true" />
                  New doc
                </Button>
              </TooltipTrigger>
              <TooltipContent>Create a second document to compare side by side</TooltipContent>
            </Tooltip>
          )}
          <SegmentedControl
            size="inline"
            className="my-0 py-0 [&_[data-slot=tabs-list]]:h-7 [&_[data-slot=tabs-list]]:p-0.5 [&_[data-slot=tabs-trigger]]:h-6 [&_[data-slot=tabs-trigger]]:px-2!"
            value={rightMode}
            onValueChange={(value) => setRightMode(value as ComparePaneMode)}
            items={PANE_MODE_ITEMS}
          />
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-border overflow-hidden lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <section aria-label={`Left pane: ${leftDoc.title}`} className="flex min-h-0 min-w-0 flex-col overflow-hidden">
          {leftMode === "rich" ? (
            <RichMarkdownCanvas
              docId={leftDoc.id}
              markdown={leftDoc.content}
              onChange={(next) => onChangeDoc(leftDoc.id, next)}
              showOutline={false}
              compact
              disabled={disabled}
              ariaLabel={`Left editor: ${leftDoc.title}`}
              scrollContainerRef={leftScrollRef}
              onScrollProgress={(progress) => syncFromRichProgress("left", progress)}
            />
          ) : leftMode === "source" ? (
            <CodeEditor
              aria-label={`Left source: ${leftDoc.title}`}
              language="markdown"
              value={leftDoc.content}
              onChange={(next) => onChangeDoc(leftDoc.id, next)}
              disabled={disabled}
              showLineNumbers
              wrap="soft"
              placeholder="Start writing Markdown..."
              scrollRef={leftCodeScrollRef}
              onScroll={(scroller) => syncFrom("left", scroller)}
            />
          ) : (
            <PreviewPane
              markdown={leftDoc.content}
              scrollRef={leftScrollRef}
              onScroll={(scroller) => syncFrom("left", scroller)}
            />
          )}
        </section>

        <section aria-label={`Right pane: ${rightDoc.title}`} className="flex min-h-0 min-w-0 flex-col overflow-hidden">
          {rightMode === "rich" ? (
            <RichMarkdownCanvas
              docId={rightDoc.id}
              markdown={rightDoc.content}
              onChange={(next) => onChangeDoc(rightDoc.id, next)}
              showOutline={false}
              compact
              disabled={disabled}
              ariaLabel={`Right editor: ${rightDoc.title}`}
              scrollContainerRef={rightScrollRef}
              onScrollProgress={(progress) => syncFromRichProgress("right", progress)}
            />
          ) : rightMode === "source" ? (
            <CodeEditor
              aria-label={`Right source: ${rightDoc.title}`}
              language="markdown"
              value={rightDoc.content}
              onChange={(next) => onChangeDoc(rightDoc.id, next)}
              disabled={disabled}
              showLineNumbers
              wrap="soft"
              placeholder="Start writing Markdown..."
              scrollRef={rightCodeScrollRef}
              onScroll={(scroller) => syncFrom("right", scroller)}
            />
          ) : (
            <PreviewPane
              markdown={rightDoc.content}
              scrollRef={rightScrollRef}
              onScroll={(scroller) => syncFrom("right", scroller)}
            />
          )}
        </section>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, CheckboxControl, Toaster } from "@/components/ui/index.tsx";
import { MermaidDiagram } from "./MermaidDiagram";
import { ImagePreviewOverlay } from "./ImagePreview";
import { CopyCode } from "./CopyCode";
import { WorkflowRecipeCard } from "./WorkflowRecipeCard";
import codeStyles from "./codeHighlight.module.css";
import bodyStyles from "./body.module.css";
import contentStyles from "./content.module.css";

export const COLLAPSIBLE_CODE_LINE_THRESHOLD = 18;

const WORKFLOW_CODE_LANGUAGE_PATTERN = /\blanguage-(?:canopy-)?workflow\b/i;

export function isWorkflowCodeLanguage(className: string | null | undefined): boolean {
  return Boolean(className && WORKFLOW_CODE_LANGUAGE_PATTERN.test(className));
}

export function countCodeLines(source: string): number {
  if (!source) return 0;
  const normalized = source.replace(/\r\n?/g, "\n");
  const trimmed = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized;
  return trimmed.split("\n").length;
}

export function extractCodeLanguage(className: string | null | undefined): string | null {
  if (!className) return null;
  return /\blanguage-([^\s]+)/i.exec(className)?.[1] ?? null;
}

export function isCollapsibleCodeBlock(
  lineCount: number,
  threshold: number = COLLAPSIBLE_CODE_LINE_THRESHOLD,
): boolean {
  return lineCount > threshold;
}

type CollapsibleCodeEnhancement = {
  kind: "collapsible-code";
  key: string;
  container: HTMLElement;
  original: HTMLElement;
  viewport: HTMLElement;
  source: string;
  lineCount: number;
  codeId: string;
  previousId: string | null;
};

type Enhancement =
  | CollapsibleCodeEnhancement
  | ({
      key: string;
      container: HTMLElement;
      original: HTMLElement;
    } & (
      | { kind: "code"; source: string }
      | { kind: "diagram"; source: string }
      | { kind: "image"; src: string; alt: string; caption: string | null }
      | {
          kind: "workflow";
          source: string;
          title: string | null;
          description: string | null;
          templateId: string | null;
          filename: string | null;
        }
      | { kind: "checkbox"; checked: boolean }
    ));

function CollapsibleCodeControls({ entry }: { entry: CollapsibleCodeEnhancement }) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    entry.viewport.dataset.collapsed = expanded ? "false" : "true";
  }, [entry, expanded]);

  return createPortal(
    <>
      <CopyCode code={entry.source} />
      <div className={codeStyles.codeExpandBar} contentEditable={false}>
        <Button
          variant="link"
          size="xs"
          className="h-auto p-0"
          aria-expanded={expanded}
          aria-controls={entry.codeId}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? "Show less" : `Show all ${entry.lineCount} lines`}
        </Button>
      </div>
    </>,
    entry.container,
    entry.key,
  );
}

/** Enhance trusted renderer HTML. Untrusted HTML must stay inside SandboxedHtmlPreview. */
export function RichContent({
  html,
  className,
  showToaster = false,
  deferSections = false,
  collapsibleCodeBlocks = false,
  previewImages = false,
  highlightCode,
}: {
  html: string;
  className?: string;
  showToaster?: boolean;
  deferSections?: boolean;
  collapsibleCodeBlocks?: boolean;
  previewImages?: boolean;
  /** Trusted syntax markup from the tool's asynchronous highlighter. */
  highlightCode?: (code: string, language?: string) => Promise<string>;
}) {
  const body = useRef<HTMLDivElement>(null);
  const runCounter = useRef(0);
  const instanceId = useId();
  // Preserve enhancement containers when portal state causes a React render.
  const markup = useMemo(() => ({ __html: html }), [html]);
  const [enhancements, setEnhancements] = useState<Enhancement[]>([]);

  useEffect(() => {
    const root = body.current;
    if (!root) return;
    const runId = ++runCounter.current;
    const entries: Enhancement[] = [];
    let codeBlockIndex = 0;
    let active = true;
    const deferredBlocks = deferSections
      ? Array.from(root.children).filter((element): element is HTMLElement =>
          element.matches("p, pre, blockquote, ul, ol, table, div, section"),
        )
      : [];
    if (deferredBlocks.length) {
      const styles = root.ownerDocument.defaultView!.getComputedStyle(root);
      const lineHeight = Number.parseFloat(styles.lineHeight) || 25.6;
      const charactersPerLine = Math.max(20, Math.floor(root.clientWidth / 8));
      for (const block of deferredBlocks) {
        const text = block.textContent ?? "";
        const lines = text.split("\n");
        const isCode = block.tagName === "PRE";
        const estimatedLines = isCode
          ? Math.max(1, lines.length - (text.endsWith("\n") ? 1 : 0))
          : Math.max(
              1,
              lines.reduce((total, line) => total + Math.ceil(line.length / charactersPerLine), 0),
            );
        const imageHeight = block.querySelector("img") ? 300 : 0;
        block.style.setProperty(
          "--content-intrinsic-block-size",
          `${Math.max(imageHeight, estimatedLines * (isCode ? 19.5 : lineHeight))}px`,
        );
      }
    }
    const selector = previewImages
      ? 'section[data-workflow-recipe], pre > code, [data-task-checkbox], li > input[type="checkbox"]:first-child, li > p > input[type="checkbox"]:first-child, img[src]'
      : 'section[data-workflow-recipe], pre > code, [data-task-checkbox], li > input[type="checkbox"]:first-child, li > p > input[type="checkbox"]:first-child';
    const targets = Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
      (element) =>
        !(element.matches("pre > code") && element.closest("section[data-workflow-recipe]")) &&
        !(element.matches("img[src]") && (element.closest("a") || element.closest("section[data-workflow-recipe]"))),
    );
    const enhance = (element: HTMLElement) => {
      const document = element.ownerDocument;
      const key = `${runId}-${entries.length}`;
      if (element.matches("section[data-workflow-recipe]")) {
        const container = document.createElement("div");
        const source = element.querySelector("pre > code")?.textContent ?? "";
        element.before(container);
        element.hidden = true;
        entries.push({
          kind: "workflow",
          key,
          source,
          title: element.getAttribute("data-workflow-title"),
          description: element.getAttribute("data-workflow-description"),
          templateId: element.getAttribute("data-workflow-template"),
          filename: element.getAttribute("data-workflow-filename"),
          container,
          original: element,
        });
      } else if (element.matches("pre > code")) {
        const pre = element.parentElement!;
        const container = document.createElement("div");
        const diagram = /\blanguage-mermaid\b/i.test(element.className);
        const workflow = isWorkflowCodeLanguage(element.className);
        const source = element.textContent ?? "";
        pre.before(container);
        if (diagram) {
          pre.hidden = true;
          entries.push({
            kind: "diagram",
            key,
            source,
            container,
            original: pre,
          });
        } else if (workflow) {
          pre.hidden = true;
          entries.push({
            kind: "workflow",
            key,
            source,
            title: null,
            description: null,
            templateId: null,
            filename: null,
            container,
            original: pre,
          });
        } else if (collapsibleCodeBlocks && isCollapsibleCodeBlock(countCodeLines(source))) {
          const lineCount = countCodeLines(source);
          const previousId = pre.getAttribute("id");
          const codeId = previousId ?? `${instanceId}-code-${codeBlockIndex++}`;
          if (previousId === null) pre.id = codeId;

          container.className = codeStyles.codeBlock;
          container.dataset.collapsible = "true";
          if (deferSections) {
            const estimate = Number.parseFloat(pre.style.getPropertyValue("--content-intrinsic-block-size"));
            if (Number.isFinite(estimate)) {
              container.style.setProperty("--content-intrinsic-block-size", `${Math.min(estimate, 260) + 36}px`);
            }
          }

          const viewport = document.createElement("div");
          viewport.className = codeStyles.codeViewport;
          viewport.dataset.collapsed = "true";
          viewport.append(pre);
          container.append(viewport);

          entries.push({
            kind: "collapsible-code",
            key,
            container,
            original: pre,
            viewport,
            source,
            lineCount,
            codeId,
            previousId,
          });
        } else {
          container.className = codeStyles.codeBlock;
          if (deferSections) {
            const estimate = Number.parseFloat(pre.style.getPropertyValue("--content-intrinsic-block-size"));
            if (Number.isFinite(estimate))
              container.style.setProperty("--content-intrinsic-block-size", `${estimate + 42}px`);
          }
          container.append(pre);
          entries.push({
            kind: "code",
            key,
            source,
            container,
            original: pre,
          });
        }
      } else if (element.matches("img[src]")) {
        const img = element as HTMLImageElement;
        const src = img.getAttribute("src") ?? "";
        if (!src) return;
        const container = document.createElement("div");
        container.className = "relative block";
        img.before(container);
        container.append(img);
        const caption = img.closest("figure")?.querySelector("figcaption")?.textContent?.trim() || null;
        entries.push({
          kind: "image",
          key,
          src,
          alt: img.getAttribute("alt") ?? "",
          caption,
          container,
          original: img,
        });
      } else {
        const container = document.createElement("span");
        const nativeCheckbox = element.matches('input[type="checkbox"]');
        if (nativeCheckbox) container.dataset.markdownTaskCheckbox = "";
        element.before(container);
        element.hidden = true;
        entries.push({
          kind: "checkbox",
          key,
          checked: nativeCheckbox ? (element as HTMLInputElement).checked : element.dataset.taskCheckbox === "true",
          container,
          original: element,
        });
      }
    };

    // Keep the full document searchable and scrollable, but avoid mounting
    // thousands of interactive controls before their content is near the reader.
    const observer =
      (deferSections || html.length > 100_000) && typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (changes) => {
              if (!active) return;
              const previousCount = entries.length;
              for (const change of changes) {
                if (!change.isIntersecting) continue;
                observer!.unobserve(change.target);
                enhance(change.target as HTMLElement);
              }
              if (entries.length !== previousCount) setEnhancements([...entries]);
            },
            { root: root.ownerDocument, rootMargin: "1000px 0px" },
          )
        : null;
    if (observer) targets.forEach((target) => observer.observe(target));
    else targets.forEach(enhance);
    setEnhancements([...entries]);

    // Limit visible code work as well as worker concurrency. A code block that
    // leaves the viewport while queued stays plain until the reader returns.
    type HighlightTarget = {
      element: HTMLElement;
      source: string;
      visible: boolean;
      queued: boolean;
      done: boolean;
      originalChildren?: ChildNode[];
    };
    const highlights = new Map<HTMLElement, HighlightTarget>();
    const pending: HighlightTarget[] = [];
    let inFlight = 0;
    let highlightObserver: IntersectionObserver | null = null;
    const highlightNext = () => {
      if (!active || !highlightCode) return;
      while (inFlight < 2 && pending.length) {
        const target = pending.shift()!;
        target.queued = false;
        if (!target.visible || target.done || !root.contains(target.element)) continue;
        target.done = true;
        inFlight += 1;
        highlightObserver?.unobserve(target.element);
        const language = extractCodeLanguage(target.element.className) ?? undefined;
        void Promise.resolve()
          .then(() => (active ? highlightCode(target.source, language) : ""))
          .then((highlighted) => {
            if (!active || !root.contains(target.element) || target.element.textContent !== target.source) return;
            const template = root.ownerDocument.createElement("template");
            template.innerHTML = highlighted;
            // Highlighting must never change source text or copy/selection output.
            if (template.content.textContent === target.source) {
              target.originalChildren = Array.from(target.element.childNodes);
              target.element.replaceChildren(template.content);
            }
          })
          .catch(() => {
            // Plain code remains readable and copyable if highlighting fails.
          })
          .finally(() => {
            inFlight -= 1;
            highlightNext();
          });
      }
    };
    if (highlightCode) {
      for (const element of targets) {
        if (
          !element.matches("pre > code") ||
          /\blanguage-mermaid\b/i.test(element.className) ||
          isWorkflowCodeLanguage(element.className)
        )
          continue;
        highlights.set(element, {
          element,
          source: element.textContent ?? "",
          visible: false,
          queued: false,
          done: false,
        });
      }
      highlightObserver =
        typeof IntersectionObserver !== "undefined"
          ? new IntersectionObserver(
              (changes) => {
                if (!active) return;
                for (const change of changes) {
                  const target = highlights.get(change.target as HTMLElement)!;
                  target.visible = change.isIntersecting;
                  if (!target.visible || target.queued || target.done) continue;
                  target.queued = true;
                  pending.push(target);
                }
                highlightNext();
              },
              { root: root.ownerDocument, rootMargin: "600px 0px" },
            )
          : null;
      for (const target of highlights.values()) {
        if (highlightObserver) highlightObserver.observe(target.element);
        else {
          target.visible = true;
          target.queued = true;
          pending.push(target);
        }
      }
      if (!highlightObserver) highlightNext();
    }

    return () => {
      active = false;
      observer?.disconnect();
      highlightObserver?.disconnect();
      pending.length = 0;
      for (const target of highlights.values()) {
        if (target.originalChildren && root.contains(target.element))
          target.element.replaceChildren(...target.originalChildren);
      }
      for (const block of deferredBlocks) block.style.removeProperty("--content-intrinsic-block-size");
      for (const entry of entries) {
        if (entry.kind === "collapsible-code") {
          if (entry.previousId === null) entry.original.removeAttribute("id");
          else entry.original.id = entry.previousId;
          entry.container.before(entry.original);
        } else if (entry.kind === "code" || entry.kind === "image") {
          entry.container.before(entry.original);
        } else {
          entry.original.hidden = false;
        }
        entry.container.remove();
      }
    };
  }, [html, deferSections, highlightCode, collapsibleCodeBlocks, previewImages, instanceId]);

  return (
    <>
      {showToaster && <Toaster position="top-right" />}
      <div
        ref={body}
        data-deferred-sections={deferSections ? "" : undefined}
        data-preview-images={previewImages ? "true" : undefined}
        className={`${bodyStyles.body} ${contentStyles.content} ${codeStyles.highlight}${deferSections ? ` ${contentStyles.deferred}` : ""}${className ? ` ${className}` : ""}`}
        dangerouslySetInnerHTML={markup}
      />
      {enhancements.map((entry) =>
        entry.kind === "collapsible-code" ? (
          <CollapsibleCodeControls key={entry.key} entry={entry} />
        ) : (
          createPortal(
            entry.kind === "code" ? (
              <CopyCode code={entry.source} />
            ) : entry.kind === "diagram" ? (
              <MermaidDiagram source={entry.source} previewable />
            ) : entry.kind === "image" ? (
              <ImagePreviewOverlay src={entry.src} alt={entry.alt} caption={entry.caption} />
            ) : entry.kind === "workflow" ? (
              <WorkflowRecipeCard
                workflowJson={entry.source}
                title={entry.title}
                description={entry.description}
                templateId={entry.templateId}
                filename={entry.filename}
              />
            ) : (
              <CheckboxControl
                checked={entry.checked}
                aria-readonly="true"
                aria-label={entry.checked ? "Completed" : "Not completed"}
                tabIndex={-1}
                className="flex size-4 cursor-default"
                onClick={(event) => event.preventDefault()}
              />
            ),
            entry.container,
            entry.key,
          )
        ),
      )}
    </>
  );
}

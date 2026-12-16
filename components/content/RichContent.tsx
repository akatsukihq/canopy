"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button, CheckboxControl, Toaster } from "@/components/ui/index.tsx";
import { MermaidDiagram } from "./MermaidDiagram";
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

const CODE_LANGUAGE_LABELS: Record<string, string> = {
  bash: "Bash",
  c: "C",
  "c#": "C#",
  "c++": "C++",
  cc: "C++",
  cjs: "JavaScript",
  console: "Shell",
  cpp: "C++",
  cs: "C#",
  csharp: "C#",
  css: "CSS",
  csv: "CSV",
  cts: "TypeScript",
  cxx: "C++",
  dbml: "DBML",
  diff: "Diff",
  docker: "Dockerfile",
  dockerfile: "Dockerfile",
  dotenv: ".env",
  env: ".env",
  go: "Go",
  golang: "Go",
  gql: "GraphQL",
  graphql: "GraphQL",
  htm: "HTML",
  html: "HTML",
  http: "HTTP",
  ini: "INI",
  java: "Java",
  javascript: "JavaScript",
  js: "JavaScript",
  json: "JSON",
  json5: "JSON5",
  jsonc: "JSONC",
  jsx: "JSX",
  kotlin: "Kotlin",
  kt: "Kotlin",
  less: "Less",
  markdown: "Markdown",
  md: "Markdown",
  mdx: "MDX",
  mjs: "JavaScript",
  mts: "TypeScript",
  mysql: "MySQL",
  nginx: "Nginx",
  patch: "Diff",
  pgsql: "PostgreSQL",
  php: "PHP",
  plain: "Plain text",
  plaintext: "Plain text",
  postgres: "PostgreSQL",
  postgresql: "PostgreSQL",
  powershell: "PowerShell",
  prisma: "Prisma",
  ps1: "PowerShell",
  pwsh: "PowerShell",
  py: "Python",
  python: "Python",
  rb: "Ruby",
  regex: "Regex",
  regexp: "Regex",
  robots: "robots.txt",
  rs: "Rust",
  ruby: "Ruby",
  rust: "Rust",
  sass: "Sass",
  scss: "SCSS",
  sh: "Shell",
  shell: "Shell",
  shellsession: "Shell",
  sql: "SQL",
  sqlite: "SQLite",
  svg: "SVG",
  swift: "Swift",
  text: "Plain text",
  toml: "TOML",
  ts: "TypeScript",
  tsv: "TSV",
  tsx: "TSX",
  txt: "Plain text",
  typescript: "TypeScript",
  xml: "XML",
  yaml: "YAML",
  yml: "YAML",
  zsh: "Zsh",
};

export function countCodeLines(source: string): number {
  if (!source) return 0;
  const normalized = source.replace(/\r\n?/g, "\n");
  const trimmed = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized;
  return trimmed.split("\n").length;
}

export function formatCodeLineCount(lineCount: number): string | null {
  if (lineCount <= 0) return null;
  return `${lineCount} ${lineCount === 1 ? "line" : "lines"}`;
}

export function extractCodeLanguage(className: string | null | undefined): string | null {
  if (!className) return null;
  return /\blanguage-([^\s]+)/i.exec(className)?.[1] ?? null;
}

export function formatCodeLanguageLabel(language: string | null | undefined): string {
  const cleaned = language?.trim();
  if (!cleaned) return "Code";
  const mapped = CODE_LANGUAGE_LABELS[cleaned.toLowerCase()];
  if (mapped) return mapped;
  return cleaned
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");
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
  headerSlot: HTMLElement;
  viewport: HTMLElement;
  footerSlot: HTMLElement | null;
  source: string;
  languageLabel: string;
  lineCount: number;
  collapsible: boolean;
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

function CollapsibleCodeBlockChrome({ entry }: { entry: CollapsibleCodeEnhancement }) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!entry.collapsible) return;
    entry.viewport.dataset.collapsed = expanded ? "false" : "true";
  }, [entry, expanded]);

  const toggle = () => setExpanded((current) => !current);
  const lineCountText = formatCodeLineCount(entry.lineCount);

  return (
    <>
      {createPortal(
        <div className={codeStyles.codeHeader} contentEditable={false}>
          <div className={codeStyles.codeMeta}>
            <span className={codeStyles.codeLanguage}>{entry.languageLabel}</span>
            {lineCountText && (
              <>
                <span aria-hidden="true" className={codeStyles.codeMetaSeparator}>
                  ·
                </span>
                <span className={codeStyles.codeLineCount}>{lineCountText}</span>
              </>
            )}
          </div>
          <div className={codeStyles.codeActions}>
            {entry.collapsible && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="text-muted-foreground"
                aria-expanded={expanded}
                aria-controls={entry.codeId}
                onClick={toggle}
              >
                {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                <span>{expanded ? "Collapse" : "Expand"}</span>
              </Button>
            )}
            <CopyCode code={entry.source} variant="inline" />
          </div>
        </div>,
        entry.headerSlot,
      )}
      {entry.collapsible &&
        entry.footerSlot &&
        createPortal(
          <div className={codeStyles.codeFooter} contentEditable={false}>
            <Button
              type="button"
              variant="card-action"
              size="default"
              className={codeStyles.codeToggle}
              aria-expanded={expanded}
              aria-controls={entry.codeId}
              onClick={toggle}
            >
              {expanded ? (
                <>
                  <ChevronUp aria-hidden="true" />
                  <span>Collapse</span>
                </>
              ) : (
                <>
                  <ChevronDown aria-hidden="true" />
                  <span>{`Show all ${entry.lineCount} lines`}</span>
                </>
              )}
            </Button>
          </div>,
          entry.footerSlot,
        )}
    </>
  );
}

/** Enhance trusted renderer HTML. Untrusted HTML must stay inside SandboxedHtmlPreview. */
export function RichContent({
  html,
  className,
  showToaster = false,
  deferSections = false,
  collapsibleCodeBlocks = false,
  highlightCode,
}: {
  html: string;
  className?: string;
  showToaster?: boolean;
  deferSections?: boolean;
  collapsibleCodeBlocks?: boolean;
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
    const targets = Array.from(
      root.querySelectorAll<HTMLElement>(
        'section[data-workflow-recipe], pre > code, [data-task-checkbox], li > input[type="checkbox"]:first-child, li > p > input[type="checkbox"]:first-child',
      ),
    ).filter((element) => !(element.matches("pre > code") && element.closest("section[data-workflow-recipe]")));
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
        } else if (collapsibleCodeBlocks) {
          const lineCount = countCodeLines(source);
          const collapsible = isCollapsibleCodeBlock(lineCount);
          const languageLabel = formatCodeLanguageLabel(extractCodeLanguage(element.className));
          const previousId = pre.getAttribute("id");
          const codeId = previousId ?? `${instanceId}-code-${codeBlockIndex++}`;
          if (previousId === null) pre.id = codeId;

          container.className = codeStyles.codeCard;
          if (deferSections) {
            const estimate = Number.parseFloat(pre.style.getPropertyValue("--content-intrinsic-block-size"));
            if (Number.isFinite(estimate)) {
              const cardHeight = collapsible ? Math.min(estimate, 260) + 84 : estimate + 42;
              container.style.setProperty("--content-intrinsic-block-size", `${cardHeight}px`);
            }
          }

          const headerSlot = document.createElement("div");
          const viewport = document.createElement("div");
          viewport.className = codeStyles.codeViewport;
          if (collapsible) viewport.dataset.collapsed = "true";
          viewport.append(pre);

          const footerSlot = collapsible ? document.createElement("div") : null;
          container.append(headerSlot, viewport);
          if (footerSlot) container.append(footerSlot);

          entries.push({
            kind: "collapsible-code",
            key,
            container,
            original: pre,
            headerSlot,
            viewport,
            footerSlot,
            source,
            languageLabel,
            lineCount,
            collapsible,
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
        } else if (entry.kind === "code") {
          entry.container.before(entry.original);
        } else {
          entry.original.hidden = false;
        }
        entry.container.remove();
      }
    };
  }, [html, deferSections, highlightCode, collapsibleCodeBlocks, instanceId]);

  return (
    <>
      {showToaster && <Toaster position="top-right" />}
      <div
        ref={body}
        data-deferred-sections={deferSections ? "" : undefined}
        className={`${bodyStyles.body} ${contentStyles.content} ${codeStyles.highlight}${deferSections ? ` ${contentStyles.deferred}` : ""}${className ? ` ${className}` : ""}`}
        dangerouslySetInnerHTML={markup}
      />
      {enhancements.map((entry) =>
        entry.kind === "collapsible-code" ? (
          <CollapsibleCodeBlockChrome key={entry.key} entry={entry} />
        ) : (
          createPortal(
            entry.kind === "code" ? (
              <CopyCode code={entry.source} />
            ) : entry.kind === "diagram" ? (
              <MermaidDiagram source={entry.source} previewable />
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

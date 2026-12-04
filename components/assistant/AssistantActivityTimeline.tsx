"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Brain,
  Check,
  ChevronRight,
  ExternalLink,
  Globe,
  Layers,
  Link2,
  LoaderCircle,
  MessageSquareText,
  Monitor,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Wrench,
  XCircle,
} from "lucide-react";
import { CodeBlock } from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import {
  formatActivityDuration,
  humanizeActivityToolName,
  summarizeActivityFlow,
  summarizeActivityInput,
} from "@/lib/assistant/activity";
import type { AssistantActivityStep } from "@/lib/assistant/types";
import styles from "./Assistant.module.css";

type ThinkingStep = Extract<AssistantActivityStep, { kind: "thinking" }>;
type ToolStep = Extract<AssistantActivityStep, { kind: "tool" }>;
type ApprovalStep = Extract<AssistantActivityStep, { kind: "approval" }>;
type StageStep = Extract<AssistantActivityStep, { kind: "stage" }>;
type NoteStep = Extract<AssistantActivityStep, { kind: "note" }>;
type CitationStep = Extract<AssistantActivityStep, { kind: "citation" }>;

type TimelineEntry =
  | { type: "step"; step: Exclude<AssistantActivityStep, { kind: "citation" }> }
  | { type: "citations"; id: string; items: CitationStep[] };

function groupTimelineEntries(steps: AssistantActivityStep[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  for (const step of steps) {
    if (step.kind === "citation") {
      const last = entries.at(-1);
      if (last && last.type === "citations") {
        last.items.push(step);
      } else {
        entries.push({ type: "citations", id: step.id, items: [step] });
      }
    } else {
      entries.push({ type: "step", step });
    }
  }
  return entries;
}

function hasDisplayableInput(input: unknown): boolean {
  if (input === undefined || input === null) return false;
  if (typeof input === "object" && !Array.isArray(input)) {
    return Object.keys(input as Record<string, unknown>).length > 0;
  }
  return true;
}

function formatJsonPayload(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

function ThinkingStepRow({ step }: { step: ThinkingStep }) {
  const running = step.status === "running";
  const cleanedText = useMemo(() => step.text.replace(/\*\*/g, "").trim(), [step.text]);
  const [expanded, setExpanded] = useState(running);
  const manualToggleRef = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (manualToggleRef.current) return;
    setExpanded(running);
  }, [running]);

  useEffect(() => {
    if (running && expanded && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [cleanedText, running, expanded]);

  const duration = formatActivityDuration(step.durationMs);
  const label = running
    ? step.summary
      ? `Thinking · ${step.summary}`
      : "Thinking…"
    : step.summary
      ? `Thought · ${step.summary}`
      : "Thought";

  const icon = running ? (
    <LoaderCircle className="size-3.5 shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true" />
  ) : (
    <Brain className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
  );

  if (!cleanedText) {
    return (
      <div className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
        {icon}
        <span className={cn("min-w-0 flex-1 truncate", running && styles.assistantGeneratingText)}>{label}</span>
        {duration && <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground/80">{duration}</span>}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => {
          manualToggleRef.current = true;
          setExpanded((prev) => !prev);
        }}
        className="flex w-full min-w-0 items-center gap-1.5 rounded-sm py-0.5 text-left text-caption text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {icon}
        <span className={cn("min-w-0 flex-1 truncate", running && styles.assistantGeneratingText)}>{label}</span>
        {duration && <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground/80">{duration}</span>}
        <ChevronRight
          className={cn(
            "size-3 shrink-0 text-muted-foreground/70 transition-transform duration-150",
            expanded && "rotate-90",
          )}
          aria-hidden="true"
        />
      </button>
      {expanded && (
        <div
          ref={bodyRef}
          className={cn(
            styles.activityThinkingBody,
            "rounded-md bg-muted/40 px-2.5 py-2 text-caption leading-relaxed text-muted-foreground",
          )}
        >
          {cleanedText}
        </div>
      )}
    </div>
  );
}

function ToolStatusIcon({ status, isError }: { status: ToolStep["status"]; isError?: boolean }) {
  if (status === "running") {
    return <LoaderCircle className="size-3.5 shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true" />;
  }
  if (status === "awaiting-approval") {
    return <ShieldAlert className="size-3.5 shrink-0 text-warning" aria-hidden="true" />;
  }
  if (status === "denied") {
    return <XCircle className="size-3.5 shrink-0 text-destructive/80" aria-hidden="true" />;
  }
  if (status === "failed" || isError) {
    return <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />;
  }
  return <Check className="size-3.5 shrink-0 text-success" aria-hidden="true" />;
}

function ToolStepRow({ step }: { step: ToolStep }) {
  const [expanded, setExpanded] = useState(false);
  const label = humanizeActivityToolName(step.toolName);
  const inputHint = useMemo(() => summarizeActivityInput(step.toolName, step.input), [step.toolName, step.input]);
  const duration = formatActivityDuration(step.durationMs);
  const showInput = hasDisplayableInput(step.input);
  const showOutput = step.output !== undefined;
  const hasDetails = showInput || showOutput;
  const isFailed = step.isError || step.status === "failed";

  const rowContent = (
    <>
      {step.source === "client" ? (
        <Monitor className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
      ) : (
        <Wrench className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      )}
      {step.source === "client" && (
        <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-medium leading-4 text-primary">
          Page
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
        <span className={cn("truncate font-medium text-foreground/90", inputHint && "max-w-[65%] shrink-0")}>
          {label}
        </span>
        {inputHint && <span className="min-w-0 flex-1 truncate text-muted-foreground">{inputHint}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {duration && <span className="tabular-nums text-[11px] text-muted-foreground/80">{duration}</span>}
        <ToolStatusIcon status={step.status} isError={step.isError} />
        {hasDetails && (
          <ChevronRight
            className={cn(
              "size-3 shrink-0 text-muted-foreground/70 transition-transform duration-150",
              expanded && "rotate-90",
            )}
            aria-hidden="true"
          />
        )}
      </span>
    </>
  );

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {hasDetails ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex w-full min-w-0 items-center gap-1.5 rounded-sm py-0.5 text-left text-caption transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {rowContent}
        </button>
      ) : (
        <div className="flex min-w-0 items-center gap-1.5 py-0.5 text-caption">{rowContent}</div>
      )}
      {expanded && hasDetails && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border/70 bg-muted/35 p-2">
          {showInput && (
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Input</span>
              <CodeBlock data-language="json" className={styles.activityCodeBlock}>
                <SyntaxHighlight code={formatJsonPayload(step.input)} language="json" />
              </CodeBlock>
            </div>
          )}
          {showOutput && (
            <div className="flex min-w-0 flex-col gap-1">
              <span
                className={cn(
                  "text-[11px] font-medium uppercase tracking-wide",
                  isFailed ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {isFailed ? "Error output" : "Output"}
              </span>
              <CodeBlock data-language="json" className={styles.activityCodeBlock}>
                <SyntaxHighlight code={formatJsonPayload(step.output)} language="json" />
              </CodeBlock>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ApprovalStepRow({ step }: { step: ApprovalStep }) {
  const names = step.toolNames.map((name) => humanizeActivityToolName(name)).join(", ");
  const duration = formatActivityDuration(step.durationMs);
  const icon =
    step.status === "awaiting-approval" ? (
      <ShieldAlert className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
    ) : step.status === "denied" ? (
      <ShieldX className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
    ) : (
      <ShieldCheck className="size-3.5 shrink-0 text-success" aria-hidden="true" />
    );

  const text =
    step.status === "awaiting-approval"
      ? names
        ? `Waiting for approval · ${names}`
        : "Waiting for approval"
      : step.status === "denied"
        ? names
          ? `Rejected ${names}`
          : "Rejected"
        : names
          ? `Approved ${names}`
          : "Approved";

  return (
    <div className="flex min-w-0 flex-col gap-0.5 py-0.5 text-caption">
      <div className="flex min-w-0 items-center gap-1.5">
        {icon}
        <span className="min-w-0 flex-1 truncate text-foreground/90">{text}</span>
        {duration && <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground/80">{duration}</span>}
      </div>
      {step.reason && <p className="pl-5 text-caption text-muted-foreground break-words">Reason: {step.reason}</p>}
    </div>
  );
}

function StageStepRow({ step }: { step: StageStep }) {
  const duration = formatActivityDuration(step.durationMs);
  return (
    <div className="flex min-w-0 items-center gap-1.5 py-0.5 text-caption text-muted-foreground">
      <Layers className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-foreground/85",
          step.status === "running" && styles.assistantGeneratingText,
        )}
      >
        {step.label}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {duration && <span className="tabular-nums text-[11px] text-muted-foreground/80">{duration}</span>}
        {step.status === "running" ? (
          <LoaderCircle className="size-3.5 shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <Check className="size-3.5 shrink-0 text-success" aria-hidden="true" />
        )}
      </span>
    </div>
  );
}

function NoteStepRow({ step }: { step: NoteStep }) {
  return (
    <div className="flex min-w-0 items-start gap-1.5 py-0.5">
      <MessageSquareText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/80" aria-hidden="true" />
      <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-caption leading-relaxed text-muted-foreground">
        {step.text}
      </p>
    </div>
  );
}

function CitationStepGroup({ items }: { items: CitationStep[] }) {
  if (items.length === 1) {
    const item = items[0];
    const safe = isSafeHttpUrl(item.url);
    return (
      <div className="flex min-w-0 items-center gap-1.5 py-0.5 text-caption">
        <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        {safe ? (
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-w-0 flex-1 items-center gap-1 rounded-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="min-w-0 truncate">{item.title}</span>
            <ExternalLink className="size-3 shrink-0 opacity-75" aria-hidden="true" />
          </a>
        ) : (
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{item.title}</span>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-1 py-0.5 text-caption">
      <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <Globe className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium text-foreground/85">Sources</span>
        <span className="rounded-full bg-muted px-1.5 py-px text-[10px] tabular-nums text-muted-foreground">
          {items.length}
        </span>
      </div>
      <ul className="flex min-w-0 flex-col gap-1 pl-5">
        {items.map((item) => {
          const safe = isSafeHttpUrl(item.url);
          return (
            <li key={item.id} className="flex min-w-0 items-center gap-1.5">
              <Link2 className="size-3 shrink-0 text-muted-foreground/75" aria-hidden="true" />
              {safe ? (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-w-0 flex-1 truncate rounded-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {item.title}
                </a>
              ) : (
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{item.title}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function AssistantActivityTimeline({
  steps,
  live,
  answering = false,
}: {
  steps: AssistantActivityStep[];
  live: boolean;
  answering?: boolean;
}) {
  const isWorking = live && !answering;
  const [open, setOpen] = useState(isWorking);
  const manualToggleRef = useRef(false);

  useEffect(() => {
    if (manualToggleRef.current) return;
    setOpen(isWorking);
  }, [isWorking]);

  const summary = useMemo(() => summarizeActivityFlow(steps, isWorking), [steps, isWorking]);
  const entries = useMemo(() => groupTimelineEntries(steps), [steps]);
  const totalDuration = formatActivityDuration(summary.totalDurationMs);

  if (steps.length === 0) return null;

  return (
    <div className="flex min-w-0 flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          manualToggleRef.current = true;
          setOpen((prev) => !prev);
        }}
        className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-1 py-1 text-left text-caption text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {isWorking ? (
          <LoaderCircle className="size-3.5 shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <ChevronRight
            className={cn("size-3.5 shrink-0 transition-transform duration-150", open && "rotate-90")}
            aria-hidden="true"
          />
        )}
        <span
          role={isWorking ? "status" : undefined}
          className={cn("min-w-0 flex-1 truncate font-medium", isWorking && styles.assistantGeneratingText)}
        >
          {summary.headline}
        </span>
        {summary.hasError && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-destructive/10 px-1.5 py-px text-[11px] font-medium text-destructive">
            <AlertCircle className="size-3 shrink-0" aria-hidden="true" />
            Issue
          </span>
        )}
        {totalDuration && (
          <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground/85">{totalDuration}</span>
        )}
      </button>
      {open && (
        <div className="ml-2 flex min-w-0 flex-col gap-2 border-l border-border/80 py-1.5 pl-3">
          {entries.map((entry) => {
            if (entry.type === "citations") {
              return <CitationStepGroup key={entry.id} items={entry.items} />;
            }
            const { step } = entry;
            if (step.kind === "thinking") return <ThinkingStepRow key={step.id} step={step} />;
            if (step.kind === "tool") return <ToolStepRow key={step.id} step={step} />;
            if (step.kind === "approval") return <ApprovalStepRow key={step.id} step={step} />;
            if (step.kind === "stage") return <StageStepRow key={step.id} step={step} />;
            if (step.kind === "note") return <NoteStepRow key={step.id} step={step} />;
            return null;
          })}
        </div>
      )}
    </div>
  );
}

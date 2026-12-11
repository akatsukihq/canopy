"use client";

import { CircleCheck, CircleX, CornerDownLeft, LoaderCircle, SquareSlash, Trash2, TriangleAlert } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { downloadResultContent } from "@/components/ResultView";
import { WorkspaceSurface } from "@/components/Surfaces";
import {
  Button,
  Muted,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  ToolActionButton,
  toast,
} from "@/components/ui/index.tsx";
import type { ErrorLocation } from "@/lib/code-execution/errorLocations";
import type { InteractiveEvent, InteractiveOutcome } from "@/lib/code-execution/interactive";
import type { CodeProjectFile } from "@/lib/code-execution/projectFiles";
import { ansiStyleToClassName, parseAnsiSegments, stripAnsiCodes } from "./ansi";

export type ConsoleChunk = {
  readonly stream: "stdout" | "stderr" | "stdin";
  readonly text: string;
};

export type InteractiveDone = {
  readonly outcome: InteractiveOutcome;
  readonly durationMs: number;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly truncated: boolean;
  readonly memoryBytes?: number | null;
  readonly cpuTimeMs?: number | null;
};

export type InteractiveStage = "idle" | "connecting" | "compile" | "run" | "done" | "error";

export type InteractiveRunState = {
  readonly active: boolean;
  readonly running: boolean;
  readonly stage: InteractiveStage;
  readonly chunks: readonly ConsoleChunk[];
  readonly done: InteractiveDone | null;
  readonly errorMessage: string | null;
  readonly canSendInput: boolean;
  readonly eofSent: boolean;
  readonly start: (params: {
    readonly tool: string;
    readonly text: string;
    readonly version?: string;
    readonly files?: readonly CodeProjectFile[];
    readonly args?: readonly string[];
    readonly stdin?: string;
    readonly onUnsupportedFallback: () => void;
  }) => void;
  readonly sendLine: (line: string) => Promise<void>;
  readonly sendEof: () => Promise<void>;
  readonly cancel: () => void;
  readonly reset: () => void;
};

function formatDuration(ms: number): string {
  if (ms < 1) return "< 1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}

function formatMemory(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function groupConsoleChunks(chunks: readonly ConsoleChunk[]): readonly ConsoleChunk[] {
  const grouped: ConsoleChunk[] = [];
  for (const chunk of chunks) {
    const prev = grouped[grouped.length - 1];
    if (prev && prev.stream === chunk.stream) {
      grouped[grouped.length - 1] = { stream: prev.stream, text: prev.text + chunk.text };
    } else {
      grouped.push(chunk);
    }
  }
  return grouped;
}

export function describeInteractiveOutcome(done: InteractiveDone): {
  readonly level: "ok" | "warn" | "error";
  readonly summary: string;
  readonly detail: string;
} {
  const duration = formatDuration(done.durationMs);
  switch (done.outcome) {
    case "ok":
      return {
        level: "ok",
        summary: `Your program ran successfully in ${duration}.`,
        detail: "It exited with code 0.",
      };
    case "compile-error":
      return {
        level: "error",
        summary: "Compilation failed.",
        detail: "Fix the compiler error shown below, then run again.",
      };
    case "runtime-error":
      return {
        level: "error",
        summary: `Your program stopped with an error (exit code ${done.exitCode ?? 1}).`,
        detail: "Check the error output below for the cause.",
      };
    case "killed":
      return {
        level: "error",
        summary: `Your program was stopped by ${done.signal ?? "a signal"}.`,
        detail: "This usually means the memory, CPU, or process limit was reached.",
      };
    case "time-limit":
      return {
        level: "warn",
        summary: `Stopped after ${duration} (time limit reached).`,
        detail: "Look for an endless loop or finish typing input sooner, then run again.",
      };
    case "idle-timeout":
      return {
        level: "warn",
        summary: "Stopped after waiting 30 s with no input or output.",
        detail: "Run again and type input into the console prompt, or click End input (Ctrl+D).",
      };
    case "output-limit":
      return {
        level: "warn",
        summary: "Output exceeded the 64 KiB limit and was stopped.",
        detail: "The output below is cut off. Print less, then run again.",
      };
    case "cancelled":
      return {
        level: "warn",
        summary: "Run cancelled.",
        detail: "Your code is unchanged.",
      };
  }
}

export function useInteractiveCodeRun(): InteractiveRunState {
  const [active, setActive] = useState(false);
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState<InteractiveStage>("idle");
  const [chunks, setChunks] = useState<readonly ConsoleChunk[]>([]);
  const [done, setDone] = useState<InteractiveDone | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [eofSent, setEofSent] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);

  const sessionRef = useRef<{ id: string; token: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runCounterRef = useRef(0);

  const postSessionAction = async (action: "write" | "eof" | "kill", data?: string) => {
    const session = sessionRef.current;
    if (!session) return false;
    try {
      const response = await fetch(`/api/code-execution/sessions/${encodeURIComponent(session.id)}/stdin`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: session.token, action, ...(data !== undefined ? { data } : {}) }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        if (action !== "kill") {
          toast.error(body?.error?.message ?? "Could not send input to the running program.");
        }
        return false;
      }
      return true;
    } catch {
      if (action !== "kill") toast.error("Could not send input to the running program.");
      return false;
    }
  };

  const reset = () => {
    runCounterRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    sessionRef.current = null;
    setActive(false);
    setRunning(false);
    setStage("idle");
    setChunks([]);
    setDone(null);
    setErrorMessage(null);
    setEofSent(false);
    setSessionReady(false);
  };

  const cancel = () => {
    void postSessionAction("kill");
    abortRef.current?.abort();
    abortRef.current = null;
    sessionRef.current = null;
    setSessionReady(false);
    setRunning(false);
    setStage("done");
    setDone(
      (current) =>
        current ?? {
          outcome: "cancelled",
          durationMs: 0,
          exitCode: null,
          signal: "SIGKILL",
          truncated: false,
        },
    );
  };

  const sendLine = async (line: string) => {
    const payload = `${line}\n`;
    const ok = await postSessionAction("write", payload);
    if (ok) {
      setChunks((current) => [...current, { stream: "stdin", text: payload }]);
    }
  };

  const sendEof = async () => {
    const ok = await postSessionAction("eof");
    if (ok) setEofSent(true);
  };

  const start = ({
    tool,
    text,
    version,
    files,
    args,
    stdin,
    onUnsupportedFallback,
  }: {
    readonly tool: string;
    readonly text: string;
    readonly version?: string;
    readonly files?: readonly CodeProjectFile[];
    readonly args?: readonly string[];
    readonly stdin?: string;
    readonly onUnsupportedFallback: () => void;
  }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const runNumber = ++runCounterRef.current;

    sessionRef.current = null;
    setActive(true);
    setRunning(true);
    setStage("connecting");
    setChunks([]);
    setDone(null);
    setErrorMessage(null);
    setEofSent(false);
    setSessionReady(false);

    void (async () => {
      try {
        const response = await fetch("/api/code-execution/sessions", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "text/event-stream" },
          body: JSON.stringify({
            tool,
            text,
            ...(version ? { version } : {}),
            ...(files && files.length > 0 ? { files } : {}),
            ...(args && args.length > 0 ? { args } : {}),
            ...(stdin !== undefined && stdin.length > 0 ? { stdin } : {}),
          }),
          signal: controller.signal,
        });

        if (runCounterRef.current !== runNumber) return;

        if (!response.ok || !response.body) {
          const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
          setErrorMessage(payload?.error?.message ?? "Could not start the interactive run.");
          setStage("error");
          setRunning(false);
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let receivedTerminal = false;

        const handleEvent = (event: InteractiveEvent) => {
          if (runCounterRef.current !== runNumber) return;
          switch (event.type) {
            case "session":
              sessionRef.current = { id: event.id, token: event.token };
              setSessionReady(true);
              break;
            case "stage":
              setStage(event.stage);
              break;
            case "data":
              setChunks((current) => [...current, { stream: event.stream, text: event.data }]);
              break;
            case "done":
              receivedTerminal = true;
              sessionRef.current = null;
              setSessionReady(false);
              setRunning(false);
              setStage("done");
              setDone({
                outcome: event.outcome,
                durationMs: event.durationMs,
                exitCode: event.exitCode,
                signal: event.signal,
                truncated: event.truncated,
                memoryBytes: event.memoryBytes ?? null,
                cpuTimeMs: event.cpuTimeMs ?? null,
              });
              break;
            case "error":
              receivedTerminal = true;
              sessionRef.current = null;
              setSessionReady(false);
              setRunning(false);
              if (event.code === "unsupported") {
                setActive(false);
                setStage("idle");
                onUnsupportedFallback();
                return;
              }
              setErrorMessage(event.message);
              setStage("error");
              break;
          }
        };

        while (true) {
          const { value, done: streamDone } = await reader.read();
          if (streamDone) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split("\n\n");
          buffer = blocks.pop() ?? "";
          for (const block of blocks) {
            for (const line of block.split("\n")) {
              if (!line.startsWith("data:")) continue;
              const json = line.slice(5).trim();
              if (!json) continue;
              try {
                handleEvent(JSON.parse(json) as InteractiveEvent);
              } catch {
                // Ignore malformed frames.
              }
            }
          }
        }

        if (runCounterRef.current === runNumber && !receivedTerminal && !controller.signal.aborted) {
          sessionRef.current = null;
          setSessionReady(false);
          setRunning(false);
          setStage("done");
          setDone({
            outcome: "ok",
            durationMs: 0,
            exitCode: 0,
            signal: null,
            truncated: false,
          });
        }
      } catch (error) {
        if (controller.signal.aborted || runCounterRef.current !== runNumber) return;
        sessionRef.current = null;
        setSessionReady(false);
        setRunning(false);
        setStage("error");
        setErrorMessage(error instanceof Error ? error.message : "Connection to the execution server was lost.");
      }
    })();
  };

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  return {
    active,
    running,
    stage,
    chunks,
    done,
    errorMessage,
    canSendInput: running && sessionReady && stage !== "compile" && !eofSent,
    eofSent,
    start,
    sendLine,
    sendEof,
    cancel,
    reset,
  };
}

export function ErrorLocationJumpBar({
  locations,
  onJump,
}: {
  readonly locations: readonly ErrorLocation[];
  readonly onJump: (location: ErrorLocation) => void;
}) {
  if (locations.length === 0) return null;
  return (
    <div
      aria-label="Error locations"
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-destructive/20 bg-destructive/5 px-4 py-1.5 text-xs"
      role="group"
    >
      <span className="shrink-0 font-medium text-muted-foreground">Jump to error:</span>
      <TooltipProvider>
        {locations.map((loc, index) => {
          const label = loc.column != null ? `${loc.file}:${loc.line}:${loc.column}` : `${loc.file}:${loc.line}`;
          const tooltipText = loc.message ?? `Jump to line ${loc.line}`;
          return (
            <Tooltip key={`${loc.file}:${loc.line}:${loc.column ?? 0}:${index}`}>
              <TooltipTrigger asChild>
                <Button className="font-mono" onClick={() => onJump(loc)} size="xs" type="button" variant="outline">
                  {label}
                </Button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs break-words">{tooltipText}</TooltipContent>
            </Tooltip>
          );
        })}
      </TooltipProvider>
    </div>
  );
}

export function InteractiveConsole({
  state,
  title,
  errorLocations,
  onJumpToLocation,
}: {
  readonly state: InteractiveRunState;
  readonly title: string;
  readonly errorLocations?: readonly ErrorLocation[];
  readonly onJumpToLocation?: (location: ErrorLocation) => void;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const outputRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const plainOutput = stripAnsiCodes(
    state.chunks
      .filter((chunk) => chunk.stream !== "stdin")
      .map((chunk) => chunk.text)
      .join(""),
  );
  const groupedChunks = groupConsoleChunks(state.chunks);

  useEffect(() => {
    const el = outputRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.chunks, state.stage]);

  useEffect(() => {
    if (state.canSendInput) {
      inputRef.current?.focus();
    }
  }, [state.canSendInput]);

  useEffect(() => {
    if (!state.running) setDraft("");
  }, [state.running]);

  const submitLine = async () => {
    if (!state.canSendInput || sending) return;
    const line = draft;
    setDraft("");
    setSending(true);
    try {
      await state.sendLine(line);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      event.stopPropagation();
      void submitLine();
      return;
    }
    if (event.key.toLowerCase() === "d" && event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      void state.sendEof();
    }
  };

  const verdict = state.done ? describeInteractiveOutcome(state.done) : null;
  const statusText = state.running
    ? state.stage === "compile"
      ? "Compiling…"
      : state.stage === "run"
        ? state.eofSent
          ? "Running (end of input sent)…"
          : "Running — type input below when prompted"
        : "Starting interactive session…"
    : (verdict?.summary ?? state.errorMessage ?? "");

  const copyOutput = async () => {
    if (!plainOutput) return;
    try {
      await navigator.clipboard.writeText(plainOutput);
      toast.success("Output copied to clipboard.");
    } catch {
      toast.error("Could not copy output.");
    }
  };

  return (
    <WorkspaceSurface
      actions={
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <ToolActionButton
                action="copy"
                disabled={!plainOutput}
                iconOnly
                onClick={() => void copyOutput()}
                type="button"
              >
                Copy output
              </ToolActionButton>
            </TooltipTrigger>
            <TooltipContent>Copy program output</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <ToolActionButton
                action="download"
                disabled={!plainOutput}
                iconOnly
                onClick={() => downloadResultContent(plainOutput, "text/plain", "output.txt")}
                type="button"
              >
                Download output
              </ToolActionButton>
            </TooltipTrigger>
            <TooltipContent>Download output (output.txt)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Clear console"
                className="text-muted-foreground"
                disabled={state.running}
                onClick={state.reset}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Clear console</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      }
      className="h-full"
      meta={
        state.running ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
            {state.stage === "compile" ? "Compiling" : "Live"}
          </span>
        ) : state.done ? (
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            <span>{formatDuration(state.done.durationMs)}</span>
            {state.done.cpuTimeMs != null ? (
              <>
                <span aria-hidden="true">·</span>
                <span>CPU {formatDuration(state.done.cpuTimeMs)}</span>
              </>
            ) : null}
            {state.done.memoryBytes != null ? (
              <>
                <span aria-hidden="true">·</span>
                <span>Memory {formatMemory(state.done.memoryBytes)}</span>
              </>
            ) : null}
          </span>
        ) : null
      }
      purpose="result"
      title={title}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        {statusText ? (
          <div
            aria-live="polite"
            className={`flex min-h-[41px] shrink-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 border-b px-4 py-1.5 text-xs ${
              state.stage === "error" || verdict?.level === "error"
                ? "border-destructive/20 bg-destructive/5 text-destructive"
                : verdict?.level === "warn"
                  ? "border-warning/25 bg-warning/10 text-foreground"
                  : verdict?.level === "ok"
                    ? "border-border bg-muted/40 text-foreground"
                    : "border-border bg-muted/30 text-muted-foreground"
            }`}
            role="status"
          >
            {state.running ? (
              <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
            ) : state.stage === "error" || verdict?.level === "error" ? (
              <CircleX aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />
            ) : verdict?.level === "warn" ? (
              <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
            ) : verdict?.level === "ok" ? (
              <CircleCheck aria-hidden="true" className="size-3.5 shrink-0 text-success" />
            ) : null}
            <span className="font-medium">{statusText}</span>
            {verdict?.detail ? <span className="text-muted-foreground">{verdict.detail}</span> : null}
          </div>
        ) : null}

        {errorLocations && errorLocations.length > 0 && onJumpToLocation ? (
          <ErrorLocationJumpBar locations={errorLocations} onJump={onJumpToLocation} />
        ) : null}

        <div
          className="min-h-0 flex-1 overflow-auto px-4 py-3 font-mono text-sm leading-relaxed"
          onClick={() => {
            if (state.canSendInput) inputRef.current?.focus();
          }}
          ref={outputRef}
          role="log"
        >
          {state.chunks.length === 0 ? (
            state.running ? (
              <Muted className="font-sans text-xs">
                {state.stage === "compile"
                  ? "Compiling your code…"
                  : "Waiting for output or input. If your program reads from stdin, type below and press Enter."}
              </Muted>
            ) : state.stage === "done" ? (
              <Muted className="font-sans text-xs">Your program finished without printing anything.</Muted>
            ) : null
          ) : (
            <pre className="m-0 whitespace-pre-wrap break-words font-mono text-sm leading-relaxed">
              {groupedChunks.map((chunk, chunkIndex) => {
                if (chunk.stream === "stdin") {
                  return (
                    <span className="font-medium text-primary" key={chunkIndex}>
                      {chunk.text}
                    </span>
                  );
                }
                const defaultColor = chunk.stream === "stderr" ? "text-destructive" : "text-foreground";
                const segments = parseAnsiSegments(chunk.text);
                return segments.map((segment, segIndex) => (
                  <span className={ansiStyleToClassName(segment.style, defaultColor)} key={`${chunkIndex}-${segIndex}`}>
                    {segment.text}
                  </span>
                ));
              })}
            </pre>
          )}
        </div>

        {state.running ? (
          <div className="flex items-center gap-2 border-t border-border bg-muted/20 px-3 py-2">
            <span aria-hidden="true" className="select-none font-mono text-sm font-semibold text-primary">
              &gt;
            </span>
            <input
              aria-label="Interactive program input"
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent font-mono text-sm text-foreground outline-none placeholder:font-sans placeholder:text-xs placeholder:text-muted-foreground disabled:opacity-50"
              disabled={!state.canSendInput || sending}
              onChange={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={onInputKeyDown}
              placeholder={
                state.eofSent
                  ? "End of input sent — waiting for program to finish…"
                  : state.stage === "compile"
                    ? "Compiling…"
                    : "Type input and press Enter…"
              }
              ref={inputRef}
              spellCheck={false}
              type="text"
              value={draft}
            />
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    disabled={!state.canSendInput || sending}
                    onClick={() => void submitLine()}
                    size="xs"
                    type="button"
                    variant="secondary"
                  >
                    <CornerDownLeft aria-hidden="true" className="size-3.5" />
                    Send
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Send this line to stdin (Enter)</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    disabled={!state.canSendInput || sending}
                    onClick={() => void state.sendEof()}
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    <SquareSlash aria-hidden="true" className="size-3.5" />
                    End input
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Send EOF (Ctrl+D) for programs that read until input closes</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        ) : null}
      </div>
    </WorkspaceSurface>
  );
}

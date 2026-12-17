"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertCircle,
  ArrowUp,
  Bell,
  CheckCircle2,
  ChevronDown,
  CornerDownLeft,
  Loader2,
  PanelRight,
  Plus,
  Sparkles,
  Square,
  SquarePen,
  X,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger, toast } from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { appHref } from "@/lib/routing/subdomains.ts";
import { humanizeToolName } from "@/components/assistant/ApprovalCard";
import type { AssistantIntegrationUI } from "@/components/assistant/types";
import {
  NEW_THREAD_TITLE,
  type AssistantActivityStep,
  type AssistantApproval,
  type AssistantMessage,
  type AssistantRun,
} from "@/lib/assistant/types";
import { summarizeActivityFlow } from "@/lib/assistant/activity";
import type { AssistantController } from "@/lib/assistant/useAssistant";
import type { AdminScreenDescriptor } from "./useAdminAssistantIntegration";
import { measureInputCaretGazeX } from "./CanopyPetAvatar";

export type PetTrayMode = "hidden" | "compose" | "status";
export type TypingGazeState = { active: boolean; x: number; hasText: boolean };

export type AdminCompanionPetTrayProps = {
  assistant: AssistantController;
  integration: AssistantIntegrationUI;
  screen: AdminScreenDescriptor;
  mood: "idle" | "composing" | "thinking" | "approval" | "done" | "error";
  hovered: boolean;
  trayMode: PetTrayMode;
  unreadCount: number;
  pendingApprovalRun?: AssistantRun;
  displayMode: "pet" | "mini";
  onOpenCompose: () => void;
  onToggleStatus: () => void;
  onDismissTray: () => void;
  onDismissActivity: () => void;
  onExpand: () => void;
  onToggleDisplayMode: () => void;
  flipAbove?: boolean;
  controlOffsetX?: number;
  pillOffsetX?: number;
  justCompletedPeek?: boolean;
  activityDismissed?: boolean;
  hasSessionTask?: boolean;
  onTypingGazeChange?: (gaze: TypingGazeState) => void;
};

type SecondaryActivityItem = {
  id: string;
  threadId: string;
  title: string;
  kind: "running" | "done";
  priority: number;
};

const MAX_ACTIVITY_ITEMS = 3;
const GAZE_CHANGE_EPSILON = 0.015;
const EASE_OUT = [0.22, 1, 0.36, 1] as const;

const GLASS_PILL_SURFACE =
  "border border-border bg-card text-foreground shadow-[0_8px_28px_rgba(17,18,20,0.14),0_2px_6px_rgba(17,18,20,0.08)]";

const ICON_BUTTON_CLASS =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40";

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function getLatestMessageText(messages: readonly AssistantMessage[] | undefined, role: "user" | "assistant"): string {
  if (!messages?.length) return "";
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role !== role) continue;
    const text = msg.parts
      .filter((part): part is { type: "text"; text: string } => part.type === "text")
      .map((part) => part.text.trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (text) return text;
  }
  return "";
}

function extractStreamSubtitle(
  reasoning: string | undefined,
  text: string | undefined,
  activity: AssistantActivityStep[] | undefined,
): string {
  if (activity && activity.length > 0) {
    const summary = summarizeActivityFlow(activity, true);
    const activeToolOrStep =
      summary.activeStep &&
      (summary.activeStep.kind === "tool" ||
        summary.activeStep.kind === "approval" ||
        summary.activeStep.kind === "stage");
    if (activeToolOrStep || !text || text.trim().length === 0) {
      return summary.headline;
    }
  }
  if (text && text.trim().length > 0) {
    return stripInlineMarkdown(text);
  }
  if (reasoning) {
    const step = [...reasoning.matchAll(/\*\*([^*\n]{1,80})\*\*/g)].at(-1)?.[1]?.trim();
    if (step) return step;
    const lastLine = reasoning
      .split(/\r?\n/)
      .map((line) => stripInlineMarkdown(line))
      .filter(Boolean)
      .at(-1);
    if (lastLine) return lastLine;
  }
  return "Thinking…";
}

function getTaskTitle(assistant: AssistantController, latestRun: AssistantRun | undefined): string {
  const threadTitle = assistant.detail?.thread.title?.trim();
  if (threadTitle && threadTitle !== NEW_THREAD_TITLE) {
    return threadTitle;
  }
  const activePrompt = assistant.stream?.run.request.message?.trim();
  if (activePrompt) return activePrompt;

  const latestRunPrompt = latestRun?.request.message?.trim();
  if (latestRunPrompt) return latestRunPrompt;

  const latestUserText = getLatestMessageText(assistant.detail?.messages, "user");
  if (latestUserText) return latestUserText;

  return "Admin assistant";
}

function formatArgValue(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") {
    const clean = value.replace(/\s+/g, " ").trim();
    return clean.length > 28 ? `${clean.slice(0, 27)}…` : clean;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    if (value.length <= 2 && value.every((item) => typeof item !== "object" || item === null)) {
      return `[${value.map((item) => formatArgValue(item)).join(", ")}]`;
    }
    return `${value.length} items`;
  }
  return "{…}";
}

function formatApprovalArgsPreview(calls: AssistantApproval["calls"]): string {
  const pairs: string[] = [];
  for (const call of calls) {
    if (call.input && typeof call.input === "object" && !Array.isArray(call.input)) {
      for (const [key, val] of Object.entries(call.input as Record<string, unknown>)) {
        if (val === undefined) continue;
        pairs.push(`${key}: ${formatArgValue(val)}`);
        if (pairs.length >= 4) break;
      }
    }
    if (pairs.length >= 4) break;
  }
  return pairs.length > 0 ? pairs.join(", ") : "Review requested action before running.";
}

function formatBadgeCount(count: number): string {
  return count > 9 ? "9+" : String(count);
}

export function AdminCompanionPetTray({
  assistant,
  integration,
  screen,
  mood,
  hovered,
  trayMode,
  unreadCount,
  pendingApprovalRun,
  displayMode,
  onOpenCompose,
  onToggleStatus,
  onDismissTray,
  onDismissActivity,
  onExpand,
  onToggleDisplayMode,
  flipAbove = false,
  controlOffsetX = 0,
  pillOffsetX = 0,
  justCompletedPeek = false,
  activityDismissed = false,
  hasSessionTask = false,
  onTypingGazeChange,
}: AdminCompanionPetTrayProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const composeInputRef = useRef<HTMLInputElement>(null);
  const followUpInputRef = useRef<HTMLInputElement>(null);
  const composeInputId = useId();
  const followUpInputId = useId();

  const [replyOpen, setReplyOpen] = useState(false);
  const [followUpText, setFollowUpText] = useState("");

  const runs = assistant.detail?.runs ?? [];
  const latestRun = runs.at(-1);
  const hasPendingApproval = Boolean(pendingApprovalRun?.approval && !pendingApprovalRun.approval.decision);
  const isStreaming = Boolean(assistant.stream) || assistant.submitting;

  const isAgentUnavailable = !integration.enabled;
  const isAiUnavailable = !assistant.loading && assistant.availability !== null && !assistant.availability.enabled;
  const isUnavailable = isAgentUnavailable || isAiUnavailable;

  const canSubmit = !isUnavailable && !isStreaming && !assistant.loading && Boolean(assistant.availability?.enabled);
  const canSendCompose = canSubmit && assistant.message.trim().length > 0;
  const canSendFollowUp = canSubmit && followUpText.trim().length > 0;

  const recentPreview = useMemo(
    () => stripInlineMarkdown(getLatestMessageText(assistant.detail?.messages, "assistant")),
    [assistant.detail?.messages],
  );
  const latestError =
    assistant.error || (latestRun?.status === "failed" ? (latestRun.errorMessage ?? "The last request failed.") : "");
  const isErrorState = !hasPendingApproval && !isStreaming && (Boolean(latestError) || mood === "error");

  const taskTitle = useMemo(() => getTaskTitle(assistant, latestRun), [assistant, latestRun]);
  const streamSubtitle = useMemo(() => {
    if (assistant.submitting && !assistant.stream) {
      if (latestRun?.status === "awaiting-client-action" && latestRun.activity?.length) {
        return summarizeActivityFlow(latestRun.activity, true).headline;
      }
      return "Starting chat…";
    }
    return extractStreamSubtitle(assistant.stream?.reasoning, assistant.stream?.text, assistant.stream?.activity);
  }, [assistant.submitting, assistant.stream, latestRun]);

  // Secondary active/unread threads so multi-task activity stays scannable (up to 3 total cards).
  const secondaryActivityItems = useMemo<SecondaryActivityItem[]>(() => {
    const items: SecondaryActivityItem[] = [];
    const seen = new Set<string>();
    if (assistant.selected) seen.add(assistant.selected);

    const threadById = new Map(assistant.threads.map((thread) => [thread.id, thread]));

    // 1. Background threads currently running.
    for (const activeId of assistant.activeThreadIds) {
      if (seen.has(activeId) || activeId === "new" || activeId.startsWith("new:")) continue;
      seen.add(activeId);
      const thread = threadById.get(activeId);
      const rawTitle = thread?.title?.trim();
      items.push({
        id: `active:${activeId}`,
        threadId: activeId,
        title: rawTitle && rawTitle !== NEW_THREAD_TITLE ? rawTitle : "Running task",
        kind: "running",
        priority: 3,
      });
    }

    // 2. Additional unread recent threads when multiple updates are waiting.
    const extraUnreadSlots = Math.max(0, unreadCount - 1);
    if (extraUnreadSlots > 0 && items.length < MAX_ACTIVITY_ITEMS - 1) {
      let addedUnread = 0;
      for (const thread of assistant.threads) {
        if (addedUnread >= extraUnreadSlots || items.length >= MAX_ACTIVITY_ITEMS - 1) break;
        if (seen.has(thread.id)) continue;
        seen.add(thread.id);
        const rawTitle = thread.title.trim();
        items.push({
          id: `recent:${thread.id}`,
          threadId: thread.id,
          title: rawTitle && rawTitle !== NEW_THREAD_TITLE ? rawTitle : "Recent conversation",
          kind: "done",
          priority: 2,
        });
        addedUnread += 1;
      }
    }

    return items.sort((a, b) => a.priority - b.priority).slice(0, MAX_ACTIVITY_ITEMS - 1);
  }, [assistant.activeThreadIds, assistant.selected, assistant.threads, unreadCount]);

  // Priority order: Needs Input/Approval (0) -> Error/Blocked (1) -> Ready/Done (2) -> Running (3) -> Idle (4)
  const primaryPriority = hasPendingApproval
    ? 0
    : isErrorState
      ? 1
      : !isStreaming && (Boolean(recentPreview) || latestRun?.status === "completed")
        ? 2
        : isStreaming
          ? 3
          : 4;

  const hasActivity =
    !activityDismissed &&
    (trayMode === "status" ||
      isStreaming ||
      hasPendingApproval ||
      unreadCount > 0 ||
      secondaryActivityItems.length > 0 ||
      hasSessionTask);

  // True Mini mode hides the pet character and keeps the Floating Control Pill permanently visible.
  // While working (`isStreaming`), awaiting approval, or briefly peeking right after completion,
  // keep the Control Pill visible (with its live Bell badge); when unhovered after completion,
  // tuck into a semantic colored resting bottom pill (green for unread success, red for error).
  const showRestingHandle =
    displayMode !== "mini" &&
    trayMode === "hidden" &&
    !hovered &&
    !isStreaming &&
    !hasPendingApproval &&
    !justCompletedPeek &&
    secondaryActivityItems.every((item) => item.kind !== "running");
  const showControlPill = trayMode !== "compose" && !showRestingHandle;
  const hasUnreadSuccess = unreadCount > 0 || secondaryActivityItems.some((item) => item.kind === "done");

  const showBellBadge =
    hasPendingApproval || unreadCount > 0 || isStreaming || secondaryActivityItems.length > 0 || mood === "error";
  const activeSignalCount =
    secondaryActivityItems.length + (hasPendingApproval || isStreaming || mood === "error" ? 1 : 0);
  const badgeCount = Math.max(unreadCount, activeSignalCount, 1);

  const statusPillExpanded = hasPendingApproval || (!isStreaming && replyOpen);
  const tooltipSide = flipAbove ? "top" : "bottom";
  const enterOffsetY = flipAbove ? 6 : -6;

  const pillMotionProps = prefersReducedMotion
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.08 },
      }
    : {
        initial: { opacity: 0, y: enterOffsetY, scale: 0.96 },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: { opacity: 0, y: enterOffsetY * 0.6, scale: 0.96 },
        transition: { duration: 0.16, ease: EASE_OUT },
      };

  const pillOffsetXRef = useRef(pillOffsetX);
  useEffect(() => {
    pillOffsetXRef.current = pillOffsetX;
  }, [pillOffsetX]);

  const [composeInputEl, setComposeInputEl] = useState<HTMLInputElement | null>(null);
  const setComposeInputNode = useCallback((node: HTMLInputElement | null) => {
    composeInputRef.current = node;
    setComposeInputEl(node);
  }, []);

  const lastGazeRef = useRef<TypingGazeState>({ active: false, x: 0, hasText: false });
  const gazeRafRef = useRef<number | null>(null);
  const pendingGazeInputRef = useRef<HTMLInputElement | null>(null);
  const focusRafRef = useRef<number | null>(null);
  const focusTimerRef = useRef<number | null>(null);

  const cancelScheduledGaze = useCallback(() => {
    if (gazeRafRef.current !== null) {
      window.cancelAnimationFrame(gazeRafRef.current);
      gazeRafRef.current = null;
    }
    pendingGazeInputRef.current = null;
  }, []);

  const cancelScheduledFocus = useCallback(() => {
    if (focusRafRef.current !== null) {
      window.cancelAnimationFrame(focusRafRef.current);
      focusRafRef.current = null;
    }
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
  }, []);

  const emitTypingGaze = useCallback(
    (next: TypingGazeState) => {
      const prev = lastGazeRef.current;
      if (
        prev.active === next.active &&
        prev.hasText === next.hasText &&
        Math.abs(prev.x - next.x) < GAZE_CHANGE_EPSILON
      ) {
        return;
      }
      lastGazeRef.current = next;
      onTypingGazeChange?.(next);
    },
    [onTypingGazeChange],
  );

  const syncInputGaze = useCallback(
    (input: HTMLInputElement | null, active: boolean) => {
      if (!active || !input) {
        cancelScheduledGaze();
        emitTypingGaze({ active: false, x: 0, hasText: false });
        return;
      }
      pendingGazeInputRef.current = input;
      if (gazeRafRef.current !== null) return;
      gazeRafRef.current = window.requestAnimationFrame(() => {
        gazeRafRef.current = null;
        const target = pendingGazeInputRef.current;
        pendingGazeInputRef.current = null;
        if (!target || !target.isConnected) return;
        const x = measureInputCaretGazeX(target, pillOffsetXRef.current);
        emitTypingGaze({ active: true, x, hasText: target.value.trim().length > 0 });
      });
    },
    [cancelScheduledGaze, emitTypingGaze],
  );

  const focusInputImmediately = useCallback(
    (input: HTMLInputElement | null) => {
      cancelScheduledFocus();
      if (!input || isUnavailable) return;
      const runFocus = () => {
        if (!input.isConnected || input.disabled) return;
        input.focus({ preventScroll: true });
        const len = input.value.length;
        try {
          input.setSelectionRange(len, len);
        } catch {
          // Ignore selection errors on unsupported input states.
        }
        syncInputGaze(input, true);
      };
      runFocus();
      // Retry after Radix ContextMenu or AnimatePresence finishes restoring/mounting focus.
      focusRafRef.current = window.requestAnimationFrame(() => {
        focusRafRef.current = null;
        runFocus();
      });
      focusTimerRef.current = window.setTimeout(() => {
        focusTimerRef.current = null;
        runFocus();
      }, 32);
    },
    [cancelScheduledFocus, isUnavailable, syncInputGaze],
  );

  const handleInputBlur = useCallback(() => {
    cancelScheduledFocus();
    cancelScheduledGaze();
    emitTypingGaze({ active: false, x: 0, hasText: false });
  }, [cancelScheduledFocus, cancelScheduledGaze, emitTypingGaze]);

  // Focus single-line compose input once it mounts (after AnimatePresence exit) and aim eyes at caret.
  useEffect(() => {
    if (trayMode === "compose" && !isUnavailable) {
      if (composeInputEl) {
        focusInputImmediately(composeInputEl);
        return cancelScheduledFocus;
      }
      return undefined;
    }
    cancelScheduledFocus();
    if (trayMode !== "status" || !replyOpen) {
      cancelScheduledGaze();
      emitTypingGaze({ active: false, x: 0, hasText: false });
    }
  }, [
    trayMode,
    composeInputEl,
    isUnavailable,
    replyOpen,
    focusInputImmediately,
    cancelScheduledFocus,
    cancelScheduledGaze,
    emitTypingGaze,
  ]);

  // Collapse inline follow-up whenever leaving completed/error status state.
  useEffect(() => {
    if (trayMode !== "status" || isStreaming || hasPendingApproval) {
      setReplyOpen(false);
    }
  }, [trayMode, isStreaming, hasPendingApproval]);

  // Focus inline follow-up input when expanded and aim eyes at caret.
  useEffect(() => {
    if (trayMode === "status" && replyOpen && !isUnavailable) {
      focusInputImmediately(followUpInputRef.current);
      return cancelScheduledFocus;
    }
  }, [trayMode, replyOpen, isUnavailable, focusInputImmediately, cancelScheduledFocus]);

  useEffect(() => {
    return () => {
      cancelScheduledFocus();
      cancelScheduledGaze();
      onTypingGazeChange?.({ active: false, x: 0, hasText: false });
    };
  }, [cancelScheduledFocus, cancelScheduledGaze, onTypingGazeChange]);

  function dispatchPrompt(rawMessage: string, options: { switchToStatus?: boolean; clearFollowUp?: boolean }) {
    const trimmed = rawMessage.trim();
    if (!trimmed || !canSubmit) return;

    const agentId = assistant.composerSelection.agentId ?? integration.initialAgentId;
    const prepared = integration.prepareRequest({
      operation: integration.conversationOperation,
      agentId,
      message: trimmed,
      includeContext: true,
      settings: assistant.requestSettings,
      attachmentIds: [],
    });

    if (options.clearFollowUp) {
      setFollowUpText("");
      setReplyOpen(false);
    }

    const sendPromise = assistant.send(prepared.input, (run) => prepared.onCreated?.(run), assistant.scopeId, {
      executionMode: "conversational",
    });

    if (options.switchToStatus) {
      onToggleStatus();
    }

    void sendPromise
      .then((sent) => {
        if (!sent) prepared.dispose?.();
      })
      .catch((cause) => {
        prepared.dispose?.();
        toast.error(cause instanceof Error ? cause.message : "Could not send message. Try again.");
      });
  }

  function handleComposeKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onDismissTray();
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSendCompose) {
        dispatchPrompt(assistant.message, { switchToStatus: true });
      }
    }
  }

  function handleFollowUpKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setReplyOpen(false);
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSendFollowUp) {
        dispatchPrompt(followUpText, { clearFollowUp: true });
      }
    }
  }

  function handleStartFreshThread() {
    assistant.startNewThread();
    composeInputRef.current?.focus();
  }

  function handleSelectSecondaryThread(threadId: string) {
    void assistant.choose(threadId);
    onExpand();
  }

  const approvalToolNames = hasPendingApproval
    ? [...new Set(pendingApprovalRun!.approval!.calls.map((call) => humanizeToolName(call.toolName)))].join(", ")
    : "";
  const approvalArgsPreview = hasPendingApproval ? formatApprovalArgsPreview(pendingApprovalRun!.approval!.calls) : "";

  const statusPreviewText = isErrorState
    ? latestError || "The last request failed."
    : recentPreview ||
      (isUnavailable ? "Configure AI setup to start chatting." : `No recent activity yet — ask about ${screen.label}.`);

  const unavailableInlineNotice = (
    <span className="min-w-0 flex-1 truncate px-1.5 text-xs text-muted-foreground">
      {isAgentUnavailable ? (
        <>
          Enable an admin agent in{" "}
          <Link
            href={appHref("/admin/agents")}
            onClick={onDismissTray}
            className="font-medium text-primary underline decoration-primary/45 underline-offset-2 hover:decoration-primary"
          >
            AI agents
          </Link>
        </>
      ) : (
        <>
          Configure AI in{" "}
          <Link
            href={appHref("/admin/settings/ai")}
            onClick={onDismissTray}
            className="font-medium text-primary underline decoration-primary/45 underline-offset-2 hover:decoration-primary"
          >
            AI settings
          </Link>
        </>
      )}
    </span>
  );

  const primaryStatusPill = (
    <div
      className={cn(
        "group relative w-[min(316px,calc(100vw-24px))] transition-[border-radius] duration-150",
        GLASS_PILL_SURFACE,
        statusPillExpanded ? "rounded-[22px] px-3.5 py-2.5" : "rounded-full px-4 py-2.5",
      )}
    >
      {/* Top-left hover × button (hides the bubble without cancelling active/pending runs; clears completed/error cards) */}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={isStreaming || hasPendingApproval ? "Hide" : "Dismiss"}
            onClick={() => {
              if (isStreaming || hasPendingApproval) {
                onDismissTray();
                return;
              }
              onDismissActivity();
            }}
            className="absolute -top-2 -left-2 z-10 inline-flex h-5 w-5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground opacity-0 shadow-sm transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">{isStreaming || hasPendingApproval ? "Hide" : "Dismiss"}</TooltipContent>
      </Tooltip>

      {hasPendingApproval ? (
        /* State A: Pending Approval */
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0 text-warning" aria-hidden="true" />
            <p className="min-w-0 flex-1 truncate text-[13px] leading-tight">
              <span className="font-semibold text-foreground">{approvalToolNames}</span>
              <span className="text-muted-foreground"> · Approval needed</span>
            </p>
          </div>
          <p className="truncate pl-6 text-xs text-muted-foreground">{approvalArgsPreview}</p>
          <div className="mt-1 flex items-center gap-1.5 pl-6">
            <button
              type="button"
              disabled={assistant.submitting}
              onClick={() => void assistant.respondToApproval(pendingApprovalRun!, true)}
              className="rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:bg-border disabled:text-muted-foreground"
            >
              Approve
            </button>
            <button
              type="button"
              disabled={assistant.submitting}
              onClick={() => void assistant.respondToApproval(pendingApprovalRun!, false)}
              className="rounded-full border border-border bg-muted px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-border/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              Reject
            </button>
            <button
              type="button"
              onClick={onExpand}
              className="ml-auto rounded text-xs font-medium text-muted-foreground underline-offset-2 transition-colors hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Details
            </button>
          </div>
        </div>
      ) : isStreaming ? (
        /* State B: Running / Thinking — ultra-clean 2-line card at rest, hover reveals ↩ and ■ */
        <div className="flex items-center gap-2.5">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold leading-tight text-foreground">{taskTitle}</p>
            <p className="mt-0.5 truncate text-xs leading-tight text-muted-foreground">{streamSubtitle}</p>
          </div>
          <div className="pointer-events-none flex shrink-0 items-center gap-1.5 opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Open full chat"
                  onClick={onExpand}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-border bg-muted text-foreground transition-colors hover:bg-border/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CornerDownLeft className="size-[14px]" aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>Open full chat</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Stop"
                  onClick={() => void assistant.stop(assistant.stream?.run)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-destructive/25 bg-destructive-soft text-destructive transition-colors hover:bg-destructive hover:text-destructive-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Square className="size-3 fill-current" aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>Stop</TooltipContent>
            </Tooltip>
          </div>
        </div>
      ) : (
        /* State C: Completed / Error / Idle */
        <div>
          <div className="flex items-center gap-2.5">
            {isErrorState ? (
              <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" />
            )}

            <button
              type="button"
              onClick={onExpand}
              className="min-w-0 flex-1 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <p className="truncate text-[13px] font-semibold leading-tight text-foreground">{taskTitle}</p>
              <p className="mt-0.5 truncate text-xs leading-tight text-muted-foreground">{statusPreviewText}</p>
            </button>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={replyOpen ? "Hide reply input" : "Reply"}
                  aria-expanded={replyOpen}
                  onClick={() => setReplyOpen((open) => !open)}
                  className={cn(
                    "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    replyOpen
                      ? "border-border bg-muted text-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <CornerDownLeft className="size-[14px]" aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>{replyOpen ? "Hide reply" : "Reply"}</TooltipContent>
            </Tooltip>
          </div>

          {/* Inline Follow-Up Input */}
          {replyOpen && (
            <div className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-input bg-muted px-2.5 py-1.5 transition-colors focus-within:border-foreground/30">
              {isUnavailable ? (
                unavailableInlineNotice
              ) : (
                <>
                  <label htmlFor={followUpInputId} className="sr-only">
                    Follow up
                  </label>
                  <input
                    ref={followUpInputRef}
                    id={followUpInputId}
                    type="text"
                    autoFocus
                    value={followUpText}
                    onChange={(event) => {
                      setFollowUpText(event.target.value);
                      syncInputGaze(event.currentTarget, true);
                    }}
                    onFocus={(event) => syncInputGaze(event.currentTarget, true)}
                    onBlur={handleInputBlur}
                    onSelect={(event) => syncInputGaze(event.currentTarget, true)}
                    onKeyUp={(event) => syncInputGaze(event.currentTarget, true)}
                    onClick={(event) => syncInputGaze(event.currentTarget, true)}
                    onKeyDown={handleFollowUpKeyDown}
                    placeholder="Follow up…"
                    disabled={assistant.loading}
                    className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-50"
                  />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Send follow-up"
                        disabled={!canSendFollowUp}
                        onClick={() => dispatchPrompt(followUpText, { clearFollowUp: true })}
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:bg-border disabled:text-muted-foreground"
                      >
                        <ArrowUp className="size-[14px]" aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side={tooltipSide}>Send follow-up</TooltipContent>
                  </Tooltip>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const orderedActivityCards = useMemo(() => {
    if (secondaryActivityItems.length === 0) return null;
    const entries: Array<{
      key: string;
      priority: number;
      kind: "primary" | "secondary";
      item?: SecondaryActivityItem;
    }> = [
      { key: "primary", priority: primaryPriority, kind: "primary" },
      ...secondaryActivityItems.map((item) => ({
        key: item.id,
        priority: item.priority,
        kind: "secondary" as const,
        item,
      })),
    ];
    return entries.sort((a, b) => a.priority - b.priority).slice(0, MAX_ACTIVITY_ITEMS);
  }, [primaryPriority, secondaryActivityItems]);

  return (
    <div
      className={cn(
        "flex items-center gap-2",
        flipAbove ? "flex-col-reverse" : "flex-col",
        displayMode === "pet" && (flipAbove ? "pb-1.5" : "pt-1.5"),
      )}
    >
      {/* Slot 1: Resting Bottom Pill OR Floating Control Pill OR New-Chat Compose Pill (single slot = zero vertical jump!) */}
      <AnimatePresence initial={false} mode="wait">
        {trayMode === "compose" ? (
          <div key="pet-compose-slot" style={pillOffsetX ? { transform: `translateX(${pillOffsetX}px)` } : undefined}>
            <motion.div
              role="dialog"
              aria-label="Start new chat"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              transition={{ duration: prefersReducedMotion ? 0.08 : 0.14, ease: EASE_OUT }}
              className={cn(
                "flex w-[min(316px,calc(100vw-24px))] items-center gap-1.5 rounded-full px-2 py-1.5 transition-colors",
                GLASS_PILL_SURFACE,
              )}
            >
              {isUnavailable ? (
                <>
                  {unavailableInlineNotice}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Dismiss"
                        onClick={onDismissTray}
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side={tooltipSide}>Dismiss</TooltipContent>
                  </Tooltip>
                </>
              ) : (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={`New chat · Context: ${screen.label}`}
                        disabled={assistant.loading}
                        onClick={handleStartFreshThread}
                        className={ICON_BUTTON_CLASS}
                      >
                        <Plus className="size-[15px]" aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side={tooltipSide}>New chat · Context: {screen.label}</TooltipContent>
                  </Tooltip>

                  <label htmlFor={composeInputId} className="sr-only">
                    Start new chat
                  </label>
                  <input
                    ref={setComposeInputNode}
                    id={composeInputId}
                    type="text"
                    autoFocus
                    value={assistant.message}
                    onChange={(event) => {
                      assistant.draft(event.target.value);
                      syncInputGaze(event.currentTarget, true);
                    }}
                    onFocus={(event) => syncInputGaze(event.currentTarget, true)}
                    onBlur={handleInputBlur}
                    onSelect={(event) => syncInputGaze(event.currentTarget, true)}
                    onKeyUp={(event) => syncInputGaze(event.currentTarget, true)}
                    onClick={(event) => syncInputGaze(event.currentTarget, true)}
                    onKeyDown={handleComposeKeyDown}
                    placeholder="Start new chat"
                    disabled={assistant.loading}
                    className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-50"
                  />

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Send message"
                        disabled={!canSendCompose}
                        onClick={() => dispatchPrompt(assistant.message, { switchToStatus: true })}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:bg-muted disabled:text-muted-foreground"
                      >
                        <ArrowUp className="size-[15px]" aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side={tooltipSide}>Send (Enter)</TooltipContent>
                  </Tooltip>
                </>
              )}
            </motion.div>
          </div>
        ) : showRestingHandle ? (
          <div
            key="pet-resting-handle-slot"
            style={controlOffsetX ? { transform: `translateX(${controlOffsetX}px)` } : undefined}
          >
            <motion.div
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0.06 : 0.14 }}
              className={cn(
                "h-[5px] w-8 rounded-full transition-colors",
                isErrorState
                  ? "bg-destructive ring-1 ring-destructive/40 shadow-[0_0_8px_rgba(220,38,38,0.4)]"
                  : hasUnreadSuccess
                    ? "bg-success ring-1 ring-success/40 shadow-[0_0_10px_rgba(18,161,80,0.45)]"
                    : "bg-foreground/30 shadow-xs",
              )}
            />
          </div>
        ) : showControlPill ? (
          <div
            key="pet-control-pill-slot"
            style={controlOffsetX ? { transform: `translateX(${controlOffsetX}px)` } : undefined}
          >
            <motion.div
              role="toolbar"
              aria-label="Admin assistant quick controls"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              transition={{ duration: prefersReducedMotion ? 0.08 : 0.14, ease: EASE_OUT }}
              className={cn("inline-flex items-center rounded-full px-1 py-1", GLASS_PILL_SURFACE)}
            >
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Start new chat"
                    onClick={onOpenCompose}
                    className={ICON_BUTTON_CLASS}
                  >
                    <SquarePen className="size-[15px]" aria-hidden="true" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side={tooltipSide}>Start new chat (⌥Space)</TooltipContent>
              </Tooltip>

              <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Open full assistant"
                    onClick={onExpand}
                    className={ICON_BUTTON_CLASS}
                  >
                    <PanelRight className="size-[15px]" aria-hidden="true" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side={tooltipSide}>Open full assistant</TooltipContent>
              </Tooltip>

              {displayMode === "mini" && (
                <>
                  <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Switch to pet mode"
                        onClick={onToggleDisplayMode}
                        className={ICON_BUTTON_CLASS}
                      >
                        <Sparkles className="size-[15px]" aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side={tooltipSide}>Switch to pet mode</TooltipContent>
                  </Tooltip>
                </>
              )}

              {hasActivity && (
                <>
                  <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />
                  {trayMode === "status" ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label="Hide activity"
                          onClick={onToggleStatus}
                          className={ICON_BUTTON_CLASS}
                        >
                          <ChevronDown
                            className={cn("size-[15px] transition-transform", flipAbove && "rotate-180")}
                            aria-hidden="true"
                          />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side={tooltipSide}>Hide activity</TooltipContent>
                    </Tooltip>
                  ) : (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={
                            hasPendingApproval ? "Approval needed" : isErrorState ? "View error" : "View activity"
                          }
                          onClick={onToggleStatus}
                          className={cn(ICON_BUTTON_CLASS, "relative", showBellBadge && "bg-muted text-foreground")}
                        >
                          <Bell className="size-[15px]" aria-hidden="true" />
                          {showBellBadge && (
                            <span
                              aria-hidden="true"
                              className={cn(
                                "pointer-events-none absolute -top-0.5 -right-0.5 inline-flex min-w-[15px] items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-[15px] shadow-sm",
                                hasPendingApproval
                                  ? "bg-warning text-warning-foreground"
                                  : isErrorState
                                    ? "bg-destructive text-destructive-foreground"
                                    : isStreaming
                                      ? "bg-primary text-primary-foreground"
                                      : "bg-success text-success-foreground",
                              )}
                            >
                              {formatBadgeCount(badgeCount)}
                            </span>
                          )}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side={tooltipSide}>
                        {hasPendingApproval ? "Approval needed" : isErrorState ? "View error" : "View activity"}
                      </TooltipContent>
                    </Tooltip>
                  )}
                </>
              )}
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Slot 2: Compact Live Task Status Pill (or Prioritized Activity Stack) — shifts inward independently */}
      <div style={pillOffsetX ? { transform: `translateX(${pillOffsetX}px)` } : undefined}>
        <AnimatePresence initial={false} mode="wait">
          {trayMode === "status" ? (
            <motion.div
              key="pet-status-pill"
              role="region"
              aria-label="Admin assistant activity"
              {...pillMotionProps}
              className={
                orderedActivityCards ? cn("flex gap-1.5", flipAbove ? "flex-col-reverse" : "flex-col") : undefined
              }
            >
              {orderedActivityCards
                ? orderedActivityCards.map((entry) =>
                    entry.kind === "primary" ? (
                      <div key="primary">{primaryStatusPill}</div>
                    ) : (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => handleSelectSecondaryThread(entry.item!.threadId)}
                        className={cn(
                          "flex w-[min(316px,calc(100vw-24px))] items-center gap-2.5 rounded-full px-3.5 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          GLASS_PILL_SURFACE,
                        )}
                      >
                        {entry.item!.kind === "running" ? (
                          <Loader2
                            className={cn("size-3.5 shrink-0 text-primary", !prefersReducedMotion && "animate-spin")}
                            aria-hidden="true"
                          />
                        ) : (
                          <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden="true" />
                        )}
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                          <span className="font-semibold text-foreground">{entry.item!.title}</span>
                          <span className="text-muted-foreground/60"> · </span>
                          <span>{entry.item!.kind === "running" ? "Running…" : "Ready"}</span>
                        </span>
                      </button>
                    ),
                  )
                : primaryStatusPill}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}

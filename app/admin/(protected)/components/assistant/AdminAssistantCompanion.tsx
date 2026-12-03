"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { GripHorizontal, Maximize2, RotateCcw, Settings, Sparkles, SquarePen } from "lucide-react";
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import type { AgentSummary } from "@/lib/agents/types";
import { useAssistant } from "@/lib/assistant/useAssistant";
import { AssistantPanel } from "@/components/assistant/AssistantPanel";
import { CanopyPetAvatar, type CompanionMood } from "./CanopyPetAvatar";
import { useCompanionLayout } from "./useCompanionLayout";
import { describeCurrentAdminScreen, useAdminAssistantIntegration } from "./useAdminAssistantIntegration";
import { AdminCompanionPetTray, type PetTrayMode } from "./AdminCompanionQuickBar";
import { useAdminCompanionSettings } from "./AdminCompanionSettingsContext";
import { PetSettingsDialog } from "./PetSettingsDialog";

export type AdminAssistantCompanionProps = {
  ownerId: string;
  agents: AgentSummary[];
};

const PET_ANCHOR_WIDTH = 84;
const PET_CENTER_OFFSET_X = 42;
const PET_CENTER_OFFSET_Y = 36;
const PET_EYE_DEADZONE_PX = 40;
const PET_KEY_NUDGE_PX = 16;
const PET_KEY_NUDGE_SHIFT_PX = 48;
const PET_SIZE_SCALE: Record<"sm" | "md" | "lg", number> = {
  sm: 0.85,
  md: 1,
  lg: 1.15,
};
const MINI_ANCHOR_WIDTH = 124;
const TRAY_PILL_MAX_WIDTH = 316;
const TRAY_CONTROL_PILL_WIDTH = 124;
const TRAY_RESTING_HANDLE_WIDTH = 28;
const TRAY_EDGE_MARGIN = 12;
const FLIP_ABOVE_THRESHOLD_PX = 190;
const HOVER_LEAVE_DELAY_MS = 150;
const PETTED_DURATION_MS = 1100;

type EyeOffset = { x: -1 | 0 | 1; y: -1 | 0 | 1 };
const NEUTRAL_EYE_OFFSET: EyeOffset = { x: 0, y: 0 };

const MOOD_STATUS_SUFFIX: Record<CompanionMood, string> = {
  idle: "",
  composing: " (Composing)",
  thinking: " (Working)",
  approval: " (Approval needed)",
  done: " (Response ready)",
  error: " (Error)",
};

function AdminAssistantCompanionInner({ ownerId, agents }: AdminAssistantCompanionProps) {
  const pathname = usePathname() ?? "/admin";
  const searchParams = useSearchParams();
  const searchString = searchParams?.toString() ?? "";
  const search = searchString ? `?${searchString}` : "";
  const router = useRouter();
  const prefersReducedMotion = useReducedMotion() ?? false;

  const screen = useMemo(() => describeCurrentAdminScreen(pathname), [pathname]);
  const { settings, settingsHydrated, updateSettings, setSettingsOpen, restoreCompanion, resetPositionsNonce } =
    useAdminCompanionSettings();

  const assistant = useAssistant("admin", undefined, ownerId);
  const integration = useAdminAssistantIntegration({
    agents,
    pathname,
    search,
    onMutated: () => router.refresh(),
  });
  const layout = useCompanionLayout({
    defaultCorner: settings.defaultCorner,
    disableShortcuts: !settings.keyboardShortcut,
    onShortcutToggle: () => {
      if (settings.displayMode === "hidden") {
        restoreCompanion();
        setTrayMode("compose");
        layout.openQuick();
        return true;
      }
      return false;
    },
  });
  const {
    collapse,
    consumeDidDrag,
    nudgePosition,
    openExpanded,
    openQuick,
    resetPosition,
    resetWindowPosition,
    setDisplayMode,
  } = layout;

  // Keep layout's pet/mini mode synced with shared companion settings.
  useEffect(() => {
    if (!settingsHydrated) return;
    if (settings.displayMode === "pet" || settings.displayMode === "mini") {
      if (layout.displayMode !== settings.displayMode) {
        setDisplayMode(settings.displayMode);
      }
    }
  }, [settingsHydrated, settings.displayMode, layout.displayMode, setDisplayMode]);

  // Apply position reset requests coming from PetSettingsDialog or /admin/agents/pet.
  const lastResetNonceRef = useRef(resetPositionsNonce);
  useEffect(() => {
    if (resetPositionsNonce === lastResetNonceRef.current) return;
    lastResetNonceRef.current = resetPositionsNonce;
    resetPosition();
    resetWindowPosition();
  }, [resetPositionsNonce, resetPosition, resetWindowPosition]);

  const handleToggleDisplayMode = useCallback(() => {
    const next = layout.displayMode === "pet" ? "mini" : "pet";
    setDisplayMode(next);
    updateSettings({ displayMode: next });
  }, [layout.displayMode, setDisplayMode, updateSettings]);

  const handleOpenSettings = useCallback(() => {
    setSettingsOpen(true);
  }, [setSettingsOpen]);

  const runs = assistant.detail?.runs ?? [];
  const latestRun = runs.at(-1);

  // Keep observeRuns active even when AssistantPanel is unmounted so inline
  // status-pill approvals always trigger router.refresh() on completion.
  useEffect(() => {
    integration.observeRuns?.(runs, assistant.freshRunIds);
  }, [runs, assistant.freshRunIds, integration]);

  const [trayMode, setTrayMode] = useState<PetTrayMode>("hidden");
  const prevViewRef = useRef(layout.view);

  useEffect(() => {
    const prevView = prevViewRef.current;
    prevViewRef.current = layout.view;
    if (layout.view === prevView) return;

    if (layout.view === "quick") {
      setTrayMode((current) => (current === "hidden" ? "compose" : current));
    } else {
      setTrayMode("hidden");
    }
  }, [layout.view]);

  const [hovered, setHovered] = useState(false);
  const [focusedWithin, setFocusedWithin] = useState(false);
  const [isPetted, setIsPetted] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);
  const pettedTimerRef = useRef<number | null>(null);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const clearPettedTimer = useCallback(() => {
    if (pettedTimerRef.current !== null) {
      window.clearTimeout(pettedTimerRef.current);
      pettedTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearHoverTimer, [clearHoverTimer]);
  useEffect(() => clearPettedTimer, [clearPettedTimer]);

  useEffect(() => {
    if (layout.view === "expanded") {
      clearHoverTimer();
      clearPettedTimer();
      setHovered(false);
      setFocusedWithin(false);
      setIsPetted(false);
    }
  }, [layout.view, clearHoverTimer, clearPettedTimer]);

  useEffect(() => {
    if (layout.dragging) {
      clearPettedTimer();
      setIsPetted(false);
    }
  }, [layout.dragging, clearPettedTimer]);

  const triggerPetted = useCallback(() => {
    if (!settings.petReaction || settings.animations === "off") return;
    clearPettedTimer();
    setIsPetted(true);
    pettedTimerRef.current = window.setTimeout(() => {
      pettedTimerRef.current = null;
      setIsPetted(false);
    }, PETTED_DURATION_MS);
  }, [clearPettedTimer, settings.petReaction, settings.animations]);

  const handleMouseEnter = useCallback(() => {
    clearHoverTimer();
    setHovered(true);
  }, [clearHoverTimer]);

  const handleMouseLeave = useCallback(() => {
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setHovered(false);
    }, HOVER_LEAVE_DELAY_MS);
  }, [clearHoverTimer]);

  const handleFocusCapture = useCallback(() => {
    clearHoverTimer();
    setFocusedWithin(true);
  }, [clearHoverTimer]);

  const handleBlurCapture = useCallback((event: ReactFocusEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setFocusedWithin(false);
  }, []);

  const [eyeOffset, setEyeOffset] = useState<EyeOffset>(NEUTRAL_EYE_OFFSET);
  const lastEyeOffsetRef = useRef<EyeOffset>(NEUTRAL_EYE_OFFSET);
  const petPositionRef = useRef(layout.position);
  petPositionRef.current = layout.position;

  const shouldTrackEyes =
    layout.hydrated &&
    layout.view !== "expanded" &&
    settings.displayMode === "pet" &&
    settings.eyeTracking &&
    settings.animations !== "off" &&
    !prefersReducedMotion &&
    !layout.dragging;

  useEffect(() => {
    if (!shouldTrackEyes) {
      if (lastEyeOffsetRef.current.x !== 0 || lastEyeOffsetRef.current.y !== 0) {
        lastEyeOffsetRef.current = NEUTRAL_EYE_OFFSET;
        setEyeOffset(NEUTRAL_EYE_OFFSET);
      }
      return;
    }

    const handlePointerMove = (event: PointerEvent) => {
      const pos = petPositionRef.current;
      const dx = event.clientX - (pos.x + PET_CENTER_OFFSET_X);
      const dy = event.clientY - (pos.y + PET_CENTER_OFFSET_Y);
      const nextX: -1 | 0 | 1 = dx > PET_EYE_DEADZONE_PX ? 1 : dx < -PET_EYE_DEADZONE_PX ? -1 : 0;
      const nextY: -1 | 0 | 1 = dy > PET_EYE_DEADZONE_PX ? 1 : dy < -PET_EYE_DEADZONE_PX ? -1 : 0;
      if (lastEyeOffsetRef.current.x === nextX && lastEyeOffsetRef.current.y === nextY) return;
      const next: EyeOffset = { x: nextX, y: nextY };
      lastEyeOffsetRef.current = next;
      setEyeOffset(next);
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
    };
  }, [shouldTrackEyes]);

  const [unreadCount, setUnreadCount] = useState(0);
  const [justCompletedPeek, setJustCompletedPeek] = useState(false);
  const [hasSessionTask, setHasSessionTask] = useState(false);
  const [activityDismissed, setActivityDismissed] = useState(false);
  const petContainerRef = useRef<HTMLDivElement>(null);
  const completedPeekTimerRef = useRef<number | null>(null);
  const seenFreshRunsRef = useRef(new Set<string>());
  const isViewingResponse = layout.view === "expanded" || trayMode === "status";

  const clearCompletedPeekTimer = useCallback(() => {
    if (completedPeekTimerRef.current !== null) {
      window.clearTimeout(completedPeekTimerRef.current);
      completedPeekTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearCompletedPeekTimer, [clearCompletedPeekTimer]);

  useEffect(() => {
    if (isViewingResponse) {
      setUnreadCount(0);
      clearCompletedPeekTimer();
      setJustCompletedPeek(false);
    }
  }, [isViewingResponse, clearCompletedPeekTimer]);

  useEffect(() => {
    let newlyCompleted = 0;
    for (const runId of assistant.freshRunIds) {
      if (seenFreshRunsRef.current.has(runId)) continue;
      const run = runs.find((entry) => entry.id === runId);
      if (!run || run.status !== "completed") continue;
      seenFreshRunsRef.current.add(runId);
      if (!isViewingResponse) {
        newlyCompleted += 1;
      }
    }
    if (newlyCompleted > 0) {
      setUnreadCount((count) => count + newlyCompleted);
      if (settings.autoShowStatus) {
        clearCompletedPeekTimer();
        setJustCompletedPeek(true);
        completedPeekTimerRef.current = window.setTimeout(() => {
          completedPeekTimerRef.current = null;
          setJustCompletedPeek(false);
        }, 3200);
      }
    }
  }, [assistant.freshRunIds, runs, isViewingResponse, clearCompletedPeekTimer, settings.autoShowStatus]);

  const pendingApprovalRun = useMemo(() => {
    if (assistant.stream) return undefined;
    for (let i = runs.length - 1; i >= 0; i -= 1) {
      const run = runs[i];
      if (run.status === "awaiting-approval" && run.approval && !run.approval.decision) {
        return run;
      }
    }
    return undefined;
  }, [assistant.stream, runs]);

  // Automatically reveal the compact status pill when a run pauses for approval.
  const prevPendingApprovalIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const prevId = prevPendingApprovalIdRef.current;
    const nextId = pendingApprovalRun?.id;
    prevPendingApprovalIdRef.current = nextId;

    if (settings.autoShowStatus && nextId && nextId !== prevId && layout.view !== "expanded" && trayMode === "hidden") {
      setTrayMode("status");
      openQuick();
    }
  }, [pendingApprovalRun?.id, layout.view, trayMode, openQuick, settings.autoShowStatus]);

  const isThinking = assistant.submitting || Boolean(assistant.stream);
  const hasError = !activityDismissed && (latestRun?.status === "failed" || Boolean(assistant.error));

  // Mark session activity active whenever a run starts streaming or pauses for approval.
  useEffect(() => {
    if (isThinking || pendingApprovalRun) {
      setHasSessionTask(true);
      setActivityDismissed(false);
    }
  }, [isThinking, pendingApprovalRun]);

  // Dismiss Compose pill smoothly when clicking outside the Pet/pill container.
  useEffect(() => {
    if (trayMode !== "compose") return;
    const handlePointerDownOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && petContainerRef.current?.contains(target)) return;
      setTrayMode("hidden");
      collapse();
    };
    window.addEventListener("pointerdown", handlePointerDownOutside, true);
    return () => window.removeEventListener("pointerdown", handlePointerDownOutside, true);
  }, [trayMode, collapse]);

  const effectiveMood: CompanionMood = pendingApprovalRun
    ? "approval"
    : isThinking
      ? "thinking"
      : trayMode === "compose"
        ? "composing"
        : hasError
          ? "error"
          : unreadCount > 0
            ? "done"
            : "idle";

  const handleOpenCompose = useCallback(() => {
    setTrayMode("compose");
    openQuick();
  }, [openQuick]);

  const handleToggleStatus = useCallback(() => {
    if (trayMode === "status") {
      setTrayMode("hidden");
      collapse();
    } else {
      setTrayMode("status");
      openQuick();
    }
  }, [trayMode, collapse, openQuick]);

  const handleDismissTray = useCallback(() => {
    setTrayMode("hidden");
    collapse();
  }, [collapse]);

  const handleDismissActivity = useCallback(() => {
    setActivityDismissed(true);
    setHasSessionTask(false);
    setUnreadCount(0);
    clearCompletedPeekTimer();
    setJustCompletedPeek(false);
    setTrayMode("hidden");
    collapse();
  }, [clearCompletedPeekTimer, collapse]);

  const handleExpand = useCallback(() => {
    setTrayMode("hidden");
    openExpanded();
  }, [openExpanded]);

  const handlePetClick = useCallback(() => {
    if (consumeDidDrag()) return;
    triggerPetted();
    if (trayMode !== "hidden") {
      setTrayMode("hidden");
      collapse();
      return;
    }
    if (pendingApprovalRun || isThinking || unreadCount > 0) {
      setTrayMode("status");
      openQuick();
    }
  }, [consumeDidDrag, triggerPetted, trayMode, collapse, pendingApprovalRun, isThinking, unreadCount, openQuick]);

  const handlePetKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const step = event.shiftKey ? PET_KEY_NUDGE_SHIFT_PX : PET_KEY_NUDGE_PX;
      if (event.key === "ArrowUp") {
        event.preventDefault();
        nudgePosition(0, -step);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        nudgePosition(0, step);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        nudgePosition(-step, 0);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        nudgePosition(step, 0);
      }
    },
    [nudgePosition],
  );

  const triggerAriaLabel = `Admin assistant${MOOD_STATUS_SUFFIX[effectiveMood]} — click or press Alt+Space`;

  const liveAnnouncement =
    !isViewingResponse && effectiveMood === "approval"
      ? "Admin assistant needs your approval."
      : !isViewingResponse && unreadCount > 0
        ? "Admin assistant finished responding."
        : "";

  if (!layout.hydrated) return null;

  const isHoverActive = hovered || focusedWithin || isPetted;
  const flipAbove = layout.position.y > layout.viewport.height - FLIP_ABOVE_THRESHOLD_PX;
  const anchorWidth = layout.displayMode === "mini" ? MINI_ANCHOR_WIDTH : PET_ANCHOR_WIDTH;
  const anchorCenterX = layout.position.x + anchorWidth / 2;

  const computeOffsetX = (width: number) => {
    const clampedWidth = Math.min(width, Math.max(0, layout.viewport.width - TRAY_EDGE_MARGIN * 2));
    const half = clampedWidth / 2;
    const minCenter = TRAY_EDGE_MARGIN + half;
    const maxCenter = Math.max(minCenter, layout.viewport.width - TRAY_EDGE_MARGIN - half);
    const clampedCenter = Math.min(maxCenter, Math.max(minCenter, anchorCenterX));
    return Math.round(clampedCenter - anchorCenterX);
  };

  // Control pill stays centered directly under the Pet's feet; wide 316px compose/status
  // pill shifts inward independently so it never pulls the control pill off-center.
  const controlWidth =
    layout.displayMode === "mini" ||
    isHoverActive ||
    trayMode === "status" ||
    Boolean(pendingApprovalRun) ||
    unreadCount > 0 ||
    effectiveMood !== "idle"
      ? TRAY_CONTROL_PILL_WIDTH
      : TRAY_RESTING_HANDLE_WIDTH;
  const controlOffsetX = computeOffsetX(controlWidth);
  const widePillOffsetX = computeOffsetX(TRAY_PILL_MAX_WIDTH);

  const expandedWindowStyle: CSSProperties = layout.windowPosition
    ? { left: layout.windowPosition.x, top: layout.windowPosition.y }
    : { right: 12, bottom: 16 };

  return (
    <TooltipProvider>
      <span className="sr-only" role="status" aria-live="polite">
        {liveAnnouncement}
      </span>

      {/* Transparent Pet or True Mini floating companion */}
      {layout.view !== "expanded" &&
        settings.displayMode !== "hidden" &&
        (layout.displayMode === "pet" ? (
          <div
            ref={petContainerRef}
            data-admin-companion=""
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onFocusCapture={handleFocusCapture}
            onBlurCapture={handleBlurCapture}
            style={{
              transform: `translate3d(${layout.position.x}px, ${layout.position.y}px, 0)`,
            }}
            className="fixed top-0 left-0 z-40 flex h-[72px] w-[84px] items-center justify-center"
          >
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={triggerAriaLabel}
                  aria-expanded={trayMode !== "hidden"}
                  aria-haspopup="dialog"
                  {...layout.dragHandlers}
                  onClick={handlePetClick}
                  onKeyDown={handlePetKeyDown}
                  style={{ transform: `scale(${PET_SIZE_SCALE[settings.petSize]})` }}
                  className={cn(
                    "inline-flex touch-none select-none items-center justify-center rounded-2xl border-0 bg-transparent p-0 shadow-none outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring",
                    layout.dragging ? "cursor-grabbing" : "cursor-grab",
                  )}
                >
                  <CanopyPetAvatar
                    mood={effectiveMood}
                    mode="pet"
                    unread={unreadCount > 0}
                    lookUp={flipAbove}
                    size="md"
                    hovered={isHoverActive}
                    dragging={layout.dragging}
                    dragTilt={layout.dragTilt}
                    dragDirection={layout.dragDirection}
                    justDropped={layout.justDropped}
                    petted={isPetted}
                    typingActive={trayMode === "compose" && assistant.message.trim().length > 0}
                    eyeOffset={eyeOffset}
                    animationLevel={settings.animations}
                  />
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent size="sm" data-admin-companion="">
                <ContextMenuItem onSelect={handleOpenCompose}>
                  <SquarePen aria-hidden="true" />
                  Start new chat
                </ContextMenuItem>
                <ContextMenuItem onSelect={handleExpand}>
                  <Maximize2 aria-hidden="true" />
                  Open full assistant
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={handleToggleDisplayMode}>
                  <GripHorizontal aria-hidden="true" />
                  Switch to mini mode
                </ContextMenuItem>
                <ContextMenuItem onSelect={handleOpenSettings}>
                  <Settings aria-hidden="true" />
                  Pet settings…
                </ContextMenuItem>
                <ContextMenuItem onSelect={layout.resetPosition}>
                  <RotateCcw aria-hidden="true" />
                  Reset position
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>

            <div className={cn("absolute left-1/2 -translate-x-1/2", flipAbove ? "bottom-full" : "top-full")}>
              <AdminCompanionPetTray
                assistant={assistant}
                integration={integration}
                screen={screen}
                mood={effectiveMood}
                hovered={isHoverActive}
                trayMode={trayMode}
                unreadCount={unreadCount}
                pendingApprovalRun={pendingApprovalRun}
                displayMode="pet"
                onOpenCompose={handleOpenCompose}
                onToggleStatus={handleToggleStatus}
                onDismissTray={handleDismissTray}
                onDismissActivity={handleDismissActivity}
                onExpand={handleExpand}
                onToggleDisplayMode={handleToggleDisplayMode}
                flipAbove={flipAbove}
                controlOffsetX={controlOffsetX}
                pillOffsetX={widePillOffsetX}
                justCompletedPeek={justCompletedPeek}
                activityDismissed={activityDismissed}
                hasSessionTask={hasSessionTask}
              />
            </div>
          </div>
        ) : (
          <div
            ref={petContainerRef}
            data-admin-companion=""
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onFocusCapture={handleFocusCapture}
            onBlurCapture={handleBlurCapture}
            style={{
              transform: `translate3d(${layout.position.x}px, ${layout.position.y}px, 0)`,
            }}
            className="fixed top-0 left-0 z-40 h-10 w-[124px]"
          >
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <div
                  className={cn(
                    "absolute left-1/2 -translate-x-1/2 flex select-none items-center gap-1",
                    flipAbove ? "bottom-0 flex-col" : "top-0 flex-col-reverse",
                  )}
                >
                  <AdminCompanionPetTray
                    assistant={assistant}
                    integration={integration}
                    screen={screen}
                    mood={effectiveMood}
                    hovered={isHoverActive}
                    trayMode={trayMode}
                    unreadCount={unreadCount}
                    pendingApprovalRun={pendingApprovalRun}
                    displayMode="mini"
                    onOpenCompose={handleOpenCompose}
                    onToggleStatus={handleToggleStatus}
                    onDismissTray={handleDismissTray}
                    onDismissActivity={handleDismissActivity}
                    onExpand={handleExpand}
                    onToggleDisplayMode={handleToggleDisplayMode}
                    flipAbove={flipAbove}
                    controlOffsetX={controlOffsetX}
                    pillOffsetX={widePillOffsetX}
                    justCompletedPeek={justCompletedPeek}
                    activityDismissed={activityDismissed}
                    hasSessionTask={hasSessionTask}
                  />
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="Drag mini assistant"
                    onKeyDown={handlePetKeyDown}
                    {...layout.dragHandlers}
                    className={cn(
                      "inline-flex h-4 items-center justify-center rounded-full border border-border bg-card px-3 text-muted-foreground shadow-[0_4px_14px_rgba(17,18,20,0.12)] transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch-none",
                      layout.dragging ? "cursor-grabbing" : "cursor-grab",
                    )}
                  >
                    <GripHorizontal className="size-3" aria-hidden="true" />
                  </div>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent size="sm" data-admin-companion="">
                <ContextMenuItem onSelect={handleOpenCompose}>
                  <SquarePen aria-hidden="true" />
                  Start new chat
                </ContextMenuItem>
                <ContextMenuItem onSelect={handleExpand}>
                  <Maximize2 aria-hidden="true" />
                  Open full assistant
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={handleToggleDisplayMode}>
                  <Sparkles aria-hidden="true" />
                  Switch to pet mode
                </ContextMenuItem>
                <ContextMenuItem onSelect={handleOpenSettings}>
                  <Settings aria-hidden="true" />
                  Pet settings…
                </ContextMenuItem>
                <ContextMenuItem onSelect={layout.resetPosition}>
                  <RotateCcw aria-hidden="true" />
                  Reset position
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          </div>
        ))}

      {/* Sidekick-identical draggable floating window hosting AssistantPanel */}
      <AnimatePresence>
        {layout.view === "expanded" && (
          <motion.section
            key="admin-companion-window"
            data-companion-window=""
            data-admin-companion=""
            role="dialog"
            aria-label="Admin assistant"
            style={{
              ...expandedWindowStyle,
              // Match ToolAssistantDock / sidekick surface token swap: white panel with grey inner surfaces.
              ...({ "--card": "#f6f7f9", "--muted": "#ffffff" } as CSSProperties),
            }}
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.98 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: prefersReducedMotion ? 0.1 : 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="fixed z-40 flex h-[min(560px,calc(100dvh-64px))] w-[min(350px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-border bg-muted shadow-lg"
          >
            <AssistantPanel
              ownerId={ownerId}
              integration={integration}
              assistant={assistant}
              onClose={handleDismissTray}
              headerLeading={
                <CanopyPetAvatar mood={effectiveMood} mode="pet" size="sm" animationLevel={settings.animations} />
              }
              headerActions={
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button size="icon-xs" variant="ghost" aria-label="Pet settings" onClick={handleOpenSettings}>
                      <Settings aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Pet settings</TooltipContent>
                </Tooltip>
              }
              headerProps={{
                ...layout.windowDragHandlers,
                className: cn("touch-none select-none", layout.windowDragging ? "cursor-grabbing" : "cursor-grab"),
              }}
            />
          </motion.section>
        )}
      </AnimatePresence>

      <PetSettingsDialog />
    </TooltipProvider>
  );
}

export function AdminAssistantCompanion(props: AdminAssistantCompanionProps) {
  return (
    <Suspense fallback={null}>
      <AdminAssistantCompanionInner {...props} />
    </Suspense>
  );
}

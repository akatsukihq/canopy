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
  type PointerEvent as ReactPointerEvent,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { EyeOff, GripHorizontal, Maximize2, RotateCcw, Settings, Sparkles, SquarePen } from "lucide-react";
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
import type { AssistantClientActionCall } from "@/lib/assistant/types";
import { useAssistant } from "@/lib/assistant/useAssistant";
import { internalSubdomainPath } from "@/lib/routing/subdomains";
import { AssistantPanel } from "@/components/assistant/AssistantPanel";
import { CanopyPetAvatar, type CompanionMood, type CompanionPetReaction } from "./CanopyPetAvatar";
import { useCompanionLayout } from "./useCompanionLayout";
import { describeCurrentAdminScreen, useAdminAssistantIntegration } from "./useAdminAssistantIntegration";
import { AdminCompanionPetTray, type PetTrayMode, type TypingGazeState } from "./AdminCompanionQuickBar";
import { useAdminCompanionSettings } from "./AdminCompanionSettingsContext";
import { useAdminFrontendActions } from "./AdminFrontendActionsContext";
import { PetSettingsDialog } from "./PetSettingsDialog";
import { getMascotCallout, usePetAutonomy } from "./usePetAutonomy";

export type AdminAssistantCompanionProps = {
  ownerId: string;
  agents: AgentSummary[];
};

const PET_ANCHOR_WIDTH = 84;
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
const PETTED_DURATION_MS = 1400;
const EXCITED_DURATION_MS = 2000;
const PEEK_DURATION_MS = 850;
const CHARGE_HOLD_DELAY_MS = 360;
const COMBO_CLICK_WINDOW_MS = 1400;
const INACTIVITY_NAP_MS = 45000;
const RUB_STEP_THRESHOLD_PX = 6;
const RUB_REVERSALS_REQUIRED = 3;
const RUB_WINDOW_MS = 1200;

const IDLE_TYPING_GAZE: TypingGazeState = { active: false, x: 0, hasText: false };

const MOOD_STATUS_SUFFIX: Record<CompanionMood, string> = {
  idle: "",
  composing: " (Composing)",
  thinking: " (Working)",
  approval: " (Approval needed)",
  done: " (Response ready)",
  error: " (Error)",
};

function AdminAssistantCompanionInner({ ownerId, agents }: AdminAssistantCompanionProps) {
  const pathname = internalSubdomainPath("admin", usePathname() ?? "/admin");
  const searchParams = useSearchParams();
  const searchString = searchParams?.toString() ?? "";
  const search = searchString ? `?${searchString}` : "";
  const router = useRouter();
  const prefersReducedMotion = useReducedMotion() ?? false;

  const screen = useMemo(() => describeCurrentAdminScreen(pathname), [pathname]);
  const { settings, settingsHydrated, updateSettings, setSettingsOpen, restoreCompanion, resetPositionsNonce } =
    useAdminCompanionSettings();
  const { executeCalls, getCurrentLocation } = useAdminFrontendActions();

  const onClientAction = useCallback(
    async (calls: readonly AssistantClientActionCall[], signal: AbortSignal) => {
      const results = await executeCalls(calls, signal);
      const { pathname: currentPathname, search: currentSearch } = getCurrentLocation();
      return {
        results,
        context: {
          pathname: currentPathname,
          ...(currentSearch ? { search: currentSearch } : {}),
        },
      };
    },
    [executeCalls, getCurrentLocation],
  );

  const assistant = useAssistant("admin", undefined, ownerId, { onClientAction });
  const integration = useAdminAssistantIntegration({
    agents,
    pathname,
    search,
    onMutated: () => router.refresh(),
  });
  const autonomyOffsetRef = useRef({ x: 0, y: 0 });
  const resetRoamRef = useRef<() => void>(() => {});

  const layout = useCompanionLayout({
    displayMode: settingsHydrated ? (settings.displayMode === "mini" ? "mini" : "pet") : undefined,
    defaultCorner: settings.defaultCorner,
    disableShortcuts: !settings.keyboardShortcut,
    getVisualOffset: () => autonomyOffsetRef.current,
    onDragStart: () => resetRoamRef.current(),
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
  const { collapse, consumeDidDrag, nudgePosition, openExpanded, openQuick, resetPosition, resetWindowPosition } =
    layout;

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
    updateSettings({ displayMode: next });
  }, [layout.displayMode, updateSettings]);

  const handleOpenSettings = useCallback(() => {
    setSettingsOpen(true);
  }, [setSettingsOpen]);

  const handleHideCompanion = useCallback(() => {
    setTrayMode("hidden");
    collapse();
    updateSettings({ displayMode: "hidden" });
  }, [collapse, updateSettings]);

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
  const [reaction, setReaction] = useState<CompanionPetReaction>("none");
  const [charging, setCharging] = useState(false);
  const [napping, setNapping] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);
  const reactionTimerRef = useRef<number | null>(null);
  const chargeTimerRef = useRef<number | null>(null);
  const didChargeReleaseRef = useRef(false);
  const chargingRef = useRef(false);
  const napTimerRef = useRef<number | null>(null);
  const lastPetClickAtRef = useRef(0);
  const rubStateRef = useRef<{ lastX: number; dir: -1 | 0 | 1; reversals: number; startedAt: number }>({
    lastX: 0,
    dir: 0,
    reversals: 0,
    startedAt: 0,
  });

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const clearReactionTimer = useCallback(() => {
    if (reactionTimerRef.current !== null) {
      window.clearTimeout(reactionTimerRef.current);
      reactionTimerRef.current = null;
    }
  }, []);

  const clearChargeTimer = useCallback(() => {
    if (chargeTimerRef.current !== null) {
      window.clearTimeout(chargeTimerRef.current);
      chargeTimerRef.current = null;
    }
  }, []);

  const clearNapTimer = useCallback(() => {
    if (napTimerRef.current !== null) {
      window.clearTimeout(napTimerRef.current);
      napTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearHoverTimer, [clearHoverTimer]);
  useEffect(() => clearReactionTimer, [clearReactionTimer]);
  useEffect(() => clearChargeTimer, [clearChargeTimer]);
  useEffect(() => clearNapTimer, [clearNapTimer]);

  useEffect(() => {
    if (layout.view === "expanded") {
      clearHoverTimer();
      clearReactionTimer();
      clearChargeTimer();
      setHovered(false);
      setFocusedWithin(false);
      setReaction("none");
      chargingRef.current = false;
      setCharging(false);
      setNapping(false);
    }
  }, [layout.view, clearHoverTimer, clearReactionTimer, clearChargeTimer]);

  useEffect(() => {
    if (layout.dragging) {
      clearReactionTimer();
      clearChargeTimer();
      setReaction("none");
      chargingRef.current = false;
      setCharging(false);
      setNapping(false);
    }
  }, [layout.dragging, clearReactionTimer, clearChargeTimer]);

  const triggerReaction = useCallback(
    (next: Exclude<CompanionPetReaction, "none">, durationMs: number) => {
      if (settings.animations !== "lively" || prefersReducedMotion) return;
      clearReactionTimer();
      setNapping(false);
      setReaction(next);
      reactionTimerRef.current = window.setTimeout(() => {
        reactionTimerRef.current = null;
        setReaction("none");
      }, durationMs);
    },
    [clearReactionTimer, settings.animations, prefersReducedMotion],
  );

  const triggerPetted = useCallback(() => {
    const now = Date.now();
    const isCombo = now - lastPetClickAtRef.current <= COMBO_CLICK_WINDOW_MS;
    lastPetClickAtRef.current = now;
    if (isCombo) {
      triggerReaction("excited", EXCITED_DURATION_MS);
    } else {
      triggerReaction("petted", PETTED_DURATION_MS);
    }
  }, [triggerReaction]);

  const handleMouseEnter = useCallback(() => {
    clearHoverTimer();
    setNapping(false);
    setHovered(true);
    rubStateRef.current = { lastX: 0, dir: 0, reversals: 0, startedAt: 0 };
  }, [clearHoverTimer]);

  const handleMouseLeave = useCallback(() => {
    clearHoverTimer();
    rubStateRef.current = { lastX: 0, dir: 0, reversals: 0, startedAt: 0 };
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setHovered(false);
    }, HOVER_LEAVE_DELAY_MS);
  }, [clearHoverTimer]);

  const handlePetPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      layout.dragHandlers.onPointerMove(event);
      if (layout.dragging || settings.animations !== "lively" || prefersReducedMotion) return;
      if (event.buttons !== 0) return;

      const state = rubStateRef.current;
      const now = Date.now();
      if (state.lastX === 0 || now - state.startedAt > RUB_WINDOW_MS) {
        rubStateRef.current = { lastX: event.clientX, dir: 0, reversals: 0, startedAt: now };
        return;
      }

      const deltaX = event.clientX - state.lastX;
      if (Math.abs(deltaX) < RUB_STEP_THRESHOLD_PX) return;

      const nextDir: -1 | 1 = deltaX > 0 ? 1 : -1;
      state.lastX = event.clientX;
      if (state.dir !== 0 && state.dir !== nextDir) {
        state.reversals += 1;
        if (state.reversals >= RUB_REVERSALS_REQUIRED) {
          rubStateRef.current = { lastX: event.clientX, dir: 0, reversals: 0, startedAt: now };
          triggerReaction(
            reaction === "petted" ? "excited" : "petted",
            reaction === "petted" ? EXCITED_DURATION_MS : PETTED_DURATION_MS,
          );
          return;
        }
      }
      state.dir = nextDir;
    },
    [layout.dragHandlers, layout.dragging, settings.animations, prefersReducedMotion, reaction, triggerReaction],
  );

  const handleFocusCapture = useCallback(() => {
    clearHoverTimer();
    setNapping(false);
    setFocusedWithin(true);
  }, [clearHoverTimer]);

  const handleBlurCapture = useCallback((event: ReactFocusEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setFocusedWithin(false);
  }, []);

  const [typingGaze, setTypingGaze] = useState<TypingGazeState>(IDLE_TYPING_GAZE);

  useEffect(() => {
    if (layout.view === "expanded" || trayMode === "hidden") {
      setTypingGaze(IDLE_TYPING_GAZE);
    }
  }, [layout.view, trayMode]);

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

  const [victoryBurst, setVictoryBurst] = useState(false);
  const wasThinkingRef = useRef(false);
  const victoryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const wasThinking = wasThinkingRef.current;
    wasThinkingRef.current = isThinking;

    if (isThinking) {
      if (victoryTimerRef.current !== null) {
        window.clearTimeout(victoryTimerRef.current);
        victoryTimerRef.current = null;
      }
      setVictoryBurst(false);
      return;
    }

    if (wasThinking && !hasError && !pendingApprovalRun) {
      setVictoryBurst(true);
      if (victoryTimerRef.current !== null) {
        window.clearTimeout(victoryTimerRef.current);
      }
      victoryTimerRef.current = window.setTimeout(() => {
        victoryTimerRef.current = null;
        setVictoryBurst(false);
      }, 3200);
    }
  }, [isThinking, hasError, pendingApprovalRun]);

  useEffect(() => {
    return () => {
      if (victoryTimerRef.current !== null) {
        window.clearTimeout(victoryTimerRef.current);
      }
    };
  }, []);

  const effectiveMood: CompanionMood = pendingApprovalRun
    ? "approval"
    : isThinking
      ? "thinking"
      : trayMode === "compose" || typingGaze.active
        ? "composing"
        : hasError
          ? "error"
          : unreadCount > 0 || victoryBurst
            ? "done"
            : "idle";

  const canAutonomyRun =
    layout.hydrated &&
    layout.view === "collapsed" &&
    settings.displayMode === "pet" &&
    settings.animations === "lively" &&
    !prefersReducedMotion &&
    !layout.dragging &&
    trayMode === "hidden" &&
    !hovered &&
    !focusedWithin &&
    !napping &&
    effectiveMood === "idle" &&
    reaction === "none" &&
    !charging;

  const canProximityGaze =
    layout.hydrated &&
    layout.view === "collapsed" &&
    settings.displayMode === "pet" &&
    settings.animations === "lively" &&
    !prefersReducedMotion &&
    !layout.dragging &&
    trayMode === "hidden" &&
    !napping &&
    effectiveMood === "idle";

  const autonomy = usePetAutonomy({
    enabled: canAutonomyRun,
    mascot: settings.mascot,
    anchorPosition: layout.position,
    viewport: layout.viewport,
    petSize: { width: PET_ANCHOR_WIDTH, height: 72 },
    enableProximity: canProximityGaze,
  });
  const { resetRoam, showCallout } = autonomy;
  autonomyOffsetRef.current = autonomy.offset;
  resetRoamRef.current = resetRoam;

  useEffect(() => {
    if (
      layout.dragging ||
      trayMode !== "hidden" ||
      layout.view === "expanded" ||
      settings.displayMode !== "pet" ||
      settings.animations !== "lively" ||
      prefersReducedMotion ||
      effectiveMood !== "idle" ||
      napping
    ) {
      resetRoam();
    }
  }, [
    layout.dragging,
    trayMode,
    layout.view,
    settings.displayMode,
    settings.animations,
    prefersReducedMotion,
    effectiveMood,
    napping,
    resetRoam,
  ]);

  useEffect(() => {
    if (resetPositionsNonce > 0) {
      resetRoam();
    }
  }, [resetPositionsNonce, resetRoam]);

  // Trigger celebratory / alert callouts when task status transitions.
  const prevVictoryRef = useRef(false);
  useEffect(() => {
    if (victoryBurst && !prevVictoryRef.current && settings.animations === "lively" && !prefersReducedMotion) {
      showCallout(getMascotCallout(settings.mascot, "done"), 2600);
    }
    prevVictoryRef.current = victoryBurst;
  }, [victoryBurst, settings.animations, settings.mascot, prefersReducedMotion, showCallout]);

  const prevApprovalIdRef = useRef<string | null>(null);
  useEffect(() => {
    const approvalId = pendingApprovalRun?.id ?? null;
    if (
      approvalId &&
      approvalId !== prevApprovalIdRef.current &&
      settings.animations === "lively" &&
      !prefersReducedMotion
    ) {
      showCallout(getMascotCallout(settings.mascot, "approval"), 2200);
    }
    prevApprovalIdRef.current = approvalId;
  }, [pendingApprovalRun?.id, settings.animations, settings.mascot, prefersReducedMotion, showCallout]);

  // Cozy inactivity nap after ~45s of user stillness while idle in lively mode.
  const canNap =
    layout.hydrated &&
    layout.view === "collapsed" &&
    settings.displayMode === "pet" &&
    settings.animations === "lively" &&
    !prefersReducedMotion &&
    effectiveMood === "idle" &&
    !hovered &&
    !focusedWithin &&
    !layout.dragging &&
    reaction === "none" &&
    !charging;

  useEffect(() => {
    clearNapTimer();
    if (!canNap) {
      setNapping(false);
      return;
    }

    const armNapTimer = () => {
      clearNapTimer();
      napTimerRef.current = window.setTimeout(() => {
        napTimerRef.current = null;
        setNapping(true);
      }, INACTIVITY_NAP_MS);
    };

    const handleUserActivity = () => {
      setNapping(false);
      armNapTimer();
    };

    armNapTimer();
    window.addEventListener("pointerdown", handleUserActivity, { passive: true });
    window.addEventListener("keydown", handleUserActivity, { passive: true });
    return () => {
      clearNapTimer();
      window.removeEventListener("pointerdown", handleUserActivity);
      window.removeEventListener("keydown", handleUserActivity);
    };
  }, [canNap, clearNapTimer]);

  // Brief curious perk-up when navigating between admin routes while idle.
  const prevPathnameRef = useRef(pathname);
  useEffect(() => {
    if (prevPathnameRef.current === pathname) return;
    prevPathnameRef.current = pathname;
    if (
      layout.hydrated &&
      layout.view === "collapsed" &&
      settings.displayMode === "pet" &&
      settings.animations === "lively" &&
      !prefersReducedMotion &&
      effectiveMood === "idle" &&
      !layout.dragging
    ) {
      triggerReaction("peek", PEEK_DURATION_MS);
      showCallout(getMascotCallout(settings.mascot, "peek"), 1300);
    }
  }, [
    pathname,
    layout.hydrated,
    layout.view,
    layout.dragging,
    settings.displayMode,
    settings.animations,
    settings.mascot,
    prefersReducedMotion,
    effectiveMood,
    triggerReaction,
    showCallout,
  ]);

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

  const handlePetPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      layout.dragHandlers.onPointerDown(event);
      if (event.button !== 0 || settings.animations !== "lively" || prefersReducedMotion) return;
      clearChargeTimer();
      didChargeReleaseRef.current = false;
      chargeTimerRef.current = window.setTimeout(() => {
        chargeTimerRef.current = null;
        chargingRef.current = true;
        setCharging(true);
        setNapping(false);
        showCallout(getMascotCallout(settings.mascot, "charging"), 1600);
      }, CHARGE_HOLD_DELAY_MS);
    },
    [layout.dragHandlers, settings.animations, settings.mascot, prefersReducedMotion, clearChargeTimer, showCallout],
  );

  const handlePetPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      layout.dragHandlers.onPointerUp(event);
      clearChargeTimer();
      if (chargingRef.current) {
        chargingRef.current = false;
        setCharging(false);
        didChargeReleaseRef.current = true;
        triggerReaction("excited", EXCITED_DURATION_MS + 500);
        showCallout(getMascotCallout(settings.mascot, "excited"), 2100);
      }
    },
    [layout.dragHandlers, clearChargeTimer, triggerReaction, showCallout, settings.mascot],
  );

  const handlePetPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      layout.dragHandlers.onPointerCancel(event);
      clearChargeTimer();
      if (chargingRef.current) {
        chargingRef.current = false;
        setCharging(false);
      }
    },
    [layout.dragHandlers, clearChargeTimer],
  );

  const handlePetLostPointerCapture = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      layout.dragHandlers.onLostPointerCapture(event);
      clearChargeTimer();
      if (chargingRef.current) {
        chargingRef.current = false;
        setCharging(false);
      }
    },
    [layout.dragHandlers, clearChargeTimer],
  );

  const handleResetPosition = useCallback(() => {
    resetPosition();
    resetRoam();
  }, [resetPosition, resetRoam]);

  const handlePetClick = useCallback(() => {
    if (consumeDidDrag()) return;
    if (didChargeReleaseRef.current) {
      didChargeReleaseRef.current = false;
      return;
    }
    const now = Date.now();
    const isCombo = now - lastPetClickAtRef.current <= COMBO_CLICK_WINDOW_MS;
    triggerPetted();
    if (settings.animations === "lively" && !prefersReducedMotion) {
      showCallout(getMascotCallout(settings.mascot, isCombo ? "excited" : "petted"), isCombo ? 1900 : 1400);
    }
    if (trayMode !== "hidden") {
      setTrayMode("hidden");
      collapse();
      return;
    }
    if (pendingApprovalRun || isThinking || unreadCount > 0) {
      setTrayMode("status");
      openQuick();
    }
  }, [
    consumeDidDrag,
    triggerPetted,
    settings.animations,
    settings.mascot,
    prefersReducedMotion,
    showCallout,
    trayMode,
    collapse,
    pendingApprovalRun,
    isThinking,
    unreadCount,
    openQuick,
  ]);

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

  if (!layout.hydrated || !settingsHydrated) return null;

  const isHoverActive = hovered || focusedWithin || reaction === "petted" || reaction === "excited" || charging;
  const effectiveX = layout.position.x + autonomy.offset.x;
  const effectiveY = layout.position.y + autonomy.offset.y;
  const isAutonomyMoving = autonomy.offset.x !== 0 || autonomy.offset.y !== 0 || autonomy.movingDirection !== null;
  const calloutBelow = effectiveY < 48;
  const avatarReaction = reaction !== "none" ? reaction : autonomy.autonomousReaction;
  const flipAbove = effectiveY > layout.viewport.height - FLIP_ABOVE_THRESHOLD_PX;
  const anchorWidth = layout.displayMode === "mini" ? MINI_ANCHOR_WIDTH : PET_ANCHOR_WIDTH;
  const anchorCenterX = effectiveX + anchorWidth / 2;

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
  const calloutOffsetX = computeOffsetX(TRAY_CONTROL_PILL_WIDTH);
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
              transform: `translate3d(${effectiveX}px, ${effectiveY}px, 0)`,
              transition:
                layout.dragging || autonomy.teleportFlash || prefersReducedMotion
                  ? "none"
                  : isAutonomyMoving
                    ? "transform 920ms cubic-bezier(0.22, 1, 0.36, 1)"
                    : "transform 120ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
            className="fixed top-0 left-0 z-40 flex h-[72px] w-[84px] items-center justify-center"
          >
            {/* Compact autonomous anime/bot micro-callout pill */}
            <div
              className={cn(
                "pointer-events-none absolute left-1/2 z-50 -translate-x-1/2",
                calloutBelow ? "-bottom-7" : "-top-7",
              )}
            >
              <div style={calloutOffsetX ? { transform: `translateX(${calloutOffsetX}px)` } : undefined}>
                <AnimatePresence>
                  {autonomy.callout &&
                    trayMode === "hidden" &&
                    !layout.dragging &&
                    settings.animations === "lively" &&
                    !prefersReducedMotion && (
                      <motion.span
                        key={autonomy.callout}
                        aria-hidden="true"
                        initial={{ opacity: 0, y: calloutBelow ? -6 : 6, scale: 0.9 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: calloutBelow ? 4 : -4, scale: 0.92 }}
                        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                        className="block whitespace-nowrap rounded-full border border-border/80 bg-card/95 px-2.5 py-0.5 text-[11px] font-medium text-foreground shadow-sm backdrop-blur-sm"
                      >
                        {autonomy.callout}
                      </motion.span>
                    )}
                </AnimatePresence>
              </div>
            </div>

            <ContextMenu>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={triggerAriaLabel}
                  aria-expanded={trayMode !== "hidden"}
                  aria-haspopup="dialog"
                  {...layout.dragHandlers}
                  onPointerDown={handlePetPointerDown}
                  onPointerMove={handlePetPointerMove}
                  onPointerUp={handlePetPointerUp}
                  onPointerCancel={handlePetPointerCancel}
                  onLostPointerCapture={handlePetLostPointerCapture}
                  onClick={handlePetClick}
                  onKeyDown={handlePetKeyDown}
                  style={{ transform: `scale(${PET_SIZE_SCALE[settings.petSize]})` }}
                  className={cn(
                    "inline-flex touch-none select-none items-center justify-center rounded-2xl border-0 bg-transparent p-0 shadow-none outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring",
                    layout.dragging ? "cursor-grabbing" : "cursor-grab",
                  )}
                >
                  <CanopyPetAvatar
                    mascot={settings.mascot}
                    mood={effectiveMood}
                    mode="pet"
                    unread={unreadCount > 0}
                    lookUp={flipAbove}
                    size="md"
                    hovered={isHoverActive}
                    dragging={layout.dragging}
                    dragTilt={layout.dragTilt}
                    dragDirection={layout.dragDirection}
                    roamingDirection={autonomy.movingDirection}
                    teleportFlash={autonomy.teleportFlash}
                    charging={charging}
                    proximityGazeX={autonomy.proximityGazeX}
                    justDropped={layout.justDropped}
                    reaction={avatarReaction}
                    napping={napping}
                    typingActive={typingGaze.hasText || (trayMode === "compose" && assistant.message.trim().length > 0)}
                    typingGazeX={typingGaze.x}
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
                <ContextMenuItem onSelect={handleResetPosition}>
                  <RotateCcw aria-hidden="true" />
                  Reset position
                </ContextMenuItem>
                <ContextMenuItem onSelect={handleHideCompanion}>
                  <EyeOff aria-hidden="true" />
                  Hide pet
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
                onTypingGazeChange={setTypingGaze}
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
                <ContextMenuItem onSelect={handleResetPosition}>
                  <RotateCcw aria-hidden="true" />
                  Reset position
                </ContextMenuItem>
                <ContextMenuItem onSelect={handleHideCompanion}>
                  <EyeOff aria-hidden="true" />
                  Hide pet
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
                <CanopyPetAvatar
                  mascot={settings.mascot}
                  mood={effectiveMood}
                  mode="pet"
                  size="sm"
                  animationLevel={settings.animations}
                />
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

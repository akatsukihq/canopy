"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CompanionMascot } from "./AdminCompanionSettingsContext.tsx";
import type { CompanionDragDirection, CompanionPetReaction } from "./CanopyPetAvatar.tsx";

export type PetAutonomousAct = "roam" | "teleport" | "levitate" | "power" | "scan" | "emote";

export type PetAutonomyPlan = {
  act: PetAutonomousAct;
  targetOffsetX: number;
  targetOffsetY: number;
  direction: CompanionDragDirection;
  reaction: CompanionPetReaction;
  callout: string | null;
  durationMs: number;
  teleport: boolean;
};

export type PetCalloutTrigger = "petted" | "excited" | "charging" | "done" | "approval" | "peek";

export type PetPoint = {
  x: number;
  y: number;
};

export type PetSize = {
  width: number;
  height: number;
};

export type UsePetAutonomyOptions = {
  enabled: boolean;
  mascot: CompanionMascot;
  anchorPosition: PetPoint;
  viewport: PetSize;
  petSize?: PetSize;
  enableProximity: boolean;
};

export type PetAutonomyState = {
  offset: PetPoint;
  movingDirection: CompanionDragDirection;
  teleportFlash: boolean;
  autonomousReaction: CompanionPetReaction;
  callout: string | null;
  proximityGazeX: number | null;
  resetRoam: () => void;
  showCallout: (text: string, durationMs?: number) => void;
};

export const DEFAULT_PET_SIZE: PetSize = { width: 84, height: 84 };
export const DEFAULT_ROAM_MARGIN_PX = 16;
export const DEFAULT_PROXIMITY_RADIUS_PX = 190;
export const AUTONOMY_FIRST_DELAY_MS = 4500;
export const AUTONOMY_MIN_INTERVAL_MS = 7500;
export const AUTONOMY_MAX_INTERVAL_MS = 10500;

const TELEPORT_JUMP_DELAY_MS = 140;
const TELEPORT_FLASH_SETTLE_MS = 220;
const ROAM_ARRIVAL_DELAY_MS = 1100;
const PROXIMITY_THROTTLE_MS = 60;
const DEFAULT_CALLOUT_DURATION_MS = 1700;
const ZERO_OFFSET: PetPoint = { x: 0, y: 0 };

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function resolveHorizontalDirection(currentX: number, targetX: number): CompanionDragDirection {
  if (targetX < currentX) return "left";
  if (targetX > currentX) return "right";
  return null;
}

/**
 * Clamps `currentAnchor + desiredOffset` strictly inside `[margin, viewport - size - margin]`
 * so autonomous roams, teleports, and levitations never clip off-screen.
 */
export function computeSafeRoamOffset(
  currentAnchor: PetPoint,
  desiredOffset: PetPoint,
  viewport: PetSize,
  size: PetSize = DEFAULT_PET_SIZE,
  margin: number = DEFAULT_ROAM_MARGIN_PX,
): PetPoint {
  const vpWidth = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 0;
  const vpHeight = Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 0;
  if (vpWidth <= 0 || vpHeight <= 0) {
    return { x: 0, y: 0 };
  }

  const anchorX = Number.isFinite(currentAnchor.x) ? currentAnchor.x : 0;
  const anchorY = Number.isFinite(currentAnchor.y) ? currentAnchor.y : 0;
  const offsetX = Number.isFinite(desiredOffset.x) ? desiredOffset.x : 0;
  const offsetY = Number.isFinite(desiredOffset.y) ? desiredOffset.y : 0;
  const petWidth = Number.isFinite(size.width) && size.width > 0 ? size.width : DEFAULT_PET_SIZE.width;
  const petHeight = Number.isFinite(size.height) && size.height > 0 ? size.height : DEFAULT_PET_SIZE.height;
  const safeMargin = Number.isFinite(margin) && margin >= 0 ? margin : DEFAULT_ROAM_MARGIN_PX;

  const minX = safeMargin;
  const maxX = Math.max(minX, vpWidth - petWidth - safeMargin);
  const minY = safeMargin;
  const maxY = Math.max(minY, vpHeight - petHeight - safeMargin);

  const clampedX = Math.max(minX, Math.min(maxX, anchorX + offsetX));
  const clampedY = Math.max(minY, Math.min(maxY, anchorY + offsetY));

  return {
    x: normalizeZero(clampedX - anchorX),
    y: normalizeZero(clampedY - anchorY),
  };
}

type AutonomousActStep = {
  act: PetAutonomousAct;
  motion: "outbound" | "home" | "stay";
  outboundX?: number;
  outboundY?: number;
  reaction: CompanionPetReaction;
  callout: string | null;
  durationMs: number;
  teleport?: boolean;
};

const AUTONOMOUS_ACT_CYCLES: Record<
  CompanionMascot,
  readonly [AutonomousActStep, AutonomousActStep, AutonomousActStep, AutonomousActStep]
> = {
  minato: [
    {
      act: "teleport",
      motion: "outbound",
      outboundX: 72,
      outboundY: 0,
      reaction: "petted",
      callout: "⚡ Hiraishin!",
      durationMs: 2000,
      teleport: true,
    },
    { act: "power", motion: "stay", reaction: "excited", callout: "Rasengan!", durationMs: 2100 },
    {
      act: "teleport",
      motion: "home",
      reaction: "petted",
      callout: "⚡ Yellow Flash",
      durationMs: 1800,
      teleport: true,
    },
    { act: "emote", motion: "stay", reaction: "none", callout: "Ready.", durationMs: 1700 },
  ],
  goku: [
    {
      act: "roam",
      motion: "outbound",
      outboundX: 68,
      outboundY: -10,
      reaction: "none",
      callout: "Nimbus!",
      durationMs: 2400,
    },
    { act: "power", motion: "stay", reaction: "petted", callout: "Super Saiyan!", durationMs: 2100 },
    { act: "roam", motion: "home", reaction: "none", callout: "Yo!", durationMs: 2300 },
    { act: "power", motion: "stay", reaction: "excited", callout: "Kamehameha!", durationMs: 2200 },
  ],
  pain: [
    {
      act: "levitate",
      motion: "outbound",
      outboundX: 60,
      outboundY: -22,
      reaction: "none",
      callout: "Levitate...",
      durationMs: 2600,
    },
    { act: "power", motion: "stay", reaction: "petted", callout: "Shinra Tensei", durationMs: 2200 },
    { act: "levitate", motion: "home", reaction: "none", callout: "...", durationMs: 2500 },
    { act: "power", motion: "stay", reaction: "excited", callout: "Chibaku Tensei", durationMs: 2400 },
  ],
  spark: [
    {
      act: "roam",
      motion: "outbound",
      outboundX: 64,
      outboundY: 0,
      reaction: "none",
      callout: "Patrol!",
      durationMs: 2200,
    },
    { act: "scan", motion: "stay", reaction: "petted", callout: "Scanning...", durationMs: 2000 },
    { act: "roam", motion: "home", reaction: "none", callout: "All clear ✓", durationMs: 2100 },
    { act: "power", motion: "stay", reaction: "excited", callout: "Overdrive ✦", durationMs: 2100 },
  ],
};

/**
 * Deterministic 4-step autonomous cycle tailored to each mascot's personality.
 * Alternates direction cleanly when already offset left (`currentOffset.x < -10`)
 * and returns home every cycle so the companion never drifts away permanently.
 */
export function pickAutonomousAct(
  mascot: CompanionMascot,
  stepIndex: number,
  currentOffset: PetPoint,
): PetAutonomyPlan {
  const safeStep = Number.isFinite(stepIndex) ? Math.abs(Math.trunc(stepIndex)) : 0;
  const phase = (safeStep % 4) as 0 | 1 | 2 | 3;
  const currentX = Number.isFinite(currentOffset.x) ? normalizeZero(currentOffset.x) : 0;
  const currentY = Number.isFinite(currentOffset.y) ? normalizeZero(currentOffset.y) : 0;
  const horizontalSign = currentX < -10 ? 1 : -1;

  const step = (AUTONOMOUS_ACT_CYCLES[mascot] ?? AUTONOMOUS_ACT_CYCLES.spark)[phase];
  const targetOffsetX =
    step.motion === "outbound" ? horizontalSign * (step.outboundX ?? 0) : step.motion === "home" ? 0 : currentX;
  const targetOffsetY = step.motion === "outbound" ? (step.outboundY ?? 0) : step.motion === "home" ? 0 : currentY;

  return {
    act: step.act,
    targetOffsetX,
    targetOffsetY,
    direction: step.motion === "stay" ? null : resolveHorizontalDirection(currentX, targetOffsetX),
    reaction: step.reaction,
    callout: step.callout,
    durationMs: step.durationMs,
    teleport: Boolean(step.teleport),
  };
}

const MASCOT_CALLOUTS: Record<CompanionMascot, Record<PetCalloutTrigger, string>> = {
  spark: {
    petted: "Beep!",
    excited: "Overdrive ✦",
    charging: "Charging...",
    done: "All set ✓",
    approval: "Confirm?",
    peek: "Ooh!",
  },
  minato: {
    petted: "⚡ Flash!",
    excited: "Rasengan!",
    charging: "Chakra...",
    done: "In a flash!",
    approval: "Your call!",
    peek: "Hmm?",
  },
  goku: {
    petted: "Hehe!",
    excited: "Kamehameha!",
    charging: "Power up!",
    done: "Nailed it!",
    approval: "Ready?",
    peek: "Whoa!",
  },
  pain: {
    petted: "Shinra Tensei",
    excited: "Chibaku Tensei",
    charging: "Focusing...",
    done: "It is done.",
    approval: "Decide.",
    peek: "...",
  },
};

export function getMascotCallout(mascot: CompanionMascot, trigger: PetCalloutTrigger): string {
  return MASCOT_CALLOUTS[mascot][trigger];
}

/**
 * Returns normalized `[-1, 1]` horizontal gaze toward the cursor ONLY when
 * the cursor is within `radiusPx` of the pet center; otherwise `null`.
 */
export function computeProximityGazeX(
  cursorX: number,
  cursorY: number,
  petCenterX: number,
  petCenterY: number,
  radiusPx: number = DEFAULT_PROXIMITY_RADIUS_PX,
): number | null {
  if (
    !Number.isFinite(cursorX) ||
    !Number.isFinite(cursorY) ||
    !Number.isFinite(petCenterX) ||
    !Number.isFinite(petCenterY) ||
    !Number.isFinite(radiusPx) ||
    radiusPx <= 0
  ) {
    return null;
  }

  const dx = cursorX - petCenterX;
  const dy = cursorY - petCenterY;
  if (Math.hypot(dx, dy) > radiusPx) {
    return null;
  }

  const clamped = Math.max(-1, Math.min(1, dx / radiusPx));
  return normalizeZero(Math.round(clamped * 100) / 100);
}

function nextAutonomyIntervalMs(): number {
  const span = AUTONOMY_MAX_INTERVAL_MS - AUTONOMY_MIN_INTERVAL_MS;
  return AUTONOMY_MIN_INTERVAL_MS + Math.round(Math.random() * span);
}

function resolveClampedTarget(
  plan: PetAutonomyPlan,
  currentOffset: PetPoint,
  anchor: PetPoint,
  viewport: PetSize,
  petSize: PetSize,
): PetPoint {
  let clamped = computeSafeRoamOffset(anchor, { x: plan.targetOffsetX, y: plan.targetOffsetY }, viewport, petSize);

  // If anchored near a horizontal screen edge and the outbound roam was pinched,
  // flip horizontally inward so pets in bottom-left / top-left corners still roam freely.
  if (plan.targetOffsetX !== 0 && Math.abs(clamped.x - currentOffset.x) < 12) {
    const flippedX = computeSafeRoamOffset(anchor, { x: -plan.targetOffsetX, y: clamped.y }, viewport, petSize);
    if (Math.abs(flippedX.x - currentOffset.x) > Math.abs(clamped.x - currentOffset.x)) {
      clamped = flippedX;
    }
  }

  if (plan.targetOffsetY !== 0 && Math.abs(clamped.y - currentOffset.y) < 6) {
    const flippedY = computeSafeRoamOffset(anchor, { x: clamped.x, y: -plan.targetOffsetY }, viewport, petSize);
    if (Math.abs(flippedY.y - currentOffset.y) > Math.abs(clamped.y - currentOffset.y)) {
      clamped = flippedY;
    }
  }

  return clamped;
}

export function usePetAutonomy(options: UsePetAutonomyOptions): PetAutonomyState {
  const { enabled, mascot, anchorPosition, viewport, petSize, enableProximity } = options;
  const resolvedPetSize = petSize ?? DEFAULT_PET_SIZE;

  const [offset, setOffset] = useState<PetPoint>(ZERO_OFFSET);
  const [movingDirection, setMovingDirection] = useState<CompanionDragDirection>(null);
  const [teleportFlash, setTeleportFlash] = useState(false);
  const [autonomousReaction, setAutonomousReaction] = useState<CompanionPetReaction>("none");
  const [callout, setCallout] = useState<string | null>(null);
  const [proximityGazeX, setProximityGazeX] = useState<number | null>(null);

  const enabledRef = useRef(enabled);
  const mascotRef = useRef<CompanionMascot>(mascot);
  const prevMascotRef = useRef<CompanionMascot>(mascot);
  const anchorRef = useRef<PetPoint>(anchorPosition);
  const viewportRef = useRef<PetSize>(viewport);
  const petSizeRef = useRef<PetSize>(resolvedPetSize);
  const offsetRef = useRef<PetPoint>(ZERO_OFFSET);
  const stepIndexRef = useRef(0);

  const scheduleTimerRef = useRef<number | null>(null);
  const actTimersRef = useRef<number[]>([]);
  const manualCalloutTimerRef = useRef<number | null>(null);
  const calloutTokenRef = useRef(0);
  const calloutOwnedByAutonomyRef = useRef(false);
  const restartScheduleRef = useRef<(() => void) | null>(null);

  enabledRef.current = enabled;
  mascotRef.current = mascot;
  anchorRef.current = anchorPosition;
  viewportRef.current = viewport;
  petSizeRef.current = resolvedPetSize;

  const clearActTimers = useCallback(() => {
    if (scheduleTimerRef.current !== null) {
      window.clearTimeout(scheduleTimerRef.current);
      scheduleTimerRef.current = null;
    }
    for (const timerId of actTimersRef.current) {
      window.clearTimeout(timerId);
    }
    actTimersRef.current = [];
  }, []);

  const clearManualCalloutTimer = useCallback(() => {
    if (manualCalloutTimerRef.current !== null) {
      window.clearTimeout(manualCalloutTimerRef.current);
      manualCalloutTimerRef.current = null;
    }
  }, []);

  const showCallout = useCallback(
    (text: string, durationMs = DEFAULT_CALLOUT_DURATION_MS) => {
      clearManualCalloutTimer();
      const token = ++calloutTokenRef.current;
      calloutOwnedByAutonomyRef.current = false;
      setCallout(text);
      const safeDuration = Number.isFinite(durationMs) ? Math.max(300, durationMs) : DEFAULT_CALLOUT_DURATION_MS;
      manualCalloutTimerRef.current = window.setTimeout(() => {
        manualCalloutTimerRef.current = null;
        if (calloutTokenRef.current === token) {
          setCallout(null);
        }
      }, safeDuration);
    },
    [clearManualCalloutTimer],
  );

  const resetRoam = useCallback(() => {
    clearActTimers();
    stepIndexRef.current = 0;
    offsetRef.current = ZERO_OFFSET;
    setOffset(ZERO_OFFSET);
    setMovingDirection(null);
    setTeleportFlash(false);
    setAutonomousReaction("none");
    if (calloutOwnedByAutonomyRef.current) {
      calloutTokenRef.current += 1;
      calloutOwnedByAutonomyRef.current = false;
      setCallout(null);
    }
    if (enabledRef.current) {
      restartScheduleRef.current?.();
    }
  }, [clearActTimers]);

  // Reset offset and stale mascot-specific state whenever the user switches mascots.
  useEffect(() => {
    if (prevMascotRef.current === mascot) return;
    prevMascotRef.current = mascot;
    clearActTimers();
    clearManualCalloutTimer();
    stepIndexRef.current = 0;
    offsetRef.current = ZERO_OFFSET;
    calloutTokenRef.current += 1;
    calloutOwnedByAutonomyRef.current = false;
    setOffset(ZERO_OFFSET);
    setMovingDirection(null);
    setTeleportFlash(false);
    setAutonomousReaction("none");
    setCallout(null);
  }, [mascot, clearActTimers, clearManualCalloutTimer]);

  // Re-clamp any active roam offset if viewport or anchor shifts so the pet never clips off-screen.
  useEffect(() => {
    const current = offsetRef.current;
    if (current.x === 0 && current.y === 0) return;
    const clamped = computeSafeRoamOffset(anchorPosition, current, viewport, resolvedPetSize);
    if (clamped.x !== current.x || clamped.y !== current.y) {
      offsetRef.current = clamped;
      setOffset(clamped);
    }
  }, [
    anchorPosition.x,
    anchorPosition.y,
    viewport.width,
    viewport.height,
    resolvedPetSize.width,
    resolvedPetSize.height,
  ]);

  // Main autonomous scheduling loop (zero polling; pure chained timeouts with strict cleanup).
  useEffect(() => {
    if (!enabled) {
      clearActTimers();
      setMovingDirection(null);
      setTeleportFlash(false);
      setAutonomousReaction("none");
      if (calloutOwnedByAutonomyRef.current) {
        calloutTokenRef.current += 1;
        calloutOwnedByAutonomyRef.current = false;
        setCallout(null);
      }
      return;
    }

    let cancelled = false;

    const trackActTimer = (callback: () => void, delayMs: number) => {
      const id = window.setTimeout(() => {
        actTimersRef.current = actTimersRef.current.filter((entry) => entry !== id);
        if (!cancelled && enabledRef.current) {
          callback();
        }
      }, delayMs);
      actTimersRef.current.push(id);
    };

    const runNextAct = () => {
      scheduleTimerRef.current = null;
      if (cancelled || !enabledRef.current) return;

      const plan = pickAutonomousAct(mascotRef.current, stepIndexRef.current, offsetRef.current);
      stepIndexRef.current += 1;

      const targetOffset = resolveClampedTarget(
        plan,
        offsetRef.current,
        anchorRef.current,
        viewportRef.current,
        petSizeRef.current,
      );
      const effectiveDirection = resolveHorizontalDirection(offsetRef.current.x, targetOffset.x);

      let calloutToken: number | null = null;
      if (plan.callout !== null) {
        clearManualCalloutTimer();
        calloutToken = ++calloutTokenRef.current;
        calloutOwnedByAutonomyRef.current = true;
        setCallout(plan.callout);
      }

      const finishCallout = () => {
        if (calloutToken !== null && calloutTokenRef.current === calloutToken) {
          calloutOwnedByAutonomyRef.current = false;
          setCallout(null);
        }
      };

      if (plan.teleport) {
        setMovingDirection(null);
        setTeleportFlash(true);

        trackActTimer(() => {
          offsetRef.current = targetOffset;
          setOffset(targetOffset);
          setAutonomousReaction(plan.reaction);
        }, TELEPORT_JUMP_DELAY_MS);

        trackActTimer(() => {
          setTeleportFlash(false);
        }, TELEPORT_JUMP_DELAY_MS + TELEPORT_FLASH_SETTLE_MS);

        trackActTimer(() => {
          setAutonomousReaction("none");
          finishCallout();
        }, plan.durationMs);
      } else if (plan.act === "roam" || plan.act === "levitate") {
        setMovingDirection(effectiveDirection);
        offsetRef.current = targetOffset;
        setOffset(targetOffset);
        if (plan.reaction !== "none") {
          setAutonomousReaction(plan.reaction);
        }

        trackActTimer(
          () => {
            setMovingDirection(null);
          },
          Math.min(ROAM_ARRIVAL_DELAY_MS, plan.durationMs),
        );

        trackActTimer(() => {
          setAutonomousReaction("none");
          finishCallout();
        }, plan.durationMs);
      } else {
        setMovingDirection(null);
        setAutonomousReaction(plan.reaction);

        trackActTimer(() => {
          setAutonomousReaction("none");
          finishCallout();
        }, plan.durationMs);
      }

      const nextDelay = Math.max(plan.durationMs + 500, nextAutonomyIntervalMs());
      scheduleTimerRef.current = window.setTimeout(runNextAct, nextDelay);
    };

    const startSchedule = () => {
      if (cancelled || !enabledRef.current) return;
      if (scheduleTimerRef.current !== null) {
        window.clearTimeout(scheduleTimerRef.current);
      }
      scheduleTimerRef.current = window.setTimeout(runNextAct, AUTONOMY_FIRST_DELAY_MS);
    };

    restartScheduleRef.current = startSchedule;
    startSchedule();

    return () => {
      cancelled = true;
      restartScheduleRef.current = null;
      clearActTimers();
    };
  }, [enabled, mascot, clearActTimers, clearManualCalloutTimer]);

  // Passive throttled cursor proximity gaze (strictly null when disabled).
  useEffect(() => {
    if (!enableProximity) {
      setProximityGazeX(null);
      return;
    }

    let lastSampleAt = 0;

    const handlePointerMove = (event: PointerEvent) => {
      const now = performance.now();
      if (now - lastSampleAt < PROXIMITY_THROTTLE_MS) return;
      lastSampleAt = now;

      const petCenterX = anchorRef.current.x + offsetRef.current.x + petSizeRef.current.width / 2;
      const petCenterY = anchorRef.current.y + offsetRef.current.y + petSizeRef.current.height / 2;
      const nextGaze = computeProximityGazeX(event.clientX, event.clientY, petCenterX, petCenterY);
      setProximityGazeX((current) => (current === nextGaze ? current : nextGaze));
    };

    const handleClearGaze = () => {
      setProximityGazeX((current) => (current === null ? current : null));
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    document.addEventListener("pointerleave", handleClearGaze);
    window.addEventListener("blur", handleClearGaze);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerleave", handleClearGaze);
      window.removeEventListener("blur", handleClearGaze);
    };
  }, [enableProximity]);

  // Clean up manual callout timer on unmount.
  useEffect(() => {
    return () => {
      clearManualCalloutTimer();
    };
  }, [clearManualCalloutTimer]);

  return {
    offset,
    movingDirection,
    teleportFlash,
    autonomousReaction,
    callout,
    proximityGazeX,
    resetRoam,
    showCallout,
  };
}

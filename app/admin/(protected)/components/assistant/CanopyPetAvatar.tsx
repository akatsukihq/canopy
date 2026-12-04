"use client";

import dynamic from "next/dynamic";
import { memo, useEffect, useId, useRef, useState } from "react";
import { cn } from "@/components/ui/lib/utils.ts";
import { motion, useReducedMotion } from "motion/react";
import type { CompanionMascot } from "./AdminCompanionSettingsContext.tsx";
import {
  clampGaze,
  INK,
  type AmbientIdleState,
  type CompanionDisplayMode,
  type CompanionDragDirection,
  type CompanionMood,
  type CompanionPetReaction,
} from "./PetMascotShared.ts";

const GokuBody = dynamic(() => import("./PetGokuMascot").then((m) => m.GokuBody), { ssr: false });
const GokuDeskCharacter = dynamic(() => import("./PetGokuMascot").then((m) => m.GokuDeskCharacter), { ssr: false });
const GokuCompactHead = dynamic(() => import("./PetGokuMascot").then((m) => m.GokuCompactHead), { ssr: false });

const MinatoBody = dynamic(() => import("./PetMinatoMascot").then((m) => m.MinatoBody), { ssr: false });
const MinatoDeskCharacter = dynamic(() => import("./PetMinatoMascot").then((m) => m.MinatoDeskCharacter), {
  ssr: false,
});
const MinatoCompactHead = dynamic(() => import("./PetMinatoMascot").then((m) => m.MinatoCompactHead), { ssr: false });

const PainBody = dynamic(() => import("./PetPainMascot").then((m) => m.PainBody), { ssr: false });
const PainDeskCharacter = dynamic(() => import("./PetPainMascot").then((m) => m.PainDeskCharacter), { ssr: false });
const PainCompactHead = dynamic(() => import("./PetPainMascot").then((m) => m.PainCompactHead), { ssr: false });

export type {
  AmbientIdleState,
  CompanionDisplayMode,
  CompanionDragDirection,
  CompanionMascot,
  CompanionMood,
  CompanionPetReaction,
};

export const MASCOT_CATALOG: ReadonlyArray<{ id: CompanionMascot; name: string; subtitle: string }> = [
  { id: "spark", name: "Spark", subtitle: "Cobalt bot" },
  { id: "minato", name: "Minato", subtitle: "Yellow Flash" },
  { id: "goku", name: "Goku", subtitle: "Saiyan" },
  { id: "pain", name: "Pain", subtitle: "Deva Path" },
];

export type CanopyPetAvatarProps = {
  mascot?: CompanionMascot;
  mood: CompanionMood;
  mode: CompanionDisplayMode;
  unread?: boolean;
  lookUp?: boolean;
  hovered?: boolean;
  dragging?: boolean;
  dragTilt?: number;
  dragDirection?: CompanionDragDirection;
  roamingDirection?: CompanionDragDirection;
  teleportFlash?: boolean;
  charging?: boolean;
  justDropped?: boolean;
  reaction?: CompanionPetReaction;
  napping?: boolean;
  forcedIdleState?: AmbientIdleState | null;
  typingActive?: boolean;
  /** Normalized horizontal caret position along the active chat input (`-1` far left to `+1` far right). */
  typingGazeX?: number;
  /** Normalized horizontal cursor offset (`-1` far left to `+1` far right) when hovering near the idle pet. */
  proximityGazeX?: number | null;
  animationLevel?: "lively" | "subtle" | "off";
  size?: "sm" | "md";
  className?: string;
};

type DeskPhase = "typing" | "smiling" | "cheer";

export const IDLE_ANTIC_SEQUENCE: ReadonlyArray<{
  state: Exclude<AmbientIdleState, "calm" | "sleepy" | "waking">;
  holdMs: number;
  nextCalmMs: number;
}> = [
  { state: "lookAround", holdMs: 2300, nextCalmMs: 3100 },
  { state: "hop", holdMs: 1150, nextCalmMs: 3500 },
  { state: "wave", holdMs: 1700, nextCalmMs: 3300 },
  { state: "groove", holdMs: 2200, nextCalmMs: 3600 },
  { state: "curious", holdMs: 1650, nextCalmMs: 3100 },
  { state: "stretch", holdMs: 2100, nextCalmMs: 3800 },
];

export const INITIAL_IDLE_ANTIC_DELAY_MS = 2400;
const WAKING_DURATION_MS = 560;

export function getIdleAnticStep(stepIndex: number) {
  const safeIndex = Math.abs(Math.trunc(stepIndex)) % IDLE_ANTIC_SEQUENCE.length;
  return IDLE_ANTIC_SEQUENCE[safeIndex];
}

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

function clampDragTilt(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-14, Math.min(14, value));
}

/**
 * Maps a measured caret offset inside the chat input bar to a normalized horizontal gaze in `[-1, 1]`.
 * Accounts for horizontal input scrolling and edge-clamping `pillOffsetX` when near screen edges.
 */
export function computeTypingGazeX(
  textBeforeCaretWidthPx: number,
  inputWidthPx: number,
  scrollLeftPx = 0,
  pillOffsetX = 0,
): number {
  const safeWidth = Number.isFinite(inputWidthPx) && inputWidthPx > 0 ? inputWidthPx : 220;
  const safeText = Number.isFinite(textBeforeCaretWidthPx) && textBeforeCaretWidthPx >= 0 ? textBeforeCaretWidthPx : 0;
  const safeScroll = Number.isFinite(scrollLeftPx) && scrollLeftPx >= 0 ? scrollLeftPx : 0;
  const safeOffset = Number.isFinite(pillOffsetX) ? pillOffsetX : 0;

  const visibleCaretX = Math.max(0, Math.min(safeWidth, safeText - safeScroll));
  const relativeToPetCenter = visibleCaretX - safeWidth / 2 + safeOffset;
  const halfSpan = Math.max(60, safeWidth / 2);
  return Math.round(clampGaze(relativeToPetCenter / halfSpan) * 100) / 100;
}

type CachedInputMetrics = {
  font: string;
  paddingLeft: number;
  rtl: boolean;
};

let cachedMeasureCtx: CanvasRenderingContext2D | null | undefined;
const inputMetricsCache = new WeakMap<HTMLInputElement | HTMLTextAreaElement, CachedInputMetrics>();

function getInputMetrics(input: HTMLInputElement | HTMLTextAreaElement): CachedInputMetrics {
  const cached = inputMetricsCache.get(input);
  if (cached) return cached;

  let font = "13px sans-serif";
  let paddingLeft = 0;
  let rtl = false;

  if (typeof window !== "undefined") {
    const style = window.getComputedStyle(input);
    const composedFont = `${style.fontStyle || "normal"} ${style.fontWeight || "400"} ${style.fontSize || "13px"} ${style.fontFamily || "sans-serif"}`;
    font = style.font && style.font.trim().length > 0 ? style.font : composedFont;
    const parsedPadding = Number.parseFloat(style.paddingLeft || "0");
    paddingLeft = Number.isFinite(parsedPadding) && parsedPadding > 0 ? parsedPadding : 0;
    rtl = style.direction === "rtl";
  }

  const metrics: CachedInputMetrics = { font, paddingLeft, rtl };
  inputMetricsCache.set(input, metrics);
  return metrics;
}

export function measureInputCaretGazeX(input: HTMLInputElement | HTMLTextAreaElement, pillOffsetX = 0): number {
  const rawCaret = input.selectionDirection === "backward" ? input.selectionStart : input.selectionEnd;
  const caretIndex = rawCaret ?? input.selectionStart ?? input.selectionEnd ?? input.value.length;
  const textBeforeCaret = input.value.slice(0, Math.max(0, caretIndex));
  const inputWidth = input.clientWidth || 220;
  const metrics = getInputMetrics(input);

  let textWidthPx = textBeforeCaret.length * 7.2;
  if (typeof document !== "undefined") {
    if (cachedMeasureCtx === undefined) {
      try {
        cachedMeasureCtx = document.createElement("canvas").getContext("2d");
      } catch {
        cachedMeasureCtx = null;
      }
    }
    if (cachedMeasureCtx) {
      cachedMeasureCtx.font = metrics.font;
      textWidthPx = cachedMeasureCtx.measureText(textBeforeCaret).width;
    }
  }

  const scrollLeft = Math.max(0, input.scrollLeft || 0);
  const gaze = computeTypingGazeX(metrics.paddingLeft + textWidthPx, inputWidth, scrollLeft, pillOffsetX);
  return metrics.rtl ? (gaze === 0 ? 0 : -gaze) : gaze;
}

/** Smooth concave 4-point SmartTools star path (✦) echoing canopy-icon.png. */
function fourPointStarPath(cx: number, cy: number, rx: number, ry: number, tightness = 0.08): string {
  const kx = rx * tightness;
  const ky = ry * tightness;
  return [
    `M ${cx} ${cy - ry}`,
    `Q ${cx + kx} ${cy - ky} ${cx + rx} ${cy}`,
    `Q ${cx + kx} ${cy + ky} ${cx} ${cy + ry}`,
    `Q ${cx - kx} ${cy + ky} ${cx - rx} ${cy}`,
    `Q ${cx - kx} ${cy - ky} ${cx} ${cy - ry}`,
    "Z",
  ].join(" ");
}

const PALETTE = {
  cobaltMid: "#0066ff",
  blushSky: "#60a5fa",
  blushWarm: "#f472b6",
  deskLight: "#e2e8f0",
  deskMid: "#94a3b8",
  deskDark: "#64748b",
  deskLegDark: "#475569",
  laptopLight: "#ffffff",
  laptopMid: "#dbe4f0",
  laptopDark: "#94a3b8",
  amberFill: "#fef3e2",
  amberStroke: "#b45309",
  amberCrest: "#d97706",
  amberGlow: "#fbbf24",
  emeraldCrest: "#12a150",
  emeraldGlow: "#34d399",
  redFill: "#fde7e7",
  redStroke: "#dc2626",
  redGlow: "#f87171",
  sweatLight: "#e0f2fe",
  sweatMid: "#38bdf8",
  sweatDeep: "#0284c7",
} as const;

const MINI_RING_CLASS: Record<CompanionMood, string> = {
  idle: "ring-1 ring-border",
  composing: "ring-1 ring-primary/55",
  thinking: "ring-1 ring-primary/45",
  approval: "ring-2 ring-warning/75",
  done: "ring-2 ring-success/65",
  error: "ring-2 ring-destructive/75",
};

const MINI_DOT_CLASS: Record<CompanionMood, string> = {
  idle: "bg-muted-foreground/50",
  composing: "bg-primary",
  thinking: "bg-primary",
  approval: "bg-warning",
  done: "bg-success",
  error: "bg-destructive",
};

function StatusDot({
  colorClass,
  pulse = false,
  size = "md",
  reducedMotion = false,
}: {
  colorClass: string;
  pulse?: boolean;
  size: "sm" | "md";
  reducedMotion: boolean;
}) {
  const dotSize = size === "sm" ? "h-2 w-2" : "h-2.5 w-2.5";

  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute -top-0.5 -right-0.5 flex items-center justify-center rounded-full ring-2 ring-card",
        dotSize,
        colorClass,
      )}
    >
      {pulse && !reducedMotion && (
        <motion.span
          aria-hidden="true"
          className={cn("absolute inset-0 rounded-full", colorClass)}
          initial={{ scale: 1, opacity: 0.65 }}
          animate={{ scale: 2, opacity: 0 }}
          transition={{ duration: 1.5, repeat: Infinity, ease: "easeOut" }}
        />
      )}
    </span>
  );
}

const SPARK_THEME = {
  bodyTop: "#2b85ff",
  bodyMid: "#0066ff",
  bodyDeep: "#004ec4",
  bodyBackTop: "#146bf0",
  earTop: "#1e63d6",
  earDark: "#003ea8",
  earDeep: "#002a7a",
  earHighlight: "#4f9cff",
  visorTop: "#ffffff",
  visorMid: "#f3f8ff",
  visorBottom: "#e4efff",
  visorLid: "#c7ddff",
  blushDefault: "#60a5fa",
  crestPrimary: "#0066ff",
  crestGlow: "#38bdf8",
  crestStroke: "#0047b3",
} as const;

type MascotAccentTheme = {
  crestGlow: string;
  accentStrip: string;
  accentHighlight: string;
};

const MASCOT_ACCENTS: Record<CompanionMascot, MascotAccentTheme> = {
  spark: {
    crestGlow: "#38bdf8",
    accentStrip: "#0066ff",
    accentHighlight: "#60a5fa",
  },
  minato: {
    crestGlow: "#fef08a",
    accentStrip: "#eab308",
    accentHighlight: "#38bdf8",
  },
  goku: {
    crestGlow: "#fef08a",
    accentStrip: "#f97316",
    accentHighlight: "#facc15",
  },
  pain: {
    crestGlow: "#c084fc",
    accentStrip: "#dc2626",
    accentHighlight: "#c084fc",
  },
};

function getSparkCrestColors(mood: CompanionMood) {
  if (mood === "approval") {
    return { primary: PALETTE.amberCrest, glow: PALETTE.amberGlow, stroke: PALETTE.amberStroke };
  }
  if (mood === "done") {
    return { primary: PALETTE.emeraldCrest, glow: PALETTE.emeraldGlow, stroke: "#0d7a3c" };
  }
  if (mood === "error") {
    return { primary: PALETTE.redStroke, glow: PALETTE.redGlow, stroke: "#991b1b" };
  }
  return { primary: SPARK_THEME.crestPrimary, glow: SPARK_THEME.crestGlow, stroke: SPARK_THEME.crestStroke };
}

/** Shared per-instance SVG gradients & glows prefixed with useId() so multiple mounted avatars never collide. */
function MascotDefs({
  uid,
  mascot,
  mood,
  includeDesk = false,
}: {
  uid: string;
  mascot: CompanionMascot;
  mood: CompanionMood;
  includeDesk?: boolean;
}) {
  const accent = MASCOT_ACCENTS[mascot];
  const crest = mascot === "spark" ? getSparkCrestColors(mood) : null;

  return (
    <defs>
      {mascot === "spark" && crest && (
        <>
          <linearGradient id={`${uid}-body`} x1="25%" y1="0%" x2="75%" y2="100%">
            <stop offset="0%" stopColor={SPARK_THEME.bodyTop} />
            <stop offset="52%" stopColor={SPARK_THEME.bodyMid} />
            <stop offset="100%" stopColor={SPARK_THEME.bodyDeep} />
          </linearGradient>

          <linearGradient id={`${uid}-body-back`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={SPARK_THEME.bodyBackTop} />
            <stop offset="100%" stopColor={SPARK_THEME.earDark} />
          </linearGradient>

          <linearGradient id={`${uid}-ear`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={SPARK_THEME.earTop} />
            <stop offset="55%" stopColor={SPARK_THEME.earDark} />
            <stop offset="100%" stopColor={SPARK_THEME.earDeep} />
          </linearGradient>

          <linearGradient id={`${uid}-visor`} x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stopColor={SPARK_THEME.visorTop} />
            <stop offset="62%" stopColor={SPARK_THEME.visorMid} />
            <stop offset="100%" stopColor={SPARK_THEME.visorBottom} />
          </linearGradient>

          <linearGradient id={`${uid}-boot`} x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stopColor={SPARK_THEME.bodyMid} />
            <stop offset="65%" stopColor={SPARK_THEME.bodyDeep} />
            <stop offset="100%" stopColor={SPARK_THEME.earDark} />
          </linearGradient>

          <linearGradient id={`${uid}-star`} x1="20%" y1="0%" x2="80%" y2="100%">
            <stop offset="0%" stopColor={crest.glow} />
            <stop offset="55%" stopColor={crest.primary} />
            <stop offset="100%" stopColor={crest.stroke} />
          </linearGradient>

          <radialGradient id={`${uid}-star-glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={crest.glow} stopOpacity="0.52" />
            <stop offset="55%" stopColor={crest.primary} stopOpacity="0.2" />
            <stop offset="100%" stopColor={crest.primary} stopOpacity="0" />
          </radialGradient>

          <clipPath id={`${uid}-visor-clip`}>
            <rect x="34.5" y="40.5" width="51" height="31" rx="14" />
          </clipPath>

          <linearGradient id={`${uid}-radar-beam`} x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0" />
            <stop offset="68%" stopColor="#38bdf8" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.58" />
          </linearGradient>

          <radialGradient id={`${uid}-overdrive-glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#bae6fd" stopOpacity="0.54" />
            <stop offset="52%" stopColor="#38bdf8" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#0066ff" stopOpacity="0" />
          </radialGradient>
        </>
      )}

      <linearGradient id={`${uid}-sweat`} x1="30%" y1="0%" x2="70%" y2="100%">
        <stop offset="0%" stopColor={PALETTE.sweatLight} />
        <stop offset="55%" stopColor={PALETTE.sweatMid} />
        <stop offset="100%" stopColor={PALETTE.sweatDeep} />
      </linearGradient>

      <radialGradient id={`${uid}-teleport-glow`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
        <stop offset="45%" stopColor="#fef08a" stopOpacity="0.68" />
        <stop offset="100%" stopColor="#facc15" stopOpacity="0" />
      </radialGradient>

      {includeDesk && (
        <>
          <linearGradient id={`${uid}-desk`} x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stopColor={PALETTE.deskLight} />
            <stop offset="56%" stopColor={PALETTE.deskMid} />
            <stop offset="100%" stopColor={PALETTE.deskDark} />
          </linearGradient>

          <linearGradient id={`${uid}-desk-leg`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={PALETTE.deskMid} />
            <stop offset="100%" stopColor={PALETTE.deskLegDark} />
          </linearGradient>

          <linearGradient id={`${uid}-laptop`} x1="15%" y1="0%" x2="85%" y2="100%">
            <stop offset="0%" stopColor={PALETTE.laptopLight} />
            <stop offset="52%" stopColor={PALETTE.laptopMid} />
            <stop offset="100%" stopColor={PALETTE.laptopDark} />
          </linearGradient>

          <radialGradient id={`${uid}-screen-glow`} cx="50%" cy="60%" r="55%">
            <stop offset="0%" stopColor={accent.crestGlow} stopOpacity="0.34" />
            <stop offset="65%" stopColor={accent.accentStrip} stopOpacity="0.12" />
            <stop offset="100%" stopColor={accent.accentStrip} stopOpacity="0" />
          </radialGradient>
        </>
      )}
    </defs>
  );
}

/** Hovering smooth concave 4-point star (✦) with mood-aware radial glow and gentle motion. */
function VectorSparkCrest({
  uid,
  cx,
  cy,
  rx = 11,
  ry = 12,
  mood,
  hovered = false,
  dragging = false,
  charging = false,
  overdrive = false,
  reaction = "none",
  typingActive = false,
  ambientState = "calm",
  deskPhase = "typing",
  reducedMotion,
}: {
  uid: string;
  cx: number;
  cy: number;
  rx?: number;
  ry?: number;
  mood: CompanionMood;
  hovered?: boolean;
  dragging?: boolean;
  charging?: boolean;
  overdrive?: boolean;
  reaction?: CompanionPetReaction;
  typingActive?: boolean;
  ambientState?: AmbientIdleState;
  deskPhase?: DeskPhase;
  reducedMotion: boolean;
}) {
  const crest = getSparkCrestColors(mood);

  const animate = reducedMotion
    ? undefined
    : dragging
      ? { y: [0, -3, 0], scale: [1, 1.12, 1], rotate: [0, 8, -8, 0], opacity: 1 }
      : reaction === "excited"
        ? { y: [0, -5.5, -1, -4.5, 0], scale: [1, 1.28, 1.06, 1.22, 1], rotate: [0, 180, 360], opacity: 1 }
        : charging
          ? { y: [0, -4.5, 0], scale: [1.04, 1.24, 1.04], rotate: [0, 90, 180], opacity: 1 }
          : reaction === "petted"
            ? { y: [0, -4.5, 0], scale: [1, 1.22, 1], rotate: [0, 90, 90], opacity: 1 }
            : reaction === "peek"
              ? { y: [0, -4, 0], scale: [1, 1.18, 1], rotate: [0, 45, 0], opacity: 1 }
              : mood === "idle" && hovered
                ? { y: [0, -3.5, -0.5], scale: [1, 1.18, 1.04], rotate: [0, 90, 90], opacity: 1 }
                : mood === "idle" && ambientState === "hop"
                  ? { y: [0, -6, 0], scale: [1, 1.26, 1], rotate: [0, 90, 90], opacity: 1 }
                  : mood === "idle" &&
                      (ambientState === "curious" || ambientState === "wave" || ambientState === "waking")
                    ? { y: [0, -4.2, 0], scale: [1, 1.2, 1], rotate: [0, 90, 90], opacity: 1 }
                    : mood === "idle" && ambientState === "groove"
                      ? {
                          y: [0, -3.8, 0.5, -3.8, 0],
                          scale: [1, 1.14, 0.96, 1.14, 1],
                          rotate: [-12, 12, -12],
                          opacity: 1,
                        }
                      : mood === "idle" && ambientState === "stretch"
                        ? { y: [0, -4.5, -4.5, 0], scale: [1, 1.15, 1.15, 1], rotate: 0, opacity: 1 }
                        : mood === "idle" && ambientState === "lookAround"
                          ? { y: [0, -2.8, 0], scale: [1, 1.08, 1], rotate: [0, -16, 16, 0], opacity: 1 }
                          : mood === "idle" && ambientState === "sleepy"
                            ? { y: [0, 2, 0], scale: [0.92, 0.98, 0.92], rotate: 0, opacity: [0.58, 0.78, 0.58] }
                            : mood === "composing" && typingActive
                              ? {
                                  y: [0, -3.5, 0.4, -2.6, 0],
                                  scale: [1, 1.18, 0.96, 1.14, 1],
                                  rotate: 0,
                                  opacity: [0.9, 1, 0.92, 1, 0.9],
                                }
                              : mood === "composing"
                                ? { y: [0, -2.4, 0], scale: [1, 1.1, 1], rotate: 0, opacity: [0.92, 1, 0.92] }
                                : mood === "thinking" && deskPhase === "cheer"
                                  ? { y: [0, -4, 0], scale: [1, 1.22, 1], rotate: [0, 90, 90], opacity: 1 }
                                  : mood === "thinking" && deskPhase === "smiling"
                                    ? { y: [0, -2.5, 0], scale: [1, 1.1, 1], rotate: 0, opacity: 1 }
                                    : mood === "thinking"
                                      ? {
                                          y: [0, -2.8, 0.6, -2.4, 0],
                                          scale: [1, 1.12, 0.95, 1.12, 1],
                                          rotate: 0,
                                          opacity: 1,
                                        }
                                      : mood === "approval"
                                        ? { y: [0, -3.5, 0], scale: [1, 1.12, 1], rotate: 0, opacity: 1 }
                                        : mood === "done"
                                          ? {
                                              y: [0, -3.8, 0],
                                              scale: [0.96, 1.2, 0.96],
                                              rotate: [0, 90, 90],
                                              opacity: 1,
                                            }
                                          : mood === "error"
                                            ? {
                                                y: [0, 1.5, 0],
                                                scale: 1,
                                                rotate: [-6, 6, -6],
                                                opacity: [0.85, 1, 0.85],
                                              }
                                            : { y: [0, -3.2, 0], scale: [1, 1.09, 1], rotate: 0, opacity: 1 };

  const transition = reducedMotion
    ? undefined
    : dragging
      ? { duration: 0.78, repeat: Infinity, ease: "easeInOut" as const }
      : reaction === "excited"
        ? { duration: 1.05, repeat: Infinity, ease: EASE_OUT }
        : charging
          ? { duration: 1.2, repeat: Infinity, ease: "easeInOut" as const }
          : reaction === "petted"
            ? { duration: 0.85, times: [0, 0.45, 1], repeat: Infinity, ease: EASE_OUT }
            : reaction === "peek"
              ? { duration: 0.65, ease: EASE_OUT }
              : mood === "idle" && hovered
                ? { duration: 1.5, times: [0, 0.45, 1], repeat: Infinity, ease: EASE_OUT }
                : mood === "idle" && ambientState === "hop"
                  ? { duration: 0.95, times: [0, 0.45, 1], ease: EASE_OUT }
                  : mood === "idle" && (ambientState === "curious" || ambientState === "wave")
                    ? { duration: 0.85, times: [0, 0.55, 1], ease: EASE_OUT }
                    : mood === "idle" && ambientState === "waking"
                      ? { duration: 0.48, ease: EASE_OUT }
                      : mood === "idle" && ambientState === "groove"
                        ? { duration: 1.05, repeat: Infinity, ease: "easeInOut" as const }
                        : mood === "idle" && ambientState === "stretch"
                          ? { duration: 1.9, times: [0, 0.35, 0.72, 1], ease: "easeInOut" as const }
                          : mood === "idle" && ambientState === "lookAround"
                            ? { duration: 2.1, ease: "easeInOut" as const }
                            : mood === "idle" && ambientState === "sleepy"
                              ? { duration: 3.4, repeat: Infinity, ease: "easeInOut" as const }
                              : mood === "composing" && typingActive
                                ? { duration: 0.68, repeat: Infinity, ease: "easeInOut" as const }
                                : mood === "thinking" && deskPhase === "cheer"
                                  ? { duration: 0.95, times: [0, 0.45, 1], repeat: Infinity, ease: EASE_OUT }
                                  : mood === "thinking" && deskPhase === "smiling"
                                    ? { duration: 1.5, repeat: Infinity, ease: "easeInOut" as const }
                                    : mood === "thinking"
                                      ? { duration: 0.7, repeat: Infinity, ease: "easeInOut" as const }
                                      : mood === "composing"
                                        ? { duration: 1.4, repeat: Infinity, ease: "easeInOut" as const }
                                        : mood === "approval"
                                          ? { duration: 1.1, repeat: Infinity, ease: "easeInOut" as const }
                                          : mood === "done"
                                            ? { duration: 1.35, times: [0, 0.45, 1], repeat: Infinity, ease: EASE_OUT }
                                            : mood === "error"
                                              ? { duration: 1.6, repeat: Infinity, ease: "easeInOut" as const }
                                              : { duration: 2.5, repeat: Infinity, ease: "easeInOut" as const };

  return (
    <motion.g
      style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
      animate={animate}
      transition={transition}
    >
      {overdrive && (
        <>
          <motion.circle
            cx={cx}
            cy={cy}
            r={Math.max(rx, ry) * 2.1}
            fill={`url(#${uid}-overdrive-glow)`}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            animate={reducedMotion ? undefined : { scale: [0.92, 1.16, 0.92], opacity: [0.55, 0.95, 0.55] }}
            transition={reducedMotion ? undefined : { duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.path
            d={fourPointStarPath(cx, cy, rx * 1.42, ry * 1.42, 0.1)}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="1.35"
            strokeLinejoin="round"
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            animate={reducedMotion ? undefined : { scale: [0.92, 1.12, 0.92], opacity: [0.32, 0.78, 0.32] }}
            transition={reducedMotion ? undefined : { duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
          />
        </>
      )}
      <circle cx={cx} cy={cy} r={Math.max(rx, ry) * 1.55} fill={`url(#${uid}-star-glow)`} />
      <path
        d={fourPointStarPath(cx, cy, rx, ry, 0.08)}
        fill={`url(#${uid}-star)`}
        stroke={crest.stroke}
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d={fourPointStarPath(cx, cy, rx * 0.4, ry * 0.4, 0.14)} fill="#ffffff" fillOpacity="0.92" />
    </motion.g>
  );
}

/** Floating rounded alert pill badge (`!`) for approval (amber) and error (red). */
function VectorAlertBadge({
  tone,
  cx = 100,
  cy = 28,
  scale = 1,
  reducedMotion,
}: {
  tone: "amber" | "red";
  cx?: number;
  cy?: number;
  scale?: number;
  reducedMotion: boolean;
}) {
  const fill = tone === "amber" ? PALETTE.amberFill : PALETTE.redFill;
  const accent = tone === "amber" ? PALETTE.amberStroke : PALETTE.redStroke;

  return (
    <g transform={`translate(${cx}, ${cy}) scale(${scale})`}>
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={
          reducedMotion
            ? undefined
            : tone === "amber"
              ? { y: [0, -3.5, 0], scale: [1, 1.07, 1] }
              : { x: [0, -1.8, 1.8, -1, 0] }
        }
        transition={
          reducedMotion
            ? undefined
            : tone === "amber"
              ? { duration: 1.05, repeat: Infinity, repeatDelay: 1.4, ease: "easeInOut" }
              : { duration: 0.45, ease: "easeInOut" }
        }
      >
        {/* Rounded speech-pill badge with crisp border */}
        <path
          d="M -11 -9.5 Q -11 -13 -7.5 -13 H 7.5 Q 11 -13 11 -9.5 V 6.5 Q 11 10 7.5 10 H -1 L -7 14.5 L -5.5 10 H -7.5 Q -11 10 -11 6.5 Z"
          fill={fill}
          stroke={accent}
          strokeWidth="2.4"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {/* Crisp bold rounded exclamation mark */}
        <line x1="0" y1="-7.5" x2="0" y2="1" stroke={accent} strokeWidth="3.2" strokeLinecap="round" />
        <circle cx="0" cy="5.8" r="1.8" fill={accent} />
      </motion.g>
    </g>
  );
}

/** Floating curved 4-point sparkles (✦) for done, petted, excited, cheer, and unread states. */
function VectorSparkles({
  tone,
  positions,
  reducedMotion,
}: {
  tone: "done" | "petted" | "excited" | "unread";
  positions?: ReadonlyArray<{ x: number; y: number; r: number; delay: number; alt?: boolean }>;
  reducedMotion: boolean;
}) {
  const defaultPositions: ReadonlyArray<{ x: number; y: number; r: number; delay: number; alt?: boolean }> =
    tone === "unread"
      ? [
          { x: 98, y: 24, r: 7.5, delay: 0 },
          { x: 22, y: 31, r: 5, delay: 0.45, alt: true },
        ]
      : tone === "excited"
        ? [
            { x: 16, y: 24, r: 8.5, delay: 0 },
            { x: 104, y: 21, r: 9.2, delay: 0.12, alt: true },
            { x: 106, y: 50, r: 6.2, delay: 0.25 },
            { x: 14, y: 52, r: 5.8, delay: 0.35, alt: true },
          ]
        : [
            { x: 18, y: 27, r: 7.5, delay: 0 },
            { x: 102, y: 24, r: 8.5, delay: 0.25, alt: true },
            { x: 104, y: 51, r: 5.2, delay: 0.5 },
          ];

  const items = positions ?? defaultPositions;
  const primaryColor =
    tone === "done" ? PALETTE.emeraldCrest : tone === "excited" ? PALETTE.blushWarm : PALETTE.cobaltMid;
  const secondaryColor = tone === "done" ? PALETTE.cobaltMid : "#38bdf8";

  return (
    <g>
      {items.map((item, idx) => {
        const fill = item.alt ? secondaryColor : primaryColor;
        return (
          <motion.g
            key={idx}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            animate={
              reducedMotion
                ? undefined
                : {
                    scale: tone === "excited" ? [0.75, 1.32, 0.85] : [0.82, 1.18, 0.82],
                    opacity: [0.62, 1, 0.62],
                    rotate: tone === "excited" ? [0, 35, 0] : [0, 18, 0],
                  }
            }
            transition={
              reducedMotion
                ? undefined
                : {
                    duration: tone === "excited" ? 0.68 : tone === "petted" ? 0.9 : 1.5,
                    delay: item.delay,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }
            }
          >
            <path d={fourPointStarPath(item.x, item.y, item.r, item.r, 0.1)} fill={fill} />
            <circle cx={item.x} cy={item.y} r={item.r * 0.22} fill="#ffffff" fillOpacity="0.9" />
          </motion.g>
        );
      })}
      {tone === "excited" && !reducedMotion && (
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          animate={{ y: [4, -9, -14], scale: [0.75, 1.15, 0.9], opacity: [0, 1, 0] }}
          transition={{ duration: 1.05, repeat: Infinity, ease: "easeOut" }}
        >
          <path
            d="M 94 17 C 94 14.5 91.2 13.4 89.6 15.2 C 88 13.4 85.2 14.5 85.2 17 C 85.2 19.6 89.6 22.4 89.6 22.4 C 89.6 22.4 94 19.6 94 17 Z"
            fill={PALETTE.blushWarm}
            stroke="#ffffff"
            strokeWidth="1.2"
          />
        </motion.g>
      )}
    </g>
  );
}

/** Floating animated `z / Z` sleep bubbles rising above the helmet while napping. */
function VectorSleepBubbles({ mascot, reducedMotion }: { mascot: CompanionMascot; reducedMotion: boolean }) {
  const accent = MASCOT_ACCENTS[mascot].accentStrip;
  const letters = [
    { x: 87, y: 31, scale: 0.72, delay: 0 },
    { x: 95, y: 22, scale: 0.92, delay: 0.75 },
    { x: 104, y: 12, scale: 1.12, delay: 1.5 },
  ] as const;

  return (
    <g>
      {letters.map((item, idx) => (
        <g key={idx} transform={`translate(${item.x}, ${item.y}) scale(${item.scale})`}>
          <motion.g
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            animate={
              reducedMotion
                ? undefined
                : {
                    y: [5, -6, -12],
                    x: [0, 2.5, 4.5],
                    opacity: [0, 0.95, 0],
                    scale: [0.75, 1, 0.9],
                  }
            }
            transition={
              reducedMotion
                ? undefined
                : {
                    duration: 2.3,
                    delay: item.delay,
                    repeat: Infinity,
                    ease: "easeOut",
                  }
            }
          >
            <path
              d="M -4 -4.5 H 4 L -4 4.5 H 4"
              stroke="#ffffff"
              strokeWidth="4.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
            <path
              d="M -4 -4.5 H 4 L -4 4.5 H 4"
              stroke={accent}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </motion.g>
        </g>
      ))}
    </g>
  );
}

/** Minimal rounded smile rendered inside Spark's visor. */
function MascotMouthAndAccents({ happy = false }: { happy?: boolean }) {
  return (
    <path
      d={happy ? "M 54.6 61.5 Q 60 66.4 65.4 61.5" : "M 55.6 62 Q 60 65.4 64.4 62"}
      stroke={INK}
      strokeWidth="2.5"
      strokeLinecap="round"
      fill="none"
    />
  );
}

/** Crisp holographic cyan radar scan beam + pulsing HUD readout dots inside Spark's visor. */
function SparkVisorRadarScan({ uid, reducedMotion }: { uid: string; reducedMotion: boolean }) {
  const hudDots = [
    { cx: 40.5, cy: 44.3, delay: 0 },
    { cx: 43.8, cy: 44.3, delay: 0.28 },
    { cx: 47.1, cy: 44.3, delay: 0.56 },
  ] as const;

  return (
    <g clipPath={`url(#${uid}-visor-clip)`} pointerEvents="none">
      {/* Subtle holographic horizontal scanlines */}
      <line x1="35" y1="49" x2="85" y2="49" stroke="#38bdf8" strokeWidth="0.7" strokeOpacity="0.16" />
      <line x1="35" y1="57" x2="85" y2="57" stroke="#38bdf8" strokeWidth="0.7" strokeOpacity="0.14" />
      <line x1="35" y1="65" x2="85" y2="65" stroke="#38bdf8" strokeWidth="0.7" strokeOpacity="0.12" />

      {/* Sweeping glowing cyan radar beam across Spark's white visor */}
      <motion.g
        animate={reducedMotion ? { x: 0 } : { x: [-20, 21, -20] }}
        transition={reducedMotion ? { duration: 0 } : { duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
      >
        <rect x="46" y="40" width="14" height="32" fill={`url(#${uid}-radar-beam)`} />
        <line x1="60" y1="40.5" x2="60" y2="71.5" stroke="#06b6d4" strokeWidth="1.65" strokeOpacity="0.82" />
        <line x1="60" y1="41.5" x2="60" y2="70.5" stroke="#e0f2fe" strokeWidth="0.75" strokeOpacity="0.92" />
      </motion.g>

      {/* Pulsing holographic readout dots in upper visor corners */}
      {hudDots.map((dot, idx) => (
        <motion.circle
          key={idx}
          cx={dot.cx}
          cy={dot.cy}
          r="1.15"
          fill="#0ea5e9"
          animate={reducedMotion ? undefined : { opacity: [0.3, 1, 0.3], scale: [0.85, 1.2, 0.85] }}
          transition={
            reducedMotion ? undefined : { duration: 1.6, delay: dot.delay, repeat: Infinity, ease: "easeInOut" }
          }
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        />
      ))}
      <motion.rect
        x="73.2"
        y="43.3"
        width="6.5"
        height="1.9"
        rx="0.95"
        fill="#06b6d4"
        animate={reducedMotion ? undefined : { opacity: [0.35, 0.95, 0.35] }}
        transition={reducedMotion ? undefined : { duration: 1.6, delay: 0.4, repeat: Infinity, ease: "easeInOut" }}
      />
    </g>
  );
}

/** Star Overdrive Burst for Spark: translucent cobalt-cyan holographic ring + 3 orbiting 4-point mini-stars. */
function SparkStarOverdrive({
  uid,
  charging = false,
  reducedMotion,
}: {
  uid: string;
  charging?: boolean;
  reducedMotion: boolean;
}) {
  const orbitingStars = [
    { x: 60, y: 20, r: 6.2, fill: "#38bdf8", stroke: "#0284c7" },
    { x: 98.1, y: 86, r: 5.6, fill: "#60a5fa", stroke: "#004ec4" },
    { x: 21.9, y: 86, r: 5.4, fill: "#38bdf8", stroke: "#0284c7" },
  ] as const;

  return (
    <g pointerEvents="none">
      {/* Soft pulsing cobalt-cyan energy halo behind Spark */}
      <motion.circle
        cx="60"
        cy="64"
        r="46"
        fill={`url(#${uid}-overdrive-glow)`}
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={
          reducedMotion
            ? undefined
            : { scale: charging ? [0.94, 1.09, 0.94] : [0.96, 1.05, 0.96], opacity: [0.55, 0.92, 0.55] }
        }
        transition={reducedMotion ? undefined : { duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
      />

      {/* Sleek translucent counter-rotating cobalt-cyan holographic energy ring */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={reducedMotion ? undefined : { rotate: [0, -360] }}
        transition={reducedMotion ? undefined : { duration: 6.4, repeat: Infinity, ease: "linear" }}
      >
        <circle
          cx="60"
          cy="64"
          r="41"
          fill="none"
          stroke="#38bdf8"
          strokeWidth="2.1"
          strokeOpacity="0.65"
          strokeDasharray="16 8 4 8"
          strokeLinecap="round"
        />
        <circle cx="60" cy="64" r="35" fill="none" stroke="#0066ff" strokeWidth="1.4" strokeOpacity="0.4" />
      </motion.g>

      {/* 3 glowing 4-point SmartTools mini-stars orbiting smoothly (3.2s linear) around exact center (60, 64) */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={reducedMotion ? undefined : { rotate: [0, 360] }}
        transition={reducedMotion ? undefined : { duration: 3.2, repeat: Infinity, ease: "linear" }}
      >
        {/* Symmetric transparent reference bounds so fill-box center stays locked to (60, 64) with zero wobble */}
        <circle cx="60" cy="64" r="46" fill="transparent" stroke="none" />
        {orbitingStars.map((star, idx) => (
          <g key={idx}>
            <circle cx={star.x} cy={star.y} r={star.r * 1.45} fill="#bae6fd" fillOpacity="0.34" />
            <path
              d={fourPointStarPath(star.x, star.y, star.r, star.r, 0.1)}
              fill={star.fill}
              stroke={star.stroke}
              strokeWidth="0.9"
              strokeLinejoin="round"
            />
            <path
              d={fourPointStarPath(star.x, star.y, star.r * 0.42, star.r * 0.42, 0.16)}
              fill="#ffffff"
              fillOpacity="0.95"
            />
          </g>
        ))}
      </motion.g>
    </g>
  );
}

/** Sleek pulsing power charge-up convergence ring pulling energy inward while press-and-holding. */
function VectorChargeConvergenceRing({ mascot, reducedMotion }: { mascot: CompanionMascot; reducedMotion: boolean }) {
  const colors =
    mascot === "pain"
      ? { primary: "#a855f7", glow: "#e9d5ff", deep: "#7e22ce" }
      : mascot === "spark"
        ? { primary: "#38bdf8", glow: "#bae6fd", deep: "#0066ff" }
        : { primary: "#facc15", glow: "#fef08a", deep: "#f59e0b" };

  return (
    <g pointerEvents="none">
      {/* Steady pulsing core energy halo */}
      <motion.circle
        cx="60"
        cy="66"
        r="34"
        fill="none"
        stroke={colors.primary}
        strokeWidth="2.4"
        strokeOpacity="0.45"
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={reducedMotion ? undefined : { scale: [0.95, 1.06, 0.95], opacity: [0.3, 0.65, 0.3] }}
        transition={reducedMotion ? undefined : { duration: 1.2, repeat: Infinity, ease: "easeInOut" }}
      />

      {/* Primary inward-pulling convergence ring */}
      {!reducedMotion && (
        <>
          <motion.circle
            cx="60"
            cy="66"
            r="43"
            fill="none"
            stroke={colors.glow}
            strokeWidth="2.6"
            strokeDasharray="18 10"
            strokeLinecap="round"
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            animate={{ scale: [1.36, 0.62], opacity: [0, 0.85, 0], rotate: [0, 48] }}
            transition={{ duration: 1.15, repeat: Infinity, ease: "easeIn" }}
          />
          {/* Staggered second inward-pulling convergence ring */}
          <motion.circle
            cx="60"
            cy="66"
            r="43"
            fill="none"
            stroke={colors.primary}
            strokeWidth="2.2"
            strokeDasharray="12 14"
            strokeLinecap="round"
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            animate={{ scale: [1.36, 0.62], opacity: [0, 0.78, 0], rotate: [0, -42] }}
            transition={{ duration: 1.15, delay: 0.575, repeat: Infinity, ease: "easeIn" }}
          />
          {/* 4 diagonal energy convergence streaks pulling inward */}
          <motion.g
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            animate={{ scale: [1.26, 0.68], opacity: [0, 0.9, 0] }}
            transition={{ duration: 1.15, repeat: Infinity, ease: "easeIn" }}
          >
            <circle cx="60" cy="66" r="46" fill="transparent" stroke="none" />
            <line x1="25" y1="31" x2="34" y2="40" stroke={colors.glow} strokeWidth="2.2" strokeLinecap="round" />
            <line x1="95" y1="31" x2="86" y2="40" stroke={colors.glow} strokeWidth="2.2" strokeLinecap="round" />
            <line x1="25" y1="101" x2="34" y2="92" stroke={colors.deep} strokeWidth="2.2" strokeLinecap="round" />
            <line x1="95" y1="101" x2="86" y2="92" stroke={colors.deep} strokeWidth="2.2" strokeLinecap="round" />
          </motion.g>
        </>
      )}
    </g>
  );
}

/** Crisp 0.3s golden teleportation lightning flash overlay (Yellow Flash / Instant Transmission). */
function VectorTeleportFlash({ uid }: { uid: string }) {
  return (
    <g pointerEvents="none">
      {/* Expanding golden flash ring */}
      <motion.circle
        cx="60"
        cy="60"
        r="30"
        fill="none"
        stroke="#facc15"
        strokeWidth="3.4"
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        initial={{ scale: 0.45, opacity: 0.96 }}
        animate={{ scale: 1.72, opacity: 0 }}
        transition={{ duration: 0.3, ease: EASE_OUT }}
      />

      {/* Bright radial white-gold flash bloom */}
      <motion.circle
        cx="60"
        cy="60"
        r="28"
        fill={`url(#${uid}-teleport-glow)`}
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        initial={{ scale: 0.5, opacity: 0.94 }}
        animate={{ scale: 1.4, opacity: 0 }}
        transition={{ duration: 0.28, ease: EASE_OUT }}
      />

      {/* Vertical/diagonal golden lightning core streak + central star flare */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        initial={{ scaleY: 0.28, scaleX: 1.25, opacity: 1 }}
        animate={{ scaleY: [0.28, 1.15, 1.04], scaleX: [1.25, 0.92, 0.35], opacity: [1, 1, 0] }}
        transition={{ duration: 0.3, times: [0, 0.38, 1], ease: EASE_OUT }}
      >
        {/* Outer gold lightning glow */}
        <path
          d="M 80 6 L 56 54 L 68 58 L 40 114"
          stroke="#facc15"
          strokeWidth="9.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity="0.72"
          fill="none"
        />
        {/* Crisp white-gold inner core bolt */}
        <path
          d="M 80 6 L 56 54 L 68 58 L 40 114"
          stroke="#ffffff"
          strokeWidth="3.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        {/* Crisp vertical speed flash accents */}
        <line x1="50" y1="22" x2="46" y2="48" stroke="#fef08a" strokeWidth="2.2" strokeLinecap="round" />
        <line x1="74" y1="70" x2="70" y2="96" stroke="#fef08a" strokeWidth="2.2" strokeLinecap="round" />
        {/* Central white-gold 4-point star flare */}
        <path d={fourPointStarPath(60, 58, 16, 18, 0.08)} fill="#fef9c3" />
        <path d={fourPointStarPath(60, 58, 8.5, 9.5, 0.1)} fill="#ffffff" />
      </motion.g>
    </g>
  );
}

/** Smooth vector facial expressions centered inside the visor (`cx=60, cy=56`). */
function VectorFace({
  mood,
  lookUp = false,
  hovered = false,
  dragging = false,
  charging = false,
  reaction = "none",
  ambientState = "calm",
  deskPhase = "typing",
  typingGazeX = 0,
  idleProximityX = null,
  interactive = false,
  reducedMotion,
}: {
  mood: CompanionMood;
  lookUp?: boolean;
  hovered?: boolean;
  dragging?: boolean;
  charging?: boolean;
  reaction?: CompanionPetReaction;
  ambientState?: AmbientIdleState;
  deskPhase?: DeskPhase;
  typingGazeX?: number;
  idleProximityX?: number | null;
  interactive?: boolean;
  reducedMotion: boolean;
}) {
  const theme = SPARK_THEME;
  // 1. Lifted hover-drag OR waking startle: surprised wide eyes with twin catchlights + cute "o" mouth
  const isStartled = interactive && !reducedMotion && (dragging || (mood === "idle" && ambientState === "waking"));
  if (isStartled) {
    return (
      <g>
        <ellipse cx="40.5" cy="61.5" rx="4.4" ry="2.4" fill={PALETTE.blushWarm} fillOpacity="0.45" />
        <ellipse cx="79.5" cy="61.5" rx="4.4" ry="2.4" fill={PALETTE.blushWarm} fillOpacity="0.45" />

        {/* Wide surprised eyes */}
        <ellipse cx="49" cy="53.5" rx="4.5" ry="5.7" fill={INK} />
        <ellipse cx="71" cy="53.5" rx="4.5" ry="5.7" fill={INK} />

        {/* Twin glossy catchlights */}
        <circle cx="47.4" cy="51.2" r="1.95" fill="#ffffff" />
        <circle cx="50.7" cy="55.6" r="1.05" fill="#ffffff" />
        <circle cx="69.4" cy="51.2" r="1.95" fill="#ffffff" />
        <circle cx="72.7" cy="55.6" r="1.05" fill="#ffffff" />

        {/* Cute surprised "o" mouth */}
        <ellipse cx="60" cy="63.8" rx="3.1" ry="3.8" fill={INK} />
        <ellipse cx="60" cy="65.1" rx="1.6" ry="1.3" fill={PALETTE.blushWarm} fillOpacity="0.85" />
      </g>
    );
  }

  // 2. Petted / Excited / Done / Desk Cheer / Idle Hop: curved ^ ^ eyes + rosy blush + open giggle smile
  const isExcited = interactive && reaction === "excited" && !reducedMotion;
  const isJoyful =
    (interactive && (reaction === "petted" || reaction === "excited") && !reducedMotion) ||
    mood === "done" ||
    (mood === "idle" && interactive && !reducedMotion && ambientState === "hop") ||
    (mood === "thinking" && interactive && !reducedMotion && deskPhase === "cheer");

  if (isJoyful) {
    return (
      <g>
        <ellipse
          cx="40"
          cy="61"
          rx={isExcited ? "5.2" : "4.6"}
          ry={isExcited ? "2.8" : "2.5"}
          fill={PALETTE.blushWarm}
          fillOpacity={isExcited ? "0.62" : "0.48"}
        />
        <ellipse
          cx="80"
          cy="61"
          rx={isExcited ? "5.2" : "4.6"}
          ry={isExcited ? "2.8" : "2.5"}
          fill={PALETTE.blushWarm}
          fillOpacity={isExcited ? "0.62" : "0.48"}
        />

        {/* Smooth curved ^ ^ joyful eyes */}
        <path d="M 44 55.2 Q 49 48.4 54 55.2" stroke={INK} strokeWidth="3.2" strokeLinecap="round" fill="none" />
        <path d="M 66 55.2 Q 71 48.4 76 55.2" stroke={INK} strokeWidth="3.2" strokeLinecap="round" fill="none" />

        {/* Open giggle smile with cute warm tongue highlight */}
        <path
          d={isExcited ? "M 52.5 59.6 Q 60 70.4 67.5 59.6 Z" : "M 53.5 60.2 Q 60 69.2 66.5 60.2 Z"}
          fill={INK}
          stroke={INK}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path d="M 56.5 64.5 Q 60 62.5 63.5 64.5 Q 60 66.8 56.5 64.5 Z" fill={PALETTE.blushWarm} />
      </g>
    );
  }

  // 2b. Charging power-up (Spark Star Overdrive): energized radiant cyan-glint eyes + confident grin
  if (interactive && charging && !reducedMotion) {
    return (
      <g>
        <ellipse cx="40" cy="61.2" rx="4.6" ry="2.4" fill="#38bdf8" fillOpacity="0.48" />
        <ellipse cx="80" cy="61.2" rx="4.6" ry="2.4" fill="#38bdf8" fillOpacity="0.48" />

        {/* Radiant energized eyes with glowing cyan inner iris highlights */}
        <rect x="45.1" y="48.4" width="7.8" height="10.8" rx="3.9" fill={INK} />
        <rect x="67.1" y="48.4" width="7.8" height="10.8" rx="3.9" fill={INK} />
        <circle cx="49" cy="54.2" r="2.2" fill="#38bdf8" fillOpacity="0.92" />
        <circle cx="71" cy="54.2" r="2.2" fill="#38bdf8" fillOpacity="0.92" />
        <circle cx="47.4" cy="51.1" r="1.95" fill="#ffffff" />
        <circle cx="69.4" cy="51.1" r="1.95" fill="#ffffff" />

        {/* Confident energized smile */}
        <path d="M 54 61.2 Q 60 66.8 66 61.2" stroke={INK} strokeWidth="2.7" strokeLinecap="round" fill="none" />
      </g>
    );
  }

  // 3. Error: crisp rounded × × eyes + slight worried frown
  if (mood === "error") {
    return (
      <g>
        <path d="M 45.2 50.2 L 52.8 57.8 M 52.8 50.2 L 45.2 57.8" stroke={INK} strokeWidth="3" strokeLinecap="round" />
        <path d="M 67.2 50.2 L 74.8 57.8 M 74.8 50.2 L 67.2 57.8" stroke={INK} strokeWidth="3" strokeLinecap="round" />
        <path d="M 55.2 64.8 Q 60 61.4 64.8 64.8" stroke={INK} strokeWidth="2.5" strokeLinecap="round" fill="none" />
      </g>
    );
  }

  // 4. Thinking: smiling at laptop screen vs focused > < typing eyes
  if (mood === "thinking") {
    if (interactive && !reducedMotion && deskPhase === "smiling") {
      return (
        <g>
          <ellipse cx="40.5" cy="61.5" rx="4.4" ry="2.4" fill={PALETTE.blushWarm} fillOpacity="0.44" />
          <ellipse cx="79.5" cy="61.5" rx="4.4" ry="2.4" fill={PALETTE.blushWarm} fillOpacity="0.44" />

          <rect x="45.3" y="49.5" width="7.4" height="10.2" rx="3.7" fill={INK} />
          <rect x="67.3" y="49.5" width="7.4" height="10.2" rx="3.7" fill={INK} />
          <circle cx="47.7" cy="52.4" r="1.9" fill="#ffffff" />
          <circle cx="69.7" cy="52.4" r="1.9" fill="#ffffff" />
          <circle cx="50.5" cy="56.5" r="0.95" fill="#ffffff" />
          <circle cx="72.5" cy="56.5" r="0.95" fill="#ffffff" />

          <path d="M 54.8 61.5 Q 60 66.4 65.2 61.5" stroke={INK} strokeWidth="2.6" strokeLinecap="round" fill="none" />
        </g>
      );
    }

    return (
      <g>
        <ellipse cx="40.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.44" />
        <ellipse cx="79.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.44" />

        {/* Focused > < chevron eyes */}
        <path
          d="M 44.8 49.6 L 52.6 54.2 L 44.8 58.8"
          stroke={INK}
          strokeWidth="3.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M 75.2 49.6 L 67.4 54.2 L 75.2 58.8"
          stroke={INK}
          strokeWidth="3.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />

        {/* Determined compact mouth */}
        <path d="M 56.5 63.2 Q 60 61.5 63.5 63.2" stroke={INK} strokeWidth="2.4" strokeLinecap="round" fill="none" />
      </g>
    );
  }

  // 5. Approval: attentive eyes glancing slightly toward the amber `!` badge
  if (mood === "approval") {
    return (
      <g>
        <ellipse cx="40.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.42" />
        <ellipse cx="79.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.42" />

        <rect x="47.2" y="48.2" width="7.6" height="10.8" rx="3.8" fill={INK} />
        <rect x="69.2" y="48.2" width="7.6" height="10.8" rx="3.8" fill={INK} />
        <circle cx="52.2" cy="51.1" r="1.95" fill="#ffffff" />
        <circle cx="74.2" cy="51.1" r="1.95" fill="#ffffff" />

        <path d="M 56.2 62.8 Q 60 65 63.8 62.8" stroke={INK} strokeWidth="2.5" strokeLinecap="round" fill="none" />
      </g>
    );
  }

  // 6. Composing: eyes actively follow the typing caret horizontally along the new-chat / follow-up input bar
  if (mood === "composing") {
    const gazeX = reducedMotion ? 0 : clampGaze(typingGazeX) * 4.5;
    const gazeY = lookUp ? -2.8 : 2.8;
    const blushY = lookUp ? 60 : 62.5;

    return (
      <g>
        <ellipse cx="40.5" cy={blushY} rx="4.2" ry="2.2" fill={theme.blushDefault} fillOpacity="0.42" />
        <ellipse cx="79.5" cy={blushY} rx="4.2" ry="2.2" fill={theme.blushDefault} fillOpacity="0.42" />

        <motion.g
          animate={{ x: gazeX, y: gazeY }}
          transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 360, damping: 26, mass: 0.45 }}
        >
          <rect x="45.3" y="48.8" width="7.4" height="10.4" rx="3.7" fill={INK} />
          <rect x="67.3" y="48.8" width="7.4" height="10.4" rx="3.7" fill={INK} />
          <circle cx="47.6" cy={lookUp ? 51 : 51.8} r="1.9" fill="#ffffff" />
          <circle cx="69.6" cy={lookUp ? 51 : 51.8} r="1.9" fill="#ffffff" />
        </motion.g>

        <MascotMouthAndAccents />
      </g>
    );
  }

  // 7. Ambient idle stretch & yawn: cozy squinted eyes + rounded yawn mouth
  if (interactive && !reducedMotion && ambientState === "stretch") {
    return (
      <g>
        <ellipse cx="40.5" cy="61.2" rx="4.5" ry="2.4" fill={PALETTE.blushWarm} fillOpacity="0.44" />
        <ellipse cx="79.5" cy="61.2" rx="4.5" ry="2.4" fill={PALETTE.blushWarm} fillOpacity="0.44" />

        {/* Cozy scrunched eyes */}
        <path d="M 44.5 52.8 Q 49 49.4 53.5 52.8" stroke={INK} strokeWidth="3" strokeLinecap="round" fill="none" />
        <path d="M 66.5 52.8 Q 71 49.4 75.5 52.8" stroke={INK} strokeWidth="3" strokeLinecap="round" fill="none" />

        {/* Cute rounded yawn mouth */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          animate={{ scaleY: [0.5, 1.15, 1.05, 0.5], scaleX: [0.85, 1.05, 1, 0.85] }}
          transition={{ duration: 1.9, times: [0, 0.35, 0.72, 1], ease: "easeInOut" }}
        >
          <ellipse cx="60" cy="63.6" rx="3.4" ry="4.4" fill={INK} />
          <ellipse cx="60" cy="65.2" rx="1.8" ry="1.6" fill={PALETTE.blushWarm} fillOpacity="0.88" />
        </motion.g>
      </g>
    );
  }

  // 8. Ambient idle sleepy / napping: half-lidded peaceful eyes
  if (interactive && !reducedMotion && ambientState === "sleepy") {
    return (
      <g>
        <ellipse cx="40.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.38" />
        <ellipse cx="79.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.38" />

        {/* Soft sleepy upper eyelids */}
        <path d="M 44 53.5 Q 49 48.5 54 53.5 Z" fill={theme.visorLid} />
        <path d="M 66 53.5 Q 71 48.5 76 53.5 Z" fill={theme.visorLid} />

        {/* Relaxed half-closed eyes */}
        <path d="M 44.2 54.4 Q 49 57.6 53.8 54.4" stroke={INK} strokeWidth="2.9" strokeLinecap="round" fill="none" />
        <path d="M 66.2 54.4 Q 71 57.6 75.8 54.4" stroke={INK} strokeWidth="2.9" strokeLinecap="round" fill="none" />

        {/* Peaceful tiny breathing mouth */}
        <motion.ellipse
          cx="60"
          cy="63.4"
          rx="1.8"
          ry="1.2"
          fill={INK}
          animate={{ scaleY: [0.8, 1.35, 0.8] }}
          transition={{ duration: 3.4, repeat: Infinity, ease: "easeInOut" }}
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        />
      </g>
    );
  }

  // 9. Idle (default + lookAround / wave / groove / curious / peek): centered natural gaze + autonomous look-around sweep + optional nearby proximity glance
  const isLookingAround = interactive && !reducedMotion && ambientState === "lookAround" && !hovered;
  const proximityEyeX =
    interactive && !reducedMotion && !isLookingAround && idleProximityX !== null ? clampGaze(idleProximityX) * 2.4 : 0;
  const brightened =
    interactive &&
    !reducedMotion &&
    (hovered ||
      reaction === "peek" ||
      ambientState === "curious" ||
      ambientState === "wave" ||
      ambientState === "groove");
  const blushFill = brightened ? PALETTE.blushWarm : theme.blushDefault;

  return (
    <g>
      <ellipse cx="40.5" cy="61.5" rx="4.2" ry="2.3" fill={blushFill} fillOpacity={brightened ? "0.48" : "0.4"} />
      <ellipse cx="79.5" cy="61.5" rx="4.2" ry="2.3" fill={blushFill} fillOpacity={brightened ? "0.48" : "0.4"} />

      {/* Centered resting eyes, autonomous look-around sweep, or subtle idle proximity glance */}
      <motion.g
        animate={
          reducedMotion
            ? { x: 0, y: 0 }
            : isLookingAround
              ? { x: [0, -3.8, -3.8, 3.8, 3.8, 0], y: [0, -0.7, -0.7, -1, -1, 0] }
              : { x: proximityEyeX, y: 0 }
        }
        transition={
          reducedMotion
            ? { duration: 0 }
            : isLookingAround
              ? { duration: 2.15, times: [0, 0.18, 0.42, 0.62, 0.85, 1], ease: "easeInOut" }
              : { type: "spring", stiffness: 320, damping: 26 }
        }
      >
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          animate={reducedMotion ? undefined : { scaleY: [1, 1, 0.1, 1, 1, 0.1, 1, 0.1, 1, 1] }}
          transition={
            reducedMotion
              ? undefined
              : {
                  duration: 5.4,
                  times: [0, 0.42, 0.45, 0.48, 0.82, 0.85, 0.88, 0.91, 0.94, 1],
                  repeat: Infinity,
                  ease: "easeInOut",
                }
          }
        >
          <rect x="45.3" y="48.7" width="7.4" height="10.6" rx="3.7" fill={INK} />
          <rect x="67.3" y="48.7" width="7.4" height="10.6" rx="3.7" fill={INK} />

          {/* Primary glossy white catchlights */}
          <circle cx="47.7" cy="51.6" r={brightened ? 2.1 : 1.85} fill="#ffffff" />
          <circle cx="69.7" cy="51.6" r={brightened ? 2.1 : 1.85} fill="#ffffff" />

          {/* Brightened secondary catchlights on hover / curious / wave / groove / peek */}
          {brightened && (
            <>
              <circle cx="50.5" cy="56" r="1.05" fill="#ffffff" />
              <circle cx="72.5" cy="56" r="1.05" fill="#ffffff" />
            </>
          )}
        </motion.g>
      </motion.g>

      <MascotMouthAndAccents happy={brightened} />
    </g>
  );
}

/** Sleek navy-cobalt side ear-pods for Spark's helmet. */
function MascotHeadEars({ uid }: { uid: string }) {
  const theme = SPARK_THEME;

  return (
    <g>
      <rect x="19" y="45" width="11" height="19" rx="5.5" fill={`url(#${uid}-ear)`} stroke={INK} strokeWidth="3" />
      <line
        x1="23.2"
        y1="49"
        x2="23.2"
        y2="56"
        stroke={theme.earHighlight}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />

      <rect x="90" y="45" width="11" height="19" rx="5.5" fill={`url(#${uid}-ear)`} stroke={INK} strokeWidth="3" />
      <line
        x1="96.8"
        y1="49"
        x2="96.8"
        y2="56"
        stroke={theme.earHighlight}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />
    </g>
  );
}

/** SmartTools chest star emblem rendered over Spark's torso. */
function MascotTorsoDetails() {
  return (
    <g>
      <circle cx="60" cy="89.5" r="7.4" fill={SPARK_THEME.earDark} fillOpacity="0.46" />
      <path d={fourPointStarPath(60, 89.5, 5.4, 5.4, 0.12)} fill="#ffffff" />
    </g>
  );
}

/** Smooth rounded helmet + mascot ears + luminous visor + hovering crest (`x=26..94, y=30..78`). */
function VectorHeadAndCrest({
  uid,
  mood,
  lookUp = false,
  hovered = false,
  dragging = false,
  charging = false,
  overdrive = false,
  reaction = "none",
  typingActive = false,
  typingGazeX = 0,
  idleProximityX = null,
  ambientState = "calm",
  deskPhase = "typing",
  interactive = false,
  reducedMotion,
}: {
  uid: string;
  mood: CompanionMood;
  lookUp?: boolean;
  hovered?: boolean;
  dragging?: boolean;
  charging?: boolean;
  overdrive?: boolean;
  reaction?: CompanionPetReaction;
  typingActive?: boolean;
  typingGazeX?: number;
  idleProximityX?: number | null;
  ambientState?: AmbientIdleState;
  deskPhase?: DeskPhase;
  interactive?: boolean;
  reducedMotion: boolean;
}) {
  const theme = SPARK_THEME;
  const showVisorRadar =
    interactive &&
    !dragging &&
    (mood === "approval" || ambientState === "lookAround" || reaction === "petted" || reaction === "excited");

  return (
    <g>
      <VectorSparkCrest
        uid={uid}
        cx={60}
        cy={15.5}
        rx={10.5}
        ry={11.5}
        mood={mood}
        hovered={hovered}
        dragging={dragging}
        charging={charging}
        overdrive={overdrive}
        reaction={reaction}
        typingActive={typingActive}
        ambientState={ambientState}
        deskPhase={deskPhase}
        reducedMotion={reducedMotion}
      />

      <MascotHeadEars uid={uid} />

      {/* Solid themed rounded helmet / head */}
      <rect
        x="26"
        y="30"
        width="68"
        height="48"
        rx="23"
        fill={`url(#${uid}-body)`}
        stroke={INK}
        strokeWidth="3"
        strokeLinejoin="round"
      />

      {/* Subtle top specular gloss highlight */}
      <path
        d="M 38 36.2 Q 52 32.8 66.5 34.8"
        stroke="#ffffff"
        strokeWidth="3.2"
        strokeOpacity="0.45"
        strokeLinecap="round"
        fill="none"
      />
      <circle cx="73.5" cy="36" r="1.7" fill="#ffffff" fillOpacity="0.45" />

      {/* Subtle lower helmet depth rim */}
      <path
        d="M 38 74.2 Q 60 77.2 82 74.2"
        stroke={theme.earDark}
        strokeWidth="2.2"
        strokeOpacity="0.42"
        strokeLinecap="round"
        fill="none"
      />

      {/* Luminous visor face screen */}
      <rect
        x="33.5"
        y="39.5"
        width="53"
        height="33"
        rx="15"
        fill={`url(#${uid}-visor)`}
        stroke={theme.earDark}
        strokeWidth="2.4"
      />

      {/* Soft upper visor glass reflection */}
      <path
        d="M 44 43.2 Q 56 41.6 68 43"
        stroke="#ffffff"
        strokeWidth="2"
        strokeOpacity="0.92"
        strokeLinecap="round"
        fill="none"
      />

      {/* Expressive face inside visor */}
      <VectorFace
        mood={mood}
        lookUp={lookUp}
        hovered={hovered}
        dragging={dragging}
        charging={charging}
        reaction={reaction}
        ambientState={ambientState}
        deskPhase={deskPhase}
        typingGazeX={typingGazeX}
        idleProximityX={idleProximityX}
        interactive={interactive}
        reducedMotion={reducedMotion}
      />

      {/* Holographic cyan radar sweep + HUD readout dots across Spark's white visor */}
      {showVisorRadar && <SparkVisorRadarScan uid={uid} reducedMotion={reducedMotion} />}
    </g>
  );
}

/** Cute rounded cobalt arm variants attached cleanly at shoulders. */
function LeftRestingArm({ uid }: { uid: string }) {
  return (
    <g transform="rotate(20 35 83)">
      <rect x="26.5" y="79.5" width="12" height="17.5" rx="6" fill={`url(#${uid}-body)`} stroke={INK} strokeWidth="3" />
      <line
        x1="30.5"
        y1="83.5"
        x2="30.5"
        y2="89.5"
        stroke="#ffffff"
        strokeWidth="1.8"
        strokeOpacity="0.42"
        strokeLinecap="round"
      />
    </g>
  );
}

function RightRestingArm({ uid }: { uid: string }) {
  return (
    <g transform="rotate(-20 85 83)">
      <rect x="81.5" y="79.5" width="12" height="17.5" rx="6" fill={`url(#${uid}-body)`} stroke={INK} strokeWidth="3" />
      <line
        x1="89.5"
        y1="83.5"
        x2="89.5"
        y2="89.5"
        stroke="#ffffff"
        strokeWidth="1.8"
        strokeOpacity="0.42"
        strokeLinecap="round"
      />
    </g>
  );
}

function LeftRaisedArm({ uid }: { uid: string }) {
  return (
    <g transform="rotate(128 36 82)">
      <rect x="29.5" y="79" width="12" height="18.5" rx="6" fill={`url(#${uid}-body)`} stroke={INK} strokeWidth="3" />
      <line
        x1="33.5"
        y1="83.5"
        x2="33.5"
        y2="90"
        stroke="#ffffff"
        strokeWidth="1.8"
        strokeOpacity="0.42"
        strokeLinecap="round"
      />
    </g>
  );
}

function RightRaisedArm({ uid }: { uid: string }) {
  return (
    <g transform="rotate(-128 84 82)">
      <rect x="78.5" y="79" width="12" height="18.5" rx="6" fill={`url(#${uid}-body)`} stroke={INK} strokeWidth="3" />
      <line
        x1="86.5"
        y1="83.5"
        x2="86.5"
        y2="90"
        stroke="#ffffff"
        strokeWidth="1.8"
        strokeOpacity="0.42"
        strokeLinecap="round"
      />
    </g>
  );
}

/** Smooth directional running sprite shown while dragging left or right. */
function RunningPetBody({
  uid,
  mood,
  direction,
  reducedMotion,
}: {
  uid: string;
  mood: CompanionMood;
  direction: "left" | "right";
  reducedMotion: boolean;
}) {
  const theme = SPARK_THEME;
  const mirrorTransform = direction === "left" ? "translate(120, 0) scale(-1, 1)" : undefined;

  return (
    <g transform={mirrorTransform}>
      {/* Soft curved motion speed lines trailing behind */}
      <motion.g
        animate={reducedMotion ? undefined : { opacity: [0.35, 0.85, 0.35], x: [0, -4, 0] }}
        transition={reducedMotion ? undefined : { duration: 0.62, repeat: Infinity, ease: "easeInOut" }}
      >
        <line x1="6" y1="49" x2="21" y2="49" stroke={theme.bodyTop} strokeWidth="2.8" strokeLinecap="round" />
        <line x1="10" y1="62" x2="23" y2="62" stroke={theme.crestGlow} strokeWidth="2.4" strokeLinecap="round" />
        <line x1="7" y1="76" x2="19" y2="76" stroke={theme.bodyMid} strokeWidth="2.6" strokeLinecap="round" />
      </motion.g>

      {/* Smooth buoyant forward-leaning running stride (zero jitter) */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 65%" }}
        animate={reducedMotion ? undefined : { y: [0, -3.2, 0], rotate: [6, 8.5, 6] }}
        transition={reducedMotion ? undefined : { duration: 0.56, repeat: Infinity, ease: "easeInOut" }}
      >
        {/* Back pumping arm */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 20%" }}
          animate={reducedMotion ? undefined : { rotate: [-26, 26, -26] }}
          transition={reducedMotion ? undefined : { duration: 0.56, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="40"
            y="78"
            width="11"
            height="17"
            rx="5.5"
            fill={`url(#${uid}-body-back)`}
            stroke={INK}
            strokeWidth="3"
          />
        </motion.g>

        {/* Back striding boot */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 15%" }}
          animate={reducedMotion ? undefined : { rotate: [26, -24, 26] }}
          transition={reducedMotion ? undefined : { duration: 0.56, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="46"
            y="95"
            width="14.5"
            height="15.5"
            rx="7"
            fill={`url(#${uid}-body-back)`}
            stroke={INK}
            strokeWidth="3"
          />
        </motion.g>

        {/* Front striding boot */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 15%" }}
          animate={reducedMotion ? undefined : { rotate: [-24, 28, -24] }}
          transition={reducedMotion ? undefined : { duration: 0.56, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="61"
            y="95"
            width="15"
            height="15.5"
            rx="7.2"
            fill={`url(#${uid}-boot)`}
            stroke={INK}
            strokeWidth="3"
          />
          <path
            d="M 65 107.2 H 72.5"
            stroke={theme.earHighlight}
            strokeWidth="2"
            strokeOpacity="0.45"
            strokeLinecap="round"
          />
        </motion.g>

        {/* Cobalt torso angled slightly forward */}
        <path
          d="M 43 75 H 79 C 83.5 75 84.5 88 80 96.5 C 77.5 100.5 44.5 100.5 42 96.5 C 37.5 88 38.5 75 43 75 Z"
          fill={`url(#${uid}-body)`}
          stroke={INK}
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <circle cx="64" cy="88.5" r="6.8" fill={theme.earDark} fillOpacity="0.45" />
        <path d={fourPointStarPath(64, 88.5, 4.9, 4.9, 0.12)} fill="#ffffff" />

        {/* 3/4 side-angled helmet & hovering crest */}
        <g>
          <VectorSparkCrest
            uid={uid}
            cx={58}
            cy={15}
            rx={10}
            ry={11}
            mood={mood}
            dragging
            reducedMotion={reducedMotion}
          />

          {/* Prominent trailing ear-pod on left */}
          <rect x="21" y="45" width="12" height="19.5" rx="6" fill={`url(#${uid}-ear)`} stroke={INK} strokeWidth="3" />
          <line
            x1="25.5"
            y1="49"
            x2="25.5"
            y2="56.5"
            stroke={theme.earHighlight}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeOpacity="0.7"
          />

          {/* Themed helmet */}
          <rect
            x="28"
            y="30"
            width="67"
            height="47.5"
            rx="23"
            fill={`url(#${uid}-body)`}
            stroke={INK}
            strokeWidth="3"
          />
          <path
            d="M 40 36 Q 53 32.8 67 34.8"
            stroke="#ffffff"
            strokeWidth="3"
            strokeOpacity="0.45"
            strokeLinecap="round"
            fill="none"
          />

          {/* Forward-shifted luminous visor for 3/4 running perspective */}
          <rect
            x="40"
            y="39.5"
            width="51"
            height="32.5"
            rx="15"
            fill={`url(#${uid}-visor)`}
            stroke={theme.earDark}
            strokeWidth="2.4"
          />
          <path
            d="M 49 43.2 Q 61 41.7 73 43"
            stroke="#ffffff"
            strokeWidth="2"
            strokeOpacity="0.9"
            strokeLinecap="round"
            fill="none"
          />

          {/* Eager angled running eyes & joyful determined smile */}
          <ellipse cx="47.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushWarm} fillOpacity="0.45" />
          <rect x="53.5" y="48.5" width="7.4" height="10.4" rx="3.7" transform="rotate(6 57 54)" fill={INK} />
          <rect x="74.5" y="48.5" width="7.4" height="10.4" rx="3.7" transform="rotate(6 78 54)" fill={INK} />
          <circle cx="58.5" cy="51.3" r="1.9" fill="#ffffff" />
          <circle cx="79.5" cy="51.3" r="1.9" fill="#ffffff" />

          <path d="M 62.5 61.5 Q 68.5 66.2 74 61.2" stroke={INK} strokeWidth="2.5" strokeLinecap="round" fill="none" />
        </g>

        {/* Front pumping arm */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 20%" }}
          animate={reducedMotion ? undefined : { rotate: [28, -26, 28] }}
          transition={reducedMotion ? undefined : { duration: 0.56, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="72"
            y="78"
            width="11.5"
            height="17.5"
            rx="5.75"
            fill={`url(#${uid}-body)`}
            stroke={INK}
            strokeWidth="3"
          />
          <line
            x1="79.5"
            y1="82.5"
            x2="79.5"
            y2="88.5"
            stroke="#ffffff"
            strokeWidth="1.8"
            strokeOpacity="0.45"
            strokeLinecap="round"
          />
        </motion.g>
      </motion.g>
    </g>
  );
}

/** Shared standing status overlays (sweat drop, alert badges, sleep bubbles, and sparkles). */
function StandingStatusOverlays({
  uid,
  mascot,
  mood,
  unread,
  isPetted,
  isExcited,
  showCelebrationSparkles,
  ambientState,
  reducedMotion,
}: {
  uid: string;
  mascot: CompanionMascot;
  mood: CompanionMood;
  unread: boolean;
  isPetted: boolean;
  isExcited: boolean;
  showCelebrationSparkles: boolean;
  ambientState: AmbientIdleState;
  reducedMotion: boolean;
}) {
  return (
    <>
      {mood === "error" && (
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          animate={reducedMotion ? undefined : { y: [0, 2.5, 0], opacity: [0.8, 1, 0.8] }}
          transition={reducedMotion ? undefined : { duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
        >
          <path
            d="M 24 33 C 24 33 28.2 38.2 28.2 41 A 4.2 4.2 0 1 1 19.8 41 C 19.8 38.2 24 33 24 33 Z"
            fill={`url(#${uid}-sweat)`}
            stroke={INK}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <ellipse cx="22.6" cy="40.3" rx="1.1" ry="1.8" fill="#ffffff" fillOpacity="0.88" />
        </motion.g>
      )}
      {mood === "approval" && <VectorAlertBadge tone="amber" cx={101} cy={27} reducedMotion={reducedMotion} />}
      {mood === "error" && <VectorAlertBadge tone="red" cx={101} cy={27} reducedMotion={reducedMotion} />}
      {mood === "idle" && ambientState === "sleepy" && (
        <VectorSleepBubbles mascot={mascot} reducedMotion={reducedMotion} />
      )}
      {showCelebrationSparkles && isExcited && <VectorSparkles tone="excited" reducedMotion={reducedMotion} />}
      {showCelebrationSparkles && isPetted && !isExcited && (
        <VectorSparkles tone="petted" reducedMotion={reducedMotion} />
      )}
      {showCelebrationSparkles && !isPetted && mood === "done" && (
        <VectorSparkles tone="done" reducedMotion={reducedMotion} />
      )}
      {!isPetted && mood === "idle" && unread && ambientState !== "sleepy" && (
        <VectorSparkles tone="unread" reducedMotion={reducedMotion} />
      )}
    </>
  );
}

/** Standing SmartTools Vector Mascot (`viewBox="0 0 120 120"`). */
function StandingPetSvg({
  uid,
  mascot,
  mood,
  unread,
  lookUp,
  hovered,
  dragging,
  dragTilt,
  dragDirection,
  roamingDirection,
  teleportFlash,
  charging,
  justDropped,
  reaction,
  napping,
  forcedIdleState,
  typingActive,
  typingGazeX,
  proximityGazeX,
  allowLively,
  reducedMotion,
}: {
  uid: string;
  mascot: CompanionMascot;
  mood: CompanionMood;
  unread: boolean;
  lookUp: boolean;
  hovered: boolean;
  dragging: boolean;
  dragTilt: number;
  dragDirection: CompanionDragDirection;
  roamingDirection: CompanionDragDirection;
  teleportFlash: boolean;
  charging: boolean;
  justDropped: boolean;
  reaction: CompanionPetReaction;
  napping: boolean;
  forcedIdleState: AmbientIdleState | null;
  typingActive: boolean;
  typingGazeX: number;
  proximityGazeX: number | null;
  allowLively: boolean;
  reducedMotion: boolean;
}) {
  const theme = SPARK_THEME;
  const isDragging = dragging && allowLively;
  const activeTravelDirection: CompanionDragDirection = isDragging
    ? dragDirection
    : allowLively
      ? roamingDirection
      : null;
  const isMovingHorizontally = activeTravelDirection === "left" || activeTravelDirection === "right";
  const isCharging = charging && !isDragging && !isMovingHorizontally;
  const activeReaction: CompanionPetReaction = !isDragging && allowLively ? reaction : "none";
  const animeReaction: CompanionPetReaction = isCharging && activeReaction !== "excited" ? "petted" : activeReaction;
  const isPetted = activeReaction === "petted" || activeReaction === "excited";
  const isExcited = activeReaction === "excited";
  const isPeek = activeReaction === "peek";
  const isSparkOverdrive =
    mascot === "spark" && !isDragging && !isMovingHorizontally && (isExcited || mood === "done" || isCharging);
  const isJustDropped = !isDragging && justDropped && allowLively;
  const isHoverGreeting =
    !isDragging && !isMovingHorizontally && !isPetted && !isCharging && allowLively && mood === "idle" && hovered;
  const canRunAmbient =
    !isDragging &&
    !isMovingHorizontally &&
    !isPetted &&
    !isPeek &&
    !isCharging &&
    allowLively &&
    mood === "idle" &&
    !hovered &&
    !napping &&
    !forcedIdleState;

  const [ambientState, setAmbientState] = useState<AmbientIdleState>("calm");
  const [waking, setWaking] = useState(false);
  const wasNappingRef = useRef(false);

  // Brief startled wake-up hop when transitioning out of napping into active idle/hover/petted.
  useEffect(() => {
    const prevNapping = wasNappingRef.current;
    wasNappingRef.current = napping;

    if (!prevNapping || napping || !allowLively || mood !== "idle" || isDragging || isPetted) {
      return;
    }

    setWaking(true);
    const timerId = window.setTimeout(() => setWaking(false), WAKING_DURATION_MS);
    return () => {
      window.clearTimeout(timerId);
      setWaking(false);
    };
  }, [napping, allowLively, mood, isDragging, isPetted]);

  // Lively autonomous idle cycle (look around, hop, wave, groove, curious, stretch).
  useEffect(() => {
    if (!canRunAmbient) return;

    let timerId: number | null = null;
    let stepIndex = 0;

    const scheduleStep = (delayMs: number) => {
      timerId = window.setTimeout(() => {
        const antic = getIdleAnticStep(stepIndex);
        stepIndex += 1;
        setAmbientState(antic.state);

        timerId = window.setTimeout(() => {
          setAmbientState("calm");
          scheduleStep(antic.nextCalmMs);
        }, antic.holdMs);
      }, delayMs);
    };

    scheduleStep(INITIAL_IDLE_ANTIC_DELAY_MS);

    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      setAmbientState("calm");
    };
  }, [canRunAmbient]);

  const effectiveAmbientState: AmbientIdleState =
    !allowLively || mood !== "idle" || isDragging || isMovingHorizontally || isPetted || isPeek || isCharging
      ? "calm"
      : forcedIdleState
        ? forcedIdleState
        : waking
          ? "waking"
          : napping && !hovered
            ? "sleepy"
            : canRunAmbient
              ? ambientState
              : "calm";

  const idleProximityX: number | null =
    mood === "idle" &&
    !typingActive &&
    !isDragging &&
    !isMovingHorizontally &&
    !isPetted &&
    !isCharging &&
    effectiveAmbientState === "calm" &&
    proximityGazeX !== null &&
    Number.isFinite(proximityGazeX)
      ? clampGaze(proximityGazeX)
      : null;

  const clampedTilt = clampDragTilt(dragTilt);
  const isAnimePowerMascot = mascot !== "spark";

  const outerAnimate = reducedMotion
    ? { rotate: 0, scaleX: 1, scaleY: 1, y: 0 }
    : isDragging
      ? { rotate: clampedTilt, scaleX: 1.04, scaleY: 1.04, y: -4 }
      : isJustDropped
        ? {
            rotate: 0,
            scaleX: [1.06, 0.98, 1],
            scaleY: [0.94, 1.03, 1],
            y: 0,
          }
        : { rotate: 0, scaleX: 1, scaleY: 1, y: 0 };

  const outerTransition = reducedMotion
    ? { duration: 0 }
    : isDragging
      ? { type: "spring" as const, stiffness: 360, damping: 28, mass: 0.65 }
      : isJustDropped
        ? { duration: 0.34, times: [0, 0.52, 1], ease: EASE_OUT }
        : { type: "spring" as const, stiffness: 300, damping: 28 };

  const bodyAnimate = reducedMotion
    ? { y: 0, rotate: mood === "error" ? -4 : 0, scaleX: 1, scaleY: 1 }
    : isDragging
      ? { y: [0, -2.2, 0], rotate: 0, scaleX: 1, scaleY: 1 }
      : isExcited
        ? mascot === "pain"
          ? { y: [-7, -11, -7], rotate: 0, scaleX: 1, scaleY: 1 }
          : isAnimePowerMascot
            ? { y: [-1.5, -3.5, -1.5], rotate: 0, scaleX: 1, scaleY: 1 }
            : { y: [-2, -6.5, -2], rotate: 0, scaleX: 1, scaleY: 1 }
        : isPetted
          ? mascot === "pain"
            ? { y: [-5, -8.5, -5], rotate: 0, scaleX: 1, scaleY: 1 }
            : isAnimePowerMascot
              ? { y: [-2, -4.5, -2], rotate: 0, scaleX: 1, scaleY: 1 }
              : { y: [0, -6, 0], rotate: [0, -1.8, 1.8, 0], scaleX: 1, scaleY: 1 }
          : isCharging
            ? mascot === "pain"
              ? { y: [-6, -9.5, -6], rotate: 0, scaleX: 1, scaleY: 1 }
              : isAnimePowerMascot
                ? { y: [-2, -4.5, -2], rotate: 0, scaleX: 1, scaleY: 1 }
                : { y: [-2, -5.5, -2], rotate: 0, scaleX: 1, scaleY: 1 }
            : isPeek
              ? { y: [0, -4, 0], rotate: [0, -3, 0], scaleX: 1, scaleY: 1 }
              : mood === "idle"
                ? isHoverGreeting
                  ? { y: mascot === "pain" ? -5 : -3.5, rotate: 0, scaleX: 1, scaleY: 1 }
                  : effectiveAmbientState === "waking"
                    ? { y: [2, -6, 0], rotate: [2, -1.5, 0], scaleX: 1, scaleY: 1 }
                    : effectiveAmbientState === "hop"
                      ? { y: [0, -9.5, 0], rotate: 0, scaleX: 1, scaleY: 1 }
                      : effectiveAmbientState === "stretch"
                        ? { y: [0, -4.5, -4.5, 0], rotate: 0, scaleX: 1, scaleY: 1 }
                        : effectiveAmbientState === "groove"
                          ? { y: [0, -2.5, 0, -2.5, 0], rotate: [0, -3, 0, 3, 0], scaleX: 1, scaleY: 1 }
                          : effectiveAmbientState === "wave"
                            ? { y: [0, -3, 0], rotate: [0, -2, 0], scaleX: 1, scaleY: 1 }
                            : effectiveAmbientState === "lookAround"
                              ? { y: [0, -1.5, -1.5, 0], rotate: [0, -1.5, 1.5, 0], scaleX: 1, scaleY: 1 }
                              : effectiveAmbientState === "curious"
                                ? { y: [0, -3.5, 0], rotate: [0, -2.5, 0], scaleX: 1, scaleY: 1 }
                                : effectiveAmbientState === "sleepy"
                                  ? { y: [1, 2.5, 1], rotate: [0, 1, 0], scaleX: 1, scaleY: 1 }
                                  : allowLively
                                    ? { y: [0, -2.6, 0], rotate: 0, scaleX: 1, scaleY: 1 }
                                    : { y: [0, -1.6, 0], rotate: 0, scaleX: 1, scaleY: 1 }
                : mood === "composing"
                  ? { y: lookUp ? -1 : 1, rotate: 0, scaleX: 1, scaleY: 1 }
                  : mood === "approval"
                    ? { y: [0, -3.8, 0], rotate: 0, scaleX: 1, scaleY: 1 }
                    : mood === "done"
                      ? isAnimePowerMascot
                        ? { y: [-3, -6, -3], rotate: 0, scaleX: 1, scaleY: 1 }
                        : { y: [0, -5.5, 0], rotate: 0, scaleX: 1, scaleY: 1 }
                      : { y: 0, rotate: -4, scaleX: 1, scaleY: 1 };

  const bodyTransition = reducedMotion
    ? { duration: 0 }
    : isDragging
      ? { duration: 0.95, repeat: Infinity, ease: "easeInOut" as const }
      : isExcited
        ? mascot === "pain"
          ? { duration: 2.4, repeat: Infinity, ease: "easeInOut" as const }
          : isAnimePowerMascot
            ? { duration: 1.6, repeat: Infinity, ease: "easeInOut" as const }
            : { duration: 1.35, repeat: Infinity, ease: "easeInOut" as const }
        : isPetted
          ? mascot === "pain"
            ? { duration: 2.2, repeat: Infinity, ease: "easeInOut" as const }
            : isAnimePowerMascot
              ? { duration: 1.8, repeat: Infinity, ease: "easeInOut" as const }
              : { duration: 1.15, repeat: Infinity, repeatDelay: 0.25, ease: "easeInOut" as const }
          : isCharging
            ? mascot === "pain"
              ? { duration: 1.8, repeat: Infinity, ease: "easeInOut" as const }
              : isAnimePowerMascot
                ? { duration: 1.5, repeat: Infinity, ease: "easeInOut" as const }
                : { duration: 1.4, repeat: Infinity, ease: "easeInOut" as const }
            : isPeek
              ? { duration: 0.72, ease: EASE_OUT }
              : mood === "idle"
                ? isHoverGreeting
                  ? { type: "spring" as const, stiffness: 240, damping: 24 }
                  : effectiveAmbientState === "waking"
                    ? { duration: 0.56, ease: EASE_OUT }
                    : effectiveAmbientState === "hop"
                      ? { duration: 0.95, ease: EASE_OUT }
                      : effectiveAmbientState === "stretch"
                        ? { duration: 2.0, times: [0, 0.32, 0.72, 1], ease: "easeInOut" as const }
                        : effectiveAmbientState === "groove"
                          ? { duration: 2.1, ease: "easeInOut" as const }
                          : effectiveAmbientState === "wave"
                            ? { duration: 1.55, ease: "easeInOut" as const }
                            : effectiveAmbientState === "lookAround"
                              ? { duration: 2.15, ease: "easeInOut" as const }
                              : effectiveAmbientState === "curious"
                                ? { duration: 1.25, ease: EASE_OUT }
                                : effectiveAmbientState === "sleepy"
                                  ? { duration: 3.8, repeat: Infinity, ease: "easeInOut" as const }
                                  : allowLively
                                    ? { duration: 3.2, repeat: Infinity, ease: "easeInOut" as const }
                                    : { duration: 3.8, repeat: Infinity, ease: "easeInOut" as const }
                : mood === "composing"
                  ? { type: "spring" as const, stiffness: 260, damping: 26 }
                  : mood === "approval"
                    ? { duration: 1.4, repeat: Infinity, repeatDelay: 1.5, ease: "easeInOut" as const }
                    : mood === "done"
                      ? isAnimePowerMascot
                        ? { duration: 2.1, repeat: Infinity, ease: "easeInOut" as const }
                        : { duration: 1.35, repeat: Infinity, repeatDelay: 1.1, ease: "easeInOut" as const }
                      : { duration: 0.32, ease: EASE_OUT };

  const clampedTypingX = clampGaze(typingGazeX);
  const composingHeadRotate = (lookUp ? -1 : 1) * clampedTypingX * 7.5;
  const composingHeadX = clampedTypingX * 2.6;

  const headAnimate =
    !isDragging && !isPetted && mood === "composing"
      ? reducedMotion
        ? { y: lookUp ? -1.4 : 1.8, rotate: 0, x: 0 }
        : {
            y: lookUp ? -2 : 2.2,
            rotate: composingHeadRotate,
            x: composingHeadX,
          }
      : !isDragging && !isPetted && !isCharging && mood === "idle"
        ? allowLively && isPeek
          ? { y: [0, -2, 0], rotate: [0, -7, 0], x: 0 }
          : allowLively && effectiveAmbientState === "lookAround"
            ? { y: [0, -1, -1, -1, -1, 0], rotate: [0, -7, -6.5, 7, 6.5, 0], x: [0, -1.6, -1.6, 1.6, 1.6, 0] }
            : allowLively && effectiveAmbientState === "curious"
              ? { y: [0, -2.2, -2, 0], rotate: [0, -8.5, -7, 0], x: 0 }
              : allowLively && effectiveAmbientState === "wave"
                ? { y: [0, -1.5, -1, 0], rotate: [0, -5.5, -4, 0], x: 0 }
                : allowLively && effectiveAmbientState === "stretch"
                  ? { y: [0, -2.6, -2.6, 0], rotate: [0, -4, 4, 0], x: 0 }
                  : allowLively && effectiveAmbientState === "groove"
                    ? { y: [0, -1.5, 0.6, -1.5, 0], rotate: [0, -4, 0, 4, 0], x: 0 }
                    : allowLively && effectiveAmbientState === "sleepy"
                      ? { y: [2, 4.8, 2], rotate: [4, 8, 4], x: 0 }
                      : !reducedMotion && idleProximityX !== null
                        ? { y: 0, rotate: idleProximityX * 4, x: idleProximityX * 1.1 }
                        : { y: 0, rotate: 0, x: 0 }
        : { y: 0, rotate: 0, x: 0 };

  const headTransition =
    !isDragging && !isPetted && mood === "composing" && !reducedMotion
      ? { type: "spring" as const, stiffness: 300, damping: 24, mass: 0.55 }
      : !isDragging && !isPetted && !isCharging && mood === "idle" && idleProximityX !== null && !reducedMotion
        ? { type: "spring" as const, stiffness: 280, damping: 26 }
        : !isDragging && !isPetted && allowLively && mood === "idle" && effectiveAmbientState === "lookAround"
          ? { duration: 2.15, times: [0, 0.18, 0.42, 0.62, 0.85, 1], ease: "easeInOut" as const }
          : !isDragging && !isPetted && allowLively && mood === "idle" && effectiveAmbientState === "sleepy"
            ? { duration: 3.6, repeat: Infinity, ease: "easeInOut" as const }
            : !isDragging && !isPetted && allowLively && mood === "idle" && effectiveAmbientState === "groove"
              ? { duration: 1.05, repeat: Infinity, ease: "easeInOut" as const }
              : !isDragging && !isPetted && allowLively && mood === "idle" && effectiveAmbientState === "stretch"
                ? { duration: 1.95, times: [0, 0.32, 0.72, 1], ease: "easeInOut" as const }
                : !isDragging &&
                    !isPetted &&
                    allowLively &&
                    mood === "idle" &&
                    (effectiveAmbientState === "curious" || effectiveAmbientState === "wave" || isPeek)
                  ? { duration: 0.9, ease: EASE_OUT }
                  : { duration: reducedMotion ? 0 : 0.22, ease: EASE_OUT };

  const isIdleWave =
    !isDragging &&
    !isMovingHorizontally &&
    !isPetted &&
    !isCharging &&
    allowLively &&
    mood === "idle" &&
    effectiveAmbientState === "wave";
  const isIdleHop =
    !isDragging &&
    !isMovingHorizontally &&
    !isPetted &&
    !isCharging &&
    allowLively &&
    mood === "idle" &&
    effectiveAmbientState === "hop";
  const isIdleStretch =
    !isDragging &&
    !isMovingHorizontally &&
    !isPetted &&
    !isCharging &&
    allowLively &&
    mood === "idle" &&
    effectiveAmbientState === "stretch";
  const isIdleGroove =
    !isDragging &&
    !isMovingHorizontally &&
    !isPetted &&
    !isCharging &&
    allowLively &&
    mood === "idle" &&
    effectiveAmbientState === "groove";
  const isIdleCalmSway =
    !isDragging &&
    !isMovingHorizontally &&
    !isPetted &&
    !isCharging &&
    allowLively &&
    mood === "idle" &&
    !isHoverGreeting &&
    (effectiveAmbientState === "calm" || effectiveAmbientState === "lookAround" || effectiveAmbientState === "curious");
  const hasBootKick = isDragging || isExcited || isIdleHop;

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 120 120"
      className="h-full w-full overflow-visible drop-shadow-[0_6px_14px_rgba(17,18,20,0.20)]"
      fill="none"
    >
      <MascotDefs uid={uid} mascot={mascot} mood={mood} />

      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: isDragging ? "50% 55%" : "50% 96%" }}
        animate={outerAnimate}
        transition={outerTransition}
      >
        {mascot !== "spark" ? (
          <motion.g
            style={{ transformBox: "fill-box", transformOrigin: "50% 78%" }}
            animate={isMovingHorizontally ? undefined : bodyAnimate}
            transition={isMovingHorizontally ? undefined : bodyTransition}
          >
            {isCharging && <VectorChargeConvergenceRing mascot={mascot} reducedMotion={reducedMotion} />}

            <motion.g
              style={{ transformBox: "fill-box", transformOrigin: "50% 62%" }}
              animate={{ rotate: !reducedMotion && idleProximityX !== null ? idleProximityX * 4 : 0 }}
              transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 26 }}
            >
              {mascot === "minato" ? (
                <MinatoBody
                  uid={uid}
                  mood={mood}
                  lookUp={lookUp}
                  hovered={hovered}
                  dragging={isDragging || isMovingHorizontally}
                  dragDirection={activeTravelDirection}
                  reaction={animeReaction}
                  ambientState={effectiveAmbientState}
                  typingGazeX={typingGazeX}
                  allowLively={allowLively}
                  reducedMotion={reducedMotion}
                />
              ) : mascot === "goku" ? (
                <GokuBody
                  uid={uid}
                  mood={mood}
                  lookUp={lookUp}
                  hovered={hovered}
                  dragging={isDragging || isMovingHorizontally}
                  dragDirection={activeTravelDirection}
                  reaction={animeReaction}
                  ambientState={effectiveAmbientState}
                  typingGazeX={typingGazeX}
                  allowLively={allowLively}
                  reducedMotion={reducedMotion}
                />
              ) : (
                <PainBody
                  uid={uid}
                  mood={mood}
                  lookUp={lookUp}
                  hovered={hovered}
                  dragging={isDragging || isMovingHorizontally}
                  dragDirection={activeTravelDirection}
                  reaction={animeReaction}
                  ambientState={effectiveAmbientState}
                  typingGazeX={typingGazeX}
                  allowLively={allowLively}
                  reducedMotion={reducedMotion}
                />
              )}
            </motion.g>

            {/* Shared mood badges, sleep bubbles & sparkles */}
            {!isDragging && !isMovingHorizontally && (
              <StandingStatusOverlays
                uid={uid}
                mascot={mascot}
                mood={mood}
                unread={unread}
                isPetted={isPetted}
                isExcited={isExcited}
                showCelebrationSparkles={false}
                ambientState={effectiveAmbientState}
                reducedMotion={reducedMotion}
              />
            )}
          </motion.g>
        ) : isMovingHorizontally && activeTravelDirection ? (
          <RunningPetBody
            uid={uid}
            mood={mood}
            direction={activeTravelDirection}
            reducedMotion={reducedMotion || !allowLively}
          />
        ) : (
          <motion.g
            style={{ transformBox: "fill-box", transformOrigin: "50% 78%" }}
            animate={bodyAnimate}
            transition={bodyTransition}
          >
            {/* Star Overdrive holographic ring + 3 orbiting 4-point mini-stars & charge convergence aura */}
            {isSparkOverdrive && <SparkStarOverdrive uid={uid} charging={isCharging} reducedMotion={reducedMotion} />}
            {isCharging && <VectorChargeConvergenceRing mascot="spark" reducedMotion={reducedMotion} />}

            {/* Rounded stubby boots */}
            {hasBootKick ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "50% 15%" }}
                  animate={
                    isIdleHop
                      ? { rotate: [0, 0, -16, 12, 0], y: [0, 0, -2, 0, 0] }
                      : { rotate: [-12, 12, -12], y: [0, 1.5, 0] }
                  }
                  transition={
                    isIdleHop
                      ? { duration: 1.02, times: [0, 0.18, 0.45, 0.72, 1], ease: "easeInOut" }
                      : { duration: isExcited ? 0.62 : 0.52, repeat: Infinity, ease: "easeInOut" }
                  }
                >
                  <rect
                    x="41"
                    y="98"
                    width="15"
                    height="14.5"
                    rx="7.2"
                    fill={`url(#${uid}-boot)`}
                    stroke={INK}
                    strokeWidth="3"
                  />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "50% 15%" }}
                  animate={
                    isIdleHop
                      ? { rotate: [0, 0, 16, -12, 0], y: [0, 0, -2, 0, 0] }
                      : { rotate: [12, -12, 12], y: [1.5, 0, 1.5] }
                  }
                  transition={
                    isIdleHop
                      ? { duration: 1.02, times: [0, 0.18, 0.45, 0.72, 1], ease: "easeInOut" }
                      : { duration: isExcited ? 0.62 : 0.52, repeat: Infinity, ease: "easeInOut" }
                  }
                >
                  <rect
                    x="64"
                    y="98"
                    width="15"
                    height="14.5"
                    rx="7.2"
                    fill={`url(#${uid}-boot)`}
                    stroke={INK}
                    strokeWidth="3"
                  />
                </motion.g>
              </>
            ) : isIdleGroove ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "50% 25%" }}
                  animate={{ y: [0, -3.6, 0, 0, 0], rotate: [0, -8, 0, 0, 0] }}
                  transition={{ duration: 1.02, repeat: Infinity, ease: "easeInOut" }}
                >
                  <rect
                    x="41"
                    y="98"
                    width="15"
                    height="14.5"
                    rx="7.2"
                    fill={`url(#${uid}-boot)`}
                    stroke={INK}
                    strokeWidth="3"
                  />
                  <path
                    d="M 45.2 108.6 H 51.8"
                    stroke={theme.earHighlight}
                    strokeWidth="1.9"
                    strokeOpacity="0.45"
                    strokeLinecap="round"
                  />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "50% 25%" }}
                  animate={{ y: [0, 0, 0, -3.6, 0], rotate: [0, 0, 0, 8, 0] }}
                  transition={{ duration: 1.02, repeat: Infinity, ease: "easeInOut" }}
                >
                  <rect
                    x="64"
                    y="98"
                    width="15"
                    height="14.5"
                    rx="7.2"
                    fill={`url(#${uid}-boot)`}
                    stroke={INK}
                    strokeWidth="3"
                  />
                  <path
                    d="M 68.2 108.6 H 74.8"
                    stroke={theme.earHighlight}
                    strokeWidth="1.9"
                    strokeOpacity="0.45"
                    strokeLinecap="round"
                  />
                </motion.g>
              </>
            ) : (
              <g>
                <rect
                  x="41"
                  y="98"
                  width="15"
                  height="14.5"
                  rx="7.2"
                  fill={`url(#${uid}-boot)`}
                  stroke={INK}
                  strokeWidth="3"
                />
                <path
                  d="M 45.2 108.6 H 51.8"
                  stroke={theme.earHighlight}
                  strokeWidth="1.9"
                  strokeOpacity="0.45"
                  strokeLinecap="round"
                />
                <rect
                  x="64"
                  y="98"
                  width="15"
                  height="14.5"
                  rx="7.2"
                  fill={`url(#${uid}-boot)`}
                  stroke={INK}
                  strokeWidth="3"
                />
                <path
                  d="M 68.2 108.6 H 74.8"
                  stroke={theme.earHighlight}
                  strokeWidth="1.9"
                  strokeOpacity="0.45"
                  strokeLinecap="round"
                />
              </g>
            )}

            {/* Pose-specific cobalt rounded arms */}
            {isDragging ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "82% 78%" }}
                  animate={{ rotate: [-8, 8, -8] }}
                  transition={{ duration: 0.56, repeat: Infinity, ease: "easeInOut" }}
                >
                  <LeftRaisedArm uid={uid} />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={{ rotate: [8, -8, 8] }}
                  transition={{ duration: 0.56, repeat: Infinity, ease: "easeInOut" }}
                >
                  <RightRaisedArm uid={uid} />
                </motion.g>
              </>
            ) : isPetted ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "82% 78%" }}
                  animate={isExcited ? { rotate: [0, 18, -10, 16, 0] } : { rotate: [0, 14, -8, 12, 0] }}
                  transition={{ duration: isExcited ? 0.82 : 0.88, repeat: Infinity, ease: "easeInOut" }}
                >
                  <LeftRaisedArm uid={uid} />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={isExcited ? { rotate: [0, -18, 10, -16, 0] } : { rotate: [0, -14, 8, -12, 0] }}
                  transition={{ duration: isExcited ? 0.82 : 0.88, repeat: Infinity, ease: "easeInOut" }}
                >
                  <RightRaisedArm uid={uid} />
                </motion.g>
              </>
            ) : isCharging ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "82% 78%" }}
                  animate={reducedMotion ? undefined : { rotate: [0, 8, 0] }}
                  transition={reducedMotion ? undefined : { duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
                >
                  <LeftRaisedArm uid={uid} />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={reducedMotion ? undefined : { rotate: [0, -8, 0] }}
                  transition={reducedMotion ? undefined : { duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
                >
                  <RightRaisedArm uid={uid} />
                </motion.g>
              </>
            ) : isIdleStretch ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "82% 78%" }}
                  animate={{ rotate: [0, 14, 18, 12, 0] }}
                  transition={{ duration: 1.95, times: [0, 0.3, 0.55, 0.78, 1], ease: "easeInOut" }}
                >
                  <LeftRaisedArm uid={uid} />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={{ rotate: [0, -14, -18, -12, 0] }}
                  transition={{ duration: 1.95, times: [0, 0.3, 0.55, 0.78, 1], ease: "easeInOut" }}
                >
                  <RightRaisedArm uid={uid} />
                </motion.g>
              </>
            ) : isIdleHop ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "82% 78%" }}
                  animate={{ rotate: [0, 14, -8, 0] }}
                  transition={{ duration: 1.02, ease: "easeInOut" }}
                >
                  <LeftRaisedArm uid={uid} />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={{ rotate: [0, -14, 8, 0] }}
                  transition={{ duration: 1.02, ease: "easeInOut" }}
                >
                  <RightRaisedArm uid={uid} />
                </motion.g>
              </>
            ) : mood === "done" ? (
              <>
                <LeftRaisedArm uid={uid} />
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={reducedMotion ? undefined : { rotate: [0, -18, 12, -16, 0] }}
                  transition={
                    reducedMotion
                      ? undefined
                      : { duration: 0.85, repeat: Infinity, repeatDelay: 0.55, ease: "easeInOut" }
                  }
                >
                  <RightRaisedArm uid={uid} />
                </motion.g>
              </>
            ) : isHoverGreeting || isIdleWave ? (
              <>
                <LeftRestingArm uid={uid} />
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={{ rotate: [0, -18, 12, -16, 8, 0] }}
                  transition={
                    isHoverGreeting
                      ? { duration: 0.9, repeat: Infinity, repeatDelay: 0.65, ease: "easeInOut" }
                      : { duration: 1.15, ease: "easeInOut" }
                  }
                >
                  <RightRaisedArm uid={uid} />
                </motion.g>
              </>
            ) : mood === "approval" ? (
              <>
                <LeftRestingArm uid={uid} />
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={reducedMotion ? undefined : { rotate: [0, -10, 0] }}
                  transition={
                    reducedMotion
                      ? undefined
                      : { duration: 1.05, repeat: Infinity, repeatDelay: 1.4, ease: "easeInOut" }
                  }
                >
                  <RightRaisedArm uid={uid} />
                </motion.g>
              </>
            ) : isIdleGroove ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "70% 18%" }}
                  animate={{ rotate: [-12, 14, -12] }}
                  transition={{ duration: 1.02, repeat: Infinity, ease: "easeInOut" }}
                >
                  <LeftRestingArm uid={uid} />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "30% 18%" }}
                  animate={{ rotate: [12, -14, 12] }}
                  transition={{ duration: 1.02, repeat: Infinity, ease: "easeInOut" }}
                >
                  <RightRestingArm uid={uid} />
                </motion.g>
              </>
            ) : isIdleCalmSway ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "70% 18%" }}
                  animate={{ rotate: [-3.5, 5.5, -3.5] }}
                  transition={{ duration: 2.7, repeat: Infinity, ease: "easeInOut" }}
                >
                  <LeftRestingArm uid={uid} />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "30% 18%" }}
                  animate={{ rotate: [3.5, -5.5, 3.5] }}
                  transition={{ duration: 2.7, repeat: Infinity, ease: "easeInOut" }}
                >
                  <RightRestingArm uid={uid} />
                </motion.g>
              </>
            ) : (
              <>
                <LeftRestingArm uid={uid} />
                <RightRestingArm uid={uid} />
              </>
            )}

            {/* Rounded themed torso + mascot chest emblem / belly */}
            <path
              d="M 41 75 H 79 C 83.5 75 84.5 89 80 98 C 77.5 102 42.5 102 40 98 C 35.5 89 36.5 75 41 75 Z"
              fill={`url(#${uid}-body)`}
              stroke={INK}
              strokeWidth="3"
              strokeLinejoin="round"
            />
            <path
              d="M 43 78 Q 60 82 77 78"
              stroke={theme.earDark}
              strokeWidth="2.8"
              strokeOpacity="0.45"
              strokeLinecap="round"
              fill="none"
            />
            <MascotTorsoDetails />

            {/* Head + mascot crest */}
            <motion.g
              style={{ transformBox: "fill-box", transformOrigin: "50% 85%" }}
              animate={headAnimate}
              transition={headTransition}
            >
              <VectorHeadAndCrest
                uid={uid}
                mood={mood}
                lookUp={lookUp}
                hovered={hovered}
                dragging={isDragging}
                charging={isCharging}
                overdrive={isSparkOverdrive}
                reaction={activeReaction}
                typingActive={typingActive}
                typingGazeX={typingGazeX}
                idleProximityX={idleProximityX}
                ambientState={effectiveAmbientState}
                interactive
                reducedMotion={reducedMotion}
              />
            </motion.g>

            {/* Mood badges, sleep bubbles & sparkles */}
            {!isDragging && (
              <StandingStatusOverlays
                uid={uid}
                mascot={mascot}
                mood={mood}
                unread={unread}
                isPetted={isPetted}
                isExcited={isExcited}
                showCelebrationSparkles
                ambientState={effectiveAmbientState}
                reducedMotion={reducedMotion}
              />
            )}
          </motion.g>
        )}
      </motion.g>

      {teleportFlash && !reducedMotion && <VectorTeleportFlash uid={uid} />}
    </svg>
  );
}

/** Lively SmartTools Workstation Desk (`viewBox="0 0 136 120"`) for `mood === "thinking"`. */
function ThinkingDeskPetSvg({
  uid,
  mascot,
  justDropped,
  reaction,
  reducedMotion,
}: {
  uid: string;
  mascot: CompanionMascot;
  justDropped: boolean;
  reaction: CompanionPetReaction;
  reducedMotion: boolean;
}) {
  const theme = MASCOT_ACCENTS[mascot];
  const isPetted = (reaction === "petted" || reaction === "excited") && !reducedMotion;
  const isExcited = reaction === "excited" && !reducedMotion;
  const isJustDropped = justDropped && !reducedMotion;
  const canCycleDesk = !reducedMotion && !isPetted;

  const [deskPhase, setDeskPhase] = useState<DeskPhase>("typing");

  useEffect(() => {
    if (!canCycleDesk) return;

    const sequence: ReadonlyArray<{ phase: DeskPhase; durationMs: number }> = [
      { phase: "typing", durationMs: 3600 },
      { phase: "smiling", durationMs: 1800 },
      { phase: "typing", durationMs: 3200 },
      { phase: "cheer", durationMs: 1450 },
    ];

    let index = 0;
    let timerId: number | null = null;

    const advance = () => {
      const current = sequence[index % sequence.length];
      setDeskPhase(current.phase);
      index += 1;
      timerId = window.setTimeout(advance, current.durationMs);
    };

    timerId = window.setTimeout(() => {
      index = 1;
      advance();
    }, sequence[0].durationMs);

    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      setDeskPhase("typing");
    };
  }, [canCycleDesk]);

  const effectivePhase: DeskPhase = canCycleDesk ? deskPhase : "typing";
  const isCheering = isPetted || (!reducedMotion && effectivePhase === "cheer");
  const isSmiling = !isCheering && !reducedMotion && effectivePhase === "smiling";
  const isTyping = !isCheering && !isSmiling;

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 136 120"
      className="h-full w-full overflow-visible drop-shadow-[0_6px_14px_rgba(17,18,20,0.20)]"
      fill="none"
    >
      <MascotDefs uid={uid} mascot={mascot} mood="thinking" includeDesk />

      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 96%" }}
        animate={
          isJustDropped ? { scaleX: [1.12, 0.95, 1.02, 1], scaleY: [0.88, 1.06, 0.98, 1] } : { scaleX: 1, scaleY: 1 }
        }
        transition={
          isJustDropped
            ? { duration: 0.36, times: [0, 0.42, 0.74, 1], ease: EASE_OUT }
            : { duration: reducedMotion ? 0 : 0.16 }
        }
      >
        {/* Seated mascot behind the workstation desk (shifted +8px so x=60 -> x=68 center) */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 72%" }}
          animate={
            reducedMotion
              ? undefined
              : isCheering
                ? { y: [0, -3.5, 0], rotate: 0 }
                : isSmiling
                  ? { y: [0, -1.6, 0], rotate: 0 }
                  : { y: [0, -1.2, 0], rotate: 0 }
          }
          transition={
            reducedMotion
              ? undefined
              : isCheering
                ? { duration: 1.4, repeat: Infinity, ease: "easeInOut" }
                : isSmiling
                  ? { duration: 1.8, repeat: Infinity, ease: "easeInOut" }
                  : { duration: 1.6, repeat: Infinity, ease: "easeInOut" }
          }
        >
          {mascot === "minato" ? (
            <MinatoDeskCharacter
              uid={uid}
              deskPhase={effectivePhase}
              isPetted={isPetted}
              isTyping={isTyping}
              isCheering={isCheering}
              reducedMotion={reducedMotion}
            />
          ) : mascot === "goku" ? (
            <GokuDeskCharacter
              uid={uid}
              deskPhase={effectivePhase}
              isPetted={isPetted}
              isTyping={isTyping}
              isCheering={isCheering}
              reducedMotion={reducedMotion}
            />
          ) : mascot === "pain" ? (
            <PainDeskCharacter
              uid={uid}
              deskPhase={effectivePhase}
              isPetted={isPetted}
              isTyping={isTyping}
              isCheering={isCheering}
              reducedMotion={reducedMotion}
            />
          ) : (
            <>
              {/* Seated shoulders peeking behind laptop */}
              <path
                d="M 46 72 H 90 C 95 72 96 84 94 87 H 42 C 40 84 41 72 46 72 Z"
                fill={`url(#${uid}-body)`}
                stroke={INK}
                strokeWidth="3"
                strokeLinejoin="round"
              />

              {/* Cheering raised arms vs rapid typing paws */}
              {isCheering ? (
                <>
                  <g transform="translate(8, -4)">
                    <motion.g
                      style={{ transformBox: "fill-box", transformOrigin: "82% 78%" }}
                      animate={reducedMotion ? undefined : { rotate: [0, 16, -10, 14, 0] }}
                      transition={reducedMotion ? undefined : { duration: 0.65, repeat: Infinity, ease: "easeInOut" }}
                    >
                      <LeftRaisedArm uid={uid} />
                    </motion.g>
                  </g>
                  <g transform="translate(8, -4)">
                    <motion.g
                      style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                      animate={reducedMotion ? undefined : { rotate: [0, -16, 10, -14, 0] }}
                      transition={reducedMotion ? undefined : { duration: 0.65, repeat: Infinity, ease: "easeInOut" }}
                    >
                      <RightRaisedArm uid={uid} />
                    </motion.g>
                  </g>
                </>
              ) : (
                <>
                  <motion.g
                    animate={reducedMotion || !isTyping ? undefined : { y: [0, -3.5, 0, -2.5, 0] }}
                    transition={
                      reducedMotion || !isTyping ? undefined : { duration: 0.28, repeat: Infinity, ease: "easeInOut" }
                    }
                  >
                    <rect
                      x="33"
                      y="73.5"
                      width="12.5"
                      height="11.5"
                      rx="5.75"
                      fill={`url(#${uid}-body)`}
                      stroke={INK}
                      strokeWidth="2.8"
                    />
                  </motion.g>
                  <motion.g
                    animate={reducedMotion || !isTyping ? undefined : { y: [-3.2, 0, -2.8, 0, -3.2] }}
                    transition={
                      reducedMotion || !isTyping ? undefined : { duration: 0.28, repeat: Infinity, ease: "easeInOut" }
                    }
                  >
                    <rect
                      x="90.5"
                      y="73.5"
                      width="12.5"
                      height="11.5"
                      rx="5.75"
                      fill={`url(#${uid}-body)`}
                      stroke={INK}
                      strokeWidth="2.8"
                    />
                  </motion.g>
                </>
              )}

              {/* Mascot head + crest centered at x=68 */}
              <g transform="translate(8, -4)">
                <VectorHeadAndCrest
                  uid={uid}
                  mood="thinking"
                  reaction={isPetted ? reaction : "none"}
                  deskPhase={effectivePhase}
                  interactive
                  reducedMotion={reducedMotion}
                />
              </g>
            </>
          )}

          {/* Glossy animated blue sweat drop while rapidly typing */}
          {isTyping && (
            <motion.g
              style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
              animate={reducedMotion ? undefined : { y: [0, 3.2, 0], opacity: [0.82, 1, 0.82] }}
              transition={reducedMotion ? undefined : { duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
            >
              <path
                d="M 103 32 C 103 32 108 38.2 108 41.5 A 5 5 0 1 1 98 41.5 C 98 38.2 103 32 103 32 Z"
                fill={`url(#${uid}-sweat)`}
                stroke={INK}
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <ellipse cx="101.4" cy="40.6" rx="1.3" ry="2.2" fill="#ffffff" fillOpacity="0.88" />
            </motion.g>
          )}
        </motion.g>

        {/* Celebration sparkles during mini-cheer / petted */}
        {isCheering && (
          <VectorSparkles
            tone={isExcited ? "excited" : isPetted ? "petted" : "done"}
            positions={[
              { x: 18, y: 24, r: 7.5, delay: 0 },
              { x: 118, y: 22, r: 8.5, delay: 0.2, alt: true },
              { x: 120, y: 48, r: 5.5, delay: 0.45 },
            ]}
            reducedMotion={reducedMotion}
          />
        )}

        {/* Subtle pulsing screen glow emanating upward from the laptop */}
        <motion.ellipse
          cx="68"
          cy="59"
          rx="27"
          ry="8.5"
          fill={`url(#${uid}-screen-glow)`}
          animate={reducedMotion ? undefined : { opacity: isTyping ? [0.55, 1, 0.55] : [0.45, 0.72, 0.45] }}
          transition={
            reducedMotion ? undefined : { duration: isTyping ? 0.85 : 1.8, repeat: Infinity, ease: "easeInOut" }
          }
        />

        {/* Modern sleek rounded slate-metallic workstation desk */}
        <g>
          {/* Desk legs & crossbar */}
          <rect x="30" y="103.5" width="76" height="6" rx="3" fill={PALETTE.deskDark} stroke={INK} strokeWidth="2.6" />
          <rect
            x="22"
            y="96"
            width="10.5"
            height="18"
            rx="4.5"
            fill={`url(#${uid}-desk-leg)`}
            stroke={INK}
            strokeWidth="3"
          />
          <rect
            x="103.5"
            y="96"
            width="10.5"
            height="18"
            rx="4.5"
            fill={`url(#${uid}-desk-leg)`}
            stroke={INK}
            strokeWidth="3"
          />

          {/* Rounded slate-metallic desk top */}
          <rect
            x="10"
            y="84.5"
            width="116"
            height="13.5"
            rx="6.5"
            fill={`url(#${uid}-desk)`}
            stroke={INK}
            strokeWidth="3"
          />
          {/* Top edge metallic gleam */}
          <line
            x1="18"
            y1="87.2"
            x2="118"
            y2="87.2"
            stroke="#ffffff"
            strokeWidth="1.6"
            strokeOpacity="0.65"
            strokeLinecap="round"
          />
          {/* Themed accent strip */}
          <rect x="20" y="90.2" width="96" height="4" rx="2" fill={theme.accentStrip} />
          <rect x="25" y="91" width="26" height="1.5" rx="0.75" fill={theme.accentHighlight} fillOpacity="0.88" />
        </g>

        {/* Crisp angled silver laptop with themed 4-point star ✦ on the lid */}
        <g>
          {/* Laptop base lip */}
          <rect
            x="36"
            y="82.5"
            width="64"
            height="5"
            rx="2.5"
            fill={PALETTE.deskLight}
            stroke={INK}
            strokeWidth="2.6"
          />

          {/* Angled silver laptop lid */}
          <path
            d="M 45.5 57.5 H 90.5 Q 95 57.5 94.4 62 L 91.5 82 Q 91 84.5 88.2 84.5 H 47.8 Q 45 84.5 44.5 82 L 41.6 62 Q 41 57.5 45.5 57.5 Z"
            fill={`url(#${uid}-laptop)`}
            stroke={INK}
            strokeWidth="3"
            strokeLinejoin="round"
          />
          {/* Subtle glossy diagonal sheen on silver lid */}
          <path d="M 52 59.5 L 62 59.5 L 54.5 82.5 L 48 82.5 Z" fill="#ffffff" fillOpacity="0.48" />
          {/* Tiny themed curved 4-point star emblem on the laptop lid */}
          <path d={fourPointStarPath(68, 71, 6.2, 6.4, 0.1)} fill={theme.accentStrip} />
          <path d={fourPointStarPath(68, 71, 2.2, 2.3, 0.16)} fill="#ffffff" fillOpacity="0.92" />
        </g>
      </motion.g>
    </svg>
  );
}

/** Crisp Retina vector portrait of the mascot head + crest for `size="sm"` (`h-7 w-7`). */
function CompactHeadPetSvg({
  uid,
  mascot,
  mood,
  unread,
  lookUp,
  reducedMotion,
}: {
  uid: string;
  mascot: CompanionMascot;
  mood: CompanionMood;
  unread: boolean;
  lookUp: boolean;
  reducedMotion: boolean;
}) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 120 120"
      className="h-full w-full overflow-visible drop-shadow-[0_2px_4px_rgba(17,18,20,0.18)]"
      fill="none"
    >
      <MascotDefs uid={uid} mascot={mascot} mood={mood} />

      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 60%" }}
        animate={
          reducedMotion
            ? { rotate: mood === "error" ? -5 : 0 }
            : mood === "thinking"
              ? { y: [0, -2.5, 0.8, -2.5, 0] }
              : mood === "approval"
                ? { y: [0, -3.5, 0] }
                : mood === "error"
                  ? { rotate: -5 }
                  : { y: [0, -2, 0] }
        }
        transition={
          reducedMotion
            ? { duration: 0 }
            : mood === "thinking"
              ? { duration: 0.48, repeat: Infinity, ease: "easeInOut" }
              : { duration: 2.8, repeat: Infinity, ease: "easeInOut" }
        }
      >
        {/* Zoomed crisp portrait per creature centered cleanly inside 120x120 */}
        {mascot === "minato" ? (
          <MinatoCompactHead uid={uid} mood={mood} lookUp={lookUp} reducedMotion={reducedMotion} />
        ) : mascot === "goku" ? (
          <GokuCompactHead uid={uid} mood={mood} lookUp={lookUp} reducedMotion={reducedMotion} />
        ) : mascot === "pain" ? (
          <PainCompactHead uid={uid} mood={mood} lookUp={lookUp} reducedMotion={reducedMotion} />
        ) : (
          <g transform="translate(-18, 4) scale(1.3)">
            <VectorHeadAndCrest uid={uid} mood={mood} lookUp={lookUp} reducedMotion={reducedMotion} />
          </g>
        )}
      </motion.g>

      {mood === "approval" && (
        <VectorAlertBadge tone="amber" cx={102} cy={24} scale={1.08} reducedMotion={reducedMotion} />
      )}
      {mood === "error" && <VectorAlertBadge tone="red" cx={102} cy={24} scale={1.08} reducedMotion={reducedMotion} />}
      {mood === "done" && (
        <VectorSparkles
          tone="done"
          positions={[
            { x: 16, y: 24, r: 9.5, delay: 0 },
            { x: 104, y: 22, r: 10, delay: 0.3, alt: true },
          ]}
          reducedMotion={reducedMotion}
        />
      )}
      {mood === "idle" && unread && (
        <VectorSparkles tone="unread" positions={[{ x: 103, y: 22, r: 9.5, delay: 0 }]} reducedMotion={reducedMotion} />
      )}
    </svg>
  );
}

function CanopyPetAvatarImpl({
  mascot = "spark",
  mood,
  mode,
  unread = false,
  lookUp = false,
  hovered = false,
  dragging = false,
  dragTilt = 0,
  dragDirection = null,
  roamingDirection = null,
  teleportFlash = false,
  charging = false,
  justDropped = false,
  reaction = "none",
  napping = false,
  forcedIdleState = null,
  typingActive = false,
  typingGazeX = 0,
  proximityGazeX = null,
  animationLevel = "lively",
  size = "md",
  className,
}: CanopyPetAvatarProps) {
  const osReducedMotion = useReducedMotion() ?? false;
  const prefersReducedMotion = osReducedMotion || animationLevel === "off";
  const allowLively = animationLevel === "lively" && !prefersReducedMotion;
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const theme = MASCOT_ACCENTS[mascot];

  if (mode === "mini") {
    const dim = size === "sm" ? "h-7 w-7" : "h-10 w-10";
    const innerDim = size === "sm" ? "h-5 w-5" : "h-7 w-7";
    const dotClass = mood === "idle" && unread ? "bg-primary" : MINI_DOT_CLASS[mood];

    return (
      <span
        className={cn(
          "relative inline-flex shrink-0 select-none items-center justify-center rounded-full bg-card text-surface-ink shadow-md transition-shadow duration-150",
          dim,
          MINI_RING_CLASS[mood],
          className,
        )}
      >
        {mood === "thinking" && (
          <motion.svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 40 40"
            className="pointer-events-none absolute -inset-1 h-[calc(100%+8px)] w-[calc(100%+8px)]"
            animate={prefersReducedMotion ? undefined : { rotate: 360 }}
            transition={prefersReducedMotion ? undefined : { duration: 2.2, repeat: Infinity, ease: "linear" }}
          >
            <circle
              cx="20"
              cy="20"
              r="18.5"
              fill="none"
              stroke={theme.accentStrip}
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeDasharray="24 92"
              opacity={0.9}
            />
          </motion.svg>
        )}

        <span className={cn("inline-flex items-center justify-center", innerDim)}>
          <CompactHeadPetSvg
            uid={`${uid}-mini`}
            mascot={mascot}
            mood={mood}
            unread={false}
            lookUp={lookUp}
            reducedMotion={prefersReducedMotion}
          />
        </span>

        <StatusDot
          colorClass={dotClass}
          pulse={mood === "approval" || mood === "thinking"}
          size={size}
          reducedMotion={prefersReducedMotion}
        />
      </span>
    );
  }

  // Pet mode: transparent floating smooth vector SmartTools mascot (zero enclosing card/box)
  const isInteractiveDragging = size === "md" && dragging && allowLively;
  const showThinkingDesk = size === "md" && mood === "thinking" && !isInteractiveDragging;
  const petDim = size === "sm" ? "h-7 w-7" : showThinkingDesk ? "h-[72px] w-[82px]" : "h-[72px] w-[72px]";

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 select-none items-center justify-center bg-transparent",
        petDim,
        className,
      )}
    >
      {size === "sm" ? (
        <CompactHeadPetSvg
          uid={uid}
          mascot={mascot}
          mood={mood}
          unread={unread}
          lookUp={lookUp}
          reducedMotion={prefersReducedMotion}
        />
      ) : showThinkingDesk ? (
        <ThinkingDeskPetSvg
          uid={uid}
          mascot={mascot}
          justDropped={allowLively && justDropped}
          reaction={allowLively ? reaction : "none"}
          reducedMotion={prefersReducedMotion}
        />
      ) : (
        <StandingPetSvg
          uid={uid}
          mascot={mascot}
          mood={mood}
          unread={unread}
          lookUp={lookUp}
          hovered={allowLively && hovered}
          dragging={dragging}
          dragTilt={allowLively ? dragTilt : 0}
          dragDirection={dragDirection}
          roamingDirection={roamingDirection}
          teleportFlash={teleportFlash}
          charging={charging}
          justDropped={allowLively && justDropped}
          reaction={allowLively ? reaction : "none"}
          napping={allowLively && napping}
          forcedIdleState={allowLively ? forcedIdleState : null}
          typingActive={typingActive}
          typingGazeX={typingGazeX}
          proximityGazeX={proximityGazeX}
          allowLively={allowLively}
          reducedMotion={prefersReducedMotion}
        />
      )}
    </span>
  );
}

export const CanopyPetAvatar = memo(CanopyPetAvatarImpl);
CanopyPetAvatar.displayName = "CanopyPetAvatar";

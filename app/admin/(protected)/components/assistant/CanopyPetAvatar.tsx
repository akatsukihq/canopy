"use client";

import { useEffect, useId, useState } from "react";
import { cn } from "@/components/ui/lib/utils.ts";
import { motion, useReducedMotion } from "motion/react";

export type CompanionMood = "idle" | "composing" | "thinking" | "approval" | "done" | "error";
export type CompanionDisplayMode = "pet" | "mini";
export type CompanionEyeOffset = { x: -1 | 0 | 1; y: -1 | 0 | 1 };
export type CompanionDragDirection = "left" | "right" | null;

export type CanopyPetAvatarProps = {
  mood: CompanionMood;
  mode: CompanionDisplayMode;
  unread?: boolean;
  lookUp?: boolean;
  hovered?: boolean;
  dragging?: boolean;
  dragTilt?: number;
  dragDirection?: CompanionDragDirection;
  justDropped?: boolean;
  petted?: boolean;
  typingActive?: boolean;
  eyeOffset?: CompanionEyeOffset;
  animationLevel?: "lively" | "subtle" | "off";
  size?: "sm" | "md";
  className?: string;
};

type AmbientIdleState = "calm" | "sleepy" | "curious";
type DeskPhase = "typing" | "smiling" | "cheer";

const ZERO_EYE_OFFSET: CompanionEyeOffset = { x: 0, y: 0 };
const EASE_OUT = [0.22, 1, 0.36, 1] as const;

function clampDragTilt(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-14, Math.min(14, value));
}

function clampEyeStep(value: number): -1 | 0 | 1 {
  if (value > 0) return 1;
  if (value < 0) return -1;
  return 0;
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
  ink: "#111214",
  cobaltTop: "#2b85ff",
  cobaltMid: "#0066ff",
  cobaltDeep: "#004ec4",
  earDark: "#003ea8",
  earDeep: "#002a7a",
  earHighlight: "#4f9cff",
  visorTop: "#ffffff",
  visorMid: "#f3f8ff",
  visorBottom: "#e4efff",
  visorLid: "#c7ddff",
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

const CREST_COLORS: Record<CompanionMood, { primary: string; glow: string; stroke: string }> = {
  idle: { primary: "#0066ff", glow: "#38bdf8", stroke: "#0047b3" },
  composing: { primary: "#0066ff", glow: "#38bdf8", stroke: "#0047b3" },
  thinking: { primary: "#0066ff", glow: "#38bdf8", stroke: "#0047b3" },
  approval: { primary: PALETTE.amberCrest, glow: PALETTE.amberGlow, stroke: PALETTE.amberStroke },
  done: { primary: PALETTE.emeraldCrest, glow: PALETTE.emeraldGlow, stroke: "#0d7a3c" },
  error: { primary: PALETTE.redStroke, glow: PALETTE.redGlow, stroke: "#991b1b" },
};

const MINI_SPARK_FILL: Record<CompanionMood, string> = {
  idle: "var(--primary)",
  composing: "var(--primary)",
  thinking: "var(--primary)",
  approval: "var(--warning)",
  done: "var(--success)",
  error: "var(--destructive)",
};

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

/** Shared per-instance SVG gradients & glows prefixed with useId() so multiple mounted avatars never collide. */
function MascotDefs({ uid, mood, includeDesk = false }: { uid: string; mood: CompanionMood; includeDesk?: boolean }) {
  const crest = CREST_COLORS[mood];

  return (
    <defs>
      <linearGradient id={`${uid}-body`} x1="25%" y1="0%" x2="75%" y2="100%">
        <stop offset="0%" stopColor={PALETTE.cobaltTop} />
        <stop offset="52%" stopColor={PALETTE.cobaltMid} />
        <stop offset="100%" stopColor={PALETTE.cobaltDeep} />
      </linearGradient>

      <linearGradient id={`${uid}-body-back`} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#146bf0" />
        <stop offset="100%" stopColor={PALETTE.earDark} />
      </linearGradient>

      <linearGradient id={`${uid}-ear`} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#1e63d6" />
        <stop offset="55%" stopColor={PALETTE.earDark} />
        <stop offset="100%" stopColor={PALETTE.earDeep} />
      </linearGradient>

      <linearGradient id={`${uid}-visor`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor={PALETTE.visorTop} />
        <stop offset="62%" stopColor={PALETTE.visorMid} />
        <stop offset="100%" stopColor={PALETTE.visorBottom} />
      </linearGradient>

      <linearGradient id={`${uid}-boot`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor={PALETTE.cobaltMid} />
        <stop offset="65%" stopColor={PALETTE.cobaltDeep} />
        <stop offset="100%" stopColor={PALETTE.earDark} />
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
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.34" />
            <stop offset="65%" stopColor="#0066ff" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#0066ff" stopOpacity="0" />
          </radialGradient>

          <linearGradient id={`${uid}-sweat`} x1="30%" y1="0%" x2="70%" y2="100%">
            <stop offset="0%" stopColor={PALETTE.sweatLight} />
            <stop offset="55%" stopColor={PALETTE.sweatMid} />
            <stop offset="100%" stopColor={PALETTE.sweatDeep} />
          </linearGradient>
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
  petted = false,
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
  petted?: boolean;
  typingActive?: boolean;
  ambientState?: AmbientIdleState;
  deskPhase?: DeskPhase;
  reducedMotion: boolean;
}) {
  const crest = CREST_COLORS[mood];

  const animate = reducedMotion
    ? undefined
    : dragging
      ? { y: [0, -3.5, 0], scale: [1, 1.15, 1], rotate: [0, 14, -14, 0], opacity: 1 }
      : petted
        ? { y: [0, -4.5, 0], scale: [1, 1.22, 1], rotate: [0, 90, 90], opacity: 1 }
        : mood === "idle" && hovered
          ? { y: [0, -3.5, -0.5], scale: [1, 1.18, 1.04], rotate: [0, 90, 90], opacity: 1 }
          : mood === "idle" && ambientState === "curious"
            ? { y: [0, -4, 0], scale: [1, 1.2, 1], rotate: [0, 90, 90], opacity: 1 }
            : mood === "idle" && ambientState === "sleepy"
              ? { y: [0, 1.2, 0], scale: [0.95, 1, 0.95], rotate: 0, opacity: [0.74, 0.9, 0.74] }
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
                        ? { y: [0, -2.8, 0.6, -2.4, 0], scale: [1, 1.12, 0.95, 1.12, 1], rotate: 0, opacity: 1 }
                        : mood === "approval"
                          ? { y: [0, -3.5, 0], scale: [1, 1.12, 1], rotate: 0, opacity: 1 }
                          : mood === "done"
                            ? { y: [0, -3.8, 0], scale: [0.96, 1.2, 0.96], rotate: [0, 90, 90], opacity: 1 }
                            : mood === "error"
                              ? { y: [0, 1, 0], scale: 1, rotate: 0, opacity: [0.85, 1, 0.85] }
                              : { y: [0, -2.6, 0], scale: [1, 1.06, 1], rotate: 0, opacity: 1 };

  const transition = reducedMotion
    ? undefined
    : dragging
      ? { duration: 0.55, repeat: Infinity, ease: "easeInOut" as const }
      : petted
        ? { duration: 0.85, times: [0, 0.45, 1], repeat: Infinity, ease: EASE_OUT }
        : mood === "idle" && hovered
          ? { duration: 1.5, times: [0, 0.45, 1], repeat: Infinity, ease: EASE_OUT }
          : mood === "idle" && ambientState === "curious"
            ? { duration: 0.85, times: [0, 0.55, 1], ease: EASE_OUT }
            : mood === "idle" && ambientState === "sleepy"
              ? { duration: 2.2, ease: "easeInOut" as const }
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
                            : { duration: 2.4, repeat: Infinity, ease: "easeInOut" as const };

  return (
    <motion.g
      style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
      animate={animate}
      transition={transition}
    >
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
    <motion.g
      transform={`translate(${cx}, ${cy}) scale(${scale})`}
      style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
      animate={
        reducedMotion
          ? undefined
          : tone === "amber"
            ? { y: [0, -3.5, 0], scale: [scale, scale * 1.07, scale] }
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
  );
}

/** Floating curved 4-point sparkles (✦) for done, petted, cheer, and unread states. */
function VectorSparkles({
  tone,
  positions,
  reducedMotion,
}: {
  tone: "done" | "petted" | "unread";
  positions?: ReadonlyArray<{ x: number; y: number; r: number; delay: number; alt?: boolean }>;
  reducedMotion: boolean;
}) {
  const defaultPositions: ReadonlyArray<{ x: number; y: number; r: number; delay: number; alt?: boolean }> =
    tone === "unread"
      ? [
          { x: 98, y: 24, r: 7.5, delay: 0 },
          { x: 22, y: 31, r: 5, delay: 0.45, alt: true },
        ]
      : [
          { x: 18, y: 27, r: 7.5, delay: 0 },
          { x: 102, y: 24, r: 8.5, delay: 0.25, alt: true },
          { x: 104, y: 51, r: 5.2, delay: 0.5 },
        ];

  const items = positions ?? defaultPositions;
  const primaryColor = tone === "done" ? PALETTE.emeraldCrest : PALETTE.cobaltMid;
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
                    scale: [0.82, 1.18, 0.82],
                    opacity: [0.62, 1, 0.62],
                    rotate: [0, 18, 0],
                  }
            }
            transition={
              reducedMotion
                ? undefined
                : {
                    duration: tone === "petted" ? 0.9 : 1.5,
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
    </g>
  );
}

/** Smooth vector facial expressions centered inside the visor (`cx=60, cy=56`). */
function VectorFace({
  mood,
  lookUp = false,
  hovered = false,
  dragging = false,
  petted = false,
  ambientState = "calm",
  deskPhase = "typing",
  eyeOffset = ZERO_EYE_OFFSET,
  interactive = false,
  reducedMotion,
}: {
  mood: CompanionMood;
  lookUp?: boolean;
  hovered?: boolean;
  dragging?: boolean;
  petted?: boolean;
  ambientState?: AmbientIdleState;
  deskPhase?: DeskPhase;
  eyeOffset?: CompanionEyeOffset;
  interactive?: boolean;
  reducedMotion: boolean;
}) {
  // 1. Lifted hover-drag: surprised wide eyes with twin catchlights + cute "o" mouth
  if (interactive && dragging && !reducedMotion) {
    return (
      <g>
        <ellipse cx="40.5" cy="61.5" rx="4.4" ry="2.4" fill={PALETTE.blushWarm} fillOpacity="0.45" />
        <ellipse cx="79.5" cy="61.5" rx="4.4" ry="2.4" fill={PALETTE.blushWarm} fillOpacity="0.45" />

        {/* Wide surprised eyes */}
        <ellipse cx="49" cy="53.5" rx="4.5" ry="5.7" fill={PALETTE.ink} />
        <ellipse cx="71" cy="53.5" rx="4.5" ry="5.7" fill={PALETTE.ink} />

        {/* Twin glossy catchlights */}
        <circle cx="47.4" cy="51.2" r="1.95" fill="#ffffff" />
        <circle cx="50.7" cy="55.6" r="1.05" fill="#ffffff" />
        <circle cx="69.4" cy="51.2" r="1.95" fill="#ffffff" />
        <circle cx="72.7" cy="55.6" r="1.05" fill="#ffffff" />

        {/* Cute surprised "o" mouth */}
        <ellipse cx="60" cy="63.8" rx="3.1" ry="3.8" fill={PALETTE.ink} />
        <ellipse cx="60" cy="65.1" rx="1.6" ry="1.3" fill={PALETTE.blushWarm} fillOpacity="0.85" />
      </g>
    );
  }

  // 2. Petted / Done / Desk Cheer: curved ^ ^ eyes + rosy blush + open giggle smile
  const isJoyful =
    (interactive && petted && !reducedMotion) ||
    mood === "done" ||
    (mood === "thinking" && interactive && !reducedMotion && deskPhase === "cheer");

  if (isJoyful) {
    return (
      <g>
        <ellipse cx="40" cy="61" rx="4.6" ry="2.5" fill={PALETTE.blushWarm} fillOpacity="0.48" />
        <ellipse cx="80" cy="61" rx="4.6" ry="2.5" fill={PALETTE.blushWarm} fillOpacity="0.48" />

        {/* Smooth curved ^ ^ joyful eyes */}
        <path
          d="M 44 55.2 Q 49 48.4 54 55.2"
          stroke={PALETTE.ink}
          strokeWidth="3.2"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M 66 55.2 Q 71 48.4 76 55.2"
          stroke={PALETTE.ink}
          strokeWidth="3.2"
          strokeLinecap="round"
          fill="none"
        />

        {/* Open giggle smile with cute warm tongue highlight */}
        <path
          d="M 53.5 60.2 Q 60 69.2 66.5 60.2 Z"
          fill={PALETTE.ink}
          stroke={PALETTE.ink}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path d="M 56.5 64.5 Q 60 62.5 63.5 64.5 Q 60 66.8 56.5 64.5 Z" fill={PALETTE.blushWarm} />
      </g>
    );
  }

  // 3. Error: crisp rounded × × eyes + slight worried frown
  if (mood === "error") {
    return (
      <g>
        <path
          d="M 45.2 50.2 L 52.8 57.8 M 52.8 50.2 L 45.2 57.8"
          stroke={PALETTE.ink}
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M 67.2 50.2 L 74.8 57.8 M 74.8 50.2 L 67.2 57.8"
          stroke={PALETTE.ink}
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M 55.2 64.8 Q 60 61.4 64.8 64.8"
          stroke={PALETTE.ink}
          strokeWidth="2.5"
          strokeLinecap="round"
          fill="none"
        />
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

          <rect x="45.3" y="49.5" width="7.4" height="10.2" rx="3.7" fill={PALETTE.ink} />
          <rect x="67.3" y="49.5" width="7.4" height="10.2" rx="3.7" fill={PALETTE.ink} />
          <circle cx="47.7" cy="52.4" r="1.9" fill="#ffffff" />
          <circle cx="69.7" cy="52.4" r="1.9" fill="#ffffff" />
          <circle cx="50.5" cy="56.5" r="0.95" fill="#ffffff" />
          <circle cx="72.5" cy="56.5" r="0.95" fill="#ffffff" />

          <path
            d="M 54.8 61.5 Q 60 66.4 65.2 61.5"
            stroke={PALETTE.ink}
            strokeWidth="2.6"
            strokeLinecap="round"
            fill="none"
          />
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
          stroke={PALETTE.ink}
          strokeWidth="3.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M 75.2 49.6 L 67.4 54.2 L 75.2 58.8"
          stroke={PALETTE.ink}
          strokeWidth="3.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />

        {/* Determined compact mouth */}
        <path
          d="M 56.5 63.2 Q 60 61.5 63.5 63.2"
          stroke={PALETTE.ink}
          strokeWidth="2.4"
          strokeLinecap="round"
          fill="none"
        />
      </g>
    );
  }

  // 5. Approval: attentive eyes glancing slightly toward the amber `!` badge
  if (mood === "approval") {
    return (
      <g>
        <ellipse cx="40.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.42" />
        <ellipse cx="79.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.42" />

        <rect x="47.2" y="48.2" width="7.6" height="10.8" rx="3.8" fill={PALETTE.ink} />
        <rect x="69.2" y="48.2" width="7.6" height="10.8" rx="3.8" fill={PALETTE.ink} />
        <circle cx="52.2" cy="51.1" r="1.95" fill="#ffffff" />
        <circle cx="74.2" cy="51.1" r="1.95" fill="#ffffff" />

        <path
          d="M 56.2 62.8 Q 60 65 63.8 62.8"
          stroke={PALETTE.ink}
          strokeWidth="2.5"
          strokeLinecap="round"
          fill="none"
        />
      </g>
    );
  }

  // 6. Composing: eyes glance down (or up when lookUp) toward the composer pill
  if (mood === "composing") {
    const gazeY = lookUp ? -2.8 : 2.8;
    const blushY = lookUp ? 60 : 62.5;

    return (
      <g>
        <ellipse cx="40.5" cy={blushY} rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.42" />
        <ellipse cx="79.5" cy={blushY} rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.42" />

        <motion.g
          animate={reducedMotion ? { y: gazeY } : { y: gazeY }}
          transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 24 }}
        >
          <rect x="45.3" y="48.8" width="7.4" height="10.4" rx="3.7" fill={PALETTE.ink} />
          <rect x="67.3" y="48.8" width="7.4" height="10.4" rx="3.7" fill={PALETTE.ink} />
          <circle cx="47.6" cy={lookUp ? 51 : 51.8} r="1.9" fill="#ffffff" />
          <circle cx="69.6" cy={lookUp ? 51 : 51.8} r="1.9" fill="#ffffff" />
        </motion.g>

        <path
          d="M 56 62.4 Q 60 65.4 64 62.4"
          stroke={PALETTE.ink}
          strokeWidth="2.4"
          strokeLinecap="round"
          fill="none"
        />
      </g>
    );
  }

  // 7. Ambient idle sleepy: half-lidded peaceful eyes
  if (interactive && !reducedMotion && ambientState === "sleepy") {
    return (
      <g>
        <ellipse cx="40.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.38" />
        <ellipse cx="79.5" cy="61.5" rx="4.2" ry="2.2" fill={PALETTE.blushSky} fillOpacity="0.38" />

        {/* Soft sleepy upper eyelids */}
        <path d="M 44 53.5 Q 49 48.5 54 53.5 Z" fill={PALETTE.visorLid} />
        <path d="M 66 53.5 Q 71 48.5 76 53.5 Z" fill={PALETTE.visorLid} />

        {/* Relaxed half-closed eyes */}
        <path
          d="M 44.2 54.4 Q 49 57.6 53.8 54.4"
          stroke={PALETTE.ink}
          strokeWidth="2.9"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M 66.2 54.4 Q 71 57.6 75.8 54.4"
          stroke={PALETTE.ink}
          strokeWidth="2.9"
          strokeLinecap="round"
          fill="none"
        />

        {/* Peaceful tiny mouth */}
        <path d="M 57 63 Q 60 64.2 63 63" stroke={PALETTE.ink} strokeWidth="2.3" strokeLinecap="round" fill="none" />
      </g>
    );
  }

  // 8. Idle (default): cursor-tracking eyes (±3.5px smooth glide), periodic blink, hover/curious brightened catchlights
  const dx = interactive && !reducedMotion ? clampEyeStep(eyeOffset.x) * 3.5 : 0;
  const dy = interactive && !reducedMotion ? clampEyeStep(eyeOffset.y) * 3.5 : 0;
  const brightened = interactive && !reducedMotion && (hovered || ambientState === "curious");
  const blushFill = brightened ? PALETTE.blushWarm : PALETTE.blushSky;

  return (
    <g>
      <ellipse
        cx="40.5"
        cy={dy > 0 ? 62.3 : 61.5}
        rx="4.2"
        ry="2.3"
        fill={blushFill}
        fillOpacity={brightened ? "0.46" : "0.4"}
      />
      <ellipse
        cx="79.5"
        cy={dy > 0 ? 62.3 : 61.5}
        rx="4.2"
        ry="2.3"
        fill={blushFill}
        fillOpacity={brightened ? "0.46" : "0.4"}
      />

      {/* Smooth cursor-tracking eye group */}
      <motion.g
        animate={reducedMotion ? { x: 0, y: 0 } : { x: dx, y: dy }}
        transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 340, damping: 26, mass: 0.55 }}
      >
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          animate={reducedMotion ? undefined : { scaleY: [1, 1, 0.12, 1, 1] }}
          transition={
            reducedMotion
              ? undefined
              : {
                  duration: 4.8,
                  times: [0, 0.89, 0.93, 0.97, 1],
                  repeat: Infinity,
                  ease: "easeInOut",
                }
          }
        >
          <rect x="45.3" y="48.7" width="7.4" height="10.6" rx="3.7" fill={PALETTE.ink} />
          <rect x="67.3" y="48.7" width="7.4" height="10.6" rx="3.7" fill={PALETTE.ink} />

          {/* Primary glossy white catchlights */}
          <circle cx="47.7" cy="51.6" r={brightened ? 2.1 : 1.85} fill="#ffffff" />
          <circle cx="69.7" cy="51.6" r={brightened ? 2.1 : 1.85} fill="#ffffff" />

          {/* Brightened secondary catchlights on hover / curious */}
          {brightened && (
            <>
              <circle cx="50.5" cy="56" r="1.05" fill="#ffffff" />
              <circle cx="72.5" cy="56" r="1.05" fill="#ffffff" />
            </>
          )}
        </motion.g>
      </motion.g>

      {/* Friendly minimal rounded smile */}
      <path
        d={brightened ? "M 54.6 61.5 Q 60 66.4 65.4 61.5" : "M 55.6 62 Q 60 65.4 64.4 62"}
        stroke={PALETTE.ink}
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />
    </g>
  );
}

/** Smooth cobalt rounded helmet + ear-pods + luminous visor + hovering ✦ crest (`x=26..94, y=30..78`). */
function VectorHeadAndCrest({
  uid,
  mood,
  lookUp = false,
  hovered = false,
  dragging = false,
  petted = false,
  typingActive = false,
  ambientState = "calm",
  deskPhase = "typing",
  eyeOffset = ZERO_EYE_OFFSET,
  interactive = false,
  reducedMotion,
}: {
  uid: string;
  mood: CompanionMood;
  lookUp?: boolean;
  hovered?: boolean;
  dragging?: boolean;
  petted?: boolean;
  typingActive?: boolean;
  ambientState?: AmbientIdleState;
  deskPhase?: DeskPhase;
  eyeOffset?: CompanionEyeOffset;
  interactive?: boolean;
  reducedMotion: boolean;
}) {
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
        petted={petted}
        typingActive={typingActive}
        ambientState={ambientState}
        deskPhase={deskPhase}
        reducedMotion={reducedMotion}
      />

      {/* Sleek navy-cobalt side ear-pods */}
      <rect
        x="19"
        y="45"
        width="11"
        height="19"
        rx="5.5"
        fill={`url(#${uid}-ear)`}
        stroke={PALETTE.ink}
        strokeWidth="3"
      />
      <line
        x1="23.2"
        y1="49"
        x2="23.2"
        y2="56"
        stroke={PALETTE.earHighlight}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />

      <rect
        x="90"
        y="45"
        width="11"
        height="19"
        rx="5.5"
        fill={`url(#${uid}-ear)`}
        stroke={PALETTE.ink}
        strokeWidth="3"
      />
      <line
        x1="96.8"
        y1="49"
        x2="96.8"
        y2="56"
        stroke={PALETTE.earHighlight}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />

      {/* Solid SmartTools Cobalt rounded helmet */}
      <rect
        x="26"
        y="30"
        width="68"
        height="48"
        rx="23"
        fill={`url(#${uid}-body)`}
        stroke={PALETTE.ink}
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
        stroke={PALETTE.earDark}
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
        stroke={PALETTE.earDark}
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
        petted={petted}
        ambientState={ambientState}
        deskPhase={deskPhase}
        eyeOffset={eyeOffset}
        interactive={interactive}
        reducedMotion={reducedMotion}
      />
    </g>
  );
}

/** Cute rounded cobalt arm variants attached cleanly at shoulders. */
function LeftRestingArm({ uid }: { uid: string }) {
  return (
    <g transform="rotate(20 35 83)">
      <rect
        x="26.5"
        y="79.5"
        width="12"
        height="17.5"
        rx="6"
        fill={`url(#${uid}-body)`}
        stroke={PALETTE.ink}
        strokeWidth="3"
      />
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
      <rect
        x="81.5"
        y="79.5"
        width="12"
        height="17.5"
        rx="6"
        fill={`url(#${uid}-body)`}
        stroke={PALETTE.ink}
        strokeWidth="3"
      />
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
      <rect
        x="29.5"
        y="79"
        width="12"
        height="18.5"
        rx="6"
        fill={`url(#${uid}-body)`}
        stroke={PALETTE.ink}
        strokeWidth="3"
      />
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
      <rect
        x="78.5"
        y="79"
        width="12"
        height="18.5"
        rx="6"
        fill={`url(#${uid}-body)`}
        stroke={PALETTE.ink}
        strokeWidth="3"
      />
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
function RunningPetBody({ uid, mood, direction }: { uid: string; mood: CompanionMood; direction: "left" | "right" }) {
  const mirrorTransform = direction === "left" ? "translate(120, 0) scale(-1, 1)" : undefined;

  return (
    <g transform={mirrorTransform}>
      {/* Soft curved motion speed lines trailing behind */}
      <motion.g
        animate={{ opacity: [0.35, 0.9, 0.35], x: [0, -4.5, 0] }}
        transition={{ duration: 0.34, repeat: Infinity, ease: "easeInOut" }}
      >
        <line x1="6" y1="49" x2="21" y2="49" stroke={PALETTE.cobaltTop} strokeWidth="2.8" strokeLinecap="round" />
        <line x1="10" y1="62" x2="23" y2="62" stroke="#38bdf8" strokeWidth="2.4" strokeLinecap="round" />
        <line x1="7" y1="76" x2="19" y2="76" stroke={PALETTE.cobaltMid} strokeWidth="2.6" strokeLinecap="round" />
      </motion.g>

      {/* Running bouncy body leaning forward */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 65%" }}
        animate={{ y: [0, -4.5, 0], rotate: [7, 10, 7] }}
        transition={{ duration: 0.28, repeat: Infinity, ease: "easeInOut" }}
      >
        {/* Back pumping arm */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 20%" }}
          animate={{ rotate: [-36, 36, -36] }}
          transition={{ duration: 0.28, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="40"
            y="78"
            width="11"
            height="17"
            rx="5.5"
            fill={`url(#${uid}-body-back)`}
            stroke={PALETTE.ink}
            strokeWidth="3"
          />
        </motion.g>

        {/* Back striding boot */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 15%" }}
          animate={{ rotate: [34, -32, 34] }}
          transition={{ duration: 0.28, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="46"
            y="95"
            width="14.5"
            height="15.5"
            rx="7"
            fill={`url(#${uid}-body-back)`}
            stroke={PALETTE.ink}
            strokeWidth="3"
          />
        </motion.g>

        {/* Front striding boot */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 15%" }}
          animate={{ rotate: [-32, 36, -32] }}
          transition={{ duration: 0.28, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="61"
            y="95"
            width="15"
            height="15.5"
            rx="7.2"
            fill={`url(#${uid}-boot)`}
            stroke={PALETTE.ink}
            strokeWidth="3"
          />
          <path
            d="M 65 107.2 H 72.5"
            stroke={PALETTE.earHighlight}
            strokeWidth="2"
            strokeOpacity="0.45"
            strokeLinecap="round"
          />
        </motion.g>

        {/* Cobalt torso angled slightly forward */}
        <path
          d="M 43 75 H 79 C 83.5 75 84.5 88 80 96.5 C 77.5 100.5 44.5 100.5 42 96.5 C 37.5 88 38.5 75 43 75 Z"
          fill={`url(#${uid}-body)`}
          stroke={PALETTE.ink}
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <circle cx="64" cy="88.5" r="6.8" fill={PALETTE.earDark} fillOpacity="0.45" />
        <path d={fourPointStarPath(64, 88.5, 4.9, 4.9, 0.12)} fill="#ffffff" />

        {/* 3/4 side-angled helmet & hovering ✦ crest */}
        <g>
          <VectorSparkCrest uid={uid} cx={58} cy={15} rx={10} ry={11} mood={mood} dragging reducedMotion={false} />

          {/* Prominent trailing ear-pod on left */}
          <rect
            x="21"
            y="45"
            width="12"
            height="19.5"
            rx="6"
            fill={`url(#${uid}-ear)`}
            stroke={PALETTE.ink}
            strokeWidth="3"
          />
          <line
            x1="25.5"
            y1="49"
            x2="25.5"
            y2="56.5"
            stroke={PALETTE.earHighlight}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeOpacity="0.7"
          />

          {/* Cobalt helmet */}
          <rect
            x="28"
            y="30"
            width="67"
            height="47.5"
            rx="23"
            fill={`url(#${uid}-body)`}
            stroke={PALETTE.ink}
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
            stroke={PALETTE.earDark}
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
          <rect x="53.5" y="48.5" width="7.4" height="10.4" rx="3.7" transform="rotate(6 57 54)" fill={PALETTE.ink} />
          <rect x="74.5" y="48.5" width="7.4" height="10.4" rx="3.7" transform="rotate(6 78 54)" fill={PALETTE.ink} />
          <circle cx="58.5" cy="51.3" r="1.9" fill="#ffffff" />
          <circle cx="79.5" cy="51.3" r="1.9" fill="#ffffff" />

          <path
            d="M 62.5 61.5 Q 68.5 66.2 74 61.2"
            stroke={PALETTE.ink}
            strokeWidth="2.5"
            strokeLinecap="round"
            fill="none"
          />
        </g>

        {/* Front pumping arm */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 20%" }}
          animate={{ rotate: [38, -34, 38] }}
          transition={{ duration: 0.28, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="72"
            y="78"
            width="11.5"
            height="17.5"
            rx="5.75"
            fill={`url(#${uid}-body)`}
            stroke={PALETTE.ink}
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

/** Standing SmartTools Vector Mascot (`viewBox="0 0 120 120"`). */
function StandingPetSvg({
  uid,
  mood,
  unread,
  lookUp,
  hovered,
  dragging,
  dragTilt,
  dragDirection,
  justDropped,
  petted,
  typingActive,
  eyeOffset,
  reducedMotion,
}: {
  uid: string;
  mood: CompanionMood;
  unread: boolean;
  lookUp: boolean;
  hovered: boolean;
  dragging: boolean;
  dragTilt: number;
  dragDirection: CompanionDragDirection;
  justDropped: boolean;
  petted: boolean;
  typingActive: boolean;
  eyeOffset: CompanionEyeOffset;
  reducedMotion: boolean;
}) {
  const isDragging = dragging && !reducedMotion;
  const isPetted = !isDragging && petted && !reducedMotion;
  const isJustDropped = !isDragging && justDropped && !reducedMotion;
  const isHoverGreeting = !isDragging && !isPetted && !reducedMotion && mood === "idle" && hovered;
  const canRunAmbient = !isDragging && !isPetted && !reducedMotion && mood === "idle" && !hovered;

  const [ambientState, setAmbientState] = useState<AmbientIdleState>("calm");

  useEffect(() => {
    if (!canRunAmbient) return;

    let timerId: number | null = null;
    let stepIndex = 0;

    const scheduleNext = () => {
      const calmDelayMs = 5200 + (stepIndex % 3) * 750;
      timerId = window.setTimeout(() => {
        const nextExpression: AmbientIdleState = stepIndex % 2 === 0 ? "sleepy" : "curious";
        stepIndex += 1;
        setAmbientState(nextExpression);

        const holdMs = nextExpression === "sleepy" ? 2200 : 1400;
        timerId = window.setTimeout(() => {
          setAmbientState("calm");
          scheduleNext();
        }, holdMs);
      }, calmDelayMs);
    };

    scheduleNext();

    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      setAmbientState("calm");
    };
  }, [canRunAmbient]);

  const effectiveAmbientState: AmbientIdleState = canRunAmbient ? ambientState : "calm";
  const clampedTilt = clampDragTilt(dragTilt);

  const outerAnimate = reducedMotion
    ? { rotate: 0, scaleX: 1, scaleY: 1, y: 0 }
    : isDragging
      ? { rotate: clampedTilt, scaleX: 1.06, scaleY: 1.06, y: -4 }
      : isJustDropped
        ? {
            rotate: 0,
            scaleX: [1.12, 0.95, 1.02, 1],
            scaleY: [0.88, 1.06, 0.98, 1],
            y: 0,
          }
        : { rotate: 0, scaleX: 1, scaleY: 1, y: 0 };

  const outerTransition = reducedMotion
    ? { duration: 0 }
    : isDragging
      ? { type: "spring" as const, stiffness: 420, damping: 24, mass: 0.6 }
      : isJustDropped
        ? { duration: 0.36, times: [0, 0.42, 0.74, 1], ease: EASE_OUT }
        : { type: "spring" as const, stiffness: 360, damping: 26 };

  const bodyAnimate = reducedMotion
    ? { y: 0, rotate: mood === "error" ? -5 : 0 }
    : isDragging
      ? { y: [0, -2.5, 0], rotate: 0 }
      : isPetted
        ? { y: [0, -9, 1, -5.5, 0], rotate: [0, -3, 3, -1.5, 0] }
        : mood === "idle"
          ? isHoverGreeting
            ? { y: [-4.5, -6.5, -4.5], rotate: 0 }
            : effectiveAmbientState === "curious"
              ? { y: [0, -6.5, 0.6, -2.8, 0], rotate: [0, -3, 2, 0, 0] }
              : effectiveAmbientState === "sleepy"
                ? { y: [0, 1.5, 0], rotate: 0 }
                : { y: [0, -2.8, 0], rotate: 0 }
          : mood === "composing"
            ? typingActive
              ? { y: lookUp ? [0, -2.4, 0] : [0, 2.4, 0], rotate: 0 }
              : { y: lookUp ? [0, -1.6, 0] : [0, 1.8, 0], rotate: 0 }
            : mood === "approval"
              ? { y: [0, -5.8, 0, -2.8, 0], rotate: [0, -2, 2, 0] }
              : mood === "done"
                ? { y: [0, -8.5, 0.8, -4.8, 0], rotate: [0, -2.5, 2.5, -1, 0] }
                : { y: 0, rotate: [-5, -7, -3.5, -5] };

  const bodyTransition = reducedMotion
    ? { duration: 0 }
    : isDragging
      ? { duration: 0.65, repeat: Infinity, ease: "easeInOut" as const }
      : isPetted
        ? { duration: 0.68, repeat: Infinity, repeatDelay: 0.22, ease: "easeInOut" as const }
        : mood === "idle"
          ? isHoverGreeting
            ? { duration: 1.5, repeat: Infinity, ease: "easeInOut" as const }
            : effectiveAmbientState === "curious"
              ? { duration: 0.85, ease: EASE_OUT }
              : effectiveAmbientState === "sleepy"
                ? { duration: 2.2, ease: "easeInOut" as const }
                : { duration: 3.2, repeat: Infinity, ease: "easeInOut" as const }
          : mood === "composing"
            ? { duration: typingActive ? 0.9 : 2.2, repeat: Infinity, ease: "easeInOut" as const }
            : mood === "approval"
              ? { duration: 0.85, repeat: Infinity, repeatDelay: 1.8, ease: "easeInOut" as const }
              : mood === "done"
                ? { duration: 0.95, repeat: Infinity, repeatDelay: 1.1, ease: "easeInOut" as const }
                : { duration: 0.38, ease: EASE_OUT };

  const headAnimate =
    !isDragging && !isPetted && mood === "composing"
      ? reducedMotion
        ? { y: lookUp ? -1.4 : 1.8, rotate: lookUp ? -2 : 2 }
        : typingActive
          ? lookUp
            ? { y: [-0.8, -3.2, -0.6, -2.4, -0.8], rotate: [-1.5, -3.4, -0.8, -2.6, -1.5] }
            : { y: [1, 3.8, 0.9, 3, 1], rotate: [1.2, 3.4, 0.8, 2.6, 1.2] }
          : lookUp
            ? { y: [-0.8, -2.4, -0.8], rotate: [-1.5, -2.6, -1.5] }
            : { y: [1.2, 3, 1.2], rotate: [1.5, 2.6, 1.5] }
      : { y: 0, rotate: 0 };

  const headTransition =
    !isDragging && !isPetted && mood === "composing" && !reducedMotion
      ? { duration: typingActive ? 0.72 : 2.2, repeat: Infinity, ease: "easeInOut" as const }
      : { duration: reducedMotion ? 0 : 0.2, ease: EASE_OUT };

  const isRunningDrag = isDragging && (dragDirection === "left" || dragDirection === "right");

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 120 120"
      className="h-full w-full overflow-visible drop-shadow-[0_6px_14px_rgba(17,18,20,0.20)]"
      fill="none"
    >
      <MascotDefs uid={uid} mood={mood} />

      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: isDragging ? "50% 55%" : "50% 96%" }}
        animate={outerAnimate}
        transition={outerTransition}
      >
        {isRunningDrag && dragDirection ? (
          <RunningPetBody uid={uid} mood={mood} direction={dragDirection} />
        ) : (
          <motion.g
            style={{ transformBox: "fill-box", transformOrigin: "50% 72%" }}
            animate={bodyAnimate}
            transition={bodyTransition}
          >
            {/* Rounded stubby boots */}
            {isDragging ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "50% 15%" }}
                  animate={{ rotate: [-16, 16, -16], y: [0, 2, 0] }}
                  transition={{ duration: 0.34, repeat: Infinity, ease: "easeInOut" }}
                >
                  <rect
                    x="41"
                    y="98"
                    width="15"
                    height="14.5"
                    rx="7.2"
                    fill={`url(#${uid}-boot)`}
                    stroke={PALETTE.ink}
                    strokeWidth="3"
                  />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "50% 15%" }}
                  animate={{ rotate: [16, -16, 16], y: [2, 0, 2] }}
                  transition={{ duration: 0.34, repeat: Infinity, ease: "easeInOut" }}
                >
                  <rect
                    x="64"
                    y="98"
                    width="15"
                    height="14.5"
                    rx="7.2"
                    fill={`url(#${uid}-boot)`}
                    stroke={PALETTE.ink}
                    strokeWidth="3"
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
                  stroke={PALETTE.ink}
                  strokeWidth="3"
                />
                <path
                  d="M 45.2 108.6 H 51.8"
                  stroke={PALETTE.earHighlight}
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
                  stroke={PALETTE.ink}
                  strokeWidth="3"
                />
                <path
                  d="M 68.2 108.6 H 74.8"
                  stroke={PALETTE.earHighlight}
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
                  animate={{ rotate: [-10, 10, -10] }}
                  transition={{ duration: 0.32, repeat: Infinity, ease: "easeInOut" }}
                >
                  <LeftRaisedArm uid={uid} />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={{ rotate: [10, -10, 10] }}
                  transition={{ duration: 0.32, repeat: Infinity, ease: "easeInOut" }}
                >
                  <RightRaisedArm uid={uid} />
                </motion.g>
              </>
            ) : isPetted ? (
              <>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "82% 78%" }}
                  animate={{ rotate: [0, 18, -12, 16, 0] }}
                  transition={{ duration: 0.65, repeat: Infinity, ease: "easeInOut" }}
                >
                  <LeftRaisedArm uid={uid} />
                </motion.g>
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={{ rotate: [0, -18, 12, -16, 0] }}
                  transition={{ duration: 0.65, repeat: Infinity, ease: "easeInOut" }}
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
            ) : isHoverGreeting ? (
              <>
                <LeftRestingArm uid={uid} />
                <motion.g
                  style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                  animate={{ rotate: [0, -16, 10, -14, 0] }}
                  transition={{ duration: 0.9, repeat: Infinity, repeatDelay: 0.65, ease: "easeInOut" }}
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
            ) : (
              <>
                <LeftRestingArm uid={uid} />
                <RightRestingArm uid={uid} />
              </>
            )}

            {/* Rounded cobalt torso + crisp white 4-point star chest emblem */}
            <path
              d="M 41 75 H 79 C 83.5 75 84.5 89 80 98 C 77.5 102 42.5 102 40 98 C 35.5 89 36.5 75 41 75 Z"
              fill={`url(#${uid}-body)`}
              stroke={PALETTE.ink}
              strokeWidth="3"
              strokeLinejoin="round"
            />
            <path
              d="M 43 78 Q 60 82 77 78"
              stroke={PALETTE.earDark}
              strokeWidth="2.8"
              strokeOpacity="0.45"
              strokeLinecap="round"
              fill="none"
            />
            <circle cx="60" cy="89.5" r="7.4" fill={PALETTE.earDark} fillOpacity="0.46" />
            <path d={fourPointStarPath(60, 89.5, 5.4, 5.4, 0.12)} fill="#ffffff" />

            {/* Head + hovering 4-point star crest (nods gently when composing) */}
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
                petted={isPetted}
                typingActive={typingActive}
                ambientState={effectiveAmbientState}
                eyeOffset={eyeOffset}
                interactive
                reducedMotion={reducedMotion}
              />
            </motion.g>

            {/* Mood badges & sparkles */}
            {!isDragging && mood === "approval" && (
              <VectorAlertBadge tone="amber" cx={101} cy={27} reducedMotion={reducedMotion} />
            )}
            {!isDragging && mood === "error" && (
              <VectorAlertBadge tone="red" cx={101} cy={27} reducedMotion={reducedMotion} />
            )}
            {!isDragging && isPetted && <VectorSparkles tone="petted" reducedMotion={reducedMotion} />}
            {!isDragging && !isPetted && mood === "done" && (
              <VectorSparkles tone="done" reducedMotion={reducedMotion} />
            )}
            {!isDragging && !isPetted && mood === "idle" && unread && (
              <VectorSparkles tone="unread" reducedMotion={reducedMotion} />
            )}
          </motion.g>
        )}
      </motion.g>
    </svg>
  );
}

/** Lively SmartTools Workstation Desk (`viewBox="0 0 136 120"`) for `mood === "thinking"`. */
function ThinkingDeskPetSvg({
  uid,
  justDropped,
  petted,
  reducedMotion,
}: {
  uid: string;
  justDropped: boolean;
  petted: boolean;
  reducedMotion: boolean;
}) {
  const isPetted = petted && !reducedMotion;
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
      <MascotDefs uid={uid} mood="thinking" includeDesk />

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
                ? { y: [0, -6.5, 0.6, -3.5, 0], rotate: [0, -2, 2, 0] }
                : isSmiling
                  ? { y: [0, -1.8, 0], rotate: [0, 1.2, 0] }
                  : { y: [0, -2.4, 0.8, -2.1, 0], rotate: [-1.2, 1.2, -1.2] }
          }
          transition={
            reducedMotion
              ? undefined
              : isCheering
                ? { duration: 0.7, repeat: Infinity, ease: "easeInOut" }
                : isSmiling
                  ? { duration: 1.4, repeat: Infinity, ease: "easeInOut" }
                  : { duration: 0.42, repeat: Infinity, ease: "easeInOut" }
          }
        >
          {/* Seated shoulders peeking behind laptop */}
          <path
            d="M 46 72 H 90 C 95 72 96 84 94 87 H 42 C 40 84 41 72 46 72 Z"
            fill={`url(#${uid}-body)`}
            stroke={PALETTE.ink}
            strokeWidth="3"
            strokeLinejoin="round"
          />

          {/* Cheering raised arms vs rapid typing paws */}
          {isCheering ? (
            <>
              <motion.g
                transform="translate(8, -4)"
                style={{ transformBox: "fill-box", transformOrigin: "82% 78%" }}
                animate={{ rotate: [0, 16, -10, 14, 0] }}
                transition={{ duration: 0.65, repeat: Infinity, ease: "easeInOut" }}
              >
                <LeftRaisedArm uid={uid} />
              </motion.g>
              <motion.g
                transform="translate(8, -4)"
                style={{ transformBox: "fill-box", transformOrigin: "18% 78%" }}
                animate={{ rotate: [0, -16, 10, -14, 0] }}
                transition={{ duration: 0.65, repeat: Infinity, ease: "easeInOut" }}
              >
                <RightRaisedArm uid={uid} />
              </motion.g>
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
                  stroke={PALETTE.ink}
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
                  stroke={PALETTE.ink}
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
              petted={isPetted}
              deskPhase={effectivePhase}
              interactive
              reducedMotion={reducedMotion}
            />
          </g>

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
                stroke={PALETTE.ink}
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
            tone={isPetted ? "petted" : "done"}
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
          <rect
            x="30"
            y="103.5"
            width="76"
            height="6"
            rx="3"
            fill={PALETTE.deskDark}
            stroke={PALETTE.ink}
            strokeWidth="2.6"
          />
          <rect
            x="22"
            y="96"
            width="10.5"
            height="18"
            rx="4.5"
            fill={`url(#${uid}-desk-leg)`}
            stroke={PALETTE.ink}
            strokeWidth="3"
          />
          <rect
            x="103.5"
            y="96"
            width="10.5"
            height="18"
            rx="4.5"
            fill={`url(#${uid}-desk-leg)`}
            stroke={PALETTE.ink}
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
            stroke={PALETTE.ink}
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
          {/* Vibrant SmartTools cobalt #0066ff accent strip */}
          <rect x="20" y="90.2" width="96" height="4" rx="2" fill={PALETTE.cobaltMid} />
          <rect x="25" y="91" width="26" height="1.5" rx="0.75" fill="#60a5fa" fillOpacity="0.88" />
        </g>

        {/* Crisp angled silver laptop with SmartTools #0066ff 4-point star ✦ on the lid */}
        <g>
          {/* Laptop base lip */}
          <rect
            x="36"
            y="82.5"
            width="64"
            height="5"
            rx="2.5"
            fill={PALETTE.deskLight}
            stroke={PALETTE.ink}
            strokeWidth="2.6"
          />

          {/* Angled silver laptop lid */}
          <path
            d="M 45.5 57.5 H 90.5 Q 95 57.5 94.4 62 L 91.5 82 Q 91 84.5 88.2 84.5 H 47.8 Q 45 84.5 44.5 82 L 41.6 62 Q 41 57.5 45.5 57.5 Z"
            fill={`url(#${uid}-laptop)`}
            stroke={PALETTE.ink}
            strokeWidth="3"
            strokeLinejoin="round"
          />
          {/* Subtle glossy diagonal sheen on silver lid */}
          <path d="M 52 59.5 L 62 59.5 L 54.5 82.5 L 48 82.5 Z" fill="#ffffff" fillOpacity="0.48" />
          {/* Tiny SmartTools #0066ff curved 4-point star emblem on the laptop lid */}
          <path d={fourPointStarPath(68, 71, 6.2, 6.4, 0.1)} fill={PALETTE.cobaltMid} />
          <path d={fourPointStarPath(68, 71, 2.2, 2.3, 0.16)} fill="#ffffff" fillOpacity="0.92" />
        </g>
      </motion.g>
    </svg>
  );
}

/** Crisp Retina vector portrait of the cobalt helmet + visor + hovering ✦ star for `size="sm"` (`h-7 w-7`). */
function CompactHeadPetSvg({
  uid,
  mood,
  unread,
  lookUp,
  reducedMotion,
}: {
  uid: string;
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
      <MascotDefs uid={uid} mood={mood} />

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
        {/* Zoomed crisp portrait of helmet + visor + hovering curved ✦ centered cleanly inside 120x120 */}
        <g transform="translate(-18, 4) scale(1.3)">
          <VectorHeadAndCrest uid={uid} mood={mood} lookUp={lookUp} reducedMotion={reducedMotion} />
        </g>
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

export function CanopyPetAvatar({
  mood,
  mode,
  unread = false,
  lookUp = false,
  hovered = false,
  dragging = false,
  dragTilt = 0,
  dragDirection = null,
  justDropped = false,
  petted = false,
  typingActive = false,
  eyeOffset = ZERO_EYE_OFFSET,
  animationLevel = "lively",
  size = "md",
  className,
}: CanopyPetAvatarProps) {
  const osReducedMotion = useReducedMotion() ?? false;
  const prefersReducedMotion = osReducedMotion || animationLevel === "off";
  const allowLively = animationLevel === "lively" && !prefersReducedMotion;
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");

  if (mode === "mini") {
    const dim = size === "sm" ? "h-7 w-7" : "h-10 w-10";
    const glyphSize = size === "sm" ? 18 : 24;
    const sparkFill = MINI_SPARK_FILL[mood];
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
              stroke="var(--primary)"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeDasharray="24 92"
              opacity={0.9}
            />
          </motion.svg>
        )}

        <motion.svg
          aria-hidden="true"
          focusable="false"
          width={glyphSize}
          height={glyphSize}
          viewBox="0 0 32 32"
          fill="none"
          animate={
            prefersReducedMotion
              ? undefined
              : mood === "thinking"
                ? { scale: [1, 1.06, 1] }
                : mood === "done"
                  ? { scale: [1, 1.12, 1] }
                  : mood === "approval"
                    ? { rotate: [0, -6, 6, 0] }
                    : mood === "error"
                      ? { rotate: -6 }
                      : { rotate: 0, scale: 1 }
          }
          transition={
            prefersReducedMotion
              ? undefined
              : mood === "thinking"
                ? { duration: 1.5, repeat: Infinity, ease: "easeInOut" }
                : mood === "approval"
                  ? { duration: 0.9, repeat: Infinity, repeatDelay: 2.4, ease: "easeInOut" }
                  : { duration: 0.32, ease: EASE_OUT }
          }
        >
          {/* Smooth curved SmartTools 4-point star crest (✦) */}
          <path d={fourPointStarPath(16, 5.2, 4.4, 4.6, 0.1)} fill={sparkFill} />
          <circle cx="16" cy="5.2" r="1.1" fill="var(--card)" />

          {/* Clean rounded cobalt/card vector mini helmet & visor */}
          <rect
            x="4.5"
            y="11"
            width="23"
            height="16.5"
            rx="8.25"
            fill="var(--primary)"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <rect x="7" y="13.5" width="18" height="11.5" rx="5.5" fill="var(--card)" />

          {/* Smooth vector mood eyes */}
          {mood === "done" ? (
            <>
              <path
                d="M 10.2 20 Q 12.2 17.4 14.2 20"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M 17.8 20 Q 19.8 17.4 21.8 20"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                fill="none"
              />
            </>
          ) : mood === "error" ? (
            <>
              <path
                d="M 10.6 17.5 L 13.8 20.7 M 13.8 17.5 L 10.6 20.7"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
              <path
                d="M 18.2 17.5 L 21.4 20.7 M 21.4 17.5 L 18.2 20.7"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </>
          ) : mood === "thinking" ? (
            <>
              <path
                d="M 10.6 17.2 L 13.6 19.2 L 10.6 21.2"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
              <path
                d="M 21.4 17.2 L 18.4 19.2 L 21.4 21.2"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </>
          ) : mood === "composing" ? (
            <>
              <circle cx="12.2" cy={lookUp ? 17.8 : 20.6} r="1.8" fill="currentColor" />
              <circle cx="19.8" cy={lookUp ? 17.8 : 20.6} r="1.8" fill="currentColor" />
            </>
          ) : (
            <>
              <rect x="10.7" y="17.2" width="2.8" height="4.1" rx="1.4" fill="currentColor" />
              <rect x="18.5" y="17.2" width="2.8" height="4.1" rx="1.4" fill="currentColor" />
              <circle cx="11.6" cy="18.3" r="0.65" fill="var(--card)" />
              <circle cx="19.4" cy="18.3" r="0.65" fill="var(--card)" />
            </>
          )}
        </motion.svg>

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
  const isInteractiveDragging = size === "md" && dragging && !prefersReducedMotion;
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
        <CompactHeadPetSvg uid={uid} mood={mood} unread={unread} lookUp={lookUp} reducedMotion={prefersReducedMotion} />
      ) : showThinkingDesk ? (
        <ThinkingDeskPetSvg uid={uid} justDropped={justDropped} petted={petted} reducedMotion={prefersReducedMotion} />
      ) : (
        <StandingPetSvg
          uid={uid}
          mood={mood}
          unread={unread}
          lookUp={lookUp}
          hovered={allowLively && hovered}
          dragging={dragging}
          dragTilt={allowLively ? dragTilt : 0}
          dragDirection={dragDirection}
          justDropped={allowLively && justDropped}
          petted={allowLively && petted}
          typingActive={typingActive}
          eyeOffset={eyeOffset}
          reducedMotion={prefersReducedMotion}
        />
      )}
    </span>
  );
}

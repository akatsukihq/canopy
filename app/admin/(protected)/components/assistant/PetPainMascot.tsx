"use client";

import { motion } from "motion/react";
import {
  clampGaze,
  INK,
  type AmbientIdleState,
  type CompanionMood,
  type CompanionPetReaction,
  type CreatureBodyProps,
  type CreatureCompactProps,
  type CreatureDeskProps,
} from "./PetMascotShared.ts";

type PainPowerForm = "base" | "bansho" | "shinra" | "chibaku";

function getPainPowerForm(
  mood: CompanionMood,
  reaction: CompanionPetReaction,
  ambientState: AmbientIdleState,
  deskPhase: "typing" | "smiling" | "cheer" | undefined,
  allowLively: boolean,
  reducedMotion: boolean,
): PainPowerForm {
  if (mood === "done" || reaction === "excited") return "chibaku";
  if (
    reaction === "petted" ||
    deskPhase === "cheer" ||
    (!reducedMotion && allowLively && mood === "idle" && (ambientState === "stretch" || ambientState === "hop"))
  ) {
    return "shinra";
  }
  if (mood === "approval") return "bansho";
  return "base";
}

function PainDefs({ uid }: { uid: string }) {
  return (
    <defs>
      <linearGradient id={`${uid}-pain-skin`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#fae7d7" />
        <stop offset="68%" stopColor="#efccb2" />
        <stop offset="100%" stopColor="#dfb395" />
      </linearGradient>

      <linearGradient id={`${uid}-pain-hair`} x1="20%" y1="0%" x2="80%" y2="100%">
        <stop offset="0%" stopColor="#fed7aa" />
        <stop offset="32%" stopColor="#fb923c" />
        <stop offset="72%" stopColor="#ea580c" />
        <stop offset="100%" stopColor="#9a3412" />
      </linearGradient>

      <linearGradient id={`${uid}-pain-hair-deep`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#ea580c" />
        <stop offset="100%" stopColor="#7c2d12" />
      </linearGradient>

      <linearGradient id={`${uid}-pain-cloak`} x1="38%" y1="0%" x2="62%" y2="100%">
        <stop offset="0%" stopColor="#27272e" />
        <stop offset="48%" stopColor="#141419" />
        <stop offset="100%" stopColor="#09090c" />
      </linearGradient>

      <linearGradient id={`${uid}-pain-collar-red`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#ef4444" />
        <stop offset="52%" stopColor="#dc2626" />
        <stop offset="100%" stopColor="#991b1b" />
      </linearGradient>

      <linearGradient id={`${uid}-pain-plate`} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#f8fafc" />
        <stop offset="38%" stopColor="#cbd5e1" />
        <stop offset="76%" stopColor="#94a3b8" />
        <stop offset="100%" stopColor="#475569" />
      </linearGradient>

      <radialGradient id={`${uid}-pain-rinnegan`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#faf5ff" />
        <stop offset="42%" stopColor="#d8b4fe" />
        <stop offset="78%" stopColor="#a855f7" />
        <stop offset="100%" stopColor="#6b21a8" />
      </radialGradient>

      <radialGradient id={`${uid}-pain-chibaku-core`} cx="40%" cy="36%" r="60%">
        <stop offset="0%" stopColor="#4c1d95" />
        <stop offset="46%" stopColor="#090512" />
        <stop offset="82%" stopColor="#2e1065" />
        <stop offset="100%" stopColor="#a855f7" />
      </radialGradient>

      <radialGradient id={`${uid}-pain-chibaku-halo`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#c084fc" stopOpacity="0.62" />
        <stop offset="55%" stopColor="#7c3aed" stopOpacity="0.28" />
        <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
      </radialGradient>

      <radialGradient id={`${uid}-pain-chakra`} cx="50%" cy="52%" r="52%">
        <stop offset="0%" stopColor="#c084fc" stopOpacity="0.4" />
        <stop offset="58%" stopColor="#7c3aed" stopOpacity="0.16" />
        <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
      </radialGradient>

      <radialGradient id={`${uid}-pain-linked-aura`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#c084fc" stopOpacity="0.32" />
        <stop offset="58%" stopColor="#7c3aed" stopOpacity="0.14" />
        <stop offset="100%" stopColor="#581c87" stopOpacity="0" />
      </radialGradient>

      <radialGradient id={`${uid}-pain-palm-glow`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#f3e8ff" stopOpacity="0.92" />
        <stop offset="45%" stopColor="#a855f7" stopOpacity="0.52" />
        <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
      </radialGradient>

      <linearGradient id={`${uid}-pain-rock`} x1="20%" y1="0%" x2="80%" y2="100%">
        <stop offset="0%" stopColor="#94a3b8" />
        <stop offset="50%" stopColor="#475569" />
        <stop offset="100%" stopColor="#1e293b" />
      </linearGradient>

      <clipPath id={`${uid}-pain-eye-l`}>
        <path d="M 40.2 53.6 Q 47.4 50.8 54.6 54.8 Q 48.2 61.8 41.0 58.9 Z" />
      </clipPath>
      <clipPath id={`${uid}-pain-eye-r`}>
        <path d="M 79.8 53.6 Q 72.6 50.8 65.4 54.8 Q 71.8 61.8 79.0 58.9 Z" />
      </clipPath>
      <clipPath id={`${uid}-pain-eye-err-l`}>
        <path d="M 40.4 55.0 Q 47.4 53.5 54.4 55.6 Q 48.2 60.4 41.2 58.4 Z" />
      </clipPath>
      <clipPath id={`${uid}-pain-eye-err-r`}>
        <path d="M 79.6 55.0 Q 72.6 53.5 65.6 55.6 Q 71.8 60.4 78.8 58.4 Z" />
      </clipPath>
    </defs>
  );
}

/** Signature crimson Akatsuki cloud with crisp white border. */
function AkatsukiCloud({ cx, cy, scale = 1, rotate = 0 }: { cx: number; cy: number; scale?: number; rotate?: number }) {
  return (
    <g transform={`translate(${cx}, ${cy}) rotate(${rotate}) scale(${scale})`}>
      <path
        d="M -6.8 2.2 C -9.8 2.2 -10.2 -1.9 -6.6 -2.6 C -5.8 -6.0 -0.8 -6.5 1.7 -3.9 C 4.9 -5.8 9.2 -3.1 7.8 0.5 C 9.2 2.7 6.6 4.2 3.4 3.7 H -4.8 C -6.1 3.7 -6.8 3.0 -6.8 2.2 Z"
        fill="#dc2626"
        stroke="#ffffff"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path
        d="M -4.2 1.2 C -5.2 0.2 -4.2 -1.5 -2.4 -1.2 C -1.6 -2.7 0.9 -2.5 1.4 -1.0 C 2.9 -1.5 4.4 -0.3 3.7 1.1"
        stroke="#991b1b"
        strokeWidth="0.7"
        strokeLinecap="round"
        fill="none"
        opacity="0.55"
      />
    </g>
  );
}

/** Piercing almond-angled concentric 3-ring Rinnegan eyes with smooth caret gaze, calm blink & narrowed error state. */
function PainRinneganEyes({
  uid,
  mood,
  lookUp,
  hovered,
  dragging,
  power,
  ambientState,
  typingGazeX,
  reducedMotion,
}: {
  uid: string;
  mood: CompanionMood;
  lookUp: boolean;
  hovered: boolean;
  dragging: boolean;
  power: PainPowerForm;
  ambientState: AmbientIdleState;
  typingGazeX: number;
  reducedMotion: boolean;
}) {
  const isError = mood === "error";
  const isSleepy = !reducedMotion && ambientState === "sleepy";
  const isComposing = mood === "composing";
  const isLookingAround = !reducedMotion && mood === "idle" && ambientState === "lookAround" && !hovered;
  const glow = power !== "base" || hovered;

  const gazeX = isError
    ? 0
    : isComposing && !reducedMotion
      ? clampGaze(typingGazeX) * 2.5
      : mood === "approval"
        ? 1.5
        : 0;
  const gazeY = isError ? 0.3 : isComposing ? (lookUp ? -1.3 : 1.3) : mood === "thinking" ? 0.8 : 0;

  if (isSleepy) {
    return (
      <g>
        {/* Relaxed brows */}
        <path
          d="M 40.5 51.0 Q 47.2 50.0 53.8 52.0"
          stroke="#7c2d12"
          strokeWidth="1.65"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M 79.5 51.0 Q 72.8 50.0 66.2 52.0"
          stroke="#7c2d12"
          strokeWidth="1.65"
          strokeLinecap="round"
          fill="none"
        />
        {/* Calm closed eyelids */}
        <path d="M 41.2 56.6 Q 47.4 59.2 53.4 56.8" stroke={INK} strokeWidth="2.3" strokeLinecap="round" fill="none" />
        <path d="M 78.8 56.6 Q 72.6 59.2 66.6 56.8" stroke={INK} strokeWidth="2.3" strokeLinecap="round" fill="none" />
      </g>
    );
  }

  const renderRinneganIris = (cx: number, cy: number) => (
    <g>
      <circle cx={cx} cy={cy} r="4.9" fill={`url(#${uid}-pain-rinnegan)`} stroke="#4c1d95" strokeWidth="0.9" />
      {/* 3 crisp concentric Rinnegan rings */}
      <circle cx={cx} cy={cy} r="3.85" fill="none" stroke="#3b0764" strokeWidth="0.82" />
      <circle cx={cx} cy={cy} r="2.75" fill="none" stroke="#3b0764" strokeWidth="0.82" />
      <circle cx={cx} cy={cy} r="1.68" fill="none" stroke="#3b0764" strokeWidth="0.78" />
      {/* Pinpoint pupil + white specular glint */}
      <circle cx={cx} cy={cy} r="0.85" fill={INK} />
      <circle cx={cx - 1.35} cy={cy - 1.45} r="0.85" fill="#ffffff" fillOpacity="0.94" />
    </g>
  );

  const gazeAnimate = reducedMotion
    ? { x: 0, y: gazeY }
    : isLookingAround
      ? { x: [0, -2.1, -2.1, 2.1, 2.1, 0], y: 0 }
      : { x: gazeX, y: gazeY };

  const gazeTransition = reducedMotion
    ? { duration: 0 }
    : isLookingAround
      ? { duration: 2.15, times: [0, 0.18, 0.42, 0.62, 0.85, 1], ease: "easeInOut" as const }
      : { type: "spring" as const, stiffness: 300, damping: 26, mass: 0.45 };

  if (isError) {
    return (
      <g>
        {/* Stoic furrowed brows */}
        <path d="M 40.0 52.0 L 54.6 54.2" stroke="#7c2d12" strokeWidth="1.9" strokeLinecap="round" />
        <path d="M 80.0 52.0 L 65.4 54.2" stroke="#7c2d12" strokeWidth="1.9" strokeLinecap="round" />

        {/* Calm stoic narrowed Rinnegan eyes */}
        <path
          d="M 40.4 55.0 Q 47.4 53.5 54.4 55.6 Q 48.2 60.4 41.2 58.4 Z"
          fill="#ede9fe"
          stroke={INK}
          strokeWidth="1.85"
          strokeLinejoin="round"
        />
        <path
          d="M 79.6 55.0 Q 72.6 53.5 65.6 55.6 Q 71.8 60.4 78.8 58.4 Z"
          fill="#ede9fe"
          stroke={INK}
          strokeWidth="1.85"
          strokeLinejoin="round"
        />

        <g clipPath={`url(#${uid}-pain-eye-err-l)`}>{renderRinneganIris(47.4, 56.9)}</g>
        <g clipPath={`url(#${uid}-pain-eye-err-r)`}>{renderRinneganIris(72.6, 56.9)}</g>

        <path d="M 39.8 54.8 L 54.8 55.8" stroke={INK} strokeWidth="2.35" strokeLinecap="round" />
        <path d="M 80.2 54.8 L 65.2 55.8" stroke={INK} strokeWidth="2.35" strokeLinecap="round" />

        {/* Brief fading purple chakra-rod spark near right temple/piercing */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          animate={reducedMotion ? { opacity: 0.72 } : { opacity: [0, 0.95, 0.5, 0], scale: [0.82, 1.08, 0.96, 0.85] }}
          transition={
            reducedMotion ? undefined : { duration: 2.2, repeat: Infinity, repeatDelay: 1.1, ease: "easeInOut" }
          }
        >
          <circle cx="88.5" cy="57.5" r="5.5" fill="#a855f7" fillOpacity="0.28" />
          <path
            d="M 88.5 51.8 Q 89.2 56.8 94.2 57.5 Q 89.2 58.2 88.5 63.2 Q 87.8 58.2 82.8 57.5 Q 87.8 56.8 88.5 51.8 Z"
            fill="#e9d5ff"
            stroke="#9333ea"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
          <path
            d="M 84.2 53.5 L 86.2 55.2 M 92.6 61.5 L 90.8 59.8"
            stroke="#c084fc"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </motion.g>
      </g>
    );
  }

  return (
    <g>
      {/* Calm angled Deva Path brows */}
      <path
        d={power === "chibaku" ? "M 40.0 50.8 L 54.8 53.0" : "M 40.4 51.0 L 54.4 52.6"}
        stroke="#7c2d12"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d={power === "chibaku" ? "M 80.0 50.8 L 65.2 53.0" : "M 79.6 51.0 L 65.6 52.6"}
        stroke="#7c2d12"
        strokeWidth="1.75"
        strokeLinecap="round"
      />

      {/* Subtle violet Rinnegan aura glow on hover or active powerup */}
      {glow && (
        <g opacity={power === "chibaku" ? 0.5 : 0.36}>
          <ellipse cx="47.4" cy="56.5" rx="7.6" ry="5.6" fill="#a855f7" />
          <ellipse cx="72.6" cy="56.5" rx="7.6" ry="5.6" fill="#a855f7" />
        </g>
      )}

      {/* Slow natural 5.4s blink */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={reducedMotion || isComposing || dragging ? undefined : { scaleY: [1, 1, 0.08, 1, 1] }}
        transition={
          reducedMotion || isComposing || dragging
            ? undefined
            : { duration: 5.4, times: [0, 0.9, 0.935, 0.97, 1], repeat: Infinity, ease: "easeInOut" }
        }
      >
        {/* Piercing almond lavender-tinted eye contours */}
        <path
          d="M 40.2 53.6 Q 47.4 50.8 54.6 54.8 Q 48.2 61.8 41.0 58.9 Z"
          fill="#ede9fe"
          stroke={INK}
          strokeWidth="1.85"
          strokeLinejoin="round"
        />
        <path
          d="M 79.8 53.6 Q 72.6 50.8 65.4 54.8 Q 71.8 61.8 79.0 58.9 Z"
          fill="#ede9fe"
          stroke={INK}
          strokeWidth="1.85"
          strokeLinejoin="round"
        />

        {/* Smooth gaze-tracking concentric Rinnegan irises clipped cleanly inside eyelids */}
        <g clipPath={`url(#${uid}-pain-eye-l)`}>
          <motion.g animate={gazeAnimate} transition={gazeTransition}>
            {renderRinneganIris(47.4, 56.6)}
          </motion.g>
        </g>
        <g clipPath={`url(#${uid}-pain-eye-r)`}>
          <motion.g animate={gazeAnimate} transition={gazeTransition}>
            {renderRinneganIris(72.6, 56.6)}
          </motion.g>
        </g>

        {/* Crisp dark upper lash lines */}
        <path d="M 39.8 53.4 Q 47.4 51.0 55.0 55.0" stroke={INK} strokeWidth="2.35" strokeLinecap="round" fill="none" />
        <path d="M 80.2 53.4 Q 72.6 51.0 65.0 55.0" stroke={INK} strokeWidth="2.35" strokeLinecap="round" fill="none" />
      </motion.g>
    </g>
  );
}

/**
 * Serene, commanding Deva Path jutsu FX (ZERO character vibration):
 * - `"shinra"`: 3 staggered expanding concentric gravity shockwaves (1.7s easeOut) + radial pressure distortion arcs
 * - `"bansho"`: Inward-contracting violet gravity rings & pull arcs converging on his extended right palm (1.6s)
 * - `"chibaku"`: Overhead dark-violet singularity (cx=60, cy=12), rotating dashed accretion ring (4.5s),
 *   rising purple gravity filaments, smoothly floating rock boulders (2.4s), + triumphant planetary shock-halo on done!
 */
function PainPowerEffects({
  uid,
  power,
  mood,
  reducedMotion,
}: {
  uid: string;
  power: PainPowerForm;
  mood: CompanionMood;
  reducedMotion: boolean;
}) {
  if (power === "base") return null;

  if (power === "shinra") {
    return (
      <g>
        {/* Violet atmospheric repulsion field */}
        <ellipse cx="60" cy="68" rx="46" ry="48" fill={`url(#${uid}-pain-chakra)`} />

        {/* 3 staggered expanding violet/white concentric gravity shockwaves */}
        {[0, 0.56, 1.12].map((delay, idx) => (
          <motion.circle
            key={idx}
            cx="60"
            cy="68"
            r="34"
            fill="none"
            stroke={idx === 1 ? "#f5f3ff" : idx === 0 ? "#c084fc" : "#a855f7"}
            strokeWidth={idx === 1 ? "2.1" : "2.7"}
            opacity={reducedMotion ? 0.42 - idx * 0.1 : undefined}
            animate={reducedMotion ? undefined : { scale: [0.42, 1.56], opacity: [0.9, 0] }}
            transition={reducedMotion ? undefined : { duration: 1.7, delay, repeat: Infinity, ease: "easeOut" }}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          />
        ))}

        {/* Crisp radial pressure distortion arcs */}
        <motion.g
          stroke="#e9d5ff"
          strokeWidth="1.9"
          strokeLinecap="round"
          fill="none"
          opacity={reducedMotion ? 0.5 : undefined}
          animate={reducedMotion ? undefined : { scale: [0.76, 1.3], opacity: [0, 0.85, 0] }}
          transition={reducedMotion ? undefined : { duration: 1.7, delay: 0.28, repeat: Infinity, ease: "easeOut" }}
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        >
          <path d="M 22 46 Q 16 62 20 79" />
          <path d="M 98 46 Q 104 62 100 79" />
          <path d="M 38 26 Q 60 19 82 26" />
          <path d="M 34 104 Q 60 112 86 104" />
        </motion.g>
      </g>
    );
  }

  if (power === "bansho") {
    return (
      <g>
        {/* Subtle violet Rinnegan aura behind Pain */}
        <ellipse cx="64" cy="68" rx="42" ry="44" fill={`url(#${uid}-pain-chakra)`} opacity="0.72" />

        {/* Inward-contracting violet gravity rings pulling attention to his extended right palm (109.8, 75.2) */}
        {[0, 0.53, 1.06].map((delay, idx) => (
          <motion.circle
            key={idx}
            cx="109.8"
            cy="75.2"
            r="21"
            fill="none"
            stroke={idx === 1 ? "#f3e8ff" : "#c084fc"}
            strokeWidth={idx === 1 ? "1.8" : "2.3"}
            opacity={reducedMotion ? 0.52 - idx * 0.14 : undefined}
            animate={reducedMotion ? undefined : { scale: [1.45, 0.24], opacity: [0, 0.88, 0.18] }}
            transition={reducedMotion ? undefined : { duration: 1.6, delay, repeat: Infinity, ease: "easeIn" }}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          />
        ))}

        {/* Inward-pulling curved gravity arcs converging onto his palm */}
        <motion.circle
          cx="109.8"
          cy="75.2"
          r="25"
          fill="none"
          stroke="#e9d5ff"
          strokeWidth="1.85"
          strokeLinecap="round"
          strokeDasharray="18 14 14 16 16 18"
          opacity={reducedMotion ? 0.55 : undefined}
          animate={reducedMotion ? undefined : { scale: [1.38, 0.34], opacity: [0, 0.88, 0], rotate: [0, -24] }}
          transition={reducedMotion ? undefined : { duration: 1.6, delay: 0.24, repeat: Infinity, ease: "easeIn" }}
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        />
      </g>
    );
  }

  // CHIBAKU TENSEI (Planetary Devastation) — overhead black-violet singularity + accretion ring + rising filaments + orbiting rocks
  const isDoneTriumph = mood === "done";

  return (
    <g>
      <ellipse cx="60" cy="54" rx="52" ry="54" fill={`url(#${uid}-pain-chakra)`} />

      {/* Extra triumphant planetary shock-halo on mood === "done" */}
      {isDoneTriumph && (
        <g>
          <circle cx="60" cy="12" r="22" fill="#e9d5ff" fillOpacity="0.16" />
          {[0, 1.1].map((delay, idx) => (
            <motion.circle
              key={idx}
              cx="60"
              cy="12"
              r="19"
              fill="none"
              stroke={idx === 0 ? "#f5f3ff" : "#c084fc"}
              strokeWidth={idx === 0 ? "2.1" : "1.8"}
              opacity={reducedMotion ? 0.45 - idx * 0.15 : undefined}
              animate={reducedMotion ? undefined : { scale: [0.78, 1.54], opacity: [0.85, 0] }}
              transition={reducedMotion ? undefined : { duration: 2.2, delay, repeat: Infinity, ease: "easeOut" }}
              style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            />
          ))}
        </g>
      )}

      {/* Slowly rotating dashed purple accretion ring (4.5s) */}
      <motion.circle
        cx="60"
        cy="12"
        r="16.5"
        fill="none"
        stroke="#c084fc"
        strokeWidth="1.75"
        strokeDasharray="6 4.5"
        animate={reducedMotion ? undefined : { rotate: [0, 360] }}
        transition={reducedMotion ? undefined : { duration: 4.5, repeat: Infinity, ease: "linear" }}
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
      />

      {/* Counter-rotating faint inner accretion arc */}
      <motion.circle
        cx="60"
        cy="12"
        r="12.6"
        fill="none"
        stroke="#e9d5ff"
        strokeWidth="1.15"
        strokeDasharray="4 6"
        opacity="0.7"
        animate={reducedMotion ? undefined : { rotate: [360, 0] }}
        transition={reducedMotion ? undefined : { duration: 6.2, repeat: Infinity, ease: "linear" }}
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
      />

      {/* Overhead black-violet gravitational singularity orb (cx=60, cy=12) */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={reducedMotion ? undefined : { scale: [0.97, 1.05, 0.97] }}
        transition={reducedMotion ? undefined : { duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
      >
        <circle cx="60" cy="12" r="14" fill={`url(#${uid}-pain-chibaku-halo)`} />
        <circle cx="60" cy="12" r="8.4" fill={`url(#${uid}-pain-chibaku-core)`} stroke="#e9d5ff" strokeWidth="1.5" />
        <circle cx="60" cy="12" r="5.2" fill="#090512" fillOpacity="0.82" />
        <path
          d="M 55.2 9.4 A 5.8 5.8 0 0 1 61.8 6.5"
          stroke="#f5f3ff"
          strokeWidth="1.3"
          strokeLinecap="round"
          fill="none"
          opacity="0.82"
        />
      </motion.g>

      {/* Rising violet gravity filaments pulling earth skyward */}
      {!reducedMotion && (
        <>
          <motion.g
            stroke="#c084fc"
            strokeWidth="1.5"
            strokeLinecap="round"
            fill="none"
            animate={{ y: [8, -11], opacity: [0, 0.78, 0] }}
            transition={{ duration: 2.0, repeat: Infinity, ease: "easeOut" }}
          >
            <path d="M 22 68 Q 28 50 38 33" />
            <path d="M 98 68 Q 92 50 82 33" />
          </motion.g>
          <motion.g
            stroke="#e9d5ff"
            strokeWidth="1.25"
            strokeLinecap="round"
            fill="none"
            animate={{ y: [10, -10], opacity: [0, 0.65, 0] }}
            transition={{ duration: 2.0, delay: 1.0, repeat: Infinity, ease: "easeOut" }}
          >
            <path d="M 14 88 Q 20 72 28 56" />
            <path d="M 106 88 Q 100 72 92 56" />
          </motion.g>
        </>
      )}

      {/* Smoothly floating shattered rock boulders (2.4s smooth float, ZERO jitter) */}
      <motion.g
        animate={reducedMotion ? undefined : { y: [4.5, -5.5, 4.5] }}
        transition={reducedMotion ? undefined : { duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
      >
        {/* Upper-left shattered boulder */}
        <polygon
          points="13,44 20,38 25,44 21,50 15,49"
          fill={`url(#${uid}-pain-rock)`}
          stroke={INK}
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
        <polygon points="15,43 20,39.5 22.5,43.5" fill="#cbd5e1" fillOpacity="0.48" />

        {/* Upper-right shattered boulder */}
        <polygon
          points="95,41 103,36 108,43 103,48 96,46"
          fill={`url(#${uid}-pain-rock)`}
          stroke={INK}
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
        <polygon points="97,41 102.5,37.8 105,42" fill="#cbd5e1" fillOpacity="0.45" />
      </motion.g>

      <motion.g
        animate={reducedMotion ? undefined : { y: [-4, 5, -4] }}
        transition={reducedMotion ? undefined : { duration: 2.7, repeat: Infinity, ease: "easeInOut" }}
      >
        {/* Lower-left earth chunk */}
        <polygon
          points="16,76 23,71 27,78 21,82 16,80"
          fill={`url(#${uid}-pain-rock)`}
          stroke={INK}
          strokeWidth="1.55"
          strokeLinejoin="round"
        />
        {/* Lower-right earth chunk */}
        <polygon
          points="93,74 101,70 105,77 99,81 94,79"
          fill={`url(#${uid}-pain-rock)`}
          stroke={INK}
          strokeWidth="1.55"
          strokeLinejoin="round"
        />
        {/* Small high orbiting shards near singularity */}
        <polygon
          points="34,21 38,18 40,22 36,24"
          fill="#64748b"
          stroke={INK}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <polygon
          points="81,20 85,17 87,21 83,23"
          fill="#475569"
          stroke={INK}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
      </motion.g>
    </g>
  );
}

/** Iconic Deva Path head: spiky orange-copper hair, Amegakure slashed headband, 3-ring Rinnegan, 6 nose + 2 lip studs. */
function PainHead({
  uid,
  power,
  mood,
  lookUp,
  hovered,
  dragging,
  ambientState,
  typingGazeX,
  reducedMotion,
}: {
  uid: string;
  power: PainPowerForm;
  mood: CompanionMood;
  lookUp: boolean;
  hovered: boolean;
  dragging: boolean;
  ambientState: AmbientIdleState;
  typingGazeX: number;
  reducedMotion: boolean;
}) {
  return (
    <g>
      {/* Sharp spiky orange-copper Deva Path hair silhouette (crown clear below Chibaku orb at cy=12) */}
      <path
        d="M 27 56 L 16 46 L 25 40 L 18 28 L 35 31 L 41 19 L 53 26 L 60 18 L 68 26 L 80 19 L 84 31 L 102 28 L 95 40 L 104 46 L 93 56 Z"
        fill={`url(#${uid}-pain-hair)`}
        stroke={INK}
        strokeWidth="2.75"
        strokeLinejoin="round"
      />
      {/* Deeper copper inner shadow pockets under crown spikes */}
      <path
        d="M 28 53 L 22 46 L 29 43 L 25 33 L 36 35 L 84 35 L 95 33 L 91 43 L 98 46 L 92 53 Z"
        fill={`url(#${uid}-pain-hair-deep)`}
        opacity="0.35"
      />
      {/* Glossy copper hair facet highlights */}
      <g fill="#ffedd5" fillOpacity="0.62">
        <path d="M 42 23 L 48 30 L 43 31 Z" />
        <path d="M 60 21 L 64 29 L 58 29 Z" />
        <path d="M 78 23 L 76 31 L 72 29 Z" />
        <path d="M 24 31 L 31 35 L 28 38 Z" />
        <path d="M 96 31 L 92 38 L 89 35 Z" />
      </g>

      {/* Subtle anime ears with tiny dark chakra stud accents */}
      <path
        d="M 33.5 52 C 30.2 52 30.2 60 34.2 60.5"
        fill={`url(#${uid}-pain-skin)`}
        stroke={INK}
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M 86.5 52 C 89.8 52 89.8 60 85.8 60.5"
        fill={`url(#${uid}-pain-skin)`}
        stroke={INK}
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <circle cx="32.2" cy="57.6" r="1.0" fill={INK} />
      <circle cx="87.8" cy="57.6" r="1.0" fill={INK} />

      {/* Sharp stoic anime face */}
      <path
        d="M 34 46 C 34 35 45 31 60 31 C 75 31 86 35 86 46 C 86 60 76 71.5 60 74.5 C 44 71.5 34 60 34 46 Z"
        fill={`url(#${uid}-pain-skin)`}
        stroke={INK}
        strokeWidth="2.75"
        strokeLinejoin="round"
      />
      {/* Subtle chin/jaw contour highlight */}
      <path
        d="M 48 70.2 Q 60 73.2 72 70.2"
        stroke="#d4a382"
        strokeWidth="1.15"
        strokeLinecap="round"
        fill="none"
        opacity="0.55"
      />

      {/* Dark charcoal Amegakure (Hidden Rain) headband */}
      <path d="M 34 42.5 Q 60 37.8 86 42.5 V 48.8 Q 60 44.2 34 48.8 Z" fill="#18181b" stroke={INK} strokeWidth="2.05" />
      {/* Brushed-steel headband plate */}
      <rect
        x="42.5"
        y="38.8"
        width="35"
        height="9.4"
        rx="2.3"
        fill={`url(#${uid}-pain-plate)`}
        stroke={INK}
        strokeWidth="1.9"
      />
      {/* Subtle metallic bevel highlight + corner rivets */}
      <line
        x1="45"
        y1="40.5"
        x2="75"
        y2="40.5"
        stroke="#ffffff"
        strokeWidth="0.9"
        strokeOpacity="0.65"
        strokeLinecap="round"
      />
      <circle cx="45.2" cy="43.5" r="0.85" fill="#475569" />
      <circle cx="74.8" cy="43.5" r="0.85" fill="#475569" />

      {/* 4 crisp vertical Hidden Rain bars (||||) */}
      <g stroke="#334155" strokeWidth="1.35" strokeLinecap="round">
        <line x1="54.3" y1="40.9" x2="54.3" y2="46.1" />
        <line x1="58.1" y1="40.9" x2="58.1" y2="46.1" />
        <line x1="61.9" y1="40.9" x2="61.9" y2="46.1" />
        <line x1="65.7" y1="40.9" x2="65.7" y2="46.1" />
      </g>
      {/* Iconic rogue-ninja horizontal slash across the Hidden Rain plate */}
      <line x1="46.8" y1="43.5" x2="73.2" y2="43.5" stroke={INK} strokeWidth="2.15" strokeLinecap="round" />

      {/* Layered choppy spiky orange bangs framing headband (keeping plate bars & slash crystal clear) */}
      <path
        d="M 31.5 49 L 36.5 39.5 L 41.8 44.2 L 45.8 36.2 L 51.8 40.4 L 56.2 34.5 L 60 39.2 L 64.2 34.5 L 68.5 40.4 L 74.2 36.2 L 78.2 44.2 L 83.5 39.5 L 88.5 49 L 86 34.5 Q 60 27.5 34 34.5 Z"
        fill={`url(#${uid}-pain-hair)`}
        stroke={INK}
        strokeWidth="2.15"
        strokeLinejoin="round"
      />

      {/* Concentric almond Rinnegan eyes */}
      <PainRinneganEyes
        uid={uid}
        mood={mood}
        lookUp={lookUp}
        hovered={hovered}
        dragging={dragging}
        power={power}
        ambientState={ambientState}
        typingGazeX={typingGazeX}
        reducedMotion={reducedMotion}
      />

      {/* Subtle anime nose bridge shadow */}
      <path
        d="M 60 58.6 L 59.4 62.6 L 60.8 62.9"
        stroke="#c89575"
        strokeWidth="1.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />

      {/* Authentic Deva Path chakra-rod piercings: 6 dark-steel nose-bridge studs (3 per side) + 2 lower-lip studs */}
      <g>
        {[
          { cx: 53.6, cy: 60.7, r: 1.05 },
          { cx: 56.3, cy: 61.1, r: 1.02 },
          { cx: 58.8, cy: 61.4, r: 0.95 },
          { cx: 61.2, cy: 61.4, r: 0.95 },
          { cx: 63.7, cy: 61.1, r: 1.02 },
          { cx: 66.4, cy: 60.7, r: 1.05 },
          { cx: 56.3, cy: 70.0, r: 1.15 },
          { cx: 63.7, cy: 70.0, r: 1.15 },
        ].map((stud, idx) => (
          <g key={idx}>
            <circle cx={stud.cx} cy={stud.cy} r={stud.r} fill="#18181b" stroke={INK} strokeWidth="0.35" />
            <circle cx={stud.cx - 0.3} cy={stud.cy - 0.3} r={stud.r * 0.34} fill="#94a3b8" fillOpacity="0.85" />
          </g>
        ))}
      </g>

      {/* Calm stoic mouth */}
      <path
        d={
          power === "chibaku"
            ? "M 55.6 67.2 Q 60 66.0 64.4 67.2"
            : mood === "error"
              ? "M 56.2 67.4 Q 60 66.8 63.8 67.4"
              : "M 56.0 67.0 H 64.0"
        }
        stroke={INK}
        strokeWidth="2.05"
        strokeLinecap="round"
        fill="none"
      />
    </g>
  );
}

/** Outstretched left Akatsuki sleeve with crimson inner cuff & open palm (Shinra Tensei). */
function LeftOutstretchedSleeve({ uid, reducedMotion }: { uid: string; reducedMotion: boolean }) {
  return (
    <motion.g
      style={{ transformBox: "fill-box", transformOrigin: "88% 55%" }}
      animate={reducedMotion ? undefined : { rotate: [0, 2.6, 0] }}
      transition={reducedMotion ? undefined : { duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
    >
      <path
        d="M 38 76 L 13 69 L 10.5 81.5 L 36 90 Z"
        fill={`url(#${uid}-pain-cloak)`}
        stroke={INK}
        strokeWidth="2.65"
        strokeLinejoin="round"
      />
      {/* Vibrant crimson inner cuff */}
      <path
        d="M 13.5 70.5 L 11.4 80.5 L 15.2 81.2 L 16.8 71.2 Z"
        fill={`url(#${uid}-pain-collar-red)`}
        stroke={INK}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Open commanding palm */}
      <circle cx="10.2" cy="75.2" r="4.3" fill={`url(#${uid}-pain-skin)`} stroke={INK} strokeWidth="2.05" />
      <circle cx="9.6" cy="75.0" r="6.4" fill={`url(#${uid}-pain-palm-glow)`} opacity="0.55" />
    </motion.g>
  );
}

/** Outstretched right Akatsuki sleeve with crimson inner cuff & open palm (Shinra Tensei & Bansho Ten'in). */
function RightOutstretchedSleeve({
  uid,
  glowIntensity,
  reducedMotion,
}: {
  uid: string;
  glowIntensity: "shinra" | "bansho";
  reducedMotion: boolean;
}) {
  return (
    <motion.g
      style={{ transformBox: "fill-box", transformOrigin: "12% 55%" }}
      animate={reducedMotion ? undefined : { rotate: glowIntensity === "bansho" ? [0, -1.8, 0] : [0, -2.6, 0] }}
      transition={
        reducedMotion
          ? undefined
          : { duration: glowIntensity === "bansho" ? 2.4 : 2.2, repeat: Infinity, ease: "easeInOut" }
      }
    >
      <path
        d="M 82 76 L 107 69 L 109.5 81.5 L 84 90 Z"
        fill={`url(#${uid}-pain-cloak)`}
        stroke={INK}
        strokeWidth="2.65"
        strokeLinejoin="round"
      />
      {/* Vibrant crimson inner cuff */}
      <path
        d="M 106.5 70.5 L 108.6 80.5 L 104.8 81.2 L 103.2 71.2 Z"
        fill={`url(#${uid}-pain-collar-red)`}
        stroke={INK}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Glowing violet chakra aura around open palm */}
      <motion.circle
        cx="109.8"
        cy="75.2"
        r={glowIntensity === "bansho" ? 11 : 7}
        fill={`url(#${uid}-pain-palm-glow)`}
        animate={
          reducedMotion ? undefined : { scale: glowIntensity === "bansho" ? [0.9, 1.16, 0.9] : [0.94, 1.08, 0.94] }
        }
        transition={reducedMotion ? undefined : { duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
      />
      {/* Open commanding palm */}
      <circle cx="109.8" cy="75.2" r="4.3" fill={`url(#${uid}-pain-skin)`} stroke={INK} strokeWidth="2.05" />
    </motion.g>
  );
}

export function PainBody({
  uid,
  mood,
  lookUp,
  hovered,
  dragging,
  dragDirection,
  reaction,
  ambientState,
  typingGazeX,
  allowLively,
  reducedMotion,
}: CreatureBodyProps) {
  const power = getPainPowerForm(mood, reaction, ambientState, undefined, allowLively, reducedMotion);
  const isLevitating = power !== "base" || hovered || dragging;

  // Smooth Akatsuki cloak levitation glide when dragged horizontally (0.95s glide, ZERO jitter)
  if (dragging && !reducedMotion && (dragDirection === "left" || dragDirection === "right")) {
    const mirror = dragDirection === "left" ? "translate(120, 0) scale(-1, 1)" : undefined;
    return (
      <g transform={mirror}>
        <PainDefs uid={uid} />

        {/* Sleek purple & crimson wind trails */}
        <motion.g
          animate={{ opacity: [0.35, 0.9, 0.35], x: [0, -6, 0] }}
          transition={{ duration: 0.95, repeat: Infinity, ease: "easeInOut" }}
        >
          <path d="M 3 58 Q 13 56 22 58" stroke="#c084fc" strokeWidth="2.6" strokeLinecap="round" fill="none" />
          <path d="M 7 74 Q 17 72 26 74" stroke="#dc2626" strokeWidth="2.3" strokeLinecap="round" fill="none" />
          <path d="M 2 90 Q 11 89 19 91" stroke="#a855f7" strokeWidth="1.9" strokeLinecap="round" fill="none" />
        </motion.g>

        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 60%" }}
          animate={{ y: [0, -3.2, 0], rotate: [6, 8.5, 6] }}
          transition={{ duration: 0.95, repeat: Infinity, ease: "easeInOut" }}
        >
          {/* Flowing obsidian Akatsuki cloak */}
          <path
            d="M 38 71 H 79 L 87 104 C 66 99 45 107 19 99 C 29 89 35 81 38 71 Z"
            fill={`url(#${uid}-pain-cloak)`}
            stroke={INK}
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          {/* Crimson inner collar lining */}
          <path
            d="M 38 69 L 47 79 H 74 L 81 69 L 76 75 H 43 Z"
            fill={`url(#${uid}-pain-collar-red)`}
            stroke={INK}
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <path d="M 55 80 L 42 101" stroke="#27272e" strokeWidth="1.8" strokeLinecap="round" />
          <AkatsukiCloud cx={48} cy={89} scale={0.92} rotate={-6} />
          <AkatsukiCloud cx={70} cy={93} scale={0.78} rotate={4} />

          <g transform="translate(6, -1) scale(0.92)">
            <PainHead
              uid={uid}
              power="shinra"
              mood={mood}
              lookUp={false}
              hovered
              dragging
              ambientState="calm"
              typingGazeX={0.65}
              reducedMotion={false}
            />
          </g>
        </motion.g>
      </g>
    );
  }

  return (
    <g>
      <PainDefs uid={uid} />

      {/* Ground levitation shadow when hovering or channeling a jutsu */}
      {isLevitating && (
        <motion.ellipse
          cx="60"
          cy="114.5"
          rx="20"
          ry="3.2"
          fill="#581c87"
          fillOpacity="0.28"
          animate={reducedMotion ? undefined : { rx: [20, 16, 20], opacity: [0.3, 0.16, 0.3] }}
          transition={reducedMotion ? undefined : { duration: 2.3, repeat: Infinity, ease: "easeInOut" }}
        />
      )}

      {/* Power-form jutsu effects behind Pain */}
      <PainPowerEffects uid={uid} power={power} mood={mood} reducedMotion={reducedMotion} />

      {/* Dark shinobi boots peeking cleanly beneath cloak (bottom at y=111) */}
      <rect x="44" y="102" width="11" height="9" rx="3.8" fill="#18181b" stroke={INK} strokeWidth="2.4" />
      <rect x="65" y="102" width="11" height="9" rx="3.8" fill="#18181b" stroke={INK} strokeWidth="2.4" />
      <line x1="46.5" y1="107.2" x2="52.5" y2="107.2" stroke="#52525b" strokeWidth="1.15" strokeLinecap="round" />
      <line x1="67.5" y1="107.2" x2="73.5" y2="107.2" stroke="#52525b" strokeWidth="1.15" strokeLinecap="round" />

      {/* Outstretched sleeves: both for Shinra Tensei, right only for Bansho Ten'in */}
      {power === "shinra" && (
        <>
          <LeftOutstretchedSleeve uid={uid} reducedMotion={reducedMotion} />
          <RightOutstretchedSleeve uid={uid} glowIntensity="shinra" reducedMotion={reducedMotion} />
        </>
      )}
      {power === "bansho" && <RightOutstretchedSleeve uid={uid} glowIntensity="bansho" reducedMotion={reducedMotion} />}

      {/* Structured full-length obsidian Akatsuki cloak */}
      <path
        d="M 35 70 H 85 L 93 106.5 C 78 111 42 111 27 106.5 Z"
        fill={`url(#${uid}-pain-cloak)`}
        stroke={INK}
        strokeWidth="2.85"
        strokeLinejoin="round"
      />

      {/* Tall dramatic high-collar outer wrap rising to frame his jawline */}
      <path
        d="M 32.5 66 L 36.5 79.5 H 83.5 L 87.5 66 L 83 68.5 L 77.5 76.5 H 42.5 L 37 68.5 Z"
        fill={`url(#${uid}-pain-cloak)`}
        stroke={INK}
        strokeWidth="2.35"
        strokeLinejoin="round"
      />
      {/* Vibrant crimson inner collar lining */}
      <path
        d="M 35.5 67.2 L 42.5 78.8 H 77.5 L 84.5 67.2 L 79.5 74.2 H 40.5 Z"
        fill={`url(#${uid}-pain-collar-red)`}
        stroke={INK}
        strokeWidth="1.85"
        strokeLinejoin="round"
      />

      {/* Clean dark drapery folds + silver center zipper seam & pull */}
      <line x1="60" y1="79" x2="60" y2="109.5" stroke="#a1a1aa" strokeWidth="1.55" />
      <rect x="58.7" y="79.5" width="2.6" height="4.2" rx="1" fill="#d4d4d8" stroke={INK} strokeWidth="0.9" />
      <path d="M 41.5 81 L 34.5 105.5" stroke="#2e2e36" strokeWidth="1.9" strokeLinecap="round" />
      <path d="M 78.5 81 L 85.5 105.5" stroke="#2e2e36" strokeWidth="1.9" strokeLinecap="round" />

      {/* Crisp crimson Akatsuki clouds with clean white outlines */}
      <AkatsukiCloud cx={44.5} cy={92.5} scale={0.92} rotate={-4} />
      <AkatsukiCloud cx={74.5} cy={98.0} scale={0.86} rotate={5} />

      {/* Signature clasped hands in front of chest with glowing violet chakra for Chibaku Tensei */}
      {power === "chibaku" && (
        <g>
          {/* Left folded sleeve + crimson inner cuff */}
          <path
            d="M 36.5 78 L 52.5 86 L 52.5 94.5 L 34.5 88.5 Z"
            fill={`url(#${uid}-pain-cloak)`}
            stroke={INK}
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
          <line x1="51.6" y1="86.8" x2="51.6" y2="93.8" stroke="#dc2626" strokeWidth="1.9" strokeLinecap="round" />

          {/* Right folded sleeve + crimson inner cuff */}
          <path
            d="M 83.5 78 L 67.5 86 L 67.5 94.5 L 85.5 88.5 Z"
            fill={`url(#${uid}-pain-cloak)`}
            stroke={INK}
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
          <line x1="68.4" y1="86.8" x2="68.4" y2="93.8" stroke="#dc2626" strokeWidth="1.9" strokeLinecap="round" />

          {/* Glowing violet chakra pulsing serenely between clasped palms */}
          <motion.circle
            cx="60"
            cy="89.5"
            r="9.5"
            fill={`url(#${uid}-pain-palm-glow)`}
            animate={reducedMotion ? undefined : { scale: [0.88, 1.15, 0.88], opacity: [0.68, 1, 0.68] }}
            transition={reducedMotion ? undefined : { duration: 2.0, repeat: Infinity, ease: "easeInOut" }}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          />
          <ellipse cx="60" cy="89.8" rx="6.8" ry="4.7" fill={`url(#${uid}-pain-skin)`} stroke={INK} strokeWidth="2.1" />
          <path
            d="M 56.8 89.8 H 63.2 M 60 87.2 V 92.4"
            stroke="#7c3aed"
            strokeWidth="1.15"
            strokeLinecap="round"
            opacity="0.72"
          />
        </g>
      )}

      {/* Calm Pain head with smooth gaze tracking (ZERO vibration) */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 80%" }}
        animate={
          reducedMotion
            ? { rotate: 0, x: 0, y: 0 }
            : allowLively && mood === "idle" && ambientState === "lookAround"
              ? { rotate: [0, -4.5, -3.5, 4.5, 3.5, 0], x: 0, y: 0 }
              : allowLively && mood === "idle" && ambientState === "sleepy"
                ? { rotate: [2.8, 5, 2.8], x: 0, y: [1.8, 3.2, 1.8] }
                : {
                    rotate: mood === "composing" ? (lookUp ? -1 : 1) * clampGaze(typingGazeX) * 6.5 : 0,
                    x: mood === "composing" ? clampGaze(typingGazeX) * 2.2 : 0,
                    y: mood === "composing" ? (lookUp ? -1.6 : 1.8) : 0,
                  }
        }
        transition={
          allowLively && mood === "idle" && ambientState === "lookAround"
            ? { duration: 2.15, ease: "easeInOut" }
            : allowLively && mood === "idle" && ambientState === "sleepy"
              ? { duration: 3.8, repeat: Infinity, ease: "easeInOut" }
              : { type: "spring", stiffness: 260, damping: 26 }
        }
      >
        <PainHead
          uid={uid}
          power={power}
          mood={mood}
          lookUp={lookUp}
          hovered={hovered}
          dragging={dragging}
          ambientState={ambientState}
          typingGazeX={typingGazeX}
          reducedMotion={reducedMotion}
        />
      </motion.g>
    </g>
  );
}

export function PainDeskCharacter({
  uid,
  deskPhase,
  isPetted,
  isTyping,
  isCheering,
  reducedMotion,
}: CreatureDeskProps) {
  const isShinra = isCheering || isPetted || deskPhase === "cheer";
  const power: PainPowerForm = isShinra ? "shinra" : "base";

  return (
    <g>
      <PainDefs uid={uid} />

      {/* Subtle purple Rinnegan Linked Vision aura behind Pain while thinking calmly at the desk */}
      {!isShinra ? (
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          animate={reducedMotion ? undefined : { scale: [0.97, 1.04, 0.97], opacity: [0.68, 1, 0.68] }}
          transition={reducedMotion ? undefined : { duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
        >
          <circle cx="68" cy="54" r="39" fill={`url(#${uid}-pain-linked-aura)`} />
          <circle cx="68" cy="54" r="22" fill="none" stroke="#c084fc" strokeWidth="1.1" strokeOpacity="0.28" />
          <circle cx="68" cy="54" r="30" fill="none" stroke="#a855f7" strokeWidth="1.05" strokeOpacity="0.2" />
          <circle cx="68" cy="54" r="38" fill="none" stroke="#9333ea" strokeWidth="0.95" strokeOpacity="0.13" />
        </motion.g>
      ) : (
        <g transform="translate(8, -2)">
          <PainPowerEffects uid={uid} power="shinra" mood="thinking" reducedMotion={reducedMotion} />
        </g>
      )}

      {/* Seated Akatsuki shoulders & high crimson-lined collar behind the workstation desk */}
      <path
        d="M 43 71 H 93 L 97 87 H 39 Z"
        fill={`url(#${uid}-pain-cloak)`}
        stroke={INK}
        strokeWidth="2.9"
        strokeLinejoin="round"
      />
      <path
        d="M 43.5 68.5 L 51.5 78.5 H 84.5 L 92.5 68.5 L 87.5 74.5 H 48.5 Z"
        fill={`url(#${uid}-pain-collar-red)`}
        stroke={INK}
        strokeWidth="1.95"
        strokeLinejoin="round"
      />
      <line x1="68" y1="78.5" x2="68" y2="87" stroke="#a1a1aa" strokeWidth="1.5" />
      <AkatsukiCloud cx={50} cy={83.5} scale={0.58} />

      {/* Shinra Tensei outstretched sleeves on cheer/pet vs calm rhythmic typing hands */}
      {isShinra ? (
        <g transform="translate(8, -3)">
          <LeftOutstretchedSleeve uid={uid} reducedMotion={reducedMotion} />
          <RightOutstretchedSleeve uid={uid} glowIntensity="shinra" reducedMotion={reducedMotion} />
        </g>
      ) : (
        <>
          <motion.g
            animate={reducedMotion || !isTyping ? undefined : { y: [0, -2.0, 0] }}
            transition={
              reducedMotion || !isTyping ? undefined : { duration: 0.72, repeat: Infinity, ease: "easeInOut" }
            }
          >
            <rect
              x="33"
              y="74.5"
              width="12.5"
              height="9"
              rx="4.2"
              fill={`url(#${uid}-pain-cloak)`}
              stroke={INK}
              strokeWidth="2.3"
            />
            <line x1="43.5" y1="76" x2="43.5" y2="82" stroke="#dc2626" strokeWidth="1.8" strokeLinecap="round" />
            <ellipse cx="42" cy="79" rx="5.2" ry="4.2" fill={`url(#${uid}-pain-skin)`} stroke={INK} strokeWidth="2.3" />
          </motion.g>
          <motion.g
            animate={reducedMotion || !isTyping ? undefined : { y: [-2.0, 0, -2.0] }}
            transition={
              reducedMotion || !isTyping ? undefined : { duration: 0.72, repeat: Infinity, ease: "easeInOut" }
            }
          >
            <rect
              x="90.5"
              y="74.5"
              width="12.5"
              height="9"
              rx="4.2"
              fill={`url(#${uid}-pain-cloak)`}
              stroke={INK}
              strokeWidth="2.3"
            />
            <line x1="92.5" y1="76" x2="92.5" y2="82" stroke="#dc2626" strokeWidth="1.8" strokeLinecap="round" />
            <ellipse cx="94" cy="79" rx="5.2" ry="4.2" fill={`url(#${uid}-pain-skin)`} stroke={INK} strokeWidth="2.3" />
          </motion.g>
        </>
      )}

      {/* Calm Deva Path head centered at x=68 */}
      <g transform="translate(8, -2)">
        <PainHead
          uid={uid}
          power={power}
          mood="thinking"
          lookUp={false}
          hovered={isPetted}
          dragging={false}
          ambientState="calm"
          typingGazeX={0}
          reducedMotion={reducedMotion}
        />
      </g>
    </g>
  );
}

export function PainCompactHead({ uid, mood, lookUp, reducedMotion }: CreatureCompactProps) {
  const power: PainPowerForm = mood === "done" ? "chibaku" : mood === "approval" ? "bansho" : "base";
  const showAura = power !== "base" || mood === "thinking";

  return (
    <g>
      <PainDefs uid={uid} />

      {showAura && <circle cx="60" cy="60" r="48" fill={`url(#${uid}-pain-linked-aura)`} />}

      {/* Compact overhead Chibaku singularity orb on done */}
      {mood === "done" && (
        <g>
          <circle cx="60" cy="13" r="10.5" fill={`url(#${uid}-pain-chibaku-halo)`} />
          <circle cx="60" cy="13" r="6" fill={`url(#${uid}-pain-chibaku-core)`} stroke="#e9d5ff" strokeWidth="1.35" />
          <circle cx="60" cy="13" r="3.6" fill="#090512" fillOpacity="0.82" />
        </g>
      )}

      {/* Zoomed portrait centered cleanly inside 120x120 with signature high Akatsuki collar framing jawline */}
      <g transform="translate(-12, 5) scale(1.2)">
        <path
          d="M 33 67 L 38 83 H 82 L 87 67 L 79 75 H 41 Z"
          fill={`url(#${uid}-pain-cloak)`}
          stroke={INK}
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        <path
          d="M 36 68.5 L 43 79.5 H 77 L 84 68.5 L 78.5 74.5 H 41.5 Z"
          fill={`url(#${uid}-pain-collar-red)`}
          stroke={INK}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <PainHead
          uid={uid}
          power={power}
          mood={mood}
          lookUp={lookUp}
          hovered={false}
          dragging={false}
          ambientState="calm"
          typingGazeX={0}
          reducedMotion={reducedMotion}
        />
      </g>
    </g>
  );
}

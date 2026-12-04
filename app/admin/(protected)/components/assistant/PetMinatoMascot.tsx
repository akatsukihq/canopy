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

/* ============================================================================
 * MINATO NAMIKAZE — The Yellow Flash of the Leaf (Fourth Hokage)
 * Forms:
 *   - "base": Poised Fourth Hokage shinobi stance (Jonin vest + straight flame haori + visible legs/sandals)
 *   - "seal": Flying Raijin Seal Beacon (compact steel kunai raised near chest + pulsing Hiraishin ring)
 *   - "raijin": Yellow Flash Teleportation (golden speed-echo silhouettes + diagonal lightning streaks + runes)
 *   - "rasengan": Rasengan + Yellow Flash (swirling cyan-white Rasengan in right palm + golden flash burst)
 * ============================================================================ */

type MinatoPowerForm = "base" | "seal" | "raijin" | "rasengan";

function getMinatoPowerForm(
  mood: CompanionMood,
  reaction: CompanionPetReaction,
  ambientState: AmbientIdleState,
  deskPhase: "typing" | "smiling" | "cheer" | undefined,
  allowLively: boolean,
  reducedMotion: boolean,
): MinatoPowerForm {
  if (mood === "done" || reaction === "excited") return "rasengan";
  if (
    reaction === "petted" ||
    deskPhase === "cheer" ||
    (!reducedMotion && allowLively && mood === "idle" && (ambientState === "stretch" || ambientState === "hop"))
  ) {
    return "raijin";
  }
  if (mood === "approval") return "seal";
  return "base";
}

function MinatoDefs({ uid }: { uid: string }) {
  return (
    <defs>
      <linearGradient id={`${uid}-minato-skin`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#fde8d4" />
        <stop offset="72%" stopColor="#f6cca6" />
        <stop offset="100%" stopColor="#e7b285" />
      </linearGradient>

      <linearGradient id={`${uid}-minato-hair`} x1="25%" y1="0%" x2="75%" y2="100%">
        <stop offset="0%" stopColor="#fef08a" />
        <stop offset="48%" stopColor="#facc15" />
        <stop offset="100%" stopColor="#eab308" />
      </linearGradient>

      <linearGradient id={`${uid}-minato-hair-side`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#fef08a" />
        <stop offset="56%" stopColor="#facc15" />
        <stop offset="100%" stopColor="#ca8a04" />
      </linearGradient>

      <linearGradient id={`${uid}-minato-plate`} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#f8fafc" />
        <stop offset="52%" stopColor="#cbd5e1" />
        <stop offset="100%" stopColor="#64748b" />
      </linearGradient>

      <linearGradient id={`${uid}-minato-haori`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#ffffff" />
        <stop offset="70%" stopColor="#f8fafc" />
        <stop offset="100%" stopColor="#e2e8f0" />
      </linearGradient>

      <linearGradient id={`${uid}-minato-flame`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#ef4444" />
        <stop offset="55%" stopColor="#dc2626" />
        <stop offset="100%" stopColor="#991b1b" />
      </linearGradient>

      <linearGradient id={`${uid}-minato-vest`} x1="25%" y1="0%" x2="75%" y2="100%">
        <stop offset="0%" stopColor="#4d7c3f" />
        <stop offset="55%" stopColor="#2f5228" />
        <stop offset="100%" stopColor="#1b3417" />
      </linearGradient>

      <linearGradient id={`${uid}-minato-suit`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#334155" />
        <stop offset="55%" stopColor="#1e293b" />
        <stop offset="100%" stopColor="#0f172a" />
      </linearGradient>

      <linearGradient id={`${uid}-minato-blade`} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#f8fafc" />
        <stop offset="50%" stopColor="#94a3b8" />
        <stop offset="100%" stopColor="#475569" />
      </linearGradient>

      <linearGradient id={`${uid}-minato-afterimage`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#fef08a" stopOpacity="0.78" />
        <stop offset="55%" stopColor="#facc15" stopOpacity="0.46" />
        <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.16" />
      </linearGradient>

      <radialGradient id={`${uid}-minato-flash`} cx="50%" cy="54%" r="54%">
        <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.82" />
        <stop offset="46%" stopColor="#facc15" stopOpacity="0.36" />
        <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
      </radialGradient>

      <radialGradient id={`${uid}-minato-seal-glow`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.85" />
        <stop offset="50%" stopColor="#f59e0b" stopOpacity="0.34" />
        <stop offset="100%" stopColor="#ea580c" stopOpacity="0" />
      </radialGradient>

      <radialGradient id={`${uid}-minato-rasengan`} cx="45%" cy="44%" r="54%">
        <stop offset="0%" stopColor="#ffffff" />
        <stop offset="28%" stopColor="#e0f2fe" />
        <stop offset="68%" stopColor="#38bdf8" />
        <stop offset="100%" stopColor="#0284c7" stopOpacity="0.88" />
      </radialGradient>

      <radialGradient id={`${uid}-minato-rasengan-bloom`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.76" />
        <stop offset="48%" stopColor="#38bdf8" stopOpacity="0.36" />
        <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

/** Compact metallic steel Three-Pronged Flying Raijin Kunai (~15px dagger scale, never golden). */
function FlyingRaijinKunai({
  uid,
  x = 0,
  y = 0,
  rotate = 0,
  scale = 1,
}: {
  uid: string;
  x?: number;
  y?: number;
  rotate?: number;
  scale?: number;
}) {
  return (
    <g transform={`translate(${x}, ${y}) rotate(${rotate}) scale(${scale})`}>
      {/* Compact sharp three-pronged steel trident blade (tip at y=-9.2) */}
      <path
        d="M 0 -9.2 L 2.2 -5.2 L 4.4 -4.3 L 3 -1.9 L 1.4 -1.3 V 0.4 H -1.4 V -1.3 L -3 -1.9 L -4.4 -4.3 L -2.2 -5.2 Z"
        fill={`url(#${uid}-minato-blade)`}
        stroke={INK}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Crisp central metallic blade ridge */}
      <line x1="0" y1="-7.8" x2="0" y2="-1.2" stroke="#ffffff" strokeWidth="0.8" strokeLinecap="round" opacity="0.9" />
      {/* Tiny crisp white & red paper Hiraishin seal wrap on grip */}
      <rect x="-1.3" y="0.4" width="2.6" height="4.2" rx="0.6" fill="#fffbeb" stroke={INK} strokeWidth="1.05" />
      <rect x="-1.15" y="1.5" width="2.3" height="1.1" fill="#dc2626" />
      {/* Small steel shinobi finger ring (bottom at y=+6.6; total length ~15.8px) */}
      <circle cx="0" cy="5.8" r="1.45" fill="none" stroke={INK} strokeWidth="1.2" />
    </g>
  );
}

/** Athletic golden translucent shinobi speed-echo silhouette for Yellow Flash teleportation. */
function YellowFlashAfterimage({
  uid,
  offsetX,
  direction,
  delay,
  reducedMotion,
}: {
  uid: string;
  offsetX: number;
  direction: -1 | 1;
  delay: number;
  reducedMotion: boolean;
}) {
  return (
    <motion.g
      initial={{ x: offsetX, opacity: 0.22 }}
      animate={
        reducedMotion
          ? { x: offsetX, opacity: 0.2 }
          : {
              x: [offsetX, offsetX + direction * 6, offsetX - direction * 1.5, offsetX],
              opacity: [0.06, 0.42, 0.16, 0.06],
            }
      }
      transition={
        reducedMotion
          ? { duration: 0 }
          : {
              duration: 1.55,
              delay,
              repeat: Infinity,
              ease: "easeInOut",
            }
      }
    >
      {/* Athletic spiky hair + straight Hokage haori + separated shinobi legs echo */}
      <path
        d="M 32 45 L 18 33 L 28 24 L 40 16 L 58 15 L 76 16 L 92 24 L 102 33 L 88 45 L 82 65 L 86 73 L 86 98 H 76 L 77 110 H 66 L 63 94 H 57 L 54 110 H 43 L 44 98 H 34 L 34 73 L 38 65 Z"
        fill={`url(#${uid}-minato-afterimage)`}
        stroke="#facc15"
        strokeWidth="1.2"
        strokeOpacity="0.52"
        strokeLinejoin="round"
      />
    </motion.g>
  );
}

/** Subtle glowing orange-gold Hiraishin kanji flash rune. */
function HiraishinSealRune({
  x,
  y,
  scale = 1,
  delay = 0,
  reducedMotion,
}: {
  x: number;
  y: number;
  scale?: number;
  delay?: number;
  reducedMotion: boolean;
}) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={
          reducedMotion
            ? undefined
            : {
                opacity: [0.2, 0.92, 0.2],
                scale: [0.92, 1.08, 0.92],
              }
        }
        transition={{ duration: 1.55, delay, repeat: Infinity, ease: "easeInOut" }}
      >
        <circle cx="0" cy="0" r="5.6" fill="#fef08a" fillOpacity="0.22" stroke="#f59e0b" strokeWidth="1.2" />
        <path
          d="M -2.3 -2.3 H 2.3 M 0 -3.1 V 3.1 M -2.1 0.4 H 2.1 M -1.8 2.5 L 0 1 L 1.8 2.5"
          stroke="#ea580c"
          strokeWidth="1.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </motion.g>
    </g>
  );
}

/** Yellow Flash teleportation backdrop: speed-echoes, diagonal gold lightning streaks, seal ring & victory burst. */
function MinatoFlashBackdrop({
  uid,
  form,
  mood,
  subtle = false,
  reducedMotion,
}: {
  uid: string;
  form: MinatoPowerForm;
  mood: CompanionMood;
  subtle?: boolean;
  reducedMotion: boolean;
}) {
  if (mood === "error" && form === "base") {
    return (
      <motion.g
        animate={reducedMotion ? undefined : { opacity: [0.62, 0.16, 0.62], y: [0, -2, 0] }}
        transition={{ duration: 2.0, repeat: Infinity, ease: "easeInOut" }}
      >
        <path
          d="M 94 74 L 97 68 L 99 73 L 103 69"
          stroke="#f59e0b"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <circle cx="98" cy="65" r="1.3" fill="#fde047" />
      </motion.g>
    );
  }

  if (form === "base" && subtle) {
    return (
      <motion.g
        animate={reducedMotion ? undefined : { opacity: [0.28, 0.78, 0.28], x: [0, 2, 0] }}
        transition={{ duration: 1.75, repeat: Infinity, ease: "easeInOut" }}
      >
        <ellipse cx="60" cy="66" rx="38" ry="40" fill={`url(#${uid}-minato-flash)`} opacity="0.24" />
        <path
          d="M 13 56 L 23 51 L 19 57 L 28 53"
          stroke="#facc15"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M 92 48 L 101 43 L 98 49 L 107 45"
          stroke="#fef08a"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </motion.g>
    );
  }

  if (form === "base") return null;

  if (form === "seal") {
    return (
      <g>
        <ellipse cx="60" cy="66" rx="40" ry="42" fill={`url(#${uid}-minato-flash)`} opacity="0.28" />
        {/* Sleek glowing golden Hiraishin Formula Ring pulsing smoothly beside raised steel kunai */}
        <g transform="translate(101, 56)">
          <motion.circle
            cx="0"
            cy="0"
            r="14.5"
            fill={`url(#${uid}-minato-seal-glow)`}
            animate={reducedMotion ? undefined : { scale: [0.92, 1.12, 0.92], opacity: [0.62, 1, 0.62] }}
            transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          />
          <motion.circle
            cx="0"
            cy="0"
            r="11.5"
            fill="none"
            stroke="#f59e0b"
            strokeWidth="1.65"
            strokeDasharray="4.5 3.2"
            animate={reducedMotion ? undefined : { rotate: [0, 360] }}
            transition={{ duration: 4.4, repeat: Infinity, ease: "linear" }}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          />
          <motion.circle
            cx="0"
            cy="0"
            r="7.8"
            fill="#fef9c3"
            fillOpacity="0.24"
            stroke="#facc15"
            strokeWidth="1.35"
            animate={reducedMotion ? undefined : { scale: [0.95, 1.07, 0.95] }}
            transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          />
          <path
            d="M -3.1 -3.2 H 3.1 M 0 -4.1 V 4.1 M -2.7 0.4 H 2.7 M -2.3 3.4 L 0 1.2 L 2.3 3.4"
            stroke="#c2410c"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </g>
      </g>
    );
  }

  const isRasengan = form === "rasengan";
  const isDoneBoom = isRasengan && mood === "done";

  return (
    <g>
      {/* Clean golden victory flash burst on mood === "done" */}
      {isDoneBoom && (
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          animate={reducedMotion ? undefined : { scale: [0.95, 1.07, 0.95], opacity: [0.5, 0.92, 0.5] }}
          transition={{ duration: 1.65, repeat: Infinity, ease: "easeInOut" }}
        >
          <path
            d="M 60 5 L 65 37 L 93 15 L 76 45 L 114 42 L 83 61 L 114 80 L 77 75 L 94 105 L 65 83 L 60 113 L 55 83 L 26 105 L 43 75 L 6 80 L 37 61 L 6 42 L 44 45 L 27 15 L 55 37 Z"
            fill="#fef08a"
            fillOpacity="0.32"
            stroke="#facc15"
            strokeWidth="1.1"
            strokeOpacity="0.46"
          />
        </motion.g>
      )}

      {/* Radiant Yellow Flash golden aura */}
      <motion.ellipse
        cx="60"
        cy="65"
        rx={isRasengan ? 50 : 46}
        ry={isRasengan ? 52 : 48}
        fill={`url(#${uid}-minato-flash)`}
        animate={reducedMotion ? undefined : { scale: [0.97, 1.04, 0.97], opacity: [0.72, 0.94, 0.72] }}
        transition={{ duration: 1.55, repeat: Infinity, ease: "easeInOut" }}
        style={{ transformBox: "fill-box", transformOrigin: "50% 58%" }}
      />

      {/* Crisp ground teleportation ring */}
      <motion.ellipse
        cx="60"
        cy="111"
        rx="32"
        ry="4.8"
        fill="none"
        stroke="#facc15"
        strokeWidth="1.9"
        strokeOpacity="0.62"
        animate={reducedMotion ? undefined : { rx: [27, 39, 27], opacity: [0.64, 0.16, 0.64] }}
        transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
      />

      {/* Crisp translucent golden speed-echo silhouettes phasing left & right */}
      <YellowFlashAfterimage uid={uid} offsetX={-15} direction={-1} delay={0} reducedMotion={reducedMotion} />
      <YellowFlashAfterimage uid={uid} offsetX={15} direction={1} delay={0.78} reducedMotion={reducedMotion} />

      {/* Sharp diagonal electric-yellow lightning flash streaks */}
      <motion.g
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        animate={reducedMotion ? undefined : { opacity: [0.26, 0.96, 0.34, 0.92, 0.26], x: [-2, 2.5, -2] }}
        transition={{ duration: 1.45, repeat: Infinity, ease: "easeInOut" }}
      >
        <path d="M 6 38 L 21 31 L 17 38 L 31 32" stroke="#fef08a" strokeWidth="2.4" />
        <path d="M 88 29 L 103 22 L 99 29 L 114 23" stroke="#facc15" strokeWidth="2.4" />
        <path d="M 5 80 L 20 73 L 16 79 L 29 74" stroke="#facc15" strokeWidth="2.1" />
        <path d="M 92 88 L 106 82 L 102 88 L 116 82" stroke="#fef08a" strokeWidth="2.1" />
        <line x1="11" y1="19" x2="27" y2="27" stroke="#facc15" strokeWidth="1.9" opacity="0.82" />
        <line x1="109" y1="17" x2="93" y2="25" stroke="#fef08a" strokeWidth="1.9" opacity="0.82" />
      </motion.g>

      {/* Subtle floating orange-gold Hiraishin kanji flash runes */}
      {form === "raijin" && (
        <g>
          <HiraishinSealRune x={16} y={56} scale={0.9} delay={0} reducedMotion={reducedMotion} />
          <HiraishinSealRune x={104} y={46} scale={0.94} delay={0.62} reducedMotion={reducedMotion} />
        </g>
      )}
      {isRasengan && (
        <g>
          <HiraishinSealRune x={17} y={50} scale={0.82} delay={0.25} reducedMotion={reducedMotion} />
          <HiraishinSealRune x={102} y={40} scale={0.82} delay={0.85} reducedMotion={reducedMotion} />
        </g>
      )}
    </g>
  );
}

/** Dazzling swirling cyan-white Rasengan sphere held in Minato's thrust right palm (cx=86, cy=74). */
function RasenganOrb({ uid, reducedMotion }: { uid: string; reducedMotion: boolean }) {
  return (
    <g>
      {/* Soft cyan outer aura bloom */}
      <motion.circle
        cx="86"
        cy="74"
        r="17"
        fill={`url(#${uid}-minato-rasengan-bloom)`}
        animate={reducedMotion ? undefined : { scale: [0.92, 1.1, 0.92], opacity: [0.74, 1, 0.74] }}
        transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
      />

      {/* Outer electric-blue spiral wind shell (2.0s smooth linear rotation) */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={reducedMotion ? undefined : { rotate: [0, 360] }}
        transition={{ duration: 2.0, repeat: Infinity, ease: "linear" }}
      >
        <circle
          cx="86"
          cy="74"
          r="13.2"
          fill="none"
          stroke="#7dd3fc"
          strokeWidth="1.5"
          strokeDasharray="7 4.2"
          strokeLinecap="round"
          opacity="0.9"
        />
        <path
          d="M 76.8 70.6 Q 86 63.8 95.2 70.6"
          stroke="#e0f2fe"
          strokeWidth="1.65"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M 95.2 77.4 Q 86 84.2 76.8 77.4"
          stroke="#bae6fd"
          strokeWidth="1.65"
          strokeLinecap="round"
          fill="none"
        />
      </motion.g>

      {/* Main luminous cyan-white chakra sphere */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={reducedMotion ? undefined : { scale: [0.96, 1.04, 0.96] }}
        transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
      >
        <circle cx="86" cy="74" r="10.4" fill={`url(#${uid}-minato-rasengan)`} stroke="#38bdf8" strokeWidth="1.2" />
      </motion.g>

      {/* Counter-rotating inner spiral wind arcs */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
        animate={reducedMotion ? undefined : { rotate: [360, 0] }}
        transition={{ duration: 1.75, repeat: Infinity, ease: "linear" }}
      >
        <path
          d="M 79.4 74 C 81.2 68.4 90.8 68.4 92.6 74"
          stroke="#ffffff"
          strokeWidth="1.5"
          strokeLinecap="round"
          fill="none"
          opacity="0.94"
        />
        <path
          d="M 82.2 80.2 C 87 82 91.8 78.2 91.4 73"
          stroke="#e0f2fe"
          strokeWidth="1.35"
          strokeLinecap="round"
          fill="none"
          opacity="0.9"
        />
        <path
          d="M 80.8 69.6 C 79.5 74.8 83.6 79.6 89.4 78.8"
          stroke="#7dd3fc"
          strokeWidth="1.3"
          strokeLinecap="round"
          fill="none"
        />
      </motion.g>

      {/* Blazing bright-white Rasengan center core */}
      <circle cx="86" cy="74" r="3.9" fill="#ffffff" fillOpacity="0.96" />
    </g>
  );
}

/** Sharp angled sky-blue shinobi eyes with 4.9s slow blink, smooth caret gaze tracking & golden Kurama rim in Rasengan. */
function MinatoAnimeEyes({
  form,
  mood,
  lookUp,
  hovered,
  dragging,
  ambientState,
  typingGazeX,
  reducedMotion,
}: {
  form: MinatoPowerForm;
  mood: CompanionMood;
  lookUp: boolean;
  hovered: boolean;
  dragging: boolean;
  ambientState: AmbientIdleState;
  typingGazeX: number;
  reducedMotion: boolean;
}) {
  if (!reducedMotion && ambientState === "sleepy") {
    return (
      <g>
        <path d="M 42.5 53 Q 48 56.2 53.5 53" stroke={INK} strokeWidth="2.3" strokeLinecap="round" fill="none" />
        <path d="M 66.5 53 Q 72 56.2 77.5 53" stroke={INK} strokeWidth="2.3" strokeLinecap="round" fill="none" />
      </g>
    );
  }

  const isComposing = mood === "composing";
  const isLookingAround = !reducedMotion && mood === "idle" && ambientState === "lookAround" && !hovered;
  const gazeX = isComposing && !reducedMotion ? clampGaze(typingGazeX) * 2.5 : mood === "approval" ? 1.5 : 0;
  const gazeY = isComposing ? (lookUp ? -1.3 : 1.3) : 0;
  const isKuramaEdge = form === "rasengan";
  const isTacticalError = mood === "error";

  const renderSkyBlueIris = (cx: number) => (
    <g>
      {isKuramaEdge && <circle cx={cx} cy={53.1} r="4.4" fill="#facc15" fillOpacity="0.45" />}
      {/* Outer deep sky-blue iris (with glowing golden Kurama-aura rim in Rasengan) */}
      <ellipse
        cx={cx}
        cy={53.1}
        rx="2.95"
        ry="3.45"
        fill="#0284c7"
        stroke={isKuramaEdge ? "#f59e0b" : "#0369a1"}
        strokeWidth={isKuramaEdge ? "1.15" : "0.65"}
      />
      {/* Vibrant sky-blue iris core */}
      <ellipse cx={cx} cy={53.1} rx="2.2" ry="2.65" fill="#38bdf8" />
      {/* Luminous lower-iris crescent highlight */}
      <path
        d={`M ${cx - 1.3} 54.5 Q ${cx} 55.6 ${cx + 1.3} 54.5`}
        stroke="#bae6fd"
        strokeWidth="0.95"
        strokeLinecap="round"
        fill="none"
      />
      {/* Crisp dark pupil */}
      <circle cx={cx} cy={53.1} r="1.1" fill="#0f172a" />
      {/* Crisp anime catchlight */}
      <circle cx={cx - 1.05} cy={51.7} r="1.0" fill="#ffffff" />
      {!isTacticalError && <circle cx={cx + 1.0} cy={54.4} r="0.5" fill="#ffffff" fillOpacity="0.86" />}
    </g>
  );

  return (
    <motion.g
      style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
      animate={reducedMotion || isComposing || dragging ? undefined : { scaleY: [1, 1, 0.08, 1, 1] }}
      transition={
        reducedMotion || isComposing || dragging
          ? undefined
          : { duration: 4.9, times: [0, 0.89, 0.93, 0.97, 1], repeat: Infinity, ease: "easeInOut" }
      }
    >
      {/* Sharp angled shinobi sclera */}
      <path
        d={
          isTacticalError
            ? "M 41.4 50.4 L 54.4 51.9 L 53.5 56.2 Q 47.4 57.3 42.4 55.2 Z"
            : "M 41.4 49.4 L 54.4 51.3 L 53.5 57 Q 47.4 58.2 42.4 55.6 Z"
        }
        fill="#ffffff"
        stroke={INK}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d={
          isTacticalError
            ? "M 78.6 50.4 L 65.6 51.9 L 66.5 56.2 Q 72.6 57.3 77.6 55.2 Z"
            : "M 78.6 49.4 L 65.6 51.3 L 66.5 57 Q 72.6 58.2 77.6 55.6 Z"
        }
        fill="#ffffff"
        stroke={INK}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />

      {/* Smoothly tracking sky-blue irises */}
      <motion.g
        animate={
          reducedMotion
            ? { x: 0, y: gazeY }
            : isLookingAround
              ? { x: [0, -2.2, -2.2, 2.2, 2.2, 0], y: 0 }
              : { x: gazeX, y: gazeY }
        }
        transition={
          reducedMotion
            ? { duration: 0 }
            : isLookingAround
              ? { duration: 2.15, times: [0, 0.18, 0.42, 0.62, 0.85, 1], ease: "easeInOut" }
              : { type: "spring", stiffness: 320, damping: 26, mass: 0.45 }
        }
      >
        {renderSkyBlueIris(48.2)}
        {renderSkyBlueIris(71.8)}
      </motion.g>

      {/* Bold sharp upper lash lines */}
      <path
        d={isTacticalError ? "M 40.6 50.1 L 54.8 51.9" : "M 40.6 49.1 L 54.8 51.3"}
        stroke={INK}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d={isTacticalError ? "M 79.4 50.1 L 65.2 51.9" : "M 79.4 49.1 L 65.2 51.3"}
        stroke={INK}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </motion.g>
  );
}

/** Iconic masculine Minato head: balanced spiky blonde hair, bold Konoha headband, jawline side locks & sky-blue eyes. */
function MinatoHead({
  uid,
  form,
  mood,
  lookUp,
  hovered,
  dragging,
  reaction,
  ambientState,
  deskPhase,
  typingGazeX,
  reducedMotion,
}: {
  uid: string;
  form: MinatoPowerForm;
  mood: CompanionMood;
  lookUp: boolean;
  hovered: boolean;
  dragging: boolean;
  reaction: CompanionPetReaction;
  ambientState: AmbientIdleState;
  deskPhase?: "typing" | "smiling" | "cheer";
  typingGazeX: number;
  reducedMotion: boolean;
}) {
  const isWarmSmile =
    ((reaction === "petted" || reaction === "excited") && !reducedMotion) ||
    mood === "done" ||
    hovered ||
    deskPhase === "cheer" ||
    deskPhase === "smiling";

  const isIntense = form === "rasengan" || form === "raijin" || mood === "composing" || mood === "error";

  return (
    <g>
      {/* Clean shinobi ears */}
      <path
        d="M 35.5 47.5 C 30.2 47 30.2 55.5 35.8 56.5 Z"
        fill={`url(#${uid}-minato-skin)`}
        stroke={INK}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M 84.5 47.5 C 89.8 47 89.8 55.5 84.2 56.5 Z"
        fill={`url(#${uid}-minato-skin)`}
        stroke={INK}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />

      {/* Balanced, wide, jagged masculine Minato blonde hair (medium crown y=14–16, zero cone!) */}
      <path
        d="M 31 50 L 18 44 L 27 38.5 L 15 30.5 L 28.5 29 L 23 19.5 L 37.5 23 L 40.5 14.5 L 50.5 20.5 L 58.5 14 L 66 20.5 L 77.5 15 L 81.5 23 L 96.5 19.5 L 91.5 29 L 105 30.5 L 93 38.5 L 102 44 L 89 50 Z"
        fill={`url(#${uid}-minato-hair)`}
        stroke={INK}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />

      {/* Crisp pale-gold anime hair facet highlights */}
      <g fill="#fefce8" fillOpacity="0.7">
        <path d="M 41.5 17.5 L 47 23.5 L 41.5 24.5 Z" />
        <path d="M 59 17 L 63 23.5 L 55.5 23.5 Z" />
        <path d="M 77 18 L 74.5 24.5 L 70.5 22.5 Z" />
        <path d="M 21 31.5 L 29.5 32.5 L 27 36 Z" />
        <path d="M 99 31.5 L 93 36 L 90.5 32.5 Z" />
      </g>

      {/* Sharp masculine anime jawline & face */}
      <path
        d="M 35.5 42 C 35.5 31 46 28 60 28 C 74 28 84.5 31 84.5 42 C 84.5 54 77.5 64 60 69.5 C 42.5 64 35.5 54 35.5 42 Z"
        fill={`url(#${uid}-minato-skin)`}
        stroke={INK}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />

      {/* Bold Konoha (Hidden Leaf) Forehead Protector — dark navy cloth + brushed-steel plate */}
      <path
        d="M 35.5 38.4 Q 60 34 84.5 38.4 V 44.8 Q 60 40.4 35.5 44.8 Z"
        fill="#1e293b"
        stroke={INK}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <rect
        x="44"
        y="35"
        width="32"
        height="8.8"
        rx="2"
        fill={`url(#${uid}-minato-plate)`}
        stroke={INK}
        strokeWidth="1.75"
      />
      {/* Plate metallic corner rivets */}
      <circle cx="46.7" cy="37.4" r="0.8" fill="#475569" />
      <circle cx="46.7" cy="41.4" r="0.8" fill="#475569" />
      <circle cx="73.3" cy="37.4" r="0.8" fill="#475569" />
      <circle cx="73.3" cy="41.4" r="0.8" fill="#475569" />
      {/* Crisp Hidden Leaf (Konoha) spiral emblem */}
      <g fill="none" stroke={INK} strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M 55.6 40.4 L 58.1 38.6" />
        <path d="M 60.4 39.5 C 60.4 38.6 61.7 38.4 61.9 39.4 C 62.2 40.7 60.2 41.7 58.9 40.7 C 57.6 39.7 58.2 37.3 60.5 37.1 C 62.6 36.9 64.2 38.8 63.4 41.1 L 65.2 40.2 L 63.4 41.1 L 58 41.5" />
      </g>

      {/* Choppy golden front bangs resting naturally above the Konoha emblem */}
      <path
        d="M 34.5 41.5 L 39.5 35.2 L 44 40.2 L 49.5 33.4 L 54.5 37.2 L 60 31.4 L 65.5 37.2 L 70.5 33.4 L 76 40.2 L 80.5 35.2 L 85.5 41.5 L 83.5 29 Q 60 22 36.5 29 Z"
        fill={`url(#${uid}-minato-hair)`}
        stroke={INK}
        strokeWidth="2.05"
        strokeLinejoin="round"
      />

      {/* Short, sharp cheekbone/jaw-length blonde side locks tapering cleanly at y=63 */}
      <path
        d="M 36.2 40.5 C 32.6 47 32.2 54.8 34.6 63 C 36.8 57 38.2 50 39.2 43.4 Z"
        fill={`url(#${uid}-minato-hair-side)`}
        stroke={INK}
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      <path
        d="M 83.8 40.5 C 87.4 47 87.8 54.8 85.4 63 C 83.2 57 81.8 50 80.8 43.4 Z"
        fill={`url(#${uid}-minato-hair-side)`}
        stroke={INK}
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      {/* Crisp sheen highlights along the cheekbone side locks */}
      <path
        d="M 35 46.5 C 34.1 51 34.1 55.2 35 58.6"
        stroke="#fef9c3"
        strokeWidth="1.15"
        strokeLinecap="round"
        fill="none"
        opacity="0.8"
      />
      <path
        d="M 85 46.5 C 85.9 51 85.9 55.2 85 58.6"
        stroke="#fef9c3"
        strokeWidth="1.15"
        strokeLinecap="round"
        fill="none"
        opacity="0.8"
      />

      {/* Determined golden-ochre Hokage eyebrows */}
      <path
        d={isIntense ? "M 41.8 46.5 L 54.2 49" : "M 42 47.4 L 53.8 48.4"}
        stroke="#a16207"
        strokeWidth="2.15"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={isIntense ? "M 78.2 46.5 L 65.8 49" : "M 78 47.4 L 66.2 48.4"}
        stroke="#a16207"
        strokeWidth="2.15"
        strokeLinecap="round"
        fill="none"
      />

      {/* Sharp angled sky-blue shinobi eyes */}
      <MinatoAnimeEyes
        form={form}
        mood={mood}
        lookUp={lookUp}
        hovered={hovered}
        dragging={dragging}
        ambientState={ambientState}
        typingGazeX={typingGazeX}
        reducedMotion={reducedMotion}
      />

      {/* Minimal crisp anime nose shadow */}
      <path d="M 59.6 57.5 L 61 58.9" stroke="#c78d62" strokeWidth="1.55" strokeLinecap="round" />

      {/* Confident Fourth Hokage smile / battle smirk / calm composure */}
      {mood === "error" ? (
        <path d="M 56.2 63.4 H 63.8" stroke={INK} strokeWidth="2.05" strokeLinecap="round" fill="none" />
      ) : form === "rasengan" ? (
        <path
          d="M 54.4 62.2 Q 60 66.4 65.6 62.2 Q 60 63.3 54.4 62.2 Z"
          fill="#ffffff"
          stroke={INK}
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
      ) : isWarmSmile ? (
        <path d="M 54.5 62.2 Q 60 66.2 65.5 62.2" stroke={INK} strokeWidth="2.05" strokeLinecap="round" fill="none" />
      ) : (
        <path d="M 55.4 63 Q 60.8 64.9 65.2 62.1" stroke={INK} strokeWidth="2.05" strokeLinecap="round" fill="none" />
      )}
    </g>
  );
}

/** Athletic shinobi body: separated navy pants, ankle wraps, open-toe sandals, green Jonin vest & straight open Hokage coat. */
function MinatoTorsoAndHaori({ uid }: { uid: string }) {
  return (
    <g>
      {/* Neck & dark-navy shinobi under-shirt collar */}
      <rect
        x="54.5"
        y="65.5"
        width="11"
        height="7.5"
        rx="3"
        fill={`url(#${uid}-minato-skin)`}
        stroke={INK}
        strokeWidth="2.1"
      />
      <path
        d="M 47.5 70.5 H 72.5 L 73.5 74.5 H 46.5 Z"
        fill={`url(#${uid}-minato-suit)`}
        stroke={INK}
        strokeWidth="2"
        strokeLinejoin="round"
      />

      {/* Clearly separated dark-navy shinobi pants in confident martial stance (x=42..55 and x=65..78) */}
      <path
        d="M 44.5 89 H 75.5 L 77.6 99.2 H 65.2 L 62.2 93.4 H 57.8 L 54.8 99.2 H 42.4 Z"
        fill={`url(#${uid}-minato-suit)`}
        stroke={INK}
        strokeWidth="2.3"
        strokeLinejoin="round"
      />
      {/* Classic Konoha shinobi white thigh bandage wrap + small holster pouch on right leg */}
      <rect x="69.6" y="92.8" width="6.8" height="3.2" rx="0.8" fill="#f8fafc" stroke={INK} strokeWidth="1.2" />
      <rect x="73.2" y="92.2" width="3.6" height="4.4" rx="0.9" fill="#334155" stroke={INK} strokeWidth="1.2" />

      {/* White shinobi ankle bandage wraps (y=98..102) */}
      <g>
        <rect x="43.5" y="98" width="10.4" height="4.3" rx="1.1" fill="#f8fafc" stroke={INK} strokeWidth="1.8" />
        <line x1="45" y1="100.2" x2="52.4" y2="99.6" stroke="#94a3b8" strokeWidth="1.1" strokeLinecap="round" />

        <rect x="66.1" y="98" width="10.4" height="4.3" rx="1.1" fill="#f8fafc" stroke={INK} strokeWidth="1.8" />
        <line x1="67.6" y1="99.6" x2="75" y2="100.2" stroke="#94a3b8" strokeWidth="1.1" strokeLinecap="round" />
      </g>

      {/* Open-toe dark shinobi sandals (y=102..111, bottom strictly at y=111) */}
      <g>
        {/* Left sandal */}
        <path
          d="M 42.6 102.2 H 54.6 L 55.3 109.2 C 55.4 110.3 54.4 111 53 111 H 43.2 C 41.8 111 41.1 110.2 41.4 109 Z"
          fill={`url(#${uid}-minato-suit)`}
          stroke={INK}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <rect x="44.2" y="107.2" width="7.8" height="2.4" rx="1" fill={`url(#${uid}-minato-skin)`} />
        <line x1="43.8" y1="105.6" x2="52.8" y2="105.6" stroke="#64748b" strokeWidth="1.3" strokeLinecap="round" />

        {/* Right sandal */}
        <path
          d="M 65.4 102.2 H 77.4 L 78.6 109 C 78.9 110.2 78.2 111 76.8 111 H 67 C 65.6 111 64.6 110.3 64.7 109.2 Z"
          fill={`url(#${uid}-minato-suit)`}
          stroke={INK}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <rect x="68" y="107.2" width="7.8" height="2.4" rx="1" fill={`url(#${uid}-minato-skin)`} />
        <line x1="67.2" y1="105.6" x2="76.2" y2="105.6" stroke="#64748b" strokeWidth="1.3" strokeLinecap="round" />
      </g>

      {/* Dark-green Konoha Jonin flak vest (x=44..76, y=71..91) */}
      <path
        d="M 44 71.2 H 76 L 75 90.2 H 45 Z"
        fill={`url(#${uid}-minato-vest)`}
        stroke={INK}
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      {/* Jonin vest structured shoulder guards */}
      <path
        d="M 43.5 71 H 53.5 L 52.2 75.2 H 44 Z"
        fill="#3f6a34"
        stroke={INK}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M 66.5 71 H 76.5 L 76 75.2 H 67.8 Z"
        fill="#3f6a34"
        stroke={INK}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Crisp center zipper & pull */}
      <line x1="60" y1="71.6" x2="60" y2="89.6" stroke="#142611" strokeWidth="1.65" />
      <rect x="59.1" y="73.6" width="1.8" height="2.8" rx="0.6" fill="#cbd5e1" />
      {/* Twin chest scroll pouches */}
      <rect x="47.8" y="78.8" width="8.4" height="6.2" rx="1.2" fill="#3f6a34" stroke="#142611" strokeWidth="1.35" />
      <line x1="48.5" y1="81" x2="55.5" y2="81" stroke="#1b3417" strokeWidth="1.1" />
      <rect x="63.8" y="78.8" width="8.4" height="6.2" rx="1.2" fill="#3f6a34" stroke="#142611" strokeWidth="1.35" />
      <line x1="64.5" y1="81" x2="71.5" y2="81" stroke="#1b3417" strokeWidth="1.1" />
      {/* Navy shinobi waist belt */}
      <rect x="44" y="88.5" width="32" height="3.4" rx="1.2" fill="#1e293b" stroke={INK} strokeWidth="1.6" />
      <rect x="57.8" y="89.1" width="4.4" height="2.2" rx="0.5" fill="#94a3b8" />

      {/* Sleek, straight-hanging open white Hokage Haori cloak (x=33..45 left, x=75..87 right, ends at y=98) */}
      <path
        d="M 35.8 71.2 L 45.2 72.2 L 44.6 98 H 33.4 L 34.4 74.8 Z"
        fill={`url(#${uid}-minato-haori)`}
        stroke={INK}
        strokeWidth="2.35"
        strokeLinejoin="round"
      />
      <path
        d="M 84.2 71.2 L 74.8 72.2 L 75.4 98 H 86.6 L 85.6 74.8 Z"
        fill={`url(#${uid}-minato-haori)`}
        stroke={INK}
        strokeWidth="2.35"
        strokeLinejoin="round"
      />

      {/* Crisp bright-red Hokage flame triangles cleanly along bottom edge (y=91..98) */}
      <path
        d="M 34.4 97.2 L 36.2 91.4 L 38.4 95.3 L 40.7 90.4 L 42.6 95.2 L 43.8 92.4 V 97.2 Z"
        fill={`url(#${uid}-minato-flame)`}
      />
      <path
        d="M 85.6 97.2 L 83.8 91.4 L 81.6 95.3 L 79.3 90.4 L 77.4 95.2 L 76.2 92.4 V 97.2 Z"
        fill={`url(#${uid}-minato-flame)`}
      />

      {/* Neat high white Fourth Hokage collar lapels framing neck */}
      <path
        d="M 39.2 66.8 L 48.2 74.4 L 49.6 70.2 L 42.8 65 Z"
        fill="#ffffff"
        stroke={INK}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M 80.8 66.8 L 71.8 74.4 L 70.4 70.2 L 77.2 65 Z"
        fill="#ffffff"
        stroke={INK}
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </g>
  );
}

/** White Hokage upper shoulder sleeve + dark-navy shinobi forearm for crisp athletic arm silhouette. */
function ShinobiArm({
  uid,
  upperPath,
  forearmPath,
  handCx,
  handCy,
  handR = 3.9,
}: {
  uid: string;
  upperPath: string;
  forearmPath: string;
  handCx: number;
  handCy: number;
  handR?: number;
}) {
  return (
    <g>
      <path d={forearmPath} fill={`url(#${uid}-minato-suit)`} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
      <path d={upperPath} fill={`url(#${uid}-minato-haori)`} stroke={INK} strokeWidth="2.3" strokeLinejoin="round" />
      <circle cx={handCx} cy={handCy} r={handR} fill={`url(#${uid}-minato-skin)`} stroke={INK} strokeWidth="2" />
    </g>
  );
}

export function MinatoBody({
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
  const form = getMinatoPowerForm(mood, reaction, ambientState, undefined, allowLively, reducedMotion);

  // TRUE YELLOW FLASH LIGHTNING DASH when dragged horizontally! (0.85s smooth glide, zero vibration)
  if (dragging && !reducedMotion && (dragDirection === "left" || dragDirection === "right")) {
    const mirror = dragDirection === "left" ? "translate(120, 0) scale(-1, 1)" : undefined;
    return (
      <g transform={mirror}>
        <MinatoDefs uid={uid} />

        {/* Blazing golden lightning bolts streaking behind Minato */}
        <motion.g
          animate={{ opacity: [0.42, 0.96, 0.42], x: [0, -5, 0] }}
          transition={{ duration: 0.85, repeat: Infinity, ease: "easeInOut" }}
        >
          <path
            d="M 2 48 L 19 45 L 15 51 L 32 47"
            stroke="#fef08a"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          <line x1="4" y1="64" x2="28" y2="64" stroke="#facc15" strokeWidth="3" strokeLinecap="round" />
          <path
            d="M 6 82 L 22 79 L 18 85 L 35 81"
            stroke="#f59e0b"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          <line x1="8" y1="98" x2="26" y2="98" stroke="#fde047" strokeWidth="2.1" strokeLinecap="round" />
        </motion.g>

        {/* Translucent golden ninja-sprint afterimage trail */}
        <motion.path
          d="M 46 66 L 68 68 L 76 92 L 66 106 L 56 91 L 34 101 L 24 95 L 44 82 L 18 82 L 32 70 Z"
          fill={`url(#${uid}-minato-afterimage)`}
          animate={{ opacity: [0.22, 0.48, 0.22], x: [-7, -12, -7] }}
          transition={{ duration: 0.85, repeat: Infinity, ease: "easeInOut" }}
        />

        {/* Athletic forward-leaning shinobi ninja sprint */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "54% 62%" }}
          animate={{ y: [0, -2.8, 0], rotate: [5, 8, 5] }}
          transition={{ duration: 0.85, repeat: Infinity, ease: "easeInOut" }}
        >
          {/* Striding back shinobi leg (navy pants + white ankle wrap + open-toe sandal) */}
          <path
            d="M 54 84 L 40 94 L 30 98 L 34 104 L 47 98 L 60 89 Z"
            fill={`url(#${uid}-minato-suit)`}
            stroke={INK}
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
          <path d="M 32 97 L 37 103 L 32.5 105.5 L 27.5 99.5 Z" fill="#f8fafc" stroke={INK} strokeWidth="1.6" />
          <path
            d="M 28.5 99.5 L 22 103.5 C 20.8 104.2 21 106 22.4 106.8 L 28.2 108 L 32.8 104.8 Z"
            fill={`url(#${uid}-minato-suit)`}
            stroke={INK}
            strokeWidth="2.1"
            strokeLinejoin="round"
          />

          {/* Striding front shinobi leg driving forward */}
          <path
            d="M 60 84 L 77 92 L 73 104 L 64 102 L 67 94 L 55 89 Z"
            fill={`url(#${uid}-minato-suit)`}
            stroke={INK}
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
          <rect x="64.5" y="100.5" width="9" height="4" rx="1" fill="#f8fafc" stroke={INK} strokeWidth="1.6" />
          <path
            d="M 64.5 104.2 H 74.5 L 77 109.2 C 77.2 110.3 76.4 111 75 111 H 65.2 C 63.8 111 63.4 110 63.8 108.8 Z"
            fill={`url(#${uid}-minato-suit)`}
            stroke={INK}
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <rect x="67.5" y="107.8" width="6.2" height="2" rx="0.8" fill={`url(#${uid}-minato-skin)`} />

          {/* White Hokage flame haori streaming straight back horizontally behind shoulders */}
          <path
            d="M 55 68 L 72 69 L 64 84 L 16 86 C 27 79 42 74 55 68 Z"
            fill={`url(#${uid}-minato-haori)`}
            stroke={INK}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          {/* Crisp crimson flame triangles along trailing edge of streaming haori */}
          <path
            d="M 18 85.4 L 24 79.4 L 28.5 84.2 L 34.5 78.6 L 39 83.8 L 45.5 78.8 L 50 84 L 18 85.4 Z"
            fill={`url(#${uid}-minato-flame)`}
          />

          {/* Forward-leaning dark-green Konoha Jonin flak vest & navy belt */}
          <path
            d="M 54 67.5 L 76 69 L 73 86.5 L 52 84.5 Z"
            fill={`url(#${uid}-minato-vest)`}
            stroke={INK}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <line x1="65" y1="68.8" x2="63" y2="85.5" stroke="#142611" strokeWidth="1.5" />
          <rect x="66.5" y="75" width="6.2" height="4.8" rx="1" fill="#3f6a34" stroke="#142611" strokeWidth="1.2" />
          <path d="M 52 83.8 L 73 85.8 L 72.4 89 L 51.6 87 Z" fill="#1e293b" stroke={INK} strokeWidth="1.5" />

          {/* Trailing ninja-run arm swept back holding compact steel kunai in reverse grip */}
          <path
            d="M 57 73 L 37 78 L 38.5 83.5 L 58 79 Z"
            fill={`url(#${uid}-minato-suit)`}
            stroke={INK}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d="M 58 71.5 L 48 74 L 49.5 80.5 L 59.5 78 Z"
            fill={`url(#${uid}-minato-haori)`}
            stroke={INK}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <circle cx="36.5" cy="80.8" r="3.8" fill={`url(#${uid}-minato-skin)`} stroke={INK} strokeWidth="2" />
          <FlyingRaijinKunai uid={uid} x={29.5} y={81.8} rotate={-98} scale={0.9} />

          {/* Front athletic sprint arm bent cleanly for balance */}
          <path
            d="M 73 72 L 84 78.5 L 81 84 L 70.5 78 Z"
            fill={`url(#${uid}-minato-suit)`}
            stroke={INK}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <circle cx="83" cy="81.2" r="3.8" fill={`url(#${uid}-minato-skin)`} stroke={INK} strokeWidth="2" />

          {/* Focused Minato head leaning into the sprint */}
          <g transform="translate(10, -2) scale(0.92)">
            <MinatoHead
              uid={uid}
              form="raijin"
              mood={mood}
              lookUp={false}
              hovered
              dragging={false}
              reaction="none"
              ambientState="calm"
              typingGazeX={0.7}
              reducedMotion={false}
            />
          </g>
        </motion.g>
      </g>
    );
  }

  const isRasengan = form === "rasengan";
  const isRaijin = form === "raijin";
  const isSeal = form === "seal";
  const isComposing = mood === "composing";
  const isWaving =
    !dragging && form === "base" && allowLively && mood === "idle" && (hovered || ambientState === "wave");

  return (
    <g>
      <MinatoDefs uid={uid} />

      {/* Yellow Flash teleportation backdrop: speed-echoes, diagonal lightning streaks, seal ring & victory burst */}
      <MinatoFlashBackdrop
        uid={uid}
        form={form}
        mood={mood}
        subtle={form === "base" && hovered && allowLively}
        reducedMotion={reducedMotion}
      />

      {/* Athletic shinobi body: separated navy pants, ankle wraps, open-toe sandals, Jonin vest & straight open haori */}
      <MinatoTorsoAndHaori uid={uid} />

      {/* Arms & Compact Steel Kunai / Thrust Rasengan Palm (rock-steady, zero vibration!) */}
      {isRasengan ? (
        <g>
          {/* Left arm in balanced martial guard gripping compact steel kunai tucked tight in reverse grip */}
          <ShinobiArm
            uid={uid}
            upperPath="M 36 73 L 28.5 80.5 L 33.5 84.5 L 40 78 Z"
            forearmPath="M 30 80 L 27.5 87.5 L 32.5 89 L 35 82.5 Z"
            handCx={29.5}
            handCy={88.5}
          />
          <FlyingRaijinKunai uid={uid} x={27.5} y={89.5} rotate={-142} scale={0.88} />

          {/* Right arm thrust forward/upward cradling the swirling Rasengan at (86, 74) */}
          <path
            d="M 81 74 L 90.5 82.5 L 87 86.5 L 78.5 79 Z"
            fill={`url(#${uid}-minato-suit)`}
            stroke={INK}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d="M 83.5 72 L 90.5 78 L 86.5 82.5 L 80 77 Z"
            fill={`url(#${uid}-minato-haori)`}
            stroke={INK}
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
          <ellipse cx="86" cy="83.6" rx="5" ry="3.4" fill={`url(#${uid}-minato-skin)`} stroke={INK} strokeWidth="2" />
        </g>
      ) : isSeal ? (
        <g>
          {/* Left arm steady shinobi guard */}
          <ShinobiArm
            uid={uid}
            upperPath="M 36 73 L 30 82 L 35 85 L 40 78 Z"
            forearmPath="M 30.5 81.5 L 31 90 L 36 90 L 35.5 82.5 Z"
            handCx={33.2}
            handCy={90.8}
          />

          {/* Right arm raised neatly near chest height holding compact steel kunai beside Hiraishin Formula Ring */}
          <ShinobiArm
            uid={uid}
            upperPath="M 84 73 L 91.5 77.5 L 88.5 82.5 L 81 78 Z"
            forearmPath="M 89.5 78.5 L 86.5 67.5 L 91.2 66.5 L 93.8 77 Z"
            handCx={88}
            handCy={66.8}
          />
          <FlyingRaijinKunai uid={uid} x={88.6} y={61.2} rotate={8} scale={0.94} />
        </g>
      ) : isRaijin || isComposing ? (
        <g>
          {/* Left arm poised in balanced shinobi stance */}
          <ShinobiArm
            uid={uid}
            upperPath="M 36 73 L 28.5 80.5 L 33.5 84.5 L 40 78 Z"
            forearmPath="M 30 80 L 29.5 88.5 L 34.5 89 L 35 82 Z"
            handCx={31.8}
            handCy={89.2}
          />

          {/* Right arm holding compact steel kunai in tight reverse-shinobi grip close to his side */}
          <ShinobiArm
            uid={uid}
            upperPath="M 84 73 L 91.5 80.5 L 86.5 84.5 L 80 78 Z"
            forearmPath="M 90 80 L 89 87.8 L 84.2 88.4 L 85 82 Z"
            handCx={87}
            handCy={88.4}
          />
          <FlyingRaijinKunai uid={uid} x={89} y={89.2} rotate={144} scale={0.92} />
        </g>
      ) : isWaving ? (
        <g>
          {/* Left arm relaxed at side */}
          <ShinobiArm
            uid={uid}
            upperPath="M 36 73 L 30 82 L 35 85 L 40 78 Z"
            forearmPath="M 30.5 81.5 L 31 90 L 36 90 L 35.5 82.5 Z"
            handCx={33.2}
            handCy={90.8}
          />

          {/* Right arm friendly Fourth Hokage greeting wave */}
          <motion.g
            style={{ transformBox: "fill-box", transformOrigin: "18% 82%" }}
            animate={reducedMotion ? undefined : { rotate: [0, -10, 5, -8, 0] }}
            transition={{ duration: 1.4, repeat: Infinity, repeatDelay: 0.7, ease: "easeInOut" }}
          >
            <ShinobiArm
              uid={uid}
              upperPath="M 84 73 L 92 74 L 91 80 L 82 78.5 Z"
              forearmPath="M 90.5 75.5 L 94 64 L 98.8 66 L 94.8 77.5 Z"
              handCx={96.5}
              handCy={64.8}
              handR={4.2}
            />
          </motion.g>
        </g>
      ) : (
        <g>
          {/* Base idle: hands relaxed in a cool shinobi ready stance (zero stick poking out!) */}
          <ShinobiArm
            uid={uid}
            upperPath="M 36 73 L 30 81.5 L 35 84.5 L 40 77.5 Z"
            forearmPath="M 30.5 81 L 31 89.5 L 35.8 89.5 L 35.5 82 Z"
            handCx={33.2}
            handCy={90.4}
          />
          <ShinobiArm
            uid={uid}
            upperPath="M 84 73 L 90 81.5 L 85 84.5 L 80 77.5 Z"
            forearmPath="M 89.5 81 L 89 89.5 L 84.2 89.5 L 84.5 82 Z"
            handCx={86.8}
            handCy={90.4}
          />
        </g>
      )}

      {/* Minato head with smooth spring gaze tracking (zero vibration!) */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 80%" }}
        animate={
          reducedMotion
            ? { rotate: 0, x: 0, y: 0 }
            : allowLively && mood === "idle" && ambientState === "lookAround"
              ? { rotate: [0, -5, -4, 5, 4, 0], x: 0, y: 0 }
              : allowLively && mood === "idle" && ambientState === "sleepy"
                ? { rotate: [3, 5.5, 3], x: 0, y: [2, 3.6, 2] }
                : {
                    rotate: mood === "composing" ? (lookUp ? -1 : 1) * clampGaze(typingGazeX) * 7 : 0,
                    x: mood === "composing" ? clampGaze(typingGazeX) * 2.3 : 0,
                    y: mood === "composing" ? (lookUp ? -1.6 : 1.9) : 0,
                  }
        }
        transition={
          allowLively && mood === "idle" && ambientState === "lookAround"
            ? { duration: 2.15, ease: "easeInOut" }
            : allowLively && mood === "idle" && ambientState === "sleepy"
              ? { duration: 3.8, repeat: Infinity, ease: "easeInOut" }
              : { type: "spring", stiffness: 260, damping: 24 }
        }
      >
        <MinatoHead
          uid={uid}
          form={form}
          mood={mood}
          lookUp={lookUp}
          hovered={hovered}
          dragging={dragging}
          reaction={reaction}
          ambientState={ambientState}
          typingGazeX={typingGazeX}
          reducedMotion={reducedMotion}
        />
      </motion.g>

      {/* Dazzling swirling cyan-white Rasengan sphere in Minato's thrust right palm! */}
      {isRasengan && <RasenganOrb uid={uid} reducedMotion={reducedMotion} />}
    </g>
  );
}

export function MinatoDeskCharacter({
  uid,
  deskPhase,
  isPetted,
  isTyping,
  isCheering,
  reducedMotion,
}: CreatureDeskProps) {
  const isFlashActive = isPetted || isCheering;
  const form: MinatoPowerForm = isFlashActive ? "raijin" : "base";

  return (
    <g>
      <MinatoDefs uid={uid} />

      {/* Subtle golden flash sparks while focused at desk; full Yellow Flash aura on cheer/petted */}
      <g transform="translate(8, -2)">
        <MinatoFlashBackdrop
          uid={uid}
          form={form}
          mood="thinking"
          subtle={!isFlashActive}
          reducedMotion={reducedMotion}
        />
      </g>

      {/* Fourth Hokage white haori shoulders & dark-green Konoha Jonin flak vest behind desk */}
      <path
        d="M 44 69 H 92 L 94 87 H 42 Z"
        fill={`url(#${uid}-minato-haori)`}
        stroke={INK}
        strokeWidth="2.7"
        strokeLinejoin="round"
      />
      <path
        d="M 52 69.5 H 84 L 83.5 87 H 52.5 Z"
        fill={`url(#${uid}-minato-vest)`}
        stroke={INK}
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      <line x1="68" y1="70" x2="68" y2="86.5" stroke="#142611" strokeWidth="1.6" />
      <rect x="56" y="77.5" width="7.8" height="5.4" rx="1.1" fill="#3f6a34" stroke="#142611" strokeWidth="1.3" />
      <rect x="72.2" y="77.5" width="7.8" height="5.4" rx="1.1" fill="#3f6a34" stroke="#142611" strokeWidth="1.3" />
      {/* Neat high white Hokage collar lapels */}
      <path
        d="M 47 65 L 56.5 74 L 58 69.5 L 50.5 63.5 Z"
        fill="#ffffff"
        stroke={INK}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M 89 65 L 79.5 74 L 78 69.5 L 85.5 63.5 Z"
        fill="#ffffff"
        stroke={INK}
        strokeWidth="2"
        strokeLinejoin="round"
      />

      {/* Arms: Compact steel kunai raised cleanly on cheer/petted, or smooth shinobi typing hands */}
      {isFlashActive ? (
        <g>
          <path
            d="M 44 73 L 33 63 L 29 68 L 40 79 Z"
            fill={`url(#${uid}-minato-suit)`}
            stroke={INK}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <circle cx="31.5" cy="65" r="4.3" fill={`url(#${uid}-minato-skin)`} stroke={INK} strokeWidth="2" />

          <path
            d="M 92 73 L 103 63 L 107 68 L 96 79 Z"
            fill={`url(#${uid}-minato-suit)`}
            stroke={INK}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <circle cx="104.5" cy="65" r="4.3" fill={`url(#${uid}-minato-skin)`} stroke={INK} strokeWidth="2" />
          <FlyingRaijinKunai uid={uid} x={105} y={59} rotate={8} scale={0.94} />
        </g>
      ) : (
        <g>
          <motion.ellipse
            cx="40"
            cy="78"
            rx="5.8"
            ry="4.8"
            fill={`url(#${uid}-minato-skin)`}
            stroke={INK}
            strokeWidth="2.4"
            animate={reducedMotion || !isTyping ? undefined : { y: [0, -2.4, 0] }}
            transition={{ duration: 0.45, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.ellipse
            cx="96"
            cy="78"
            rx="5.8"
            ry="4.8"
            fill={`url(#${uid}-minato-skin)`}
            stroke={INK}
            strokeWidth="2.4"
            animate={reducedMotion || !isTyping ? undefined : { y: [-2.4, 0, -2.4] }}
            transition={{ duration: 0.45, repeat: Infinity, ease: "easeInOut" }}
          />
        </g>
      )}

      {/* Calm focused Fourth Hokage head */}
      <g transform="translate(8, -2)">
        <MinatoHead
          uid={uid}
          form={form}
          mood="thinking"
          lookUp={false}
          hovered={false}
          dragging={false}
          reaction={isPetted ? "petted" : "none"}
          ambientState="calm"
          deskPhase={deskPhase}
          typingGazeX={0}
          reducedMotion={reducedMotion}
        />
      </g>
    </g>
  );
}

export function MinatoCompactHead({ uid, mood, lookUp, reducedMotion }: CreatureCompactProps) {
  const form: MinatoPowerForm = mood === "done" ? "rasengan" : mood === "approval" ? "seal" : "base";

  return (
    <g>
      <MinatoDefs uid={uid} />
      {form !== "base" && <circle cx="60" cy="60" r="48" fill={`url(#${uid}-minato-flash)`} opacity="0.46" />}
      <g transform="translate(-14.4, 8) scale(1.24)">
        <MinatoHead
          uid={uid}
          form={form}
          mood={mood}
          lookUp={lookUp}
          hovered={false}
          dragging={false}
          reaction="none"
          ambientState="calm"
          typingGazeX={0}
          reducedMotion={reducedMotion}
        />
      </g>
    </g>
  );
}

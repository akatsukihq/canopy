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

type GokuPowerForm = "base" | "kiSense" | "ssj" | "ssb";

function getGokuPowerForm(
  mood: CompanionMood,
  reaction: CompanionPetReaction,
  ambientState: AmbientIdleState,
  deskPhase: "typing" | "smiling" | "cheer" | undefined,
  allowLively: boolean,
  reducedMotion: boolean,
): GokuPowerForm {
  if (mood === "done" || reaction === "excited") return "ssb";
  if (reaction === "petted" || deskPhase === "cheer") return "ssj";
  if (mood === "approval") return "kiSense";
  if (!reducedMotion && allowLively && mood === "idle" && (ambientState === "stretch" || ambientState === "hop")) {
    return "ssj";
  }
  return "base";
}

function GokuDefs({ uid, form }: { uid: string; form: GokuPowerForm }) {
  const hairTop = form === "ssb" ? "#e0f2fe" : form === "ssj" ? "#fef9c3" : "#3f3f46";
  const hairMid = form === "ssb" ? "#38bdf8" : form === "ssj" ? "#facc15" : "#18181b";
  const hairDeep = form === "ssb" ? "#0369a1" : form === "ssj" ? "#d97706" : "#09090b";

  return (
    <defs>
      <linearGradient id={`${uid}-goku-skin`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#fde4cc" />
        <stop offset="70%" stopColor="#f6c79c" />
        <stop offset="100%" stopColor="#e8ab78" />
      </linearGradient>

      <linearGradient id={`${uid}-goku-hair`} x1="28%" y1="0%" x2="72%" y2="100%">
        <stop offset="0%" stopColor={hairTop} />
        <stop offset="46%" stopColor={hairMid} />
        <stop offset="100%" stopColor={hairDeep} />
      </linearGradient>

      <linearGradient id={`${uid}-goku-gi`} x1="20%" y1="0%" x2="80%" y2="100%">
        <stop offset="0%" stopColor="#fb923c" />
        <stop offset="50%" stopColor="#f97316" />
        <stop offset="100%" stopColor="#c2410c" />
      </linearGradient>

      <linearGradient id={`${uid}-goku-blue`} x1="20%" y1="0%" x2="80%" y2="100%">
        <stop offset="0%" stopColor="#2563eb" />
        <stop offset="55%" stopColor="#1d4ed8" />
        <stop offset="100%" stopColor="#1e3a8a" />
      </linearGradient>

      <linearGradient id={`${uid}-goku-nimbus`} x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stopColor="#fef9c3" />
        <stop offset="48%" stopColor="#fde047" />
        <stop offset="100%" stopColor="#f59e0b" />
      </linearGradient>

      <radialGradient id={`${uid}-goku-aura-gold`} cx="50%" cy="56%" r="54%">
        <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.92" />
        <stop offset="50%" stopColor="#facc15" stopOpacity="0.46" />
        <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
      </radialGradient>

      <radialGradient id={`${uid}-goku-aura-blue`} cx="50%" cy="56%" r="54%">
        <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.94" />
        <stop offset="48%" stopColor="#38bdf8" stopOpacity="0.54" />
        <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
      </radialGradient>

      <radialGradient id={`${uid}-goku-kamehameha`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#ffffff" />
        <stop offset="36%" stopColor="#e0f2fe" />
        <stop offset="68%" stopColor="#38bdf8" stopOpacity="0.9" />
        <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
      </radialGradient>

      <radialGradient id={`${uid}-goku-kisense`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.95" />
        <stop offset="48%" stopColor="#facc15" stopOpacity="0.45" />
        <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
      </radialGradient>

      <linearGradient id={`${uid}-goku-pillar-cyan`} x1="50%" y1="100%" x2="50%" y2="0%">
        <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.58" />
        <stop offset="60%" stopColor="#bae6fd" stopOpacity="0.28" />
        <stop offset="100%" stopColor="#e0f2fe" stopOpacity="0" />
      </linearGradient>

      <linearGradient id={`${uid}-goku-pillar-gold`} x1="50%" y1="100%" x2="50%" y2="0%">
        <stop offset="0%" stopColor="#facc15" stopOpacity="0.5" />
        <stop offset="62%" stopColor="#fef08a" stopOpacity="0.24" />
        <stop offset="100%" stopColor="#fefce8" stopOpacity="0" />
      </linearGradient>
    </defs>
  );
}

/** Smooth, cinematic SSJ / SSB / Ki-Sense aura with zero rapid vibration. */
function GokuKiAura({
  uid,
  form,
  subtle = false,
  isVictory = false,
  reducedMotion,
}: {
  uid: string;
  form: GokuPowerForm;
  subtle?: boolean;
  isVictory?: boolean;
  reducedMotion: boolean;
}) {
  if (form === "base" && !subtle) return null;

  if (form === "kiSense") {
    return (
      <motion.g
        animate={reducedMotion ? undefined : { opacity: [0.42, 0.78, 0.42] }}
        transition={{ duration: 1.9, repeat: Infinity, ease: "easeInOut" }}
      >
        <ellipse cx="60" cy="64" rx="40" ry="44" fill={`url(#${uid}-goku-aura-gold)`} opacity="0.34" />
        <ellipse
          cx="60"
          cy="111"
          rx="28"
          ry="4.2"
          fill="none"
          stroke="#f59e0b"
          strokeWidth="1.6"
          strokeOpacity="0.48"
        />
      </motion.g>
    );
  }

  const isBlue = form === "ssb";
  const auraFill = isBlue ? `url(#${uid}-goku-aura-blue)` : `url(#${uid}-goku-aura-gold)`;
  const flameOuter = isBlue ? "#0ea5e9" : "#f59e0b";
  const flameCore = isBlue ? "#e0f2fe" : "#fef9c3";
  const sparkColor = isBlue ? "#bae6fd" : "#fef08a";
  const streakColor = isBlue ? "#7dd3fc" : "#fde047";

  if (subtle) {
    return (
      <g>
        <motion.ellipse
          cx="60"
          cy="68"
          rx="40"
          ry="44"
          fill={`url(#${uid}-goku-aura-gold)`}
          animate={reducedMotion ? undefined : { opacity: [0.34, 0.68, 0.34], scale: [0.98, 1.03, 0.98] }}
          transition={{ duration: 1.85, repeat: Infinity, ease: "easeInOut" }}
          style={{ transformBox: "fill-box", transformOrigin: "50% 60%" }}
        />
        {/* Subtle rising golden focus streaks */}
        <motion.g
          stroke="#fde047"
          strokeWidth="1.8"
          strokeLinecap="round"
          animate={reducedMotion ? undefined : { y: [4, -8, 4], opacity: [0.35, 0.85, 0.35] }}
          transition={{ duration: 1.75, repeat: Infinity, ease: "easeInOut" }}
        >
          <line x1="25" y1="68" x2="25" y2="42" />
          <line x1="95" y1="64" x2="95" y2="38" />
        </motion.g>
        {!reducedMotion && (
          <g>
            {[
              { cx: 22, cy: 58, r: 2.1, delay: 0 },
              { cx: 98, cy: 52, r: 1.9, delay: 0.55 },
              { cx: 30, cy: 36, r: 1.6, delay: 1.1 },
            ].map((ember, idx) => (
              <motion.circle
                key={idx}
                cx={ember.cx}
                cy={ember.cy}
                r={ember.r}
                fill="#fef08a"
                animate={{ y: [6, -14], opacity: [0, 0.9, 0] }}
                transition={{ duration: 1.8, delay: ember.delay, repeat: Infinity, ease: "easeOut" }}
              />
            ))}
          </g>
        )}
      </g>
    );
  }

  return (
    <g>
      {/* Victory mode (mood === "done" + SSB): Rising God-Ki light pillars + expanding cyan-gold shockwave */}
      {isBlue && isVictory && (
        <g>
          {/* Rising God-Ki vertical light pillars */}
          {[
            { x: 16, width: 9, fill: `url(#${uid}-goku-pillar-cyan)`, delay: 0 },
            { x: 35, width: 11, fill: `url(#${uid}-goku-pillar-gold)`, delay: 0.45 },
            { x: 74, width: 11, fill: `url(#${uid}-goku-pillar-gold)`, delay: 0.25 },
            { x: 95, width: 9, fill: `url(#${uid}-goku-pillar-cyan)`, delay: 0.65 },
          ].map((pillar, idx) => (
            <motion.rect
              key={idx}
              x={pillar.x}
              y="4"
              width={pillar.width}
              height="108"
              rx={pillar.width / 2}
              fill={pillar.fill}
              animate={reducedMotion ? { opacity: 0.55 } : { opacity: [0.22, 0.78, 0.22], scaleY: [0.92, 1.04, 0.92] }}
              transition={{ duration: 1.85, delay: pillar.delay, repeat: Infinity, ease: "easeInOut" }}
              style={{ transformBox: "fill-box", transformOrigin: "50% 100%" }}
            />
          ))}

          {/* Expanding cyan-gold victory shockwave burst */}
          {!reducedMotion && (
            <>
              <motion.circle
                cx="60"
                cy="70"
                r="38"
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.8"
                animate={{ scale: [0.55, 1.48], opacity: [0.85, 0] }}
                transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }}
                style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
              />
              <motion.circle
                cx="60"
                cy="70"
                r="34"
                fill="none"
                stroke="#facc15"
                strokeWidth="2.2"
                animate={{ scale: [0.5, 1.42], opacity: [0.8, 0] }}
                transition={{ duration: 1.8, delay: 0.9, repeat: Infinity, ease: "easeOut" }}
                style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
              />
            </>
          )}
          {reducedMotion && (
            <circle
              cx="60"
              cy="70"
              r="49"
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2"
              strokeDasharray="7 5"
              opacity="0.55"
            />
          )}
        </g>
      )}

      {/* Ground ki pressure dust ring */}
      <motion.ellipse
        cx="60"
        cy="111"
        rx="35"
        ry="5.5"
        fill="none"
        stroke={flameOuter}
        strokeWidth="2.1"
        strokeOpacity="0.6"
        animate={reducedMotion ? undefined : { rx: [31, 41, 31], opacity: [0.65, 0.22, 0.65] }}
        transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
      />
      <ellipse cx="60" cy="111" rx="23" ry="3.2" fill={flameCore} fillOpacity="0.32" />

      {/* Luminous radial ki halo */}
      <motion.ellipse
        cx="60"
        cy="66"
        rx="50"
        ry="54"
        fill={auraFill}
        animate={reducedMotion ? undefined : { scale: [0.97, 1.04, 0.97], opacity: [0.8, 0.98, 0.8] }}
        transition={{ duration: 1.65, repeat: Infinity, ease: "easeInOut" }}
        style={{ transformBox: "fill-box", transformOrigin: "50% 60%" }}
      />

      {/* Sculpted outer Ki flame envelope */}
      <motion.path
        d="M 24 109 C 15 94 14 78 20 62 L 13 46 L 27 37 L 31 17 L 45 24 L 54 4 L 64 19 L 76 7 L 83 27 L 98 22 L 95 41 L 107 51 L 98 67 C 104 82 103 96 96 109 Z"
        fill={flameCore}
        fillOpacity="0.42"
        stroke={flameOuter}
        strokeWidth="2.2"
        strokeLinejoin="round"
        animate={reducedMotion ? undefined : { scaleY: [0.98, 1.04, 0.98], opacity: [0.76, 0.98, 0.76] }}
        transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
        style={{ transformBox: "fill-box", transformOrigin: "50% 92%" }}
      />

      {/* Inner bright flame core */}
      <motion.path
        d="M 32 107 C 26 94 25 80 30 67 L 25 53 L 37 43 L 43 25 L 55 31 L 62 16 L 72 29 L 83 23 L 85 43 L 95 55 L 89 69 C 94 82 93 95 88 107 Z"
        fill={flameCore}
        fillOpacity="0.38"
        animate={reducedMotion ? undefined : { scaleY: [1, 1.05, 1], opacity: [0.55, 0.88, 0.55] }}
        transition={{ duration: 1.75, delay: 0.25, repeat: Infinity, ease: "easeInOut" }}
        style={{ transformBox: "fill-box", transformOrigin: "50% 92%" }}
      />

      {/* Vertical rising light streaks */}
      <motion.g
        stroke={streakColor}
        strokeWidth="1.9"
        strokeLinecap="round"
        animate={reducedMotion ? undefined : { y: [5, -10, 5], opacity: [0.3, 0.88, 0.3] }}
        transition={{ duration: 1.7, repeat: Infinity, ease: "easeInOut" }}
      >
        <line x1="21" y1="88" x2="21" y2="56" />
        <line x1="99" y1="84" x2="99" y2="52" />
        <line x1="33" y1="42" x2="33" y2="20" />
        <line x1="88" y1="40" x2="88" y2="18" />
      </motion.g>

      {/* Smooth rising ki embers */}
      {!reducedMotion && (
        <g>
          {[
            { cx: 18, cy: 78, r: 2.3, delay: 0, duration: 1.65 },
            { cx: 102, cy: 72, r: 2.1, delay: 0.45, duration: 1.75 },
            { cx: 26, cy: 48, r: 1.8, delay: 0.85, duration: 1.55 },
            { cx: 95, cy: 44, r: 2.0, delay: 1.2, duration: 1.85 },
            { cx: 41, cy: 28, r: 1.6, delay: 0.3, duration: 1.95 },
            { cx: 81, cy: 26, r: 1.6, delay: 1.05, duration: 1.9 },
          ].map((ember, idx) => (
            <motion.circle
              key={idx}
              cx={ember.cx}
              cy={ember.cy}
              r={ember.r}
              fill={sparkColor}
              animate={{ y: [6, -20], opacity: [0, 0.95, 0] }}
              transition={{ duration: ember.duration, delay: ember.delay, repeat: Infinity, ease: "easeOut" }}
            />
          ))}
        </g>
      )}

      {/* Sleek intermittent god-ki lightning arcs during SSB (smooth 1.45s+, never strobing) */}
      {isBlue && !reducedMotion && (
        <g stroke="#e0f2fe" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <motion.path
            d="M 16 44 L 25 53 L 20 61 L 28 70"
            animate={{ opacity: [0, 0.92, 0.25, 0] }}
            transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.path
            d="M 104 42 L 95 51 L 100 59 L 92 69"
            animate={{ opacity: [0, 0.2, 0.95, 0] }}
            transition={{ duration: 1.65, delay: 0.45, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.path
            d="M 45 12 L 50 20 L 46 27"
            animate={{ opacity: [0, 0.85, 0] }}
            transition={{ duration: 1.45, delay: 0.8, repeat: Infinity, ease: "easeInOut" }}
          />
        </g>
      )}
    </g>
  );
}

/** Sharp Dragon Ball angled eyes with SSJ emerald / SSB cyan iris, smooth gaze & calm error focus. */
function GokuAnimeEyes({
  form,
  mood,
  lookUp,
  hovered,
  dragging,
  ambientState,
  typingGazeX,
  reducedMotion,
}: {
  form: GokuPowerForm;
  mood: CompanionMood;
  lookUp: boolean;
  hovered: boolean;
  dragging: boolean;
  ambientState: AmbientIdleState;
  typingGazeX: number;
  reducedMotion: boolean;
}) {
  if (!reducedMotion && ambientState === "sleepy" && mood === "idle") {
    return (
      <g>
        <path d="M 41.5 55 Q 47 58.6 52.5 55" stroke={INK} strokeWidth="2.5" strokeLinecap="round" fill="none" />
        <path d="M 67.5 55 Q 73 58.6 78.5 55" stroke={INK} strokeWidth="2.5" strokeLinecap="round" fill="none" />
      </g>
    );
  }

  const isComposing = mood === "composing";
  const isError = mood === "error";
  const isLookingAround = !reducedMotion && mood === "idle" && ambientState === "lookAround" && !hovered;
  const gazeX = isComposing && !reducedMotion ? clampGaze(typingGazeX) * 2.8 : form === "kiSense" ? 0.6 : 0;
  const gazeY = isComposing ? (lookUp ? -1.4 : 1.35) : 0;

  const irisColor = form === "ssb" ? "#06b6d4" : form === "ssj" ? "#10b981" : "#111214";
  const irisGlow = form === "ssb" ? "#38bdf8" : form === "ssj" ? "#34d399" : form === "kiSense" ? "#facc15" : null;

  const shouldBlink = !reducedMotion && !isComposing && !dragging && form !== "kiSense";

  return (
    <motion.g
      style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
      animate={shouldBlink ? { scaleY: [1, 1, 0.1, 1, 1] } : undefined}
      transition={
        shouldBlink
          ? { duration: 4.8, times: [0, 0.89, 0.93, 0.97, 1], repeat: Infinity, ease: "easeInOut" }
          : undefined
      }
    >
      {/* Crisp angled Dragon Ball sclera */}
      <path
        d={
          isError
            ? "M 40.5 51.8 L 54.5 53.6 L 53.6 59.2 Q 46.5 60.2 41.5 57.8 Z"
            : "M 40.5 50.4 L 54.5 52.8 L 53.5 59.8 Q 46.5 61 41.5 58 Z"
        }
        fill="#ffffff"
        stroke={INK}
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d={
          isError
            ? "M 79.5 51.8 L 65.5 53.6 L 66.4 59.2 Q 73.5 60.2 78.5 57.8 Z"
            : "M 79.5 50.4 L 65.5 52.8 L 66.5 59.8 Q 73.5 61 78.5 58 Z"
        }
        fill="#ffffff"
        stroke={INK}
        strokeWidth="1.9"
        strokeLinejoin="round"
      />

      {/* Smooth spring-tracked irises, pupils & specular catchlights */}
      <motion.g
        animate={
          reducedMotion
            ? { x: 0, y: gazeY }
            : isLookingAround
              ? { x: [0, -2.4, -2.4, 2.4, 2.4, 0], y: 0 }
              : { x: gazeX, y: gazeY }
        }
        transition={
          reducedMotion
            ? { duration: 0 }
            : isLookingAround
              ? { duration: 2.15, times: [0, 0.18, 0.42, 0.62, 0.85, 1], ease: "easeInOut" }
              : { type: "spring", stiffness: 290, damping: 26, mass: 0.48 }
        }
      >
        {irisGlow && (
          <>
            <circle cx="48.2" cy="55.6" r="4.1" fill={irisGlow} fillOpacity={form === "kiSense" ? 0.24 : 0.34} />
            <circle cx="71.8" cy="55.6" r="4.1" fill={irisGlow} fillOpacity={form === "kiSense" ? 0.24 : 0.34} />
          </>
        )}
        <ellipse cx="48.2" cy="55.6" rx="2.7" ry={isError ? 2.8 : 3.3} fill={irisColor} />
        <ellipse cx="71.8" cy="55.6" rx="2.7" ry={isError ? 2.8 : 3.3} fill={irisColor} />
        <circle cx="48.2" cy="55.8" r="1.15" fill={INK} />
        <circle cx="71.8" cy="55.8" r="1.15" fill={INK} />
        <circle cx="47.2" cy="54.2" r="1.05" fill="#ffffff" />
        <circle cx="70.8" cy="54.2" r="1.05" fill="#ffffff" />
      </motion.g>

      {/* Bold angled upper lash line */}
      <path
        d={isError ? "M 39.8 51.5 L 55 53.6" : "M 39.8 50.1 L 55 52.8"}
        stroke={INK}
        strokeWidth="2.55"
        strokeLinecap="round"
      />
      <path
        d={isError ? "M 80.2 51.5 L 65 53.6" : "M 80.2 50.1 L 65 52.8"}
        stroke={INK}
        strokeWidth="2.55"
        strokeLinecap="round"
      />
    </motion.g>
  );
}

/** Instant Transmission golden lock-on ring + two fingers pressed cleanly to Goku's forehead. */
function GokuInstantTransmissionHand({
  uid,
  reducedMotion,
  compact = false,
}: {
  uid: string;
  reducedMotion: boolean;
  compact?: boolean;
}) {
  return (
    <g>
      {/* Glowing golden lock-on halo & telemetry radar centered on forehead contact point */}
      <g>
        <circle cx="63" cy="43" r="13" fill={`url(#${uid}-goku-kisense)`} />

        {/* Expanding radar pulse ring */}
        {!reducedMotion && (
          <motion.circle
            cx="63"
            cy="43"
            r="10"
            fill="none"
            stroke="#facc15"
            strokeWidth="2.1"
            animate={{ scale: [0.7, 2.25], opacity: [0.9, 0] }}
            transition={{ duration: 1.75, repeat: Infinity, ease: "easeOut" }}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          />
        )}

        {/* Rotating golden lock-on ring with crisp telemetry ticks */}
        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          animate={reducedMotion ? undefined : { rotate: [0, 360] }}
          transition={{ duration: 5.5, repeat: Infinity, ease: "linear" }}
        >
          <circle cx="63" cy="43" r="11.5" fill="none" stroke="#f59e0b" strokeWidth="1.7" strokeDasharray="5 4" />
          <line x1="63" y1="28.5" x2="63" y2="32.5" stroke="#fef08a" strokeWidth="1.9" strokeLinecap="round" />
          <line x1="63" y1="53.5" x2="63" y2="57.5" stroke="#fef08a" strokeWidth="1.9" strokeLinecap="round" />
          <line x1="48.5" y1="43" x2="52.5" y2="43" stroke="#fef08a" strokeWidth="1.9" strokeLinecap="round" />
          <line x1="73.5" y1="43" x2="77.5" y2="43" stroke="#fef08a" strokeWidth="1.9" strokeLinecap="round" />
        </motion.g>
      </g>

      {/* Raised right forearm & blue wrist cuff (omitted in tight compact portrait where only fingers peek in) */}
      {!compact && (
        <g>
          {/* Forearm sweeping cleanly from right shoulder up toward forehead */}
          <path d="M 83 78 C 91 71 91 58 76 51" stroke={INK} strokeWidth="13.5" strokeLinecap="round" fill="none" />
          <path
            d="M 83 78 C 91 71 91 58 76 51"
            stroke={`url(#${uid}-goku-skin)`}
            strokeWidth="8.5"
            strokeLinecap="round"
            fill="none"
          />
          {/* Blue wrist cuff */}
          <rect
            x="76.5"
            y="50.5"
            width="10.2"
            height="5.2"
            rx="2.1"
            transform="rotate(42 81.5 53)"
            fill={`url(#${uid}-goku-blue)`}
            stroke={INK}
            strokeWidth="1.9"
          />
        </g>
      )}

      {/* Iconic two extended fingers touching the forehead */}
      <g>
        {/* Palm & curled fingers */}
        <ellipse
          cx="73.5"
          cy="48.8"
          rx="5.2"
          ry="4.4"
          transform="rotate(-24 73.5 48.8)"
          fill={`url(#${uid}-goku-skin)`}
          stroke={INK}
          strokeWidth="2.1"
        />
        {/* Index & middle fingers extended onto forehead */}
        <path
          d="M 71.5 45.2 L 62.5 41.2 C 60.8 40.5 60 42.6 61.6 43.4 L 69.8 47.2 Z"
          fill={`url(#${uid}-goku-skin)`}
          stroke={INK}
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        <path
          d="M 70.2 48.1 L 61.5 44.3 C 59.9 43.6 59.2 45.6 60.8 46.4 L 69.1 50.1 Z"
          fill={`url(#${uid}-goku-skin)`}
          stroke={INK}
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        {/* Subtle bright contact glint at fingertips */}
        <circle cx="62" cy="43" r="2.2" fill="#fef9c3" />
      </g>
    </g>
  );
}

function GokuHead({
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
  form: GokuPowerForm;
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
  const isSuper = form === "ssj" || form === "ssb";
  const isError = mood === "error";
  const isKiSense = form === "kiSense";
  const isYawn = !reducedMotion && ambientState === "stretch" && !isSuper && !isKiSense;
  const isJoyful =
    ((reaction === "petted" || reaction === "excited") && !reducedMotion) ||
    mood === "done" ||
    (mood === "idle" && !reducedMotion && ambientState === "hop") ||
    deskPhase === "cheer";

  const browColor = form === "ssb" ? "#0284c7" : form === "ssj" ? "#ca8a04" : INK;
  const sheenColor = form === "ssb" ? "#f0f9ff" : form === "ssj" ? "#fefce8" : "#64748b";
  const hairAccentStroke = form === "ssb" ? "#0369a1" : form === "ssj" ? "#b45309" : "#27272a";

  return (
    <g>
      {/* Anime ears with crisp inner contour */}
      <path
        d="M 34 50 C 27 49 27 60 34 61 Z"
        fill={`url(#${uid}-goku-skin)`}
        stroke={INK}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path d="M 31.2 53.5 C 29.8 54.5 29.8 57.5 31.5 58.2" stroke="#c88d62" strokeWidth="1.3" strokeLinecap="round" />

      <path
        d="M 86 50 C 93 49 93 60 86 61 Z"
        fill={`url(#${uid}-goku-skin)`}
        stroke={INK}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path d="M 88.8 53.5 C 90.2 54.5 90.2 57.5 88.5 58.2" stroke="#c88d62" strokeWidth="1.3" strokeLinecap="round" />

      {/* Iconic asymmetrical Goku hair silhouette: Base sweeps left/right; SSJ/SSB explodes upward! */}
      <path
        d={
          isSuper
            ? "M 29 53 L 15 41 L 27 36 L 15 21 L 34 25 L 33 7 L 48 19 L 55 2 L 64 17 L 75 3 L 78 21 L 96 11 L 90 29 L 106 25 L 93 40 L 103 48 L 90 53 Z"
            : "M 30 56 L 11 54 L 25 45 L 6 36 L 27 34 L 14 19 L 38 25 L 45 9 L 57 21 L 71 10 L 74 24 L 98 17 L 86 33 L 107 38 L 90 46 L 100 55 L 89 56 Z"
        }
        fill={`url(#${uid}-goku-hair)`}
        stroke={INK}
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Sculpted glossy anime hair highlight facets & spike definition */}
      {isSuper ? (
        <g>
          <g fill={sheenColor} fillOpacity="0.72">
            <path d="M 36 13 L 43 22 L 38 24 Z" />
            <path d="M 55 7 L 60 20 L 52 21 Z" />
            <path d="M 74 9 L 75 22 L 69 20 Z" />
            <path d="M 91 16 L 86 27 L 82 24 Z" />
          </g>
          <g stroke={hairAccentStroke} strokeWidth="1.3" strokeLinecap="round" opacity="0.45">
            <path d="M 48 19 L 44 27" />
            <path d="M 64 17 L 62 25" />
            <path d="M 78 21 L 74 28" />
          </g>
        </g>
      ) : (
        <g stroke={sheenColor} strokeWidth="1.9" strokeLinecap="round" opacity="0.62">
          <path d="M 16 37 Q 25 34 32 36" />
          <path d="M 24 24 Q 32 23 38 26" />
          <path d="M 47 17 Q 53 17 57 20" />
          <path d="M 78 23 Q 86 22 93 23" />
          <path d="M 91 38 Q 97 38 102 39" />
        </g>
      )}

      {/* Tapered sharp anime jawline */}
      <path
        d="M 34 44 C 34 33 45 29 60 29 C 75 29 86 33 86 44 C 86 58 76 70 60 73 C 44 70 34 58 34 44 Z"
        fill={`url(#${uid}-goku-skin)`}
        stroke={INK}
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Signature Saiyan front bangs framing the forehead */}
      <path
        d={
          isSuper
            ? "M 33 45 C 35 31 46 25 60 25 C 74 25 85 31 87 45 L 80 37 L 76 48 L 68 35 L 60 49 L 52 35 L 44 48 L 40 37 Z"
            : "M 33 46 C 35 31 46 25 60 25 C 74 25 85 31 87 46 L 81 39 L 76 49 L 68 37 L 62 50 L 55 37 L 46 49 L 40 39 Z"
        }
        fill={`url(#${uid}-goku-hair)`}
        stroke={INK}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />

      {/* Fierce angled Saiyan eyebrows + subtle inner furrow when powered or focused */}
      <path
        d={
          isSuper ? "M 39.5 46.2 L 54.5 50.8" : isKiSense || isError ? "M 40 47.4 L 54.2 50.6" : "M 40.5 47.8 L 54 49.5"
        }
        stroke={browColor}
        strokeWidth="2.6"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={
          isSuper ? "M 80.5 46.2 L 65.5 50.8" : isKiSense || isError ? "M 80 47.4 L 65.8 50.6" : "M 79.5 47.8 L 66 49.5"
        }
        stroke={browColor}
        strokeWidth="2.6"
        strokeLinecap="round"
        fill="none"
      />
      {(isSuper || isKiSense || isError) && (
        <path d="M 57.5 49.5 V 52 M 62.5 49.5 V 52" stroke="#c88d62" strokeWidth="1.2" strokeLinecap="round" />
      )}

      {/* Dragon Ball angled eyes */}
      <GokuAnimeEyes
        form={form}
        mood={mood}
        lookUp={lookUp}
        hovered={hovered}
        dragging={dragging}
        ambientState={ambientState}
        typingGazeX={typingGazeX}
        reducedMotion={reducedMotion}
      />

      {/* Tactical battle scuff & adhesive band-aid when regrouping on error */}
      {isError && (
        <g>
          {/* Left cheek battle scuff lines */}
          <path
            d="M 38.5 61.2 L 43 60.2 M 39.5 63.2 L 43.8 62.4"
            stroke="#b45309"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          {/* Crisp adhesive band-aid on right cheek */}
          <g transform="translate(75.5, 62) rotate(-18)">
            <rect x="-5.5" y="-2.6" width="11" height="5.2" rx="2.2" fill="#fef3c7" stroke={INK} strokeWidth="1.4" />
            <rect x="-2" y="-2.2" width="4" height="4.4" fill="#fde68a" />
            <circle cx="-3.6" cy="0" r="0.55" fill="#b45309" />
            <circle cx="3.6" cy="0" r="0.55" fill="#b45309" />
          </g>
        </g>
      )}

      {/* Crisp anime nose shadow */}
      <path d="M 59.4 59.5 L 61.1 61.3" stroke="#c88d62" strokeWidth="1.7" strokeLinecap="round" />

      {/* Confident Saiyan smirk / intense battle grin / focused mouth */}
      {form === "ssb" ? (
        <path
          d="M 52.5 64 Q 60 69.8 67.5 64 Q 60 65.4 52.5 64 Z"
          fill="#ffffff"
          stroke={INK}
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
      ) : isYawn ? (
        <ellipse cx="60" cy="65.8" rx="3" ry="3.5" fill={INK} />
      ) : isKiSense ? (
        <path d="M 55.5 65.5 Q 60 64.6 64.5 65.5" stroke={INK} strokeWidth="2.2" strokeLinecap="round" fill="none" />
      ) : isError ? (
        <path d="M 55.2 66 Q 60 64.5 65 65.8" stroke={INK} strokeWidth="2.2" strokeLinecap="round" fill="none" />
      ) : isJoyful || hovered ? (
        <path d="M 53 63.8 Q 60 69.5 67 63.8 Z" fill="#ffffff" stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />
      ) : (
        <path d="M 54.5 65.2 Q 61.5 67.5 66.5 63.5" stroke={INK} strokeWidth="2.2" strokeLinecap="round" fill="none" />
      )}
    </g>
  );
}

/** Shared forearm + blue wrist cuff helper for solid martial arts arms. */
function GokuArmWithCuff({
  uid,
  x,
  y,
  width = 11.5,
  height = 16.5,
  angle,
  pivotX,
  pivotY,
  cuffOffsetY = 6.5,
  kiGlow = false,
}: {
  uid: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  angle: number;
  pivotX: number;
  pivotY: number;
  cuffOffsetY?: number;
  kiGlow?: boolean;
}) {
  return (
    <g transform={`rotate(${angle} ${pivotX} ${pivotY})`}>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={width / 2}
        fill={`url(#${uid}-goku-skin)`}
        stroke={INK}
        strokeWidth="2.7"
      />
      <rect
        x={x + 0.3}
        y={y + cuffOffsetY}
        width={width - 0.6}
        height="4.8"
        rx="2"
        fill={`url(#${uid}-goku-blue)`}
        stroke={INK}
        strokeWidth="1.8"
      />
      {kiGlow && <circle cx={x + width / 2} cy={y + height - 2} r="5.2" fill="#fef08a" fillOpacity="0.45" />}
    </g>
  );
}

export function GokuBody({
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
  const form = getGokuPowerForm(mood, reaction, ambientState, undefined, allowLively, reducedMotion);
  const isBlue = form === "ssb";
  const isSuperSaiyan = form === "ssj";
  const isKiSense = form === "kiSense";
  const isVictory = mood === "done";
  const isPetted = (reaction === "petted" || reaction === "excited") && !reducedMotion;
  const isWaving =
    !dragging && !isPetted && !isKiSense && allowLively && mood === "idle" && (hovered || ambientState === "wave");

  // FLYING NIMBUS (Kinto'un) smooth glide when dragged horizontally!
  if (dragging && !reducedMotion && (dragDirection === "left" || dragDirection === "right")) {
    const mirror = dragDirection === "left" ? "translate(120, 0) scale(-1, 1)" : undefined;
    return (
      <g transform={mirror}>
        <GokuDefs uid={uid} form="base" />
        {/* Smooth golden Nimbus wind ribbons */}
        <motion.g
          animate={{ opacity: [0.42, 0.92, 0.42], x: [0, -6, 0] }}
          transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
        >
          <line x1="2" y1="86" x2="23" y2="86" stroke="#facc15" strokeWidth="3.2" strokeLinecap="round" />
          <line x1="8" y1="94" x2="26" y2="94" stroke="#fef08a" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="4" y1="101" x2="18" y2="101" stroke="#f59e0b" strokeWidth="2" strokeLinecap="round" />
        </motion.g>

        <motion.g
          style={{ transformBox: "fill-box", transformOrigin: "50% 70%" }}
          animate={{ y: [0, -3.2, 0], rotate: [4.5, 7, 4.5] }}
          transition={{ duration: 0.85, repeat: Infinity, ease: "easeInOut" }}
        >
          {/* Fluffy Golden Flying Nimbus cloud */}
          <path
            d="M 21 98 C 13 98 13 86 24 84 C 27 75 42 74 49 79 C 58 73 75 74 81 83 C 93 82 98 95 86 100 H 26 Z"
            fill={`url(#${uid}-goku-nimbus)`}
            stroke={INK}
            strokeWidth="2.7"
            strokeLinejoin="round"
          />
          <path d="M 29 92 Q 52 87 79 93" stroke="#d97706" strokeWidth="2.1" strokeLinecap="round" fill="none" />
          <path d="M 33 82 Q 44 79 52 82" stroke="#fefce8" strokeWidth="1.9" strokeLinecap="round" fill="none" />

          {/* Flowing blue obi sash trailing in the breeze */}
          <motion.path
            d="M 42 82 L 28 86 L 32 91 L 44 86 Z"
            fill={`url(#${uid}-goku-blue)`}
            stroke={INK}
            strokeWidth="2"
            strokeLinejoin="round"
            style={{ transformBox: "fill-box", transformOrigin: "90% 30%" }}
            animate={{ rotate: [-5, 6, -5] }}
            transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
          />

          {/* Goku riding Nimbus */}
          <path
            d="M 43 69 H 76 L 78 86 H 41 Z"
            fill={`url(#${uid}-goku-gi)`}
            stroke={INK}
            strokeWidth="2.7"
            strokeLinejoin="round"
          />
          <path d="M 52 69 L 60 79 L 68 69 Z" fill={`url(#${uid}-goku-blue)`} stroke={INK} strokeWidth="2" />
          <rect
            x="42"
            y="80"
            width="35"
            height="5.2"
            rx="2.5"
            fill={`url(#${uid}-goku-blue)`}
            stroke={INK}
            strokeWidth="2"
          />
          <g transform="translate(5, -2) scale(0.92)">
            <GokuHead
              uid={uid}
              form="base"
              mood={mood}
              lookUp={false}
              hovered
              dragging
              reaction="none"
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
      <GokuDefs uid={uid} form={form} />

      {/* Super Saiyan / SSB / Victory / Ki-Sense / Hover aura behind Goku */}
      <GokuKiAura
        uid={uid}
        form={form}
        subtle={form === "base" && hovered && allowLively}
        isVictory={isVictory}
        reducedMotion={reducedMotion}
      />

      {/* Martial arts boots (bottom exactly at y=111) with yellow strap & red sole trim */}
      <g>
        <rect
          x="41"
          y="96"
          width="15.5"
          height="15"
          rx="5.8"
          fill={`url(#${uid}-goku-blue)`}
          stroke={INK}
          strokeWidth="2.7"
        />
        <line x1="43.5" y1="101.2" x2="54" y2="101.2" stroke="#facc15" strokeWidth="2.2" strokeLinecap="round" />
        <line x1="44" y1="108.2" x2="53.5" y2="108.2" stroke="#ef4444" strokeWidth="2.1" strokeLinecap="round" />

        <rect
          x="63.5"
          y="96"
          width="15.5"
          height="15"
          rx="5.8"
          fill={`url(#${uid}-goku-blue)`}
          stroke={INK}
          strokeWidth="2.7"
        />
        <line x1="66" y1="101.2" x2="76.5" y2="101.2" stroke="#facc15" strokeWidth="2.2" strokeLinecap="round" />
        <line x1="66.5" y1="108.2" x2="76" y2="108.2" stroke="#ef4444" strokeWidth="2.1" strokeLinecap="round" />
      </g>

      {/* Smoothly swaying blue obi belt sash tail */}
      <motion.path
        d="M 79 92 L 91 101 L 84 105.5 L 75 96 Z"
        fill={`url(#${uid}-goku-blue)`}
        stroke={INK}
        strokeWidth="2.2"
        strokeLinejoin="round"
        style={{ transformBox: "fill-box", transformOrigin: "10% 10%" }}
        animate={reducedMotion ? undefined : { rotate: form !== "base" ? [-5, 9, -5] : [-2, 4, -2] }}
        transition={{ duration: form !== "base" ? 1.55 : 2.6, repeat: Infinity, ease: "easeInOut" }}
      />

      {/* Orange Turtle Hermit Gi torso */}
      <path
        d="M 39 73 H 81 C 85 73 85 88 81 98 H 39 C 35 88 35 73 39 73 Z"
        fill={`url(#${uid}-goku-gi)`}
        stroke={INK}
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      {/* Crisp orange gi V-neck fold lines */}
      <path d="M 45.5 73 L 58 88" stroke="#c2410c" strokeWidth="2" strokeLinecap="round" />
      <path d="M 74.5 73 L 62 88" stroke="#c2410c" strokeWidth="2" strokeLinecap="round" />
      {/* Royal-blue V-neck undershirt */}
      <path
        d="M 48 73 L 60 86 L 72 73 Z"
        fill={`url(#${uid}-goku-blue)`}
        stroke={INK}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      {/* Blue martial arts waist obi + knot */}
      <rect
        x="38"
        y="88.5"
        width="44"
        height="6.2"
        rx="2.6"
        fill={`url(#${uid}-goku-blue)`}
        stroke={INK}
        strokeWidth="2.2"
      />
      <rect x="73" y="89.4" width="6.2" height="4.4" rx="1.8" fill="#2563eb" stroke={INK} strokeWidth="1.5" />
      {/* Crisp white Turtle Hermit emblem badge with stylized kanji strokes */}
      <circle cx="71.5" cy="81.5" r="3.9" fill="#ffffff" stroke={INK} strokeWidth="1.4" />
      <path
        d="M 69.8 80.3 H 73.2 M 71.5 79.4 V 83.4 M 70 82.4 H 73"
        stroke={INK}
        strokeWidth="1.05"
        strokeLinecap="round"
      />

      {/* Arms (rock-solid martial arts stance, ZERO vibration/flailing) */}
      {isBlue ? (
        <g>
          {/* Cupped two-handed Kamehameha arms with blue wrist cuffs */}
          <path d="M 36 77 C 30 85 36 93 48 91" stroke={INK} strokeWidth="14.2" strokeLinecap="round" fill="none" />
          <path
            d="M 36 77 C 30 85 36 93 48 91"
            stroke={`url(#${uid}-goku-skin)`}
            strokeWidth="9"
            strokeLinecap="round"
            fill="none"
          />
          <rect
            x="35.5"
            y="86"
            width="6.4"
            height="9.6"
            rx="2.2"
            transform="rotate(-14 38.7 90.8)"
            fill={`url(#${uid}-goku-blue)`}
            stroke={INK}
            strokeWidth="1.8"
          />

          <path d="M 84 77 C 90 85 84 93 72 91" stroke={INK} strokeWidth="14.2" strokeLinecap="round" fill="none" />
          <path
            d="M 84 77 C 90 85 84 93 72 91"
            stroke={`url(#${uid}-goku-skin)`}
            strokeWidth="9"
            strokeLinecap="round"
            fill="none"
          />
          <rect
            x="78.1"
            y="86"
            width="6.4"
            height="9.6"
            rx="2.2"
            transform="rotate(14 81.3 90.8)"
            fill={`url(#${uid}-goku-blue)`}
            stroke={INK}
            strokeWidth="1.8"
          />

          <circle cx="47" cy="89" r="5.3" fill={`url(#${uid}-goku-skin)`} stroke={INK} strokeWidth="2.3" />
          <circle cx="73" cy="89" r="5.3" fill={`url(#${uid}-goku-skin)`} stroke={INK} strokeWidth="2.3" />
        </g>
      ) : isSuperSaiyan ? (
        <g>
          {/* Locked-in Super Saiyan clenched power-up fists (solid, ZERO vibration) */}
          <GokuArmWithCuff
            uid={uid}
            x={25}
            y={73}
            width={12}
            height={17}
            angle={22}
            pivotX={31}
            pivotY={82}
            cuffOffsetY={6}
            kiGlow
          />
          <GokuArmWithCuff
            uid={uid}
            x={83}
            y={73}
            width={12}
            height={17}
            angle={-22}
            pivotX={89}
            pivotY={82}
            cuffOffsetY={6}
            kiGlow
          />
        </g>
      ) : isKiSense ? (
        <g>
          {/* Left arm grounded at side while right arm raises in front of head for Instant Transmission */}
          <GokuArmWithCuff uid={uid} x={27} y={77} angle={14} pivotX={33} pivotY={85} />
        </g>
      ) : isWaving ? (
        <>
          <GokuArmWithCuff uid={uid} x={27} y={77} angle={14} pivotX={33} pivotY={85} />
          <motion.g
            style={{ transformBox: "fill-box", transformOrigin: "20% 80%" }}
            animate={reducedMotion ? undefined : { rotate: [0, -12, 5, -10, 0] }}
            transition={{ duration: 1.4, repeat: Infinity, repeatDelay: 0.7, ease: "easeInOut" }}
          >
            <GokuArmWithCuff uid={uid} x={84} y={63} angle={22} pivotX={90} pivotY={71} cuffOffsetY={6} />
          </motion.g>
        </>
      ) : mood === "composing" ? (
        <g>
          {/* Calm battle-ready stance while composing */}
          <GokuArmWithCuff uid={uid} x={26} y={75} angle={18} pivotX={32} pivotY={83} />
          <GokuArmWithCuff uid={uid} x={82} y={76} angle={-18} pivotX={88} pivotY={84} />
        </g>
      ) : (
        <g>
          <GokuArmWithCuff uid={uid} x={27} y={77} angle={14} pivotX={33} pivotY={85} />
          <GokuArmWithCuff uid={uid} x={81.5} y={77} angle={-14} pivotX={87} pivotY={85} />
        </g>
      )}

      {/* Goku head with smooth gaze tilt */}
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "50% 80%" }}
        animate={
          reducedMotion
            ? { rotate: 0, x: 0, y: 0 }
            : allowLively && mood === "idle" && ambientState === "lookAround"
              ? { rotate: [0, -5.5, -4.5, 5.5, 4.5, 0], x: 0, y: 0 }
              : allowLively && mood === "idle" && ambientState === "sleepy"
                ? { rotate: [4, 6.5, 4], x: 0, y: [2, 3.6, 2] }
                : {
                    rotate: mood === "composing" ? (lookUp ? -1 : 1) * clampGaze(typingGazeX) * 7.5 : 0,
                    x: mood === "composing" ? clampGaze(typingGazeX) * 2.4 : 0,
                    y: mood === "composing" ? (lookUp ? -1.8 : 2) : 0,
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
        <GokuHead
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

        {/* Instant Transmission two-finger forehead pose + golden lock-on radar ring */}
        {isKiSense && <GokuInstantTransmissionHand uid={uid} reducedMotion={reducedMotion} />}
      </motion.g>

      {/* Blazing SSB Kamehameha plasma sphere + rotating containment rings + flare rays + rising god-ki sparks */}
      {isBlue && (
        <g>
          {/* Crisp forward & radial energy flare rays */}
          <motion.g
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            animate={reducedMotion ? undefined : { scale: [0.92, 1.08, 0.92], opacity: [0.75, 1, 0.75] }}
            transition={{ duration: 1.45, repeat: Infinity, ease: "easeInOut" }}
          >
            <path d="M 60 66 L 62.2 84 L 60 89 L 57.8 84 Z" fill="#e0f2fe" />
            <path d="M 60 112 L 62.2 94 L 60 89 L 57.8 94 Z" fill="#e0f2fe" />
            <path d="M 37 89 L 55 86.8 L 60 89 L 55 91.2 Z" fill="#bae6fd" />
            <path d="M 83 89 L 65 86.8 L 60 89 L 65 91.2 Z" fill="#bae6fd" />
            <path d="M 45 74 L 58 86 L 60 89 L 56 88 Z" fill="#7dd3fc" fillOpacity="0.85" />
            <path d="M 75 74 L 62 86 L 60 89 L 64 88 Z" fill="#7dd3fc" fillOpacity="0.85" />
          </motion.g>

          {/* Outer rotating dashed energy containment ring */}
          <motion.circle
            cx="60"
            cy="89"
            r="17"
            fill="none"
            stroke="#7dd3fc"
            strokeWidth="1.9"
            strokeDasharray="6 5"
            animate={reducedMotion ? undefined : { rotate: [0, 360] }}
            transition={{ duration: 2.6, repeat: Infinity, ease: "linear" }}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          />

          {/* Inner counter-rotating fine containment arc */}
          <motion.circle
            cx="60"
            cy="89"
            r="12.2"
            fill="none"
            stroke="#e0f2fe"
            strokeWidth="1.3"
            strokeDasharray="4 6"
            animate={reducedMotion ? undefined : { rotate: [360, 0] }}
            transition={{ duration: 3.2, repeat: Infinity, ease: "linear" }}
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
          />

          {/* Blazing Kamehameha plasma core */}
          <motion.g
            style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            animate={reducedMotion ? undefined : { scale: [0.95, 1.09, 0.95] }}
            transition={{ duration: 1.35, repeat: Infinity, ease: "easeInOut" }}
          >
            <circle cx="60" cy="89" r="15.5" fill={`url(#${uid}-goku-kamehameha)`} />
            <circle cx="60" cy="89" r="6.8" fill="#ffffff" />
          </motion.g>

          {/* Rising cyan god-ki sparks around the Kamehameha */}
          {!reducedMotion && (
            <g>
              {[
                { cx: 43, cy: 84, r: 1.7, delay: 0 },
                { cx: 77, cy: 83, r: 1.7, delay: 0.55 },
                { cx: 52, cy: 75, r: 1.4, delay: 1.0 },
                { cx: 69, cy: 76, r: 1.5, delay: 0.25 },
              ].map((spark, idx) => (
                <motion.circle
                  key={idx}
                  cx={spark.cx}
                  cy={spark.cy}
                  r={spark.r}
                  fill="#e0f2fe"
                  animate={{ y: [3, -13], opacity: [0, 0.95, 0] }}
                  transition={{ duration: 1.55, delay: spark.delay, repeat: Infinity, ease: "easeOut" }}
                />
              ))}
            </g>
          )}
        </g>
      )}
    </g>
  );
}

export function GokuDeskCharacter({
  uid,
  deskPhase,
  isPetted,
  isTyping,
  isCheering,
  reducedMotion,
}: CreatureDeskProps) {
  const isBursting = isCheering || isPetted;
  const form: GokuPowerForm = isBursting || isTyping ? "ssj" : "base";

  return (
    <g>
      <GokuDefs uid={uid} form={form} />

      {/* Subtle SSJ golden power focus while typing; full blazing SSJ aura when cheering/petted */}
      {form === "ssj" && (
        <g transform="translate(8, -2)">
          <GokuKiAura uid={uid} form="ssj" subtle={!isBursting} reducedMotion={reducedMotion} />
        </g>
      )}

      {/* Seated orange Turtle Hermit Gi shoulders behind the desk */}
      <path
        d="M 46 72 H 90 C 95 72 96 84 94 87 H 42 C 40 84 41 72 46 72 Z"
        fill={`url(#${uid}-goku-gi)`}
        stroke={INK}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path d="M 54 72 L 66 85" stroke="#c2410c" strokeWidth="1.9" strokeLinecap="round" />
      <path d="M 82 72 L 70 85" stroke="#c2410c" strokeWidth="1.9" strokeLinecap="round" />
      <path
        d="M 55 72 L 68 83.5 L 81 72 Z"
        fill={`url(#${uid}-goku-blue)`}
        stroke={INK}
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      {/* Chest Turtle Hermit badge */}
      <circle cx="80" cy="79.5" r="3.4" fill="#ffffff" stroke={INK} strokeWidth="1.3" />
      <path
        d="M 78.6 78.7 H 81.4 M 80 78 V 81 M 78.8 80.3 H 81.2"
        stroke={INK}
        strokeWidth="0.95"
        strokeLinecap="round"
      />

      {/* Raised fist triumph on cheer/petted vs smooth focused typing hands */}
      {isBursting ? (
        <g>
          {/* Solid raised triumph fists with blue wrist cuffs + golden ki aura glow (ZERO flailing) */}
          <g transform="rotate(-18 32 64)">
            <circle cx="32" cy="56" r="6.8" fill="#fef08a" fillOpacity="0.45" />
            <rect
              x="26"
              y="55"
              width="11.8"
              height="18"
              rx="5.6"
              fill={`url(#${uid}-goku-skin)`}
              stroke={INK}
              strokeWidth="2.6"
            />
            <rect
              x="26.3"
              y="62.5"
              width="11.2"
              height="4.8"
              rx="2"
              fill={`url(#${uid}-goku-blue)`}
              stroke={INK}
              strokeWidth="1.8"
            />
          </g>
          <g transform="rotate(18 104 64)">
            <circle cx="104" cy="56" r="6.8" fill="#fef08a" fillOpacity="0.45" />
            <rect
              x="98.2"
              y="55"
              width="11.8"
              height="18"
              rx="5.6"
              fill={`url(#${uid}-goku-skin)`}
              stroke={INK}
              strokeWidth="2.6"
            />
            <rect
              x="98.5"
              y="62.5"
              width="11.2"
              height="4.8"
              rx="2"
              fill={`url(#${uid}-goku-blue)`}
              stroke={INK}
              strokeWidth="1.8"
            />
          </g>
        </g>
      ) : (
        <g>
          {/* Smooth calm hands typing with blue wrist cuffs (slow 0.9s rhythm, zero vibration) */}
          <motion.g
            animate={reducedMotion || !isTyping ? undefined : { y: [0, -2.2, 0] }}
            transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
          >
            <rect
              x="33.5"
              y="74"
              width="6.2"
              height="7.5"
              rx="2.2"
              fill={`url(#${uid}-goku-blue)`}
              stroke={INK}
              strokeWidth="1.9"
            />
            <ellipse cx="41.5" cy="78" rx="6.2" ry="5" fill={`url(#${uid}-goku-skin)`} stroke={INK} strokeWidth="2.5" />
          </motion.g>
          <motion.g
            animate={reducedMotion || !isTyping ? undefined : { y: [-2.2, 0, -2.2] }}
            transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
          >
            <rect
              x="96.3"
              y="74"
              width="6.2"
              height="7.5"
              rx="2.2"
              fill={`url(#${uid}-goku-blue)`}
              stroke={INK}
              strokeWidth="1.9"
            />
            <ellipse cx="94.5" cy="78" rx="6.2" ry="5" fill={`url(#${uid}-goku-skin)`} stroke={INK} strokeWidth="2.5" />
          </motion.g>
        </g>
      )}

      {/* Goku head centered behind the workstation */}
      <g transform="translate(8, -2)">
        <GokuHead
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

export function GokuCompactHead({ uid, mood, lookUp, reducedMotion }: CreatureCompactProps) {
  const form: GokuPowerForm =
    mood === "done" ? "ssb" : mood === "approval" ? "kiSense" : mood === "thinking" ? "ssj" : "base";

  return (
    <g>
      <GokuDefs uid={uid} form={form} />
      {form === "ssb" && <circle cx="60" cy="58" r="50" fill={`url(#${uid}-goku-aura-blue)`} opacity="0.62" />}
      {form === "ssj" && <circle cx="60" cy="58" r="48" fill={`url(#${uid}-goku-aura-gold)`} opacity="0.52" />}
      <g transform="translate(-12, 8) scale(1.2)">
        <GokuHead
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
        {form === "kiSense" && <GokuInstantTransmissionHand uid={uid} reducedMotion={reducedMotion} compact />}
      </g>
    </g>
  );
}

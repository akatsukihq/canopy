/**
 * Pure TypeScript perceptual color engine:
 * sRGB <-> Linear RGB <-> OKLab <-> OKLCH with binary-search sRGB gamut clamping,
 * WCAG 2.1 contrast ratio, APCA (W3 0.0.98G-4g) perceptual lightness contrast (Lc),
 * and perceptually uniform 50-950 shade ramp generation.
 */

import { parseHexColor, rgbToHex as sharedRgbToHex, type RgbColor } from "../../lib/devtools/shared/color.ts";
import {
  apcaLc,
  clampOklchToSrgb,
  normalizeHue,
  oklabToOklch,
  oklchToRgb,
  rgbToOklab,
  wcagContrast,
  type OklchColor,
} from "../../lib/devtools/shared/color-science.ts";

export const SHADE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
export type ShadeStep = (typeof SHADE_STEPS)[number];

export type WcagGrade = "AAA" | "AA" | "AA Large" | "Fail";

export interface ContrastMetrics {
  readonly wcagRatio: number;
  readonly wcagGrade: WcagGrade;
  readonly apcaLc: number;
  readonly apcaAbs: number;
  readonly apcaLabel: string;
}

export interface RampSwatch {
  readonly step: ShadeStep;
  readonly hex: string;
  readonly oklch: OklchColor;
  readonly oklchCss: string;
  readonly bestTextHex: "#ffffff" | "#09090b";
  readonly onWhiteWcag: number;
  readonly onWhiteApca: number;
  readonly onDarkWcag: number;
  readonly onDarkApca: number;
}

export interface RampOptions {
  readonly chromaScale?: number;
  readonly hueShift?: number;
  readonly neutralTint?: number; // 0..100 when generating neutral ramps
  readonly tintHue?: number; // hue in degrees from brand color for neutral tinting
  readonly isNeutral?: boolean;
}

const TARGET_LIGHTNESS: Readonly<Record<ShadeStep, number>> = {
  50: 0.972,
  100: 0.935,
  200: 0.865,
  300: 0.775,
  400: 0.675,
  500: 0.578,
  600: 0.488,
  700: 0.408,
  800: 0.336,
  900: 0.268,
  950: 0.195,
};

/** Smooth perceptual chroma envelope across 50..950 (peaks near 500-600, gentle at extremes). */
const CHROMA_ENVELOPE: Readonly<Record<ShadeStep, number>> = {
  50: 0.14,
  100: 0.28,
  200: 0.5,
  300: 0.74,
  400: 0.92,
  500: 1.0,
  600: 0.98,
  700: 0.86,
  800: 0.72,
  900: 0.56,
  950: 0.4,
};

/** Subtle neutral chroma envelope so tinted grays stay airy at 50 and deep at 950. */
const NEUTRAL_CHROMA_ENVELOPE: Readonly<Record<ShadeStep, number>> = {
  50: 0.25,
  100: 0.4,
  200: 0.58,
  300: 0.75,
  400: 0.88,
  500: 1.0,
  600: 0.96,
  700: 0.88,
  800: 0.76,
  900: 0.62,
  950: 0.46,
};

const BLACK: RgbColor = { red: 0, green: 0, blue: 0, alpha: 1 };
const WHITE: RgbColor = { red: 255, green: 255, blue: 255, alpha: 1 };

/** Strict #RGB / #RRGGBB parse; null when invalid. */
export function parseHex(input: string): RgbColor | null {
  const cleaned = input.trim().replace(/^#/, "");
  if (cleaned.length !== 3 && cleaned.length !== 6) return null;
  try {
    return parseHexColor(cleaned);
  } catch {
    return null;
  }
}

export function normalizeHex(input: string, fallback = "#0066ff"): string {
  const parsed = parseHex(input);
  if (parsed) return rgbToHex(parsed);
  const parsedFallback = parseHex(fallback);
  return parsedFallback ? rgbToHex(parsedFallback) : "#0066ff";
}

/** Lowercase #rrggbb with channels clamped to 0..255. */
export function rgbToHex(rgb: RgbColor): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, v));
  return sharedRgbToHex({
    red: clamp(rgb.red),
    green: clamp(rgb.green),
    blue: clamp(rgb.blue),
    alpha: 1,
  }).toLowerCase();
}

export function hexToOklch(hex: string): OklchColor {
  const rgb = parseHex(hex) ?? { red: 0, green: 102, blue: 255, alpha: 1 };
  return oklabToOklch(rgbToOklab(rgb));
}

export function oklchToHex(lch: OklchColor): string {
  return rgbToHex(oklchToRgb(lch));
}

function formatNumberTrimmed(value: number, decimals: number): string {
  const rounded = Number(value.toFixed(decimals));
  if (Object.is(rounded, -0)) return "0";
  return String(rounded);
}

export function formatOklchCss(lch: OklchColor): string {
  const clamped = clampOklchToSrgb(lch);
  const lStr = formatNumberTrimmed(clamped.L, 4);
  const cStr = formatNumberTrimmed(clamped.C, 4);
  const hStr = clamped.C < 0.0005 ? "0" : formatNumberTrimmed(normalizeHue(clamped.H), 2);
  return `oklch(${lStr} ${cStr} ${hStr})`;
}

/** WCAG 2.1 contrast ratio in [1, 21]. */
export function wcagContrastRatio(hexA: string, hexB: string): number {
  return wcagContrast(parseHex(hexA) ?? BLACK, parseHex(hexB) ?? WHITE);
}

export function wcagGrade(ratio: number): WcagGrade {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA Large";
  return "Fail";
}

export function apcaContrast(textHex: string, bgHex: string): number {
  return apcaLc(parseHex(textHex) ?? BLACK, parseHex(bgHex) ?? WHITE);
}

export function apcaRatingLabel(absLc: number): string {
  if (absLc >= 90) return "Preferred";
  if (absLc >= 75) return "Body";
  if (absLc >= 60) return "Content";
  if (absLc >= 45) return "Large / UI";
  return "Low";
}

export function evaluateContrast(textHex: string, bgHex: string): ContrastMetrics {
  const ratio = Number(wcagContrastRatio(textHex, bgHex).toFixed(2));
  const apcaLc = apcaContrast(textHex, bgHex);
  const apcaAbs = Number(Math.abs(apcaLc).toFixed(1));
  return {
    wcagRatio: ratio,
    wcagGrade: wcagGrade(ratio),
    apcaLc,
    apcaAbs,
    apcaLabel: apcaRatingLabel(apcaAbs),
  };
}

/**
 * Generate a perceptually uniform 50-950 color ramp in OKLCH with strict
 * monotonic lightness and sRGB gamut clamping at every stop.
 */
export function generateColorRamp(seedHex: string, options: RampOptions = {}): readonly RampSwatch[] {
  const seed = hexToOklch(normalizeHex(seedHex));
  const chromaScale = Number.isFinite(options.chromaScale) ? Math.max(0, Math.min(1.6, options.chromaScale!)) : 1;
  const hueShift = Number.isFinite(options.hueShift) ? Math.max(-45, Math.min(45, options.hueShift!)) : 0;
  const isNeutral = Boolean(options.isNeutral);
  const neutralTint = Number.isFinite(options.neutralTint) ? Math.max(0, Math.min(100, options.neutralTint!)) : 0;

  // Base chroma: for chromatic ramps ensure a healthy floor only when the seed itself has chroma,
  // and for neutral ramps blend subtly toward the tint hue.
  const baseHue = isNeutral
    ? neutralTint > 0 && options.tintHue !== undefined
      ? normalizeHue(options.tintHue)
      : seed.H
    : seed.H;

  // For neutral ramps, tint 0% = pure achromatic gray (C = 0), 100% = subtle cohesive tint (max C ~ 0.026)
  const neutralPeakChroma = isNeutral ? (neutralTint / 100) * 0.026 : 0;
  const chromaticPeakChroma = Math.min(0.28, seed.C * chromaScale);

  const darkSurface = "#09090b";

  return SHADE_STEPS.map((step, index) => {
    const targetL = TARGET_LIGHTNESS[step];
    // Centered index from -1 (lightest, 50) to +1 (darkest, 950)
    const t = (index / (SHADE_STEPS.length - 1)) * 2 - 1;
    const stepHue = isNeutral ? baseHue : normalizeHue(baseHue + t * hueShift);
    const targetC = isNeutral
      ? neutralPeakChroma * NEUTRAL_CHROMA_ENVELOPE[step]
      : chromaticPeakChroma * CHROMA_ENVELOPE[step];

    const clamped = clampOklchToSrgb({ L: targetL, C: targetC, H: stepHue });
    const hex = oklchToHex(clamped);
    // Re-measure final quantized OKLCH from the clamped sRGB so displayed values match rendered hex
    const finalOklch = clampOklchToSrgb({ L: clamped.L, C: clamped.C, H: clamped.H });

    const onWhiteWcag = Number(wcagContrastRatio(hex, "#ffffff").toFixed(2));
    const onDarkWcag = Number(wcagContrastRatio(hex, darkSurface).toFixed(2));
    const onWhiteApca = apcaContrast(hex, "#ffffff");
    const onDarkApca = apcaContrast(hex, darkSurface);
    const bestTextHex: "#ffffff" | "#09090b" = onWhiteWcag >= onDarkWcag ? "#ffffff" : "#09090b";

    return {
      step,
      hex,
      oklch: finalOklch,
      oklchCss: formatOklchCss(finalOklch),
      bestTextHex,
      onWhiteWcag,
      onWhiteApca,
      onDarkWcag,
      onDarkApca,
    };
  });
}

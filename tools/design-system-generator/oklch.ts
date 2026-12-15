/**
 * Pure TypeScript perceptual color engine:
 * sRGB <-> Linear RGB <-> OKLab <-> OKLCH with binary-search sRGB gamut clamping,
 * WCAG 2.1 contrast ratio, APCA (W3 0.0.98G-4g) perceptual lightness contrast (Lc),
 * and perceptually uniform 50-950 shade ramp generation.
 */

export const SHADE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
export type ShadeStep = (typeof SHADE_STEPS)[number];

export interface RgbColor {
  readonly r: number; // 0..255
  readonly g: number; // 0..255
  readonly b: number; // 0..255
}

export interface OklabColor {
  readonly L: number; // 0..1
  readonly a: number;
  readonly b: number;
}

export interface OklchColor {
  readonly L: number; // 0..1
  readonly C: number; // >= 0
  readonly H: number; // 0..360
}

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

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function normalizeHue(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  const mod = degrees % 360;
  return mod < 0 ? mod + 360 : mod;
}

export function parseHex(input: string): RgbColor | null {
  const cleaned = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = Number.parseInt(cleaned[0] + cleaned[0], 16);
    const g = Number.parseInt(cleaned[1] + cleaned[1], 16);
    const b = Number.parseInt(cleaned[2] + cleaned[2], 16);
    return { r, g, b };
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    return { r, g, b };
  }
  return null;
}

export function normalizeHex(input: string, fallback = "#0066ff"): string {
  const parsed = parseHex(input);
  if (parsed) return rgbToHex(parsed);
  const parsedFallback = parseHex(fallback);
  return parsedFallback ? rgbToHex(parsedFallback) : "#0066ff";
}

export function rgbToHex(rgb: RgbColor): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0");
  return `#${toByte(rgb.r)}${toByte(rgb.g)}${toByte(rgb.b)}`;
}

export function srgbChannelToLinear(channel: number): number {
  const c = clamp01(channel);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearChannelToSrgb(channel: number): number {
  const c = clamp01(channel);
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** Convert 8-bit sRGB to OKLab (Björn Ottosson exact matrices). */
export function rgbToOklab(rgb: RgbColor): OklabColor {
  const r = srgbChannelToLinear(rgb.r / 255);
  const g = srgbChannelToLinear(rgb.g / 255);
  const b = srgbChannelToLinear(rgb.b / 255);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  return {
    L: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  };
}

/** Convert OKLab to unclamped linear sRGB channels (may lie outside [0, 1] if out of gamut). */
export function oklabToLinearSrgb(lab: OklabColor): { readonly r: number; readonly g: number; readonly b: number } {
  const l_ = lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b;
  const m_ = lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b;
  const s_ = lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return {
    r: +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  };
}

export function oklabToOklch(lab: OklabColor): OklchColor {
  const C = Math.hypot(lab.a, lab.b);
  const H = C < 1e-6 ? 0 : normalizeHue((Math.atan2(lab.b, lab.a) * 180) / Math.PI);
  return { L: clamp01(lab.L), C: C < 1e-6 ? 0 : C, H };
}

export function oklchToOklab(lch: OklchColor): OklabColor {
  const radians = (normalizeHue(lch.H) * Math.PI) / 180;
  const C = Math.max(0, lch.C);
  return {
    L: clamp01(lch.L),
    a: C * Math.cos(radians),
    b: C * Math.sin(radians),
  };
}

export function isInSrgbGamut(lch: OklchColor, epsilon = 1e-6): boolean {
  const lin = oklabToLinearSrgb(oklchToOklab(lch));
  return (
    lin.r >= -epsilon &&
    lin.r <= 1 + epsilon &&
    lin.g >= -epsilon &&
    lin.g <= 1 + epsilon &&
    lin.b >= -epsilon &&
    lin.b <= 1 + epsilon
  );
}

/**
 * Clamp an OKLCH color cleanly into the sRGB gamut via binary search on chroma (C),
 * preserving perceptual lightness (L) and hue (H).
 */
export function clampOklchToSrgb(input: OklchColor): OklchColor {
  const L = clamp01(input.L);
  const H = normalizeHue(input.H);
  const targetC = Math.max(0, input.C);

  if (L <= 0) return { L: 0, C: 0, H: 0 };
  if (L >= 1) return { L: 1, C: 0, H: 0 };
  if (targetC === 0 || isInSrgbGamut({ L, C: targetC, H })) {
    return { L, C: targetC, H };
  }

  let low = 0;
  let high = targetC;
  for (let i = 0; i < 32; i += 1) {
    const mid = (low + high) / 2;
    if (isInSrgbGamut({ L, C: mid, H }, 0)) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return { L, C: low, H };
}

export function oklchToRgb(lch: OklchColor): RgbColor {
  const clamped = clampOklchToSrgb(lch);
  const lin = oklabToLinearSrgb(oklchToOklab(clamped));
  return {
    r: Math.round(linearChannelToSrgb(lin.r) * 255),
    g: Math.round(linearChannelToSrgb(lin.g) * 255),
    b: Math.round(linearChannelToSrgb(lin.b) * 255),
  };
}

export function hexToOklch(hex: string): OklchColor {
  const rgb = parseHex(hex) ?? { r: 0, g: 102, b: 255 };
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

/** WCAG 2.1 relative luminance. */
export function relativeLuminance(rgb: RgbColor): number {
  const r = srgbChannelToLinear(rgb.r / 255);
  const g = srgbChannelToLinear(rgb.g / 255);
  const b = srgbChannelToLinear(rgb.b / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio in [1, 21]. */
export function wcagContrastRatio(hexA: string, hexB: string): number {
  const rgbA = parseHex(hexA) ?? { r: 0, g: 0, b: 0 };
  const rgbB = parseHex(hexB) ?? { r: 255, g: 255, b: 255 };
  const lumA = relativeLuminance(rgbA);
  const lumB = relativeLuminance(rgbB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function wcagGrade(ratio: number): WcagGrade {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA Large";
  return "Fail";
}

/**
 * APCA-W3 (0.0.98G-4g) perceptual lightness contrast (Lc).
 * Positive Lc = dark text on light background; negative Lc = light text on dark background.
 */
export function apcaContrast(textHex: string, bgHex: string): number {
  const txt = parseHex(textHex) ?? { r: 0, g: 0, b: 0 };
  const bg = parseHex(bgHex) ?? { r: 255, g: 255, b: 255 };

  const sRco = 0.2126729;
  const sGco = 0.7151522;
  const sBco = 0.072175;
  const mainTRC = 2.4;

  const blkThrs = 0.022;
  const blkClmp = 1.414;
  const deltaYmin = 0.0005;

  const normBG = 0.56;
  const normTXT = 0.57;
  const revTXT = 0.62;
  const revBG = 0.65;

  const scaleBoW = 1.14;
  const scaleWoB = 1.14;
  const loBoWoffset = 0.027;
  const loWoBoffset = 0.027;
  const loClip = 0.1;

  let yTxt =
    sRco * Math.pow(txt.r / 255, mainTRC) +
    sGco * Math.pow(txt.g / 255, mainTRC) +
    sBco * Math.pow(txt.b / 255, mainTRC);

  let yBg =
    sRco * Math.pow(bg.r / 255, mainTRC) + sGco * Math.pow(bg.g / 255, mainTRC) + sBco * Math.pow(bg.b / 255, mainTRC);

  if (yTxt < blkThrs) yTxt += Math.pow(blkThrs - yTxt, blkClmp);
  if (yBg < blkThrs) yBg += Math.pow(blkThrs - yBg, blkClmp);

  if (Math.abs(yBg - yTxt) < deltaYmin) return 0;

  let sapc = 0;
  let outputContrast = 0;

  if (yBg > yTxt) {
    // Dark text on light background (positive Lc)
    sapc = (Math.pow(yBg, normBG) - Math.pow(yTxt, normTXT)) * scaleBoW;
    outputContrast = sapc < loClip ? 0 : sapc - loBoWoffset;
  } else {
    // Light text on dark background (negative Lc)
    sapc = (Math.pow(yBg, revBG) - Math.pow(yTxt, revTXT)) * scaleWoB;
    outputContrast = sapc > -loClip ? 0 : sapc + loWoBoffset;
  }

  return Number((outputContrast * 100).toFixed(1));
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

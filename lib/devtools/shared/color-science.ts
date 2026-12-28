// Context-free colour maths on 8-bit sRGB: OKLab/OKLCH, WCAG luminance/contrast and APCA.

import type { RgbColor } from "./color.ts";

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
  const r = srgbChannelToLinear(rgb.red / 255);
  const g = srgbChannelToLinear(rgb.green / 255);
  const b = srgbChannelToLinear(rgb.blue / 255);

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

/** Gamut-clamp an OKLCH colour and round it to opaque 8-bit sRGB. */
export function oklchToRgb(lch: OklchColor): RgbColor {
  const clamped = clampOklchToSrgb(lch);
  const lin = oklabToLinearSrgb(oklchToOklab(clamped));
  return {
    red: Math.round(linearChannelToSrgb(lin.r) * 255),
    green: Math.round(linearChannelToSrgb(lin.g) * 255),
    blue: Math.round(linearChannelToSrgb(lin.b) * 255),
    alpha: 1,
  };
}

/** WCAG 2.1 relative luminance. */
export function relativeLuminance(rgb: RgbColor): number {
  const r = srgbChannelToLinear(rgb.red / 255);
  const g = srgbChannelToLinear(rgb.green / 255);
  const b = srgbChannelToLinear(rgb.blue / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio in [1, 21]; alpha is ignored. */
export function wcagContrast(a: RgbColor, b: RgbColor): number {
  const lumA = relativeLuminance(a);
  const lumB = relativeLuminance(b);
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

/**
 * APCA-W3 (0.0.98G-4g) perceptual lightness contrast (Lc), rounded to 0.1.
 * Positive Lc = dark text on light background; negative Lc = light text on dark background.
 */
export function apcaLc(txt: RgbColor, bg: RgbColor): number {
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
    sRco * Math.pow(txt.red / 255, mainTRC) +
    sGco * Math.pow(txt.green / 255, mainTRC) +
    sBco * Math.pow(txt.blue / 255, mainTRC);

  let yBg =
    sRco * Math.pow(bg.red / 255, mainTRC) +
    sGco * Math.pow(bg.green / 255, mainTRC) +
    sBco * Math.pow(bg.blue / 255, mainTRC);

  if (yTxt < blkThrs) yTxt += Math.pow(blkThrs - yTxt, blkClmp);
  if (yBg < blkThrs) yBg += Math.pow(blkThrs - yBg, blkClmp);

  if (Math.abs(yBg - yTxt) < deltaYmin) return 0;

  let sapc = 0;
  let outputContrast = 0;

  if (yBg > yTxt) {
    sapc = (Math.pow(yBg, normBG) - Math.pow(yTxt, normTXT)) * scaleBoW;
    outputContrast = sapc < loClip ? 0 : sapc - loBoWoffset;
  } else {
    sapc = (Math.pow(yBg, revBG) - Math.pow(yTxt, revTXT)) * scaleWoB;
    outputContrast = sapc > -loClip ? 0 : sapc + loWoBoffset;
  }

  return Number((outputContrast * 100).toFixed(1));
}

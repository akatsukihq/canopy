/**
 * Fluid clamp() typography scale, spacing & radius token scales, curated theme presets,
 * accessibility contrast matrix, and complete DesignSystemSnapshot builder.
 */

import {
  evaluateContrast,
  generateColorRamp,
  hexToOklch,
  normalizeHex,
  type ContrastMetrics,
  type RampSwatch,
  type ShadeStep,
} from "./oklch.ts";

export type RadiusStyle = "sharp" | "balanced" | "soft" | "pill";
export type FontPairingId = "inter-sans" | "editorial-serif" | "humanist-sans" | "geometric-tech" | "system-native";
export type ExportFormatId = "tailwind-v4" | "css" | "w3c-json" | "scss";
export type ThemePresetId = "ocean-saas" | "editorial-slate" | "warm-terracotta" | "emerald-fintech" | "royal-indigo";

export interface DesignSystemSettings {
  readonly preset: ThemePresetId;
  readonly primaryHex: string;
  readonly accentHex: string;
  readonly neutralHex: string;
  readonly successHex: string;
  readonly warningHex: string;
  readonly dangerHex: string;
  readonly chromaScale: number;
  readonly hueShift: number;
  readonly neutralTint: number;
  readonly fontPairing: FontPairingId;
  readonly baseFontSize: number;
  readonly mobileRatio: number;
  readonly desktopRatio: number;
  readonly minViewport: number;
  readonly maxViewport: number;
  readonly spacingBase: 4 | 8;
  readonly radiusStyle: RadiusStyle;
  readonly exportFormat: ExportFormatId;
}

export interface ThemePreset {
  readonly id: ThemePresetId;
  readonly name: string;
  readonly tagline: string;
  readonly settings: Omit<DesignSystemSettings, "preset" | "exportFormat">;
}

export interface FontPairing {
  readonly id: FontPairingId;
  readonly label: string;
  readonly description: string;
  readonly display: string;
  readonly sans: string;
  readonly mono: string;
}

export const TYPE_STEP_NAMES = ["xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl"] as const;
export type TypeStepName = (typeof TYPE_STEP_NAMES)[number];

export interface FluidTypeStep {
  readonly name: TypeStepName;
  readonly power: number;
  readonly minPx: number;
  readonly maxPx: number;
  readonly minRem: number;
  readonly maxRem: number;
  readonly interceptRem: number;
  readonly slopeVw: number;
  readonly clampCss: string;
  readonly lineHeight: number;
  readonly letterSpacing: string;
  readonly role: string;
}

export interface SpacingToken {
  readonly name: string;
  readonly multiplier: number;
  readonly px: number;
  readonly rem: string;
}

export interface RadiusToken {
  readonly name: string;
  readonly value: string;
  readonly px: number | null;
}

export interface ContrastPairCell {
  readonly fgLabel: string;
  readonly fgToken: string;
  readonly fgHex: string;
  readonly bgLabel: string;
  readonly bgToken: string;
  readonly bgHex: string;
  readonly metrics: ContrastMetrics;
}

export interface ContrastMatrix {
  readonly surfaces: readonly { readonly label: string; readonly token: string; readonly hex: string }[];
  readonly foregrounds: readonly { readonly label: string; readonly token: string; readonly hex: string }[];
  readonly cells: readonly (readonly ContrastPairCell[])[];
  readonly totalPairs: number;
  readonly aaPassCount: number;
  readonly aaaPassCount: number;
  readonly apcaContentPassCount: number;
}

export type PaletteKey = "primary" | "accent" | "neutral" | "success" | "warning" | "danger";

export interface PaletteGroup {
  readonly key: PaletteKey;
  readonly label: string;
  readonly seedHex: string;
  readonly swatches: readonly RampSwatch[];
}

export interface DesignSystemSnapshot {
  readonly settings: DesignSystemSettings;
  readonly palettes: readonly PaletteGroup[];
  readonly paletteMap: Readonly<Record<PaletteKey, readonly RampSwatch[]>>;
  readonly fontPairing: FontPairing;
  readonly typography: readonly FluidTypeStep[];
  readonly spacing: readonly SpacingToken[];
  readonly radii: readonly RadiusToken[];
  readonly contrastMatrix: ContrastMatrix;
}

export const FONT_PAIRINGS: readonly FontPairing[] = [
  {
    id: "inter-sans",
    label: "Inter UI Sans",
    description: "Crisp neutral sans for SaaS dashboards and apps",
    display: '"Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
    sans: '"Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  {
    id: "editorial-serif",
    label: "Editorial Serif + Sans",
    description: "Classic editorial display headings with clean UI body",
    display: '"Newsreader", Georgia, Cambria, "Times New Roman", Times, serif',
    sans: '"Inter", ui-sans-serif, system-ui, -apple-system, sans-serif',
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  {
    id: "humanist-sans",
    label: "Humanist Warm",
    description: "Friendly open counters for consumer & brand products",
    display: '"Plus Jakarta Sans", "Segoe UI", ui-sans-serif, system-ui, sans-serif',
    sans: '"Plus Jakarta Sans", "Segoe UI", ui-sans-serif, system-ui, sans-serif',
    mono: '"Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  {
    id: "geometric-tech",
    label: "Geometric Tech",
    description: "Tight geometric display paired with legible fintech sans",
    display: '"Space Grotesk", "DM Sans", ui-sans-serif, system-ui, sans-serif',
    sans: '"DM Sans", ui-sans-serif, system-ui, -apple-system, sans-serif',
    mono: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  {
    id: "system-native",
    label: "System Native",
    description: "Zero-latency native OS font stack",
    display: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    sans: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  },
];

export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    id: "ocean-saas",
    name: "Ocean SaaS",
    tagline: "Crisp cobalt primary with airy cyan accent and cool slate neutrals",
    settings: {
      primaryHex: "#0066ff",
      accentHex: "#0ea5e9",
      neutralHex: "#64748b",
      successHex: "#16a34a",
      warningHex: "#d97706",
      dangerHex: "#dc2626",
      chromaScale: 1.0,
      hueShift: 4,
      neutralTint: 22,
      fontPairing: "inter-sans",
      baseFontSize: 16,
      mobileRatio: 1.2,
      desktopRatio: 1.25,
      minViewport: 375,
      maxViewport: 1440,
      spacingBase: 4,
      radiusStyle: "balanced",
    },
  },
  {
    id: "editorial-slate",
    name: "Editorial Slate",
    tagline: "High-contrast ink primary with burnished amber accent and sharp edges",
    settings: {
      primaryHex: "#1e293b",
      accentHex: "#b45309",
      neutralHex: "#57534e",
      successHex: "#15803d",
      warningHex: "#ca8a04",
      dangerHex: "#b91c1c",
      chromaScale: 0.9,
      hueShift: 0,
      neutralTint: 14,
      fontPairing: "editorial-serif",
      baseFontSize: 17,
      mobileRatio: 1.15,
      desktopRatio: 1.333,
      minViewport: 375,
      maxViewport: 1440,
      spacingBase: 4,
      radiusStyle: "sharp",
    },
  },
  {
    id: "warm-terracotta",
    name: "Warm Terracotta",
    tagline: "Earthy sienna brand paired with deep teal and warm stone neutrals",
    settings: {
      primaryHex: "#c2410c",
      accentHex: "#0d9488",
      neutralHex: "#78716c",
      successHex: "#15803d",
      warningHex: "#d97706",
      dangerHex: "#be123c",
      chromaScale: 1.0,
      hueShift: -6,
      neutralTint: 26,
      fontPairing: "humanist-sans",
      baseFontSize: 16,
      mobileRatio: 1.2,
      desktopRatio: 1.25,
      minViewport: 375,
      maxViewport: 1440,
      spacingBase: 4,
      radiusStyle: "soft",
    },
  },
  {
    id: "emerald-fintech",
    name: "Emerald Fintech",
    tagline: "Trustworthy emerald green with crisp sky accent for financial UIs",
    settings: {
      primaryHex: "#059669",
      accentHex: "#0284c7",
      neutralHex: "#64748b",
      successHex: "#16a34a",
      warningHex: "#d97706",
      dangerHex: "#dc2626",
      chromaScale: 1.0,
      hueShift: 3,
      neutralTint: 16,
      fontPairing: "geometric-tech",
      baseFontSize: 16,
      mobileRatio: 1.15,
      desktopRatio: 1.25,
      minViewport: 375,
      maxViewport: 1440,
      spacingBase: 4,
      radiusStyle: "balanced",
    },
  },
  {
    id: "royal-indigo",
    name: "Royal Indigo",
    tagline: "Vibrant indigo primary with magenta accent and soft modern corners",
    settings: {
      primaryHex: "#4f46e5",
      accentHex: "#db2777",
      neutralHex: "#6b7280",
      successHex: "#10b981",
      warningHex: "#f59e0b",
      dangerHex: "#e11d48",
      chromaScale: 1.05,
      hueShift: 6,
      neutralTint: 24,
      fontPairing: "inter-sans",
      baseFontSize: 16,
      mobileRatio: 1.2,
      desktopRatio: 1.333,
      minViewport: 375,
      maxViewport: 1440,
      spacingBase: 4,
      radiusStyle: "soft",
    },
  },
];

export const SCALE_RATIO_CHOICES: readonly { readonly value: number; readonly label: string }[] = [
  { value: 1.125, label: "1.125 — Major Second" },
  { value: 1.15, label: "1.150 — Compact UI" },
  { value: 1.2, label: "1.200 — Minor Third" },
  { value: 1.25, label: "1.250 — Major Third" },
  { value: 1.333, label: "1.333 — Perfect Fourth" },
  { value: 1.414, label: "1.414 — Augmented Fourth" },
  { value: 1.5, label: "1.500 — Perfect Fifth" },
  { value: 1.618, label: "1.618 — Golden Ratio" },
];

export const DEFAULT_SETTINGS: DesignSystemSettings = {
  preset: "ocean-saas",
  ...THEME_PRESETS[0].settings,
  exportFormat: "tailwind-v4",
};

export function getPresetById(id: string): ThemePreset {
  return THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS[0];
}

export function getFontPairingById(id: string): FontPairing {
  return FONT_PAIRINGS.find((p) => p.id === id) ?? FONT_PAIRINGS[0];
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function parseDesignSystemSettings(raw: Readonly<Record<string, unknown>>): DesignSystemSettings {
  const presetCandidate = typeof raw.preset === "string" ? raw.preset : DEFAULT_SETTINGS.preset;
  const presetObj = getPresetById(presetCandidate);

  const fontCandidate = typeof raw.fontPairing === "string" ? raw.fontPairing : presetObj.settings.fontPairing;
  const fontPairing = getFontPairingById(fontCandidate).id;

  const radiusCandidate = typeof raw.radiusStyle === "string" ? raw.radiusStyle : presetObj.settings.radiusStyle;
  const radiusStyle: RadiusStyle =
    radiusCandidate === "sharp" ||
    radiusCandidate === "balanced" ||
    radiusCandidate === "soft" ||
    radiusCandidate === "pill"
      ? radiusCandidate
      : presetObj.settings.radiusStyle;

  const formatCandidate = typeof raw.exportFormat === "string" ? raw.exportFormat : DEFAULT_SETTINGS.exportFormat;
  const exportFormat: ExportFormatId =
    formatCandidate === "tailwind-v4" ||
    formatCandidate === "css" ||
    formatCandidate === "w3c-json" ||
    formatCandidate === "scss"
      ? formatCandidate
      : "tailwind-v4";

  const rawSpacing = Number(raw.spacingBase);
  const spacingBase: 4 | 8 = rawSpacing === 8 ? 8 : 4;

  const minViewport = Math.round(clampNumber(raw.minViewport, presetObj.settings.minViewport, 320, 768));
  const rawMaxViewport = Math.round(clampNumber(raw.maxViewport, presetObj.settings.maxViewport, 768, 1920));
  const maxViewport = Math.max(minViewport + 240, rawMaxViewport);

  return {
    preset: presetObj.id,
    primaryHex: normalizeHex(String(raw.primaryHex ?? presetObj.settings.primaryHex), presetObj.settings.primaryHex),
    accentHex: normalizeHex(String(raw.accentHex ?? presetObj.settings.accentHex), presetObj.settings.accentHex),
    neutralHex: normalizeHex(String(raw.neutralHex ?? presetObj.settings.neutralHex), presetObj.settings.neutralHex),
    successHex: normalizeHex(String(raw.successHex ?? presetObj.settings.successHex), presetObj.settings.successHex),
    warningHex: normalizeHex(String(raw.warningHex ?? presetObj.settings.warningHex), presetObj.settings.warningHex),
    dangerHex: normalizeHex(String(raw.dangerHex ?? presetObj.settings.dangerHex), presetObj.settings.dangerHex),
    chromaScale: Number(clampNumber(raw.chromaScale, presetObj.settings.chromaScale, 0.5, 1.4).toFixed(2)),
    hueShift: Math.round(clampNumber(raw.hueShift, presetObj.settings.hueShift, -30, 30)),
    neutralTint: Math.round(clampNumber(raw.neutralTint, presetObj.settings.neutralTint, 0, 100)),
    fontPairing,
    baseFontSize: Math.round(clampNumber(raw.baseFontSize, presetObj.settings.baseFontSize, 14, 20)),
    mobileRatio: Number(clampNumber(raw.mobileRatio, presetObj.settings.mobileRatio, 1.125, 1.618).toFixed(3)),
    desktopRatio: Number(clampNumber(raw.desktopRatio, presetObj.settings.desktopRatio, 1.125, 1.618).toFixed(3)),
    minViewport,
    maxViewport,
    spacingBase,
    radiusStyle,
    exportFormat,
  };
}

const TYPE_STEP_META: readonly {
  readonly name: TypeStepName;
  readonly power: number;
  readonly lineHeight: number;
  readonly letterSpacing: string;
  readonly role: string;
}[] = [
  { name: "xs", power: -2, lineHeight: 1.5, letterSpacing: "0.015em", role: "Caption / Micro" },
  { name: "sm", power: -1, lineHeight: 1.5, letterSpacing: "0.005em", role: "Helper / Label" },
  { name: "base", power: 0, lineHeight: 1.6, letterSpacing: "0em", role: "Body Copy" },
  { name: "lg", power: 1, lineHeight: 1.5, letterSpacing: "-0.005em", role: "Lead / Subhead" },
  { name: "xl", power: 2, lineHeight: 1.38, letterSpacing: "-0.01em", role: "Card Title" },
  { name: "2xl", power: 3, lineHeight: 1.28, letterSpacing: "-0.015em", role: "Section Heading" },
  { name: "3xl", power: 4, lineHeight: 1.2, letterSpacing: "-0.02em", role: "Page Title" },
  { name: "4xl", power: 5, lineHeight: 1.14, letterSpacing: "-0.025em", role: "Hero Heading" },
  { name: "5xl", power: 6, lineHeight: 1.08, letterSpacing: "-0.03em", role: "Display Hero" },
];

function fmtDecimal(value: number, places: number): string {
  const fixed = Number(value.toFixed(places));
  if (Object.is(fixed, -0)) return "0";
  return String(fixed);
}

/**
 * Compute fluid CSS clamp() scale across xs..5xl between minViewport and maxViewport.
 * Guarantees minRem <= maxRem for every step so CSS clamp() is always valid.
 */
export function generateFluidTypeScale(params: {
  readonly baseFontSize: number;
  readonly mobileRatio: number;
  readonly desktopRatio: number;
  readonly minViewport: number;
  readonly maxViewport: number;
}): readonly FluidTypeStep[] {
  const base = Math.max(14, Math.min(20, params.baseFontSize));
  const minVp = Math.max(320, params.minViewport);
  const maxVp = Math.max(minVp + 100, params.maxViewport);
  const mobileBase = Math.max(13, Number((base * 0.9375).toFixed(2)));
  const desktopBase = base;

  return TYPE_STEP_META.map((meta) => {
    let rawMinPx: number;
    let rawMaxPx: number;

    if (meta.power < 0) {
      // Negative steps stay legible (>= 11px) and grow gently from mobile to desktop
      const stepFactor = Math.min(params.mobileRatio, params.desktopRatio);
      rawMinPx = Math.max(11, mobileBase * Math.pow(stepFactor, meta.power));
      rawMaxPx = Math.max(rawMinPx, desktopBase * Math.pow(stepFactor, meta.power));
    } else if (meta.power === 0) {
      rawMinPx = mobileBase;
      rawMaxPx = desktopBase;
    } else {
      rawMinPx = mobileBase * Math.pow(params.mobileRatio, meta.power);
      rawMaxPx = desktopBase * Math.pow(params.desktopRatio, meta.power);
    }

    const minPx = Number(Math.min(rawMinPx, rawMaxPx).toFixed(2));
    const maxPx = Number(Math.max(rawMinPx, rawMaxPx).toFixed(2));

    const minRem = Number((minPx / 16).toFixed(4));
    const maxRem = Number((maxPx / 16).toFixed(4));
    const slopeVw = Number((((maxPx - minPx) / (maxVp - minVp)) * 100).toFixed(4));
    const interceptRem = Number(((minPx - (slopeVw / 100) * minVp) / 16).toFixed(4));

    const sign = slopeVw >= 0 ? "+" : "-";
    const clampCss = `clamp(${fmtDecimal(minRem, 3)}rem, ${fmtDecimal(interceptRem, 3)}rem ${sign} ${fmtDecimal(Math.abs(slopeVw), 3)}vw, ${fmtDecimal(maxRem, 3)}rem)`;

    return {
      name: meta.name,
      power: meta.power,
      minPx,
      maxPx,
      minRem,
      maxRem,
      interceptRem,
      slopeVw,
      clampCss,
      lineHeight: meta.lineHeight,
      letterSpacing: meta.letterSpacing,
      role: meta.role,
    };
  });
}

/** Evaluate exact rendered pixel size of a fluid step at any viewport width. */
export function evaluateFluidPx(step: FluidTypeStep, viewportWidth: number): number {
  const preferredPx = step.interceptRem * 16 + (step.slopeVw / 100) * viewportWidth;
  return Number(Math.max(step.minPx, Math.min(step.maxPx, preferredPx)).toFixed(2));
}

const SPACING_MULTIPLIERS: readonly { readonly name: string; readonly multiplier: number }[] = [
  { name: "0.5", multiplier: 0.5 },
  { name: "1", multiplier: 1 },
  { name: "1.5", multiplier: 1.5 },
  { name: "2", multiplier: 2 },
  { name: "3", multiplier: 3 },
  { name: "4", multiplier: 4 },
  { name: "5", multiplier: 5 },
  { name: "6", multiplier: 6 },
  { name: "8", multiplier: 8 },
  { name: "10", multiplier: 10 },
  { name: "12", multiplier: 12 },
  { name: "16", multiplier: 16 },
  { name: "20", multiplier: 20 },
  { name: "24", multiplier: 24 },
];

export function generateSpacingScale(baseUnit: 4 | 8): readonly SpacingToken[] {
  return SPACING_MULTIPLIERS.map((entry) => {
    const px = Number((entry.multiplier * baseUnit).toFixed(2));
    const rem = `${fmtDecimal(px / 16, 4)}rem`;
    return {
      name: entry.name,
      multiplier: entry.multiplier,
      px,
      rem,
    };
  });
}

const RADIUS_PRESETS: Readonly<Record<RadiusStyle, readonly RadiusToken[]>> = {
  sharp: [
    { name: "none", value: "0px", px: 0 },
    { name: "xs", value: "0.125rem", px: 2 },
    { name: "sm", value: "0.1875rem", px: 3 },
    { name: "md", value: "0.25rem", px: 4 },
    { name: "lg", value: "0.375rem", px: 6 },
    { name: "xl", value: "0.5rem", px: 8 },
    { name: "2xl", value: "0.75rem", px: 12 },
    { name: "full", value: "9999px", px: 9999 },
  ],
  balanced: [
    { name: "none", value: "0px", px: 0 },
    { name: "xs", value: "0.1875rem", px: 3 },
    { name: "sm", value: "0.375rem", px: 6 },
    { name: "md", value: "0.5rem", px: 8 },
    { name: "lg", value: "0.75rem", px: 12 },
    { name: "xl", value: "1rem", px: 16 },
    { name: "2xl", value: "1.5rem", px: 24 },
    { name: "full", value: "9999px", px: 9999 },
  ],
  soft: [
    { name: "none", value: "0px", px: 0 },
    { name: "xs", value: "0.25rem", px: 4 },
    { name: "sm", value: "0.5rem", px: 8 },
    { name: "md", value: "0.75rem", px: 12 },
    { name: "lg", value: "1rem", px: 16 },
    { name: "xl", value: "1.25rem", px: 20 },
    { name: "2xl", value: "1.75rem", px: 28 },
    { name: "full", value: "9999px", px: 9999 },
  ],
  pill: [
    { name: "none", value: "0px", px: 0 },
    { name: "xs", value: "0.375rem", px: 6 },
    { name: "sm", value: "0.625rem", px: 10 },
    { name: "md", value: "1rem", px: 16 },
    { name: "lg", value: "1.25rem", px: 20 },
    { name: "xl", value: "1.75rem", px: 28 },
    { name: "2xl", value: "2.25rem", px: 36 },
    { name: "full", value: "9999px", px: 9999 },
  ],
};

export function generateRadiusScale(style: RadiusStyle): readonly RadiusToken[] {
  return RADIUS_PRESETS[style] ?? RADIUS_PRESETS.balanced;
}

export function getSwatch(swatches: readonly RampSwatch[], step: ShadeStep): RampSwatch {
  return swatches.find((s) => s.step === step) ?? swatches[5];
}

export function generateContrastMatrix(
  paletteMap: Readonly<Record<PaletteKey, readonly RampSwatch[]>>,
): ContrastMatrix {
  const n = paletteMap.neutral;
  const p = paletteMap.primary;
  const a = paletteMap.accent;
  const s = paletteMap.success;
  const d = paletteMap.danger;

  const surfaces = [
    { label: "White", token: "white", hex: "#ffffff" },
    { label: "Neutral 50", token: "neutral-50", hex: getSwatch(n, 50).hex },
    { label: "Neutral 100", token: "neutral-100", hex: getSwatch(n, 100).hex },
    { label: "Primary 50", token: "primary-50", hex: getSwatch(p, 50).hex },
    { label: "Primary 600", token: "primary-600", hex: getSwatch(p, 600).hex },
    { label: "Neutral 950", token: "neutral-950", hex: getSwatch(n, 950).hex },
  ] as const;

  const foregrounds = [
    { label: "White", token: "white", hex: "#ffffff" },
    { label: "Neutral 50", token: "neutral-50", hex: getSwatch(n, 50).hex },
    { label: "Neutral 600", token: "neutral-600", hex: getSwatch(n, 600).hex },
    { label: "Neutral 950", token: "neutral-950", hex: getSwatch(n, 950).hex },
    { label: "Primary 600", token: "primary-600", hex: getSwatch(p, 600).hex },
    { label: "Primary 700", token: "primary-700", hex: getSwatch(p, 700).hex },
    { label: "Accent 600", token: "accent-600", hex: getSwatch(a, 600).hex },
    { label: "Success 700", token: "success-700", hex: getSwatch(s, 700).hex },
    { label: "Danger 600", token: "danger-600", hex: getSwatch(d, 600).hex },
  ] as const;

  let totalPairs = 0;
  let aaPassCount = 0;
  let aaaPassCount = 0;
  let apcaContentPassCount = 0;

  const cells = foregrounds.map((fg) =>
    surfaces.map((bg) => {
      const metrics = evaluateContrast(fg.hex, bg.hex);
      totalPairs += 1;
      if (metrics.wcagRatio >= 4.5) aaPassCount += 1;
      if (metrics.wcagRatio >= 7) aaaPassCount += 1;
      if (metrics.apcaAbs >= 60) apcaContentPassCount += 1;
      return {
        fgLabel: fg.label,
        fgToken: fg.token,
        fgHex: fg.hex,
        bgLabel: bg.label,
        bgToken: bg.token,
        bgHex: bg.hex,
        metrics,
      };
    }),
  );

  return {
    surfaces,
    foregrounds,
    cells,
    totalPairs,
    aaPassCount,
    aaaPassCount,
    apcaContentPassCount,
  };
}

export function buildDesignSystem(settings: DesignSystemSettings): DesignSystemSnapshot {
  const primaryOklch = hexToOklch(settings.primaryHex);

  const primary = generateColorRamp(settings.primaryHex, {
    chromaScale: settings.chromaScale,
    hueShift: settings.hueShift,
  });
  const accent = generateColorRamp(settings.accentHex, {
    chromaScale: settings.chromaScale,
    hueShift: settings.hueShift,
  });
  const neutral = generateColorRamp(settings.neutralHex, {
    isNeutral: true,
    neutralTint: settings.neutralTint,
    tintHue: primaryOklch.C > 0.01 ? primaryOklch.H : hexToOklch(settings.neutralHex).H,
  });
  const success = generateColorRamp(settings.successHex, {
    chromaScale: Math.min(1.15, Math.max(0.85, settings.chromaScale)),
    hueShift: Math.round(settings.hueShift * 0.5),
  });
  const warning = generateColorRamp(settings.warningHex, {
    chromaScale: Math.min(1.15, Math.max(0.85, settings.chromaScale)),
    hueShift: Math.round(settings.hueShift * 0.5),
  });
  const danger = generateColorRamp(settings.dangerHex, {
    chromaScale: Math.min(1.15, Math.max(0.85, settings.chromaScale)),
    hueShift: Math.round(settings.hueShift * 0.5),
  });

  const palettes: readonly PaletteGroup[] = [
    { key: "primary", label: "Primary", seedHex: settings.primaryHex, swatches: primary },
    { key: "accent", label: "Accent", seedHex: settings.accentHex, swatches: accent },
    { key: "neutral", label: "Neutral", seedHex: settings.neutralHex, swatches: neutral },
    { key: "success", label: "Success", seedHex: settings.successHex, swatches: success },
    { key: "warning", label: "Warning", seedHex: settings.warningHex, swatches: warning },
    { key: "danger", label: "Danger", seedHex: settings.dangerHex, swatches: danger },
  ];

  const paletteMap: Readonly<Record<PaletteKey, readonly RampSwatch[]>> = {
    primary,
    accent,
    neutral,
    success,
    warning,
    danger,
  };

  const fontPairing = getFontPairingById(settings.fontPairing);
  const typography = generateFluidTypeScale({
    baseFontSize: settings.baseFontSize,
    mobileRatio: settings.mobileRatio,
    desktopRatio: settings.desktopRatio,
    minViewport: settings.minViewport,
    maxViewport: settings.maxViewport,
  });
  const spacing = generateSpacingScale(settings.spacingBase);
  const radii = generateRadiusScale(settings.radiusStyle);
  const contrastMatrix = generateContrastMatrix(paletteMap);

  return {
    settings,
    palettes,
    paletteMap,
    fontPairing,
    typography,
    spacing,
    radii,
    contrastMatrix,
  };
}

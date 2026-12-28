import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import {
  EXPORT_FORMATS,
  exportCssVariables,
  exportScssVariables,
  exportTailwindV4,
  exportW3cTokens,
} from "../tools/design-system-generator/exporters.ts";
import {
  SHADE_STEPS,
  apcaContrast,
  evaluateContrast,
  formatOklchCss,
  generateColorRamp,
  hexToOklch,
  oklchToHex,
  parseHex,
  wcagContrastRatio,
  wcagGrade,
} from "../tools/design-system-generator/oklch.ts";
import { clampOklchToSrgb, isInSrgbGamut, oklchToRgb } from "../lib/devtools/shared/color-science.ts";
import run from "../tools/design-system-generator/run.ts";
import {
  DEFAULT_SETTINGS,
  THEME_PRESETS,
  TYPE_STEP_NAMES,
  buildDesignSystem,
  evaluateFluidPx,
  generateFluidTypeScale,
  generateRadiusScale,
  generateSpacingScale,
  parseDesignSystemSettings,
} from "../tools/design-system-generator/scales.ts";

describe("OKLCH color math & sRGB gamut clamping", () => {
  it("round-trips sRGB hex -> OKLCH -> sRGB hex within <= 1 channel error", () => {
    const samples = [
      "#000000",
      "#ffffff",
      "#0066ff",
      "#0ea5e9",
      "#16a34a",
      "#d97706",
      "#dc2626",
      "#4f46e5",
      "#c2410c",
      "#64748b",
      "#f8fafc",
      "#1e293b",
    ];

    for (const hex of samples) {
      const lch = hexToOklch(hex);
      const back = oklchToHex(lch);
      const orig = parseHex(hex);
      const next = parseHex(back);
      expect(orig).not.toBeNull();
      expect(next).not.toBeNull();
      expect(Math.abs(orig.red - next.red)).toBeLessThanOrEqual(1);
      expect(Math.abs(orig.green - next.green)).toBeLessThanOrEqual(1);
      expect(Math.abs(orig.blue - next.blue)).toBeLessThanOrEqual(1);
    }
  });

  it("clamps extreme out-of-gamut chroma into sRGB while preserving lightness and hue", () => {
    const outOfGamut = { L: 0.72, C: 0.45, H: 145 };
    expect(isInSrgbGamut(outOfGamut)).toBe(false);

    const clamped = clampOklchToSrgb(outOfGamut);
    expect(isInSrgbGamut(clamped)).toBe(true);
    expect(clamped.L).toBeCloseTo(0.72, 5);
    expect(clamped.H).toBeCloseTo(145, 5);
    expect(clamped.C).toBeGreaterThan(0.05);
    expect(clamped.C).toBeLessThan(0.45);

    const rgb = oklchToRgb(outOfGamut);
    expect(rgb.red).toBeGreaterThanOrEqual(0);
    expect(rgb.red).toBeLessThanOrEqual(255);
    expect(rgb.green).toBeGreaterThanOrEqual(0);
    expect(rgb.green).toBeLessThanOrEqual(255);
    expect(rgb.blue).toBeGreaterThanOrEqual(0);
    expect(rgb.blue).toBeLessThanOrEqual(255);
    expect(formatOklchCss(clamped)).toMatch(/^oklch\(/);
  });

  it("generates strictly monotonic 50-950 ramps with all stops inside sRGB", () => {
    const seeds = ["#0066ff", "#c2410c", "#059669", "#4f46e5", "#eab308"];
    for (const seed of seeds) {
      const ramp = generateColorRamp(seed, { chromaScale: 1.15, hueShift: 8 });
      expect(ramp).toHaveLength(SHADE_STEPS.length);
      expect(ramp.map((s) => s.step)).toEqual([...SHADE_STEPS]);

      for (let i = 0; i < ramp.length; i += 1) {
        expect(ramp[i].hex).toMatch(/^#[0-9a-f]{6}$/);
        expect(isInSrgbGamut(ramp[i].oklch)).toBe(true);
        if (i > 0) {
          expect(ramp[i].oklch.L).toBeLessThan(ramp[i - 1].oklch.L);
        }
      }
    }
  });

  it("supports achromatic (0% tint) and subtly brand-tinted neutral ramps", () => {
    const pureGray = generateColorRamp("#64748b", { isNeutral: true, neutralTint: 0, tintHue: 250 });
    for (const swatch of pureGray) {
      expect(swatch.oklch.C).toBe(0);
      const rgb = parseHex(swatch.hex);
      expect(rgb.red).toBe(rgb.green);
      expect(rgb.green).toBe(rgb.blue);
    }

    const tintedGray = generateColorRamp("#64748b", { isNeutral: true, neutralTint: 40, tintHue: 255 });
    const mid = tintedGray.find((s) => s.step === 500);
    expect(mid.oklch.C).toBeGreaterThan(0.005);
    expect(mid.oklch.C).toBeLessThan(0.02);
    expect(mid.oklch.H).toBeCloseTo(255, 1);
  });
});

describe("WCAG 2.1 and APCA contrast accuracy", () => {
  it("computes accurate WCAG 2.1 contrast ratios and grades", () => {
    expect(wcagContrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 2);
    expect(wcagContrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 2);
    expect(wcagContrastRatio("#2563eb", "#2563eb")).toBeCloseTo(1, 2);

    const blueOnWhite = wcagContrastRatio("#2563eb", "#ffffff");
    expect(blueOnWhite).toBeGreaterThan(5.0);
    expect(blueOnWhite).toBeLessThan(5.3);
    expect(wcagGrade(blueOnWhite)).toBe("AA");

    expect(wcagGrade(7.0)).toBe("AAA");
    expect(wcagGrade(4.5)).toBe("AA");
    expect(wcagGrade(3.1)).toBe("AA Large");
    expect(wcagGrade(2.9)).toBe("Fail");
  });

  it("computes polarity-aware APCA Lc values", () => {
    const blackOnWhite = apcaContrast("#000000", "#ffffff");
    expect(blackOnWhite).toBeGreaterThan(104);
    expect(blackOnWhite).toBeLessThan(108);

    const whiteOnBlack = apcaContrast("#ffffff", "#000000");
    expect(whiteOnBlack).toBeLessThan(-105);
    expect(whiteOnBlack).toBeGreaterThan(-110);

    expect(apcaContrast("#64748b", "#64748b")).toBe(0);

    const evaluated = evaluateContrast("#09090b", "#ffffff");
    expect(evaluated.wcagGrade).toBe("AAA");
    expect(evaluated.apcaAbs).toBeGreaterThan(100);
    expect(evaluated.apcaLabel).toBe("Preferred");
  });
});

describe("Fluid clamp() typography, spacing, and radius scales", () => {
  it("produces valid clamp() rules and exact linear interpolation across viewports", () => {
    const scale = generateFluidTypeScale({
      baseFontSize: 16,
      mobileRatio: 1.2,
      desktopRatio: 1.25,
      minViewport: 375,
      maxViewport: 1440,
    });

    expect(scale).toHaveLength(TYPE_STEP_NAMES.length);
    expect(scale.map((s) => s.name)).toEqual([...TYPE_STEP_NAMES]);

    for (const step of scale) {
      expect(step.clampCss).toMatch(/^clamp\(\d+(\.\d+)?rem, -?\d+(\.\d+)?rem [+-] \d+(\.\d+)?vw, \d+(\.\d+)?rem\)$/);
      expect(step.minRem).toBeLessThanOrEqual(step.maxRem);
      expect(evaluateFluidPx(step, 375)).toBeCloseTo(step.minPx, 1);
      expect(evaluateFluidPx(step, 320)).toBeCloseTo(step.minPx, 1);
      expect(evaluateFluidPx(step, 1440)).toBeCloseTo(step.maxPx, 1);
      expect(evaluateFluidPx(step, 1920)).toBeCloseTo(step.maxPx, 1);

      const midVp = (375 + 1440) / 2;
      const expectedMid = (step.minPx + step.maxPx) / 2;
      expect(evaluateFluidPx(step, midVp)).toBeCloseTo(expectedMid, 1);
    }

    // Even when mobileRatio > desktopRatio, clamp() bounds stay valid (minRem <= maxRem)
    const inverted = generateFluidTypeScale({
      baseFontSize: 16,
      mobileRatio: 1.414,
      desktopRatio: 1.125,
      minViewport: 375,
      maxViewport: 1440,
    });
    for (const step of inverted) {
      expect(step.minRem).toBeLessThanOrEqual(step.maxRem);
    }
  });

  it("generates accurate 4px/8px spacing grids and all 4 corner radius styles", () => {
    const grid4 = generateSpacingScale(4);
    const grid8 = generateSpacingScale(8);
    expect(grid4.find((t) => t.name === "4")?.px).toBe(16);
    expect(grid4.find((t) => t.name === "4")?.rem).toBe("1rem");
    expect(grid8.find((t) => t.name === "4")?.px).toBe(32);
    expect(grid8.find((t) => t.name === "4")?.rem).toBe("2rem");

    const sharp = generateRadiusScale("sharp");
    const pill = generateRadiusScale("pill");
    expect(sharp.find((r) => r.name === "md")?.px).toBeLessThan(pill.find((r) => r.name === "md")?.px);
    expect(pill.find((r) => r.name === "full")?.value).toBe("9999px");
  });

  it("builds all 5 curated theme presets cleanly with populated contrast matrices", () => {
    expect(THEME_PRESETS).toHaveLength(5);
    for (const preset of THEME_PRESETS) {
      const settings = parseDesignSystemSettings({ preset: preset.id, ...preset.settings });
      const system = buildDesignSystem(settings);
      expect(system.palettes).toHaveLength(6);
      expect(system.contrastMatrix.totalPairs).toBeGreaterThan(30);
      expect(system.contrastMatrix.aaPassCount).toBeGreaterThan(10);
    }
  });
});

describe("Exporters (Tailwind v4, CSS Variables, W3C JSON, SCSS) and run.ts", () => {
  const system = buildDesignSystem(DEFAULT_SETTINGS);

  it("exports valid Tailwind v4 @theme tokens", () => {
    const out = exportTailwindV4(system);
    expect(out).toContain('@import "tailwindcss";');
    expect(out).toContain("@theme {");
    expect(out).toContain("--color-primary-500: oklch(");
    expect(out).toContain("--color-neutral-950: oklch(");
    expect(out).toContain("--text-3xl: clamp(");
    expect(out).toContain("--spacing-4: 1rem;");
    expect(out).toContain("--radius-md:");
  });

  it("exports valid CSS custom properties with progressive OKLCH support", () => {
    const out = exportCssVariables(system);
    expect(out).toContain(":root {");
    expect(out).toContain("--color-primary-600: #");
    expect(out).toContain("@supports (color: oklch(0 0 0))");
    expect(out).toContain("--text-base: clamp(");
    expect(out).toContain("--space-4: 1rem;");
  });

  it("exports valid W3C Design Tokens JSON with $value and $type", () => {
    const raw = exportW3cTokens(system);
    const parsed = JSON.parse(raw);
    expect(parsed.$schema).toContain("designtokens.org");
    expect(parsed.color.primary["500"].$type).toBe("color");
    expect(parsed.color.primary["500"].$value).toMatch(/^#[0-9a-f]{6}$/);
    expect(parsed.typography.fontSize["2xl"].$type).toBe("dimension");
    expect(parsed.typography.fontSize["2xl"].$value).toMatch(/^clamp\(/);
    expect(parsed.spacing["4"].$value).toBe("1rem");
    expect(parsed.radius.md.$type).toBe("dimension");
  });

  it("exports valid SCSS variables and nested $colors map", () => {
    const out = exportScssVariables(system);
    expect(out).toContain("$font-sans:");
    expect(out).toContain("$color-primary-500: #");
    expect(out).toContain("$colors: (");
    expect(out).toContain("$text-5xl: clamp(");
    expect(out).toContain("$space-4: 1rem;");
    expect(out).toContain("$radius-lg:");
  });

  it("produces code result with all 4 downloadable artifacts from run.ts", () => {
    const result = run({
      input: { text: "", files: [] },
      settings: { ...DEFAULT_SETTINGS, exportFormat: "w3c-json" },
      signal: new AbortController().signal,
      progress: () => {},
      writeArtifact: async () => {
        throw new Error("not used");
      },
    });

    expect(result.render).toBe("code");
    expect(result.language).toBe("json");
    expect(result.downloadName).toBe("tokens.json");
    expect(result.artifacts).toHaveLength(EXPORT_FORMATS.length);
    expect(() => JSON.parse(result.code)).not.toThrow();
    expect(result.stats?.find((s) => s.label === "Color shades")?.value).toBe("66 (6 ramps)");
  });
});

describe("Migration spec, icon, and Canopy UI rule compliance", () => {
  it("validates migration JSON cleanly against Canopy parseToolSpec", () => {
    const migrationPath = path.resolve(
      process.cwd(),
      "tools/design-system-generator/migrations/20261215_01_create_design_system_generator.json",
    );
    const rawText = fs.readFileSync(migrationPath, "utf8");
    const raw = JSON.parse(rawText);

    expect(raw.tool_id).toBe("design.design-system-generator");
    expect(raw.operations[0].data.app).toBe("design");
    expect(raw.operations[0].data.slug).toBe("design-system-generator");
    expect(raw.operations[0].data.name).toBe("Design System Generator");
    expect(raw.operations[0].data.description).toBe(
      "Build accessible color ramps and responsive type scales for CSS and Tailwind.",
    );

    const parsed = parseToolSpec(raw.operations[0].data.spec);
    expect(parsed.ok, parsed.ok ? "" : parsed.issues.join("\n")).toBe(true);
    expect(rawText.toLowerCase()).not.toContain("codemirror");
  });

  it("includes a valid SVG icon and adheres to Canopy UI constraints in workspace.tsx", () => {
    const iconPath = path.resolve(process.cwd(), "tools/design-system-generator/icon.svg");
    const iconSvg = fs.readFileSync(iconPath, "utf8");
    expect(iconSvg).toContain("<svg");
    expect(iconSvg).toContain("linearGradient");

    const workspacePath = path.resolve(process.cwd(), "tools/design-system-generator/workspace.tsx");
    const workspaceSource = fs.readFileSync(workspacePath, "utf8");
    expect(workspaceSource).not.toContain("<select");
    expect(workspaceSource).not.toMatch(/\bdark:/);
    expect(workspaceSource).not.toMatch(/\btitle=/);
    expect(workspaceSource).not.toContain("rounded-full");
    expect(workspaceSource.toLowerCase()).not.toContain("codemirror");
  });
});

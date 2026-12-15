import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import {
  BACKDROP_PRESETS,
  DEFAULT_STUDIO_STATE,
  addAnnotation,
  canRedo,
  canUndo,
  canvasPointToNormalized,
  clampAnnotationCoords,
  computeCanvasLayout,
  createHistory,
  createSampleScreenshotSvg,
  deleteAnnotation,
  hitTestAnnotations,
  moveAnnotation,
  nextStepNumber,
  normalizeRect,
  parseStudioSettings,
  pushHistory,
  redo,
  reorderAnnotation,
  undo,
  updateAnnotation,
} from "../tools/screenshot-studio/model.ts";
import run from "../tools/screenshot-studio/run.ts";

describe("Screenshot Studio model", () => {
  it("provides 8 curated gradient backdrops and a valid sample SVG data URL", () => {
    expect(BACKDROP_PRESETS).toHaveLength(8);
    const sample = createSampleScreenshotSvg();
    expect(sample.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    const decoded = decodeURIComponent(sample.slice("data:image/svg+xml;charset=utf-8,".length));
    expect(decoded).toContain("<svg");
    expect(decoded).toContain("sk_live_");
  });

  it("normalizes and clamps coordinates within [0, 1]", () => {
    const reversed = normalizeRect(0.8, 0.7, 0.2, 0.1);
    expect(reversed.x).toBeCloseTo(0.2);
    expect(reversed.y).toBeCloseTo(0.1);
    expect(reversed.w).toBeCloseTo(0.6);
    expect(reversed.h).toBeCloseTo(0.6);

    const outOfBounds = normalizeRect(-0.5, -0.2, 1.4, 1.8);
    expect(outOfBounds).toEqual({ x: 0, y: 0, w: 1, h: 1 });

    const clampedRedact = clampAnnotationCoords({
      kind: "redact",
      id: "r1",
      x: 0.9,
      y: 0.85,
      w: 0.4,
      h: 0.5,
      mode: "pixelate",
      strength: 100,
      color: "#0f172a",
    });
    expect(clampedRedact.x).toBeCloseTo(0.9);
    expect(clampedRedact.w).toBeCloseTo(0.1);
    expect(clampedRedact.y).toBeCloseTo(0.85);
    expect(clampedRedact.h).toBeCloseTo(0.15);
    expect(clampedRedact.strength).toBe(40);
  });

  it("auto-increments step badge numbers reliably", () => {
    expect(nextStepNumber([])).toBe(1);

    let state = addAnnotation(DEFAULT_STUDIO_STATE, {
      kind: "redact",
      id: "r1",
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.1,
      mode: "pixelate",
      strength: 12,
      color: "#0f172a",
    });
    expect(nextStepNumber(state.annotations)).toBe(1);

    state = addAnnotation(state, {
      kind: "step",
      id: "s1",
      x: 0.2,
      y: 0.3,
      w: 0,
      h: 0,
      number: nextStepNumber(state.annotations),
      color: "#0066ff",
      size: 32,
    });
    expect(nextStepNumber(state.annotations)).toBe(2);

    state = addAnnotation(state, {
      kind: "step",
      id: "s2",
      x: 0.5,
      y: 0.5,
      w: 0,
      h: 0,
      number: 5,
      color: "#0066ff",
      size: 32,
    });
    expect(nextStepNumber(state.annotations)).toBe(6);
  });

  it("supports adding, updating, moving, reordering, and deleting annotations with clamping", () => {
    let state = addAnnotation(DEFAULT_STUDIO_STATE, {
      kind: "box",
      id: "b1",
      x: 0.2,
      y: 0.2,
      w: 0.3,
      h: 0.2,
      color: "#ef4444",
      strokeWidth: 4,
      fillOpacity: 0.1,
    });
    state = addAnnotation(state, {
      kind: "arrow",
      id: "a1",
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
      x1: 0.1,
      y1: 0.1,
      x2: 0.3,
      y2: 0.3,
      color: "#ef4444",
      strokeWidth: 5,
    });

    // Move box far past right/bottom edges -> clamped cleanly inside [0, 1]
    state = moveAnnotation(state, "b1", 0.9, 0.9);
    const movedBox = state.annotations.find((item) => item.id === "b1");
    expect(movedBox?.x).toBeCloseTo(0.7);
    expect(movedBox?.y).toBeCloseTo(0.8);

    // Move arrow past left edge -> both endpoints stay >= 0
    state = moveAnnotation(state, "a1", -0.5, 0.05);
    const movedArrow = state.annotations.find((item) => item.id === "a1");
    expect(movedArrow?.kind === "arrow" && movedArrow.x1).toBeCloseTo(0);
    expect(movedArrow?.kind === "arrow" && movedArrow.x2).toBeCloseTo(0.2);

    // Update box color
    state = updateAnnotation(state, "b1", (item) =>
      item.kind === "box" ? { ...item, color: "#0066ff", fillOpacity: 0.25 } : item,
    );
    const updatedBox = state.annotations.find((item) => item.id === "b1");
    expect(updatedBox?.kind).toBe("box");
    expect(updatedBox?.color).toBe("#0066ff");
    expect(updatedBox?.fillOpacity).toBe(0.25);

    // Reorder: b1 is at index 0, move up to index 1
    state = reorderAnnotation(state, "b1", "up");
    expect(state.annotations.map((item) => item.id)).toEqual(["a1", "b1"]);

    // Delete
    state = deleteAnnotation(state, "a1");
    expect(state.annotations.map((item) => item.id)).toEqual(["b1"]);
  });

  it("manages undo/redo history cleanly and clears redo stack on new mutations", () => {
    let history = createHistory(DEFAULT_STUDIO_STATE);
    expect(canUndo(history)).toBe(false);
    expect(canRedo(history)).toBe(false);

    const s1 = { ...DEFAULT_STUDIO_STATE, padding: 96 };
    const s2 = { ...s1, frame: "browser" };
    history = pushHistory(history, s1);
    history = pushHistory(history, s2);
    expect(canUndo(history)).toBe(true);
    expect(history.present.frame).toBe("browser");

    history = undo(history);
    expect(history.present.padding).toBe(96);
    expect(history.present.frame).toBe("macos-light");
    expect(canRedo(history)).toBe(true);

    history = redo(history);
    expect(history.present.frame).toBe("browser");
    expect(canRedo(history)).toBe(false);

    // Undo then branch with new edit -> future cleared
    history = undo(history);
    history = pushHistory(history, { ...history.present, shadow: "none" });
    expect(canRedo(history)).toBe(false);
    expect(history.present.shadow).toBe("none");
  });

  it("hit-tests all annotation types and respects top-most layer order", () => {
    const annotations = [
      {
        kind: "box",
        id: "bottom-box",
        x: 0.1,
        y: 0.1,
        w: 0.5,
        h: 0.5,
        color: "#ef4444",
        strokeWidth: 4,
        fillOpacity: 0.1,
      },
      {
        kind: "step",
        id: "top-step",
        x: 0.25,
        y: 0.25,
        w: 0,
        h: 0,
        number: 1,
        color: "#0066ff",
        size: 32,
      },
      {
        kind: "arrow",
        id: "diag-arrow",
        x: 0.6,
        y: 0.6,
        w: 0.2,
        h: 0.2,
        x1: 0.6,
        y1: 0.6,
        x2: 0.8,
        y2: 0.8,
        color: "#ef4444",
        strokeWidth: 5,
      },
      {
        kind: "text",
        id: "label-1",
        x: 0.85,
        y: 0.2,
        w: 0,
        h: 0,
        text: "API Key",
        color: "#ffffff",
        backgroundColor: "#0f172a",
        fontSize: 16,
      },
    ];

    // Overlapping box and step -> top-most step wins
    expect(hitTestAnnotations(annotations, 0.25, 0.25, 1000, 800)?.id).toBe("top-step");
    // Inside box away from step
    expect(hitTestAnnotations(annotations, 0.45, 0.45, 1000, 800)?.id).toBe("bottom-box");
    // Midpoint of arrow
    expect(hitTestAnnotations(annotations, 0.7, 0.7, 1000, 800)?.id).toBe("diag-arrow");
    // Text callout center
    expect(hitTestAnnotations(annotations, 0.85, 0.2, 1000, 800)?.id).toBe("label-1");
    // Empty area
    expect(hitTestAnnotations(annotations, 0.02, 0.95, 1000, 800)).toBeNull();
  });

  it("computes aspect-locked canvas layouts and inverse tilt coordinates accurately", () => {
    const squareLayout = computeCanvasLayout(1200, 760, {
      frame: "browser",
      padding: 64,
      aspectRatio: "1:1",
    });
    expect(squareLayout.canvasWidth).toBe(squareLayout.canvasHeight);
    expect(squareLayout.imageRect.width).toBe(1200);
    expect(squareLayout.imageRect.height).toBe(760);

    // Center of canvas maps back to center of image under tilt
    const center = canvasPointToNormalized(
      squareLayout.canvasWidth / 2,
      squareLayout.canvasHeight / 2,
      squareLayout,
      "left",
    );
    expect(center.inside).toBe(true);
    expect(center.x).toBeCloseTo(0.5, 2);
  });
});

describe("Screenshot Studio run.ts & spec migration", () => {
  it("produces clear typed summary stats and JSON artifact from run.ts", () => {
    const settings = parseStudioSettings({
      backdropPreset: "midnight",
      frame: "browser",
      aspectRatio: "16:9",
      padding: 80,
      borderRadius: 16,
      shadow: "deep",
      tilt: "none",
      browserUrl: "https://demo.example.com",
    });

    const payload = JSON.stringify({
      sourceWidth: 1200,
      sourceHeight: 760,
      state: {
        annotations: [
          {
            kind: "redact",
            id: "r1",
            x: 0.7,
            y: 0.4,
            w: 0.2,
            h: 0.08,
            mode: "pixelate",
            strength: 12,
            color: "#0f172a",
          },
          {
            kind: "step",
            id: "s1",
            x: 0.3,
            y: 0.3,
            w: 0,
            h: 0,
            number: 1,
            color: "#0066ff",
            size: 32,
          },
        ],
      },
    });

    const result = run({
      input: { text: payload, files: [] },
      settings,
      signal: new AbortController().signal,
      progress: () => {},
      writeArtifact: async () => {
        throw new Error("not used");
      },
    });

    expect(result.render).toBe("key-value");
    expect(result.verdict?.level).toBe("ok");
    expect(result.stats?.find((s) => s.label === "Annotations")?.value).toBe("2");
    expect(result.stats?.find((s) => s.label === "Redactions")?.value).toBe("1");
    expect(result.stats?.find((s) => s.label === "Frame")?.value).toBe("Browser Window");
    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts?.[0].name).toBe("screenshot-studio-config.json");
  });

  it("validates migration spec cleanly against Canopy specSchema", () => {
    const migrationPath = path.resolve(
      process.cwd(),
      "tools/screenshot-studio/migrations/20261214_01_create_screenshot_studio.json",
    );
    const raw = JSON.parse(fs.readFileSync(migrationPath, "utf8"));
    expect(raw.tool_id).toBe("design.screenshot-studio");
    const spec = raw.operations[0].data.spec;
    const parsed = parseToolSpec(spec);
    expect(parsed.ok, parsed.ok ? "" : parsed.issues.join("\n")).toBe(true);
  });
});

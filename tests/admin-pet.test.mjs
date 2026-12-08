import assert from "node:assert/strict";
import Link from "next/link.js";
import { describe, test, vi } from "vitest";
import { SidebarNavItem } from "../components/ui/components/patterns.tsx";
import { BrandLockup } from "../components/ui/index.tsx";
import {
  COMPANION_MASCOTS,
  DEFAULT_COMPANION_SETTINGS,
  parseCompanionSettings,
} from "../app/admin/(protected)/components/assistant/AdminCompanionSettingsContext.tsx";
import {
  IDLE_ANTIC_SEQUENCE,
  MASCOT_CATALOG,
  computeTypingGazeX,
  getIdleAnticStep,
} from "../app/admin/(protected)/components/assistant/CanopyPetAvatar.tsx";
import {
  computeProximityGazeX,
  computeSafeRoamOffset,
  getMascotCallout,
  pickAutonomousAct,
} from "../app/admin/(protected)/components/assistant/usePetAutonomy.ts";

function createMockInput({
  value = "",
  selectionStart = value.length,
  selectionEnd = selectionStart,
  selectionDirection = "none",
  clientWidth = 240,
  scrollLeft = 0,
  style = {},
} = {}) {
  const computed = {
    font: "13px sans-serif",
    fontSize: "13px",
    fontFamily: "sans-serif",
    fontWeight: "400",
    fontStyle: "normal",
    paddingLeft: "0px",
    paddingRight: "0px",
    direction: "ltr",
    ...style,
  };
  return {
    value,
    selectionStart,
    selectionEnd,
    selectionDirection,
    clientWidth,
    scrollLeft,
    __computedStyle: {
      ...computed,
      getPropertyValue(prop) {
        const camel = prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        return computed[camel] ?? "";
      },
    },
  };
}

async function withMockBrowserEnv({ charWidthPx = 10, canvasContextNull = false } = {}, run) {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;

  globalThis.document = {
    createElement(tag) {
      if (tag === "canvas") {
        return {
          getContext(type) {
            if (type !== "2d" || canvasContextNull) return null;
            return {
              font: "",
              measureText(text) {
                return { width: String(text).length * charWidthPx };
              },
            };
          },
        };
      }
      return {};
    },
  };

  globalThis.window = {
    getComputedStyle(el) {
      return el.__computedStyle;
    },
  };

  try {
    return await run();
  } finally {
    if (prevDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
    }
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
}

describe("admin companion pet settings, mascots, idle sequence, and typing gaze", () => {
  test("MASCOT_CATALOG matches COMPANION_MASCOTS and parseCompanionSettings validates mascot values", () => {
    assert.deepEqual(
      MASCOT_CATALOG.map((item) => item.id),
      [...COMPANION_MASCOTS],
    );
    assert.deepEqual(parseCompanionSettings(null), DEFAULT_COMPANION_SETTINGS);

    for (const mascot of COMPANION_MASCOTS) {
      assert.equal(parseCompanionSettings({ mascot }).mascot, mascot);
    }
    assert.equal(parseCompanionSettings({ mascot: "dragon" }).mascot, DEFAULT_COMPANION_SETTINGS.mascot);
  });

  test("parseCompanionSettings handles legacyMode, malformed inputs, and invalid field types", () => {
    // legacyMode === "mini" applies when displayMode is absent or invalid, but explicit valid displayMode wins
    assert.deepEqual(parseCompanionSettings(null, "mini"), {
      ...DEFAULT_COMPANION_SETTINGS,
      displayMode: "mini",
    });
    assert.equal(parseCompanionSettings({}, "mini").displayMode, "mini");
    assert.equal(parseCompanionSettings({ displayMode: "invalid" }, "mini").displayMode, "mini");
    assert.equal(parseCompanionSettings({ displayMode: "hidden" }, "mini").displayMode, "hidden");
    assert.equal(parseCompanionSettings(null, "other").displayMode, DEFAULT_COMPANION_SETTINGS.displayMode);

    // Non-object, array, and malformed JSON string inputs fall back safely
    for (const malformed of [undefined, null, "", "{bad json", 42, true, [], ["spark", "mini"]]) {
      assert.deepEqual(parseCompanionSettings(malformed), DEFAULT_COMPANION_SETTINGS);
      assert.deepEqual(parseCompanionSettings(malformed, "mini"), {
        ...DEFAULT_COMPANION_SETTINGS,
        displayMode: "mini",
      });
    }

    // Invalid enum and boolean fields fall back to defaults without throwing
    assert.deepEqual(
      parseCompanionSettings({
        mascot: "unknown",
        displayMode: "floating",
        petSize: "xl",
        animations: "turbo",
        defaultCorner: "center",
        autoShowStatus: "yes",
        keyboardShortcut: 0,
      }),
      DEFAULT_COMPANION_SETTINGS,
    );

    // Valid non-default values are preserved
    assert.deepEqual(
      parseCompanionSettings({
        mascot: "minato",
        displayMode: "hidden",
        petSize: "lg",
        animations: "subtle",
        defaultCorner: "top-left",
        autoShowStatus: false,
        keyboardShortcut: false,
      }),
      {
        mascot: "minato",
        displayMode: "hidden",
        petSize: "lg",
        animations: "subtle",
        defaultCorner: "top-left",
        autoShowStatus: false,
        keyboardShortcut: false,
      },
    );
  });

  test("computeTypingGazeX maps input caret progress and edge-shifted pill offsets to [-1, 1]", () => {
    assert.equal(computeTypingGazeX(0, 240, 0, 0), -1);
    assert.equal(computeTypingGazeX(120, 240, 0, 0), 0);
    assert.equal(computeTypingGazeX(240, 240, 0, 0), 1);
    assert.equal(computeTypingGazeX(400, 240, 160, 0), 1);
    assert.ok(computeTypingGazeX(120, 240, 0, -60) < 0);
    assert.ok(computeTypingGazeX(120, 240, 0, 60) > 0);
    assert.equal(computeTypingGazeX(Number.NaN, 240, 0, 0), -1);
    assert.equal(computeTypingGazeX(-50, 240, -10, Number.NaN), -1);
    assert.equal(computeTypingGazeX(120, 0, 0, 0), computeTypingGazeX(120, 220, 0, 0));
    assert.equal(computeTypingGazeX(120, 240, 0, 9999), 1);
    assert.equal(computeTypingGazeX(120, 240, 0, -9999), -1);
  });

  test("measureInputCaretGazeX accounts for empty/scrolled inputs, paddingLeft, RTL, and selectionDirection", async () => {
    await withMockBrowserEnv({ charWidthPx: 10, canvasContextNull: false }, async () => {
      vi.resetModules();
      const { measureInputCaretGazeX } =
        await import("../app/admin/(protected)/components/assistant/CanopyPetAvatar.tsx");

      // Empty LTR input starts at far left
      const emptyLtr = createMockInput({ value: "", selectionStart: 0, selectionEnd: 0, clientWidth: 240 });
      assert.equal(measureInputCaretGazeX(emptyLtr, 0), -1);

      // Scrolled input maps visible caret offset within viewport
      const scrolledEnd = createMockInput({
        value: "a".repeat(40),
        selectionStart: 40,
        selectionEnd: 40,
        clientWidth: 240,
        scrollLeft: 160,
      });
      assert.equal(measureInputCaretGazeX(scrolledEnd, 0), 1);

      const scrolledMid = createMockInput({
        value: "a".repeat(40),
        selectionStart: 28,
        selectionEnd: 28,
        clientWidth: 240,
        scrollLeft: 160,
      });
      assert.equal(measureInputCaretGazeX(scrolledMid, 0), 0);

      // paddingLeft shifts caret position to the right
      const noPadding = createMockInput({
        value: "abcd",
        selectionStart: 4,
        selectionEnd: 4,
        clientWidth: 240,
        style: { paddingLeft: "0px" },
      });
      const withPadding = createMockInput({
        value: "abcd",
        selectionStart: 4,
        selectionEnd: 4,
        clientWidth: 240,
        style: { paddingLeft: "40px" },
      });
      assert.ok(
        measureInputCaretGazeX(withPadding, 0) > measureInputCaretGazeX(noPadding, 0),
        "expected paddingLeft to shift typing gaze to the right",
      );

      // RTL input starts at right edge and moves leftward as characters are entered
      const emptyRtl = createMockInput({
        value: "",
        selectionStart: 0,
        selectionEnd: 0,
        clientWidth: 240,
        style: { direction: "rtl" },
      });
      const typedRtl = createMockInput({
        value: "abcdefghij",
        selectionStart: 10,
        selectionEnd: 10,
        clientWidth: 240,
        style: { direction: "rtl" },
      });
      const emptyRtlGaze = measureInputCaretGazeX(emptyRtl, 0);
      const typedRtlGaze = measureInputCaretGazeX(typedRtl, 0);
      assert.ok(emptyRtlGaze > 0.5, `expected empty RTL input gaze near right edge, got ${emptyRtlGaze}`);
      assert.ok(
        typedRtlGaze < emptyRtlGaze,
        `expected typing in RTL to move gaze left (${typedRtlGaze} < ${emptyRtlGaze})`,
      );

      // selectionDirection chooses selectionEnd for forward selections and selectionStart for backward selections
      const forwardSelection = createMockInput({
        value: "abcdefghijklmnopqrst",
        selectionStart: 2,
        selectionEnd: 18,
        selectionDirection: "forward",
        clientWidth: 240,
      });
      const backwardSelection = createMockInput({
        value: "abcdefghijklmnopqrst",
        selectionStart: 2,
        selectionEnd: 18,
        selectionDirection: "backward",
        clientWidth: 240,
      });
      const forwardGaze = measureInputCaretGazeX(forwardSelection, 0);
      const backwardGaze = measureInputCaretGazeX(backwardSelection, 0);
      assert.ok(forwardGaze > 0, `expected forward selection gaze > 0, got ${forwardGaze}`);
      assert.ok(backwardGaze < 0, `expected backward selection gaze < 0, got ${backwardGaze}`);
      assert.ok(forwardGaze > backwardGaze);
    });
  });

  test("measureInputCaretGazeX falls back cleanly when canvas getContext returns null", async () => {
    await withMockBrowserEnv({ canvasContextNull: true }, async () => {
      vi.resetModules();
      const { measureInputCaretGazeX } =
        await import("../app/admin/(protected)/components/assistant/CanopyPetAvatar.tsx");

      const empty = createMockInput({ value: "", selectionStart: 0, selectionEnd: 0, clientWidth: 240 });
      const mid = createMockInput({ value: "a".repeat(16), selectionStart: 16, selectionEnd: 16, clientWidth: 240 });
      const long = createMockInput({ value: "a".repeat(40), selectionStart: 40, selectionEnd: 40, clientWidth: 240 });

      const emptyGaze = measureInputCaretGazeX(empty, 0);
      const midGaze = measureInputCaretGazeX(mid, 0);
      const longGaze = measureInputCaretGazeX(long, 0);

      assert.equal(emptyGaze, -1);
      assert.equal(longGaze, 1);
      assert.ok(midGaze > emptyGaze && midGaze < longGaze);
    });
  });

  test("getIdleAnticStep cycles cleanly across all autonomous idle motions", () => {
    const states = IDLE_ANTIC_SEQUENCE.map((_, idx) => getIdleAnticStep(idx).state);
    assert.deepEqual(states, ["lookAround", "hop", "wave", "groove", "curious", "stretch"]);
    assert.equal(getIdleAnticStep(IDLE_ANTIC_SEQUENCE.length).state, states[0]);
  });

  test("computeSafeRoamOffset keeps autonomous roaming and levitation strictly inside viewport bounds", () => {
    const viewport = { width: 1366, height: 768 };
    const size = { width: 84, height: 72 };
    // Near right edge: positive roam gets clamped to 0, negative roam stays allowed
    const clampedRight = computeSafeRoamOffset({ x: 1262, y: 650 }, { x: 80, y: 60 }, viewport, size, 20);
    assert.equal(clampedRight.x, 0);
    assert.equal(clampedRight.y, 26);

    // Near top-left corner: negative roam gets clamped to 0
    const clampedTopLeft = computeSafeRoamOffset({ x: 20, y: 20 }, { x: -90, y: -30 }, viewport, size, 20);
    assert.equal(clampedTopLeft.x, 0);
    assert.equal(clampedTopLeft.y, 0);

    // Zero, negative, and NaN viewports return zero offset safely
    for (const badViewport of [
      { width: 0, height: 768 },
      { width: 1366, height: 0 },
      { width: -100, height: 768 },
      { width: Number.NaN, height: 768 },
      { width: 1366, height: Number.POSITIVE_INFINITY },
    ]) {
      assert.deepEqual(computeSafeRoamOffset({ x: 200, y: 200 }, { x: 80, y: -40 }, badViewport, size, 20), {
        x: 0,
        y: 0,
      });
    }

    // Tiny viewport (petSize > viewport) never produces NaN or pushes offset out of safe bounds
    const tinyViewport = { width: 60, height: 50 };
    const tinyResult = computeSafeRoamOffset({ x: 20, y: 20 }, { x: 80, y: -60 }, tinyViewport, size, 20);
    assert.deepEqual(tinyResult, { x: 0, y: 0 });
    assert.equal(Object.is(tinyResult.x, -0), false);
    assert.equal(Object.is(tinyResult.y, -0), false);

    // Oversized desired offsets from mid-viewport clamp strictly inside [margin, viewport - size - margin]
    const anchor = { x: 500, y: 300 };
    const farPositive = computeSafeRoamOffset(anchor, { x: 5000, y: 5000 }, viewport, size, 20);
    assert.equal(anchor.x + farPositive.x, viewport.width - size.width - 20);
    assert.equal(anchor.y + farPositive.y, viewport.height - size.height - 20);

    const farNegative = computeSafeRoamOffset(anchor, { x: -5000, y: -5000 }, viewport, size, 20);
    assert.equal(anchor.x + farNegative.x, 20);
    assert.equal(anchor.y + farNegative.y, 20);
  });

  test("pickAutonomousAct gives every mascot distinct self-directed acts and returns home", () => {
    const minatoStep0 = pickAutonomousAct("minato", 0, { x: 0, y: 0 });
    assert.equal(minatoStep0.act, "teleport");
    assert.equal(minatoStep0.teleport, true);
    assert.ok(minatoStep0.targetOffsetX !== 0);
    const minatoHome = pickAutonomousAct("minato", 2, { x: minatoStep0.targetOffsetX, y: 0 });
    assert.equal(minatoHome.targetOffsetX, 0);
    assert.equal(minatoHome.teleport, true);

    const gokuRoam = pickAutonomousAct("goku", 0, { x: 0, y: 0 });
    assert.equal(gokuRoam.act, "roam");
    assert.ok(gokuRoam.direction === "left" || gokuRoam.direction === "right");

    const painLevitate = pickAutonomousAct("pain", 0, { x: 0, y: 0 });
    assert.equal(painLevitate.act, "levitate");
    assert.ok(painLevitate.targetOffsetY < 0);

    const sparkPatrol = pickAutonomousAct("spark", 0, { x: 0, y: 0 });
    assert.equal(sparkPatrol.act, "roam");
    const sparkScan = pickAutonomousAct("spark", 1, { x: sparkPatrol.targetOffsetX, y: 0 });
    assert.equal(sparkScan.act, "scan");

    for (const mascot of COMPANION_MASCOTS) {
      assert.ok(getMascotCallout(mascot, "done").length > 0);
      assert.ok(getMascotCallout(mascot, "charging").length > 0);
    }
  });

  test("computeProximityGazeX responds only within proximity radius and clamps to [-1, 1]", () => {
    assert.equal(computeProximityGazeX(100, 100, 500, 500, 190), null);
    assert.ok((computeProximityGazeX(410, 500, 500, 500, 190) ?? 0) < 0);
    assert.ok((computeProximityGazeX(590, 500, 500, 500, 190) ?? 0) > 0);
    assert.equal(computeProximityGazeX(500, 500, 500, 500, 190), 0);
  });

  test("admin shell navigation primitives use Next.js Link for route transitions so the floating pet stays mounted", () => {
    const routeItem = SidebarNavItem({ href: "http://admin.localhost:5000/tools", children: "Tools" });
    assert.equal(routeItem.type, Link);
    assert.equal(routeItem.props.href, "http://admin.localhost:5000/tools");

    const hashItem = SidebarNavItem({ href: "#profile", children: "Profile" });
    assert.equal(hashItem.type, "a");

    const externalItem = SidebarNavItem({ href: "https://example.test", target: "_blank", children: "External" });
    assert.equal(externalItem.type, "a");

    const downloadItem = SidebarNavItem({ href: "/export.csv", download: true, children: "Export" });
    assert.equal(downloadItem.type, "a");

    const brandRoute = BrandLockup({ href: "http://admin.localhost:5000/tools", name: "SmartTools" });
    assert.equal(brandRoute.type, Link);
    assert.equal(brandRoute.props.href, "http://admin.localhost:5000/tools");

    const brandHash = BrandLockup({ href: "#top", name: "SmartTools" });
    assert.equal(brandHash.type, "a");
  });
});

// @vitest-environment jsdom
import React, { act, useRef } from "react";
import { expect, test, vi } from "vitest";
import {
  computeWorkbenchScrollExpand,
  useWorkbenchScrollExpand,
} from "../components/ui/components/workbench-presentation.tsx";
import { mountTool, setupReactTools } from "./helpers/react-tools.mjs";

setupReactTools();

test("computeWorkbenchScrollExpand stays at rest at top and expands smoothly into desktop viewport", () => {
  const base = {
    wrapperLeft: 40,
    wrapperRight: 1326,
    viewportWidth: 1366,
    viewportHeight: 768,
  };

  const atTop = computeWorkbenchScrollExpand({ ...base, wrapperTop: 244, scrollY: 0 });
  expect(atTop.active).toBe(true);
  expect(atTop.widthProgress).toBe(0);
  expect(atTop.heightProgress).toBe(0);
  expect(atTop.maxExpandLeft).toBe(28);
  expect(atTop.maxExpandRight).toBe(28);

  const halfway = computeWorkbenchScrollExpand({ ...base, wrapperTop: 128, scrollY: 116 });
  expect(halfway.widthProgress).toBeCloseTo(0.5, 5);
  expect(halfway.heightProgress).toBeCloseTo(0.5, 5);

  const atWorkspace = computeWorkbenchScrollExpand({ ...base, wrapperTop: 12, scrollY: 232 });
  expect(atWorkspace.widthProgress).toBe(1);
  expect(atWorkspace.heightProgress).toBe(1);

  // Small scroll inside workspace keeps full width without edge wobble.
  const slightlyPastTop = computeWorkbenchScrollExpand({ ...base, wrapperTop: -24, scrollY: 268 });
  expect(slightlyPastTop.widthProgress).toBe(1);
  expect(slightlyPastTop.heightProgress).toBe(1);
});

test("computeWorkbenchScrollExpand realigns width past workspace without shrinking height", () => {
  const base = {
    wrapperLeft: 40,
    wrapperRight: 1400,
    viewportWidth: 1440,
    viewportHeight: 900,
  };

  const midExit = computeWorkbenchScrollExpand({ ...base, wrapperTop: -150, scrollY: 394 });
  expect(midExit.heightProgress).toBe(1);
  expect(midExit.widthProgress).toBeGreaterThan(0.4);
  expect(midExit.widthProgress).toBeLessThan(0.6);

  const pastWorkspace = computeWorkbenchScrollExpand({ ...base, wrapperTop: -300, scrollY: 544 });
  expect(pastWorkspace.heightProgress).toBe(1);
  expect(pastWorkspace.widthProgress).toBe(0);
});

test("computeWorkbenchScrollExpand activates only on small desktops and prevents subpixel overflow", () => {
  const mobile = computeWorkbenchScrollExpand({
    wrapperTop: 12,
    wrapperLeft: 16,
    wrapperRight: 374,
    scrollY: 180,
    viewportWidth: 390,
    viewportHeight: 844,
  });
  expect(mobile.active).toBe(false);
  expect(mobile.widthProgress).toBe(0);
  expect(mobile.heightProgress).toBe(0);

  const largeDesktop = computeWorkbenchScrollExpand({
    wrapperTop: 12,
    wrapperLeft: 280,
    wrapperRight: 1640,
    scrollY: 232,
    viewportWidth: 1920,
    viewportHeight: 1080,
  });
  expect(largeDesktop.active).toBe(false);
  expect(largeDesktop.widthProgress).toBe(0);
  expect(largeDesktop.heightProgress).toBe(0);

  const upperBoundSmallDesktop = computeWorkbenchScrollExpand({
    wrapperTop: 12,
    wrapperLeft: 88,
    wrapperRight: 1448,
    scrollY: 232,
    viewportWidth: 1536,
    viewportHeight: 864,
  });
  expect(upperBoundSmallDesktop.active).toBe(true);
  expect(upperBoundSmallDesktop.widthProgress).toBe(1);
  expect(upperBoundSmallDesktop.heightProgress).toBe(1);

  const shortDesktop = computeWorkbenchScrollExpand({
    wrapperTop: 12,
    wrapperLeft: 40,
    wrapperRight: 1326,
    scrollY: 180,
    viewportWidth: 1366,
    viewportHeight: 540,
  });
  expect(shortDesktop.active).toBe(false);

  const fractional = computeWorkbenchScrollExpand({
    wrapperTop: 12,
    wrapperLeft: 40.7,
    wrapperRight: 1325.3,
    scrollY: 232,
    viewportWidth: 1366,
    viewportHeight: 768,
  });
  expect(40.7 - fractional.maxExpandLeft).toBeGreaterThanOrEqual(12);
  expect(1325.3 + fractional.maxExpandRight).toBeLessThanOrEqual(1366 - 12);

  const overscroll = computeWorkbenchScrollExpand({
    wrapperTop: 264,
    wrapperLeft: 40,
    wrapperRight: 1326,
    scrollY: -20,
    viewportWidth: 1366,
    viewportHeight: 768,
  });
  expect(overscroll.widthProgress).toBe(0);
  expect(overscroll.heightProgress).toBe(0);
});

test("useWorkbenchScrollExpand updates and clears CSS custom properties without React rerenders", async () => {
  let scrollY = 0;
  let wrapperTop = 244;

  vi.stubGlobal("matchMedia", (query) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1440 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
  Object.defineProperty(window, "scrollY", { configurable: true, get: () => scrollY });

  let renderCount = 0;
  function Harness({ enabled = true, focused = false }) {
    renderCount += 1;
    const wrapperRef = useRef(null);
    const sectionRef = useRef(null);
    useWorkbenchScrollExpand(wrapperRef, sectionRef, enabled, focused);
    return React.createElement(
      "div",
      { ref: wrapperRef, "data-testid": "wrapper" },
      React.createElement("section", { ref: sectionRef, "data-testid": "section" }),
    );
  }

  const view = await mountTool(React.createElement(Harness));
  const wrapper = view.container.querySelector('[data-testid="wrapper"]');
  const section = view.container.querySelector('[data-testid="section"]');
  wrapper.getBoundingClientRect = () => ({
    top: wrapperTop,
    left: 40,
    right: 1400,
    bottom: wrapperTop + 828,
    width: 1360,
    height: 828,
    x: 40,
    y: wrapperTop,
    toJSON() {},
  });

  const rendersAfterMount = renderCount;
  expect(section.style.getPropertyValue("--wb-scroll-left")).toBe("");

  await act(async () => {
    scrollY = 232;
    wrapperTop = 12;
    window.dispatchEvent(new Event("scroll"));
  });

  expect(renderCount).toBe(rendersAfterMount);
  expect(section.style.getPropertyValue("--wb-scroll-left")).toBe("28.00px");
  expect(section.style.getPropertyValue("--wb-scroll-right")).toBe("28.00px");
  expect(section.style.getPropertyValue("--wb-scroll-inset-y")).toBe("24.00px");
  expect(section.style.getPropertyValue("--wb-scroll-radius")).toBe("8.00px");

  await act(async () => {
    scrollY = 0;
    wrapperTop = 244;
    window.dispatchEvent(new Event("scroll"));
  });

  expect(section.style.getPropertyValue("--wb-scroll-left")).toBe("");
  expect(section.style.getPropertyValue("--wb-scroll-inset-y")).toBe("");
});

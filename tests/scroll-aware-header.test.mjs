// @vitest-environment jsdom
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ScrollAwareHeader } from "../components/ui/components/ScrollAwareHeader.tsx";

let root;
let container;
let currentScrollY = 0;
let childRenderCount = 0;

function ChildCounter() {
  childRenderCount += 1;
  return React.createElement("span", { id: "child-renders" }, String(childRenderCount));
}

function Fixture({ idleHideDelayMs = 2500 }) {
  const [open, setOpen] = useState(false);
  return React.createElement(
    React.Fragment,
    null,
    React.createElement(
      ScrollAwareHeader,
      { "aria-label": "Top navigation", idleHideDelayMs },
      React.createElement("a", { href: "#main", id: "nav-link" }, "SmartTools"),
      React.createElement(ChildCounter),
      React.createElement(
        "button",
        {
          id: "menu-trigger",
          type: "button",
          "aria-expanded": open,
          onClick: () => setOpen((value) => !value),
        },
        "Menu",
      ),
    ),
    React.createElement("button", { id: "close-menu", type: "button", onClick: () => setOpen(false) }, "Close"),
  );
}

function scrollToY(y) {
  currentScrollY = y;
  window.dispatchEvent(new Event("scroll"));
  vi.advanceTimersByTime(16);
}

function pointerEvent(type, pointerType = "mouse") {
  const event = new Event(type, { bubbles: false });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  return event;
}

function mount(props = {}) {
  root = createRoot(container);
  act(() => {
    root.render(React.createElement(Fixture, props));
  });
  const header = container.querySelector("header");
  Object.defineProperty(header, "offsetHeight", { configurable: true, value: 80 });
  return header;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  currentScrollY = 0;
  childRenderCount = 0;

  Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: 4000 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    get: () => currentScrollY,
  });

  vi.stubGlobal("requestAnimationFrame", (cb) => window.setTimeout(() => cb(performance.now()), 16));
  vi.stubGlobal("cancelAnimationFrame", (id) => window.clearTimeout(id));

  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  if (root) {
    act(() => root.unmount());
    root = null;
  }
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("auto-hides after idle delay once upward scrolling stops while scrolled down", () => {
  const header = mount({ idleHideDelayMs: 2500 });

  scrollToY(500);
  expect(header.dataset.scrollHidden).toBe("true");

  // Scroll up to reveal
  scrollToY(450);
  expect(header.dataset.scrollHidden).toBe("false");

  // Still visible before timeout
  vi.advanceTimersByTime(2400);
  expect(header.dataset.scrollHidden).toBe("false");

  // Auto-hides once timeout elapses
  vi.advanceTimersByTime(100);
  expect(header.dataset.scrollHidden).toBe("true");

  // Zero extra child re-renders
  expect(childRenderCount).toBe(1);
});

test("continuous upward scrolling keeps resetting the idle timer until scrolling stops", () => {
  const header = mount({ idleHideDelayMs: 2500 });

  scrollToY(800);
  expect(header.dataset.scrollHidden).toBe("true");

  scrollToY(750);
  expect(header.dataset.scrollHidden).toBe("false");

  vi.advanceTimersByTime(1800);
  scrollToY(744); // small upward scroll (< 10px) still counts as top scrolling
  expect(header.dataset.scrollHidden).toBe("false");

  vi.advanceTimersByTime(1800);
  expect(header.dataset.scrollHidden).toBe("false");

  vi.advanceTimersByTime(700);
  expect(header.dataset.scrollHidden).toBe("true");
});

test("never auto-hides when at or within 24px of the top", () => {
  const header = mount({ idleHideDelayMs: 2500 });

  scrollToY(20);
  vi.advanceTimersByTime(10000);
  expect(header.dataset.scrollHidden).not.toBe("true");

  scrollToY(500);
  expect(header.dataset.scrollHidden).toBe("true");

  scrollToY(10);
  expect(header.dataset.scrollHidden).toBe("false");

  vi.advanceTimersByTime(10000);
  expect(header.dataset.scrollHidden).toBe("false");
});

test("auto-hides on mount when page is already scrolled down and idle", () => {
  currentScrollY = 600;
  const header = mount({ idleHideDelayMs: 2500 });

  expect(header.dataset.scrollHidden).toBeUndefined();
  vi.advanceTimersByTime(2500);
  expect(header.dataset.scrollHidden).toBe("true");
});

test("mouse hover pauses auto-hide and resumes when pointer leaves; touch pointerenter is ignored", () => {
  const header = mount({ idleHideDelayMs: 2500 });

  scrollToY(500);
  scrollToY(450);
  expect(header.dataset.scrollHidden).toBe("false");

  vi.advanceTimersByTime(2000);
  header.dispatchEvent(pointerEvent("pointerenter", "mouse"));

  vi.advanceTimersByTime(10000);
  expect(header.dataset.scrollHidden).toBe("false");

  header.dispatchEvent(pointerEvent("pointerleave", "mouse"));
  vi.advanceTimersByTime(2400);
  expect(header.dataset.scrollHidden).toBe("false");
  vi.advanceTimersByTime(100);
  expect(header.dataset.scrollHidden).toBe("true");

  // Reveal again and ensure touch pointerenter does not stick hover open
  scrollToY(400);
  expect(header.dataset.scrollHidden).toBe("false");
  header.dispatchEvent(pointerEvent("pointerenter", "touch"));
  vi.advanceTimersByTime(2500);
  expect(header.dataset.scrollHidden).toBe("true");
});

test("focus and open aria-expanded menu pause auto-hide and resume after leaving/closing", async () => {
  const header = mount({ idleHideDelayMs: 2500 });
  const link = container.querySelector("#nav-link");
  const trigger = container.querySelector("#menu-trigger");
  const closeBtn = container.querySelector("#close-menu");

  scrollToY(500);
  expect(header.dataset.scrollHidden).toBe("true");

  // Focus reveals and pauses timer
  act(() => {
    link.focus();
  });
  expect(header.dataset.scrollHidden).toBe("false");
  vi.advanceTimersByTime(5000);
  expect(header.dataset.scrollHidden).toBe("false");

  // Blur schedules idle auto-hide
  act(() => {
    link.blur();
  });
  await Promise.resolve();
  vi.advanceTimersByTime(2500);
  expect(header.dataset.scrollHidden).toBe("true");

  // Reveal and open menu (aria-expanded="true")
  scrollToY(450);
  expect(header.dataset.scrollHidden).toBe("false");
  act(() => {
    trigger.click();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  act(() => {
    trigger.blur();
  });
  await Promise.resolve();

  vi.advanceTimersByTime(6000);
  expect(header.dataset.scrollHidden).toBe("false");

  // Close menu externally -> MutationObserver resumes idle auto-hide
  act(() => {
    closeBtn.click();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await Promise.resolve();

  vi.advanceTimersByTime(2400);
  expect(header.dataset.scrollHidden).toBe("false");
  vi.advanceTimersByTime(100);
  expect(header.dataset.scrollHidden).toBe("true");
});

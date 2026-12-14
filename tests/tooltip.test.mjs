// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  OverflowTooltip,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../components/ui/components/tooltip.tsx";

let container;
let root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("TooltipContent omits the arrow by default and renders it when showArrow is true", async () => {
  await act(() =>
    root.render(
      React.createElement(
        TooltipProvider,
        { delayDuration: 0 },
        React.createElement(
          Tooltip,
          { open: true },
          React.createElement(TooltipTrigger, { asChild: true }, React.createElement("button", null, "Copy")),
          React.createElement(TooltipContent, null, "Copy value"),
        ),
      ),
    ),
  );

  const defaultContent = document.querySelector('[data-slot="tooltip-content"]');
  expect(defaultContent).not.toBeNull();
  expect(defaultContent.querySelector("svg")).toBeNull();

  await act(() =>
    root.render(
      React.createElement(
        TooltipProvider,
        { delayDuration: 0 },
        React.createElement(
          Tooltip,
          { open: true },
          React.createElement(TooltipTrigger, { asChild: true }, React.createElement("button", null, "Copy")),
          React.createElement(TooltipContent, { showArrow: true }, "Copy value"),
        ),
      ),
    ),
  );

  const arrowContent = document.querySelector('[data-slot="tooltip-content"]');
  expect(arrowContent).not.toBeNull();
  expect(arrowContent.querySelector("svg")).not.toBeNull();
});

test("OverflowTooltip only opens when text overflows its container", async () => {
  vi.useFakeTimers();
  const description = "Generate crisp vector barcodes in CODE 128, EAN-13, and UPC-A formats locally in your browser.";

  await act(() => root.render(React.createElement(OverflowTooltip, { className: "line-clamp-2" }, description)));

  const trigger = container.querySelector("span");
  expect(trigger).not.toBeNull();

  let scrollHeight = 40;
  let clientHeight = 40;
  Object.defineProperty(trigger, "scrollHeight", { configurable: true, get: () => scrollHeight });
  Object.defineProperty(trigger, "clientHeight", { configurable: true, get: () => clientHeight });
  Object.defineProperty(trigger, "scrollWidth", { configurable: true, get: () => 200 });
  Object.defineProperty(trigger, "clientWidth", { configurable: true, get: () => 200 });

  await act(() => {
    trigger.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    vi.advanceTimersByTime(350);
  });
  expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();

  await act(() => {
    trigger.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });

  scrollHeight = 80;
  await act(() => {
    trigger.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    vi.advanceTimersByTime(350);
  });
  const content = document.querySelector('[data-slot="tooltip-content"]');
  expect(content).not.toBeNull();
  expect(content.textContent).toContain(description);
  expect(content.querySelector("svg")).toBeNull();
  vi.useRealTimers();
});

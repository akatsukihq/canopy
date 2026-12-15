// @vitest-environment jsdom
import React, { act } from "react";
import { expect, test, vi } from "vitest";
import { WorkbenchShell } from "../components/ui/components/design-system-components.tsx";
import { mountTool, setupReactTools } from "./helpers/react-tools.mjs";

setupReactTools();

test("WorkbenchShell auto-docks logo and global search trigger when header scrolls past or in focus mode", async () => {
  let ioCallback;
  const observed = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb) {
        ioCallback = cb;
      }
      observe(target) {
        observed.push(target);
      }
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => ({ results: [] }) })),
  );
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("matchMedia", (query) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
  }));

  const view = await mountTool(
    React.createElement(
      React.Fragment,
      null,
      React.createElement("header", { "data-product-name": "Developer" }, "Top Header"),
      React.createElement(
        WorkbenchShell,
        {
          autoDock: true,
          workspaceTitle: "JSON Viewer",
          toolbar: React.createElement("span", null, "ToolIcon"),
        },
        React.createElement("div", null, "Workspace body"),
      ),
    ),
    { appProviders: true },
  );

  const header = view.container.querySelector("header[data-product-name]");
  const dock = view.container.querySelector('[data-slot="workbench-auto-dock"]');
  const homeLink = view.container.querySelector('[data-slot="workbench-dock-home"]');
  const searchBtn = view.container.querySelector('[data-slot="workbench-dock-search"]');
  const focusBtn = view.container.querySelector("[data-workbench-focus-trigger]");

  expect(observed).toContain(header);
  expect(dock).not.toBeNull();
  expect(dock.getAttribute("data-docked")).toBe("false");
  expect(dock.getAttribute("aria-hidden")).toBe("true");
  expect(dock.hasAttribute("inert")).toBe(true);
  expect(homeLink.getAttribute("href")).toBe("/");
  expect(homeLink.getAttribute("aria-label")).toBe("SmartTools home");
  expect(homeLink.getAttribute("title")).toBeNull();
  expect(searchBtn.getAttribute("title")).toBeNull();

  // Header scrolls completely past the top edge -> dock reveals smoothly.
  await act(async () => {
    ioCallback([{ target: header, isIntersecting: false, boundingClientRect: { bottom: -12 } }]);
  });
  expect(dock.getAttribute("data-docked")).toBe("true");
  expect(dock.getAttribute("aria-hidden")).toBeNull();
  expect(dock.hasAttribute("inert")).toBe(false);

  // Clicking the docked search button dispatches canopy:open-global-search and opens the search modal.
  await act(async () => {
    searchBtn.click();
  });
  expect(document.querySelector('[role="dialog"][aria-label="Search tools"]')).not.toBeNull();

  // Close search modal via Escape.
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });

  // Header scrolls back into view -> dock hides.
  await act(async () => {
    ioCallback([{ target: header, isIntersecting: true, boundingClientRect: { bottom: 72 } }]);
  });
  expect(dock.getAttribute("data-docked")).toBe("false");
  expect(dock.hasAttribute("inert")).toBe(true);

  // Focus mode also docks the controls while header is hidden.
  await act(async () => {
    focusBtn.click();
  });
  expect(dock.getAttribute("data-docked")).toBe("true");
  expect(dock.hasAttribute("inert")).toBe(false);
});

test("WorkbenchShell omits auto-dock when autoDock is false", async () => {
  const view = await mountTool(
    React.createElement(
      WorkbenchShell,
      { toolbar: React.createElement("span", null, "ToolIcon") },
      React.createElement("div", null, "Specimen"),
    ),
  );
  expect(view.container.querySelector('[data-slot="workbench-auto-dock"]')).toBeNull();
});

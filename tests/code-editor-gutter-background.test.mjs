// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import CodeEditorImpl from "../components/content/CodeEditorImpl.tsx";

let host;
let root;
const rangeMeasurementDescriptors = Object.fromEntries(
  ["getClientRects", "getBoundingClientRect"].map((name) => [
    name,
    Object.getOwnPropertyDescriptor(Range.prototype, name),
  ]),
);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  for (const [name, descriptor] of Object.entries(rangeMeasurementDescriptors)) {
    if (descriptor) Object.defineProperty(Range.prototype, name, descriptor);
    else delete Range.prototype[name];
  }
  vi.unstubAllGlobals();
});

async function renderIn(container, value = '{\n  "type": "object"\n}', props = {}) {
  const localRoot = createRoot(container);
  await act(() => localRoot.render(React.createElement(CodeEditorImpl, { value, language: "json", ...props })));
  return {
    view: EditorView.findFromDOM(container.querySelector(".cm-editor")),
    unmount: () => act(() => localRoot.unmount()),
  };
}

function scrollHorizontally(view, scrollLeft) {
  Object.defineProperty(view.scrollDOM, "scrollLeft", { configurable: true, writable: true, value: scrollLeft });
  view.scrollDOM.dispatchEvent(new Event("scroll"));
}

test("gutter matches host background at rest and stays opaque with matching background when scrolled horizontally", async () => {
  host.style.backgroundColor = "rgb(246, 247, 249)";
  const mount = document.createElement("div");
  host.append(mount);
  const { view, unmount } = await renderIn(mount, "a".repeat(200), { wrap: "off" });

  // At rest (scrollLeft === 0), no override is set so the gutter inherits transparency over the host surface.
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg")).toBe("");
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg-image")).toBe("");

  // When scrolled horizontally, the sticky gutter resolves the exact opaque host background.
  scrollHorizontally(view, 48);
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg")).toBe("rgb(246, 247, 249)");
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg-image")).toBe("none");

  // Returning to scrollLeft === 0 clears the override back to transparent.
  scrollHorizontally(view, 0);
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg")).toBe("");
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg-image")).toBe("");

  await unmount();
});

test("gutter composites translucent ancestor surfaces over their opaque base when scrolled horizontally", async () => {
  host.style.backgroundColor = "rgb(255, 255, 255)";
  const overlay = document.createElement("div");
  overlay.style.backgroundColor = "rgba(246, 247, 249, 0.4)";
  const mount = document.createElement("div");
  overlay.append(mount);
  host.append(overlay);

  const { view, unmount } = await renderIn(mount, "a".repeat(200), { wrap: "off" });

  scrollHorizontally(view, 24);
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg")).toBe("rgb(255, 255, 255)");
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg-image")).toBe(
    "linear-gradient(rgba(246, 247, 249, 0.4), rgba(246, 247, 249, 0.4))",
  );

  // Also supports negative scrollLeft in RTL layouts.
  scrollHorizontally(view, 0);
  scrollHorizontally(view, -24);
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg")).toBe("rgb(255, 255, 255)");

  await unmount();
});

test("gutter refreshes its background on focus change while horizontally scrolled", async () => {
  host.style.backgroundColor = "rgb(246, 247, 249)";
  const mount = document.createElement("div");
  host.append(mount);
  const { view, unmount } = await renderIn(mount, "a".repeat(200), { wrap: "off" });

  scrollHorizontally(view, 32);
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg")).toBe("rgb(246, 247, 249)");

  host.style.backgroundColor = "rgb(255, 255, 255)";
  await act(() => {
    view.contentDOM.focus();
    view.contentDOM.dispatchEvent(new FocusEvent("focus"));
  });
  expect(view.dom.style.getPropertyValue("--cm-gutter-bg")).toBe("rgb(255, 255, 255)");

  await unmount();
});

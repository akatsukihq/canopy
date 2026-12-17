// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  COLLAPSIBLE_CODE_LINE_THRESHOLD,
  RichContent,
  countCodeLines,
  extractCodeLanguage,
  isCollapsibleCodeBlock,
} from "../components/content/RichContent.tsx";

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

const makeLines = (count) => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");

test("countCodeLines handles trailing newlines, CRLF, and empty strings", () => {
  expect(countCodeLines("")).toBe(0);
  expect(countCodeLines("const x = 1;")).toBe(1);
  expect(countCodeLines("const x = 1;\n")).toBe(1);
  expect(countCodeLines("a\nb")).toBe(2);
  expect(countCodeLines("a\nb\n")).toBe(2);
  expect(countCodeLines("a\r\nb\r\nc\r\n")).toBe(3);
  expect(countCodeLines("a\nb\n\n")).toBe(3);
});

test("extractCodeLanguage reads language class names", () => {
  expect(extractCodeLanguage("language-json")).toBe("json");
  expect(extractCodeLanguage("hljs language-typescript")).toBe("typescript");
  expect(extractCodeLanguage("")).toBeNull();
  expect(extractCodeLanguage(undefined)).toBeNull();
});

test("isCollapsibleCodeBlock applies the >18 line threshold", () => {
  expect(COLLAPSIBLE_CODE_LINE_THRESHOLD).toBe(18);
  expect(isCollapsibleCodeBlock(0)).toBe(false);
  expect(isCollapsibleCodeBlock(1)).toBe(false);
  expect(isCollapsibleCodeBlock(18)).toBe(false);
  expect(isCollapsibleCodeBlock(19)).toBe(true);
  expect(isCollapsibleCodeBlock(114)).toBe(true);
});

test("RichContent preserves default non-collapsible behavior unless collapsibleCodeBlocks is enabled", async () => {
  const source = `${makeLines(24)}\n`;
  const html = `<pre><code class="language-json">${source}</code></pre>`;

  await act(() => root.render(React.createElement(RichContent, { html })));

  expect(container.querySelector("[data-collapsed]")).toBeNull();
  expect(container.textContent).not.toContain("Show all 24 lines");
  expect(container.querySelector('button[aria-label="Copy code"]')).not.toBeNull();
});

test("RichContent collapsibleCodeBlocks keeps short blocks (<=18 lines) as plain code blocks without extra chrome", async () => {
  const source = `${makeLines(18)}\n`;
  const html = `<pre><code class="language-ts">${source}</code></pre>`;

  await act(() => root.render(React.createElement(RichContent, { html, collapsibleCodeBlocks: true })));

  expect(container.querySelector("[data-collapsible]")).toBeNull();
  expect(container.querySelector("[data-collapsed]")).toBeNull();
  expect(container.querySelector("button[aria-expanded]")).toBeNull();
  expect(container.querySelector('button[aria-label="Copy code"]')).not.toBeNull();
  expect(container.querySelector("pre > code")?.textContent).toBe(source);
});

test("RichContent collapsibleCodeBlocks collapses >18 line blocks with a bottom-right expand toggle, copies full source, and cleans up", async () => {
  const source = `${makeLines(24)}\n`;
  const html = `<pre><code class="language-json">${source}</code></pre>`;
  const copied = [];
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        async writeText(text) {
          copied.push(text);
        },
      },
    },
  });

  try {
    await act(() => root.render(React.createElement(RichContent, { html, collapsibleCodeBlocks: true })));

    const pre = container.querySelector("pre");
    const viewport = container.querySelector("[data-collapsed]");
    const copyButton = container.querySelector('button[aria-label="Copy code"]');
    const toggles = Array.from(container.querySelectorAll("button[aria-expanded]"));
    const toggle = toggles[0];

    expect(toggles).toHaveLength(1);
    expect(pre?.id).toBeTruthy();
    expect(pre?.querySelector("code")?.textContent).toBe(source);
    expect(viewport?.getAttribute("data-collapsed")).toBe("true");
    expect(toggle?.textContent).toBe("Show all 24 lines");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle?.getAttribute("aria-controls")).toBe(pre?.id);

    // Copying while collapsed still copies the complete original code block.
    await act(async () => {
      copyButton?.click();
      await Promise.resolve();
    });
    expect(copied).toEqual([source]);

    // Expanding updates state, aria-expanded, label, and viewport data attribute.
    await act(() => {
      toggle?.click();
    });
    expect(viewport?.getAttribute("data-collapsed")).toBe("false");
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(toggle?.textContent).toBe("Show less");

    // Collapsing back restores collapsed state.
    await act(() => {
      toggle?.click();
    });
    expect(viewport?.getAttribute("data-collapsed")).toBe("true");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle?.textContent).toBe("Show all 24 lines");

    // Switching off collapsibleCodeBlocks cleans up generated pre id and wrappers cleanly.
    await act(() => root.render(React.createElement(RichContent, { html, collapsibleCodeBlocks: false })));
    const restoredPre = container.querySelector("pre");
    expect(restoredPre?.hasAttribute("id")).toBe(false);
    expect(container.querySelector("[data-collapsed]")).toBeNull();
    expect(restoredPre?.querySelector("code")?.textContent).toBe(source);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
  }
});

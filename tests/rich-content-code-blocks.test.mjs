// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  COLLAPSIBLE_CODE_LINE_THRESHOLD,
  RichContent,
  countCodeLines,
  extractCodeLanguage,
  formatCodeLanguageLabel,
  formatCodeLineCount,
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

test("countCodeLines and formatCodeLineCount handle trailing newlines, CRLF, and empty strings", () => {
  expect(countCodeLines("")).toBe(0);
  expect(countCodeLines("const x = 1;")).toBe(1);
  expect(countCodeLines("const x = 1;\n")).toBe(1);
  expect(countCodeLines("a\nb")).toBe(2);
  expect(countCodeLines("a\nb\n")).toBe(2);
  expect(countCodeLines("a\r\nb\r\nc\r\n")).toBe(3);
  expect(countCodeLines("a\nb\n\n")).toBe(3);

  expect(formatCodeLineCount(0)).toBeNull();
  expect(formatCodeLineCount(1)).toBe("1 line");
  expect(formatCodeLineCount(114)).toBe("114 lines");
});

test("extractCodeLanguage and formatCodeLanguageLabel format common and fallback languages", () => {
  expect(extractCodeLanguage("language-json")).toBe("json");
  expect(extractCodeLanguage("hljs language-typescript")).toBe("typescript");
  expect(extractCodeLanguage("")).toBeNull();
  expect(extractCodeLanguage(undefined)).toBeNull();

  expect(formatCodeLanguageLabel("json")).toBe("JSON");
  expect(formatCodeLanguageLabel("ts")).toBe("TypeScript");
  expect(formatCodeLanguageLabel("typescript")).toBe("TypeScript");
  expect(formatCodeLanguageLabel("bash")).toBe("Bash");
  expect(formatCodeLanguageLabel("sh")).toBe("Shell");
  expect(formatCodeLanguageLabel("cpp")).toBe("C++");
  expect(formatCodeLanguageLabel("csharp")).toBe("C#");
  expect(formatCodeLanguageLabel("elixir")).toBe("Elixir");
  expect(formatCodeLanguageLabel("my-dsl")).toBe("My Dsl");
  expect(formatCodeLanguageLabel(null)).toBe("Code");
  expect(formatCodeLanguageLabel("")).toBe("Code");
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

test("RichContent collapsibleCodeBlocks shows header without collapse controls for short blocks (<=18 lines)", async () => {
  const source = `${makeLines(18)}\n`;
  const html = `<pre><code class="language-ts">${source}</code></pre>`;

  await act(() => root.render(React.createElement(RichContent, { html, collapsibleCodeBlocks: true })));

  expect(container.textContent).toContain("TypeScript");
  expect(container.textContent).toContain("18 lines");
  expect(container.querySelector("[data-collapsed]")).toBeNull();
  expect(container.querySelector("button[aria-expanded]")).toBeNull();
  expect(container.querySelector("pre > code")?.textContent).toBe(source);
});

test("RichContent collapsibleCodeBlocks collapses >18 line blocks, toggles cleanly, copies full source, and cleans up", async () => {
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
    const footerToggle = toggles.find((button) => button.textContent?.includes("Show all 24 lines"));

    expect(container.textContent).toContain("JSON");
    expect(container.textContent).toContain("24 lines");
    expect(pre?.id).toBeTruthy();
    expect(pre?.querySelector("code")?.textContent).toBe(source);
    expect(viewport?.getAttribute("data-collapsed")).toBe("true");
    expect(footerToggle).toBeTruthy();
    expect(footerToggle?.getAttribute("aria-expanded")).toBe("false");
    expect(footerToggle?.getAttribute("aria-controls")).toBe(pre?.id);

    // Copying while collapsed still copies the complete original code block.
    await act(async () => {
      copyButton?.click();
      await Promise.resolve();
    });
    expect(copied).toEqual([source]);

    // Expanding updates state, aria-expanded, labels, and viewport data attribute.
    await act(() => {
      footerToggle?.click();
    });
    expect(viewport?.getAttribute("data-collapsed")).toBe("false");
    expect(footerToggle?.getAttribute("aria-expanded")).toBe("true");
    expect(footerToggle?.textContent).toContain("Collapse");

    // Collapsing back restores collapsed state.
    await act(() => {
      footerToggle?.click();
    });
    expect(viewport?.getAttribute("data-collapsed")).toBe("true");
    expect(footerToggle?.getAttribute("aria-expanded")).toBe("false");
    expect(footerToggle?.textContent).toContain("Show all 24 lines");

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

test("RichContent collapsibleCodeBlocks falls back to 'Code' when no language class is present", async () => {
  const html = "<pre><code>echo hello\n</code></pre>";

  await act(() => root.render(React.createElement(RichContent, { html, collapsibleCodeBlocks: true })));

  expect(container.textContent).toContain("Code");
  expect(container.textContent).toContain("1 line");
});

// @vitest-environment jsdom
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("next/dynamic", () => ({
  default: () =>
    function MockDynamic(props) {
      if ("markdown" in props) return React.createElement("div", { "data-testid": "markdown-preview" }, props.markdown);
      return React.createElement("textarea", {
        "aria-label": props["aria-label"],
        id: props.id,
        value: props.value,
        onChange: (e) => props.onChange?.(e.target.value),
      });
    },
}));

import { ChipMultiSelect } from "../components/ui/components/ChipMultiSelect.tsx";
import { CustomToolsSection } from "../app/admin/(protected)/agents/components/AgentCustomToolsSection.tsx";
import { MarkdownCodeEditor } from "../app/admin/(protected)/agents/components/MarkdownCodeEditor.tsx";
import { emptyAgentForm } from "../app/admin/(protected)/agents/components/agentForm.ts";

let container;
let root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = () => false;
  if (!Element.prototype.setPointerCapture) Element.prototype.setPointerCapture = () => {};
  if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = () => {};
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function sampleTool(overrides = {}) {
  return {
    id: "tool-1",
    key: "serpapi",
    name: "SerpAPI",
    description: "Search web results via SerpAPI.",
    kind: "http",
    connectionId: null,
    enabled: true,
    requiresApproval: false,
    inputs: [{ id: "api_key", label: "API Key", type: "secret", required: true }],
    savedSecretValues: ["api_key"],
    argsSchema: { type: "object", properties: {}, required: [] },
    http: {
      method: "GET",
      url: "https://serpapi.com/search",
      headers: {},
      query: {},
      body: null,
      timeoutMs: 10000,
      responsePath: null,
    },
    code: null,
    output: { parser: "auto", mode: "freeform", schema: null, transform: null },
    updatedAt: "2026-01-01T00:00:00.000Z",
    updatedBy: "admin",
    ...overrides,
  };
}

function openMenu(trigger) {
  trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: false }));
  trigger.click();
}

test("ChipMultiSelect toggles multiple items in one menu open and stays visible when all items are selected", async () => {
  const options = [
    { value: "a", label: "Tool A", description: "First tool" },
    { value: "b", label: "Tool B", description: "Second tool" },
  ];
  let current = [];
  function Harness() {
    const [value, setValue] = useState([]);
    current = value;
    return React.createElement(ChipMultiSelect, {
      allSelectedText: "All tools attached",
      "aria-label": "Custom tools",
      onChange: setValue,
      options,
      placeholder: "Add tools…",
      value,
    });
  }

  await act(() => root.render(React.createElement(Harness)));

  const trigger = container.querySelector('button[aria-label="Custom tools"]');
  expect(trigger).not.toBeNull();
  expect(trigger.textContent).toContain("Add tools…");

  await act(() => openMenu(trigger));
  const items = () => [...document.querySelectorAll('[role="menuitemcheckbox"]')];
  expect(items()).toHaveLength(2);

  // Selecting Tool A keeps the menu open so Tool B can also be selected immediately.
  await act(() => items()[0].click());
  expect(current).toEqual(["a"]);
  expect(items()).toHaveLength(2);

  await act(() => items()[1].click());
  expect(current).toEqual(["a", "b"]);
  expect(trigger.textContent).toContain("All tools attached");

  // Removing Tool A via its chip restores the placeholder and keeps Tool B attached.
  const removeA = container.querySelector('button[aria-label="Remove Tool A"]');
  await act(() => removeA.click());
  expect(current).toEqual(["b"]);
  expect(trigger.textContent).toContain("Add tools…");
});

function sampleConnection(overrides = {}) {
  return {
    id: "conn-pets",
    key: "demo_pets",
    name: "Demo Pets",
    description: "Swagger Petstore API",
    baseUrl: "https://petstore3.swagger.io/api/v3",
    enabled: true,
    inputs: [{ id: "key", label: "API Key", type: "secret", required: true }],
    savedSecretValues: [],
    defaultHeaders: {},
    defaultQuery: {},
    updatedAt: "2026-01-01T00:00:00.000Z",
    updatedBy: "admin",
    ...overrides,
  };
}

function setInputValue(input, next) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, next);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

test("CustomToolsSection attaches multiple tools and connections as compact rows and configures them in a modal", async () => {
  const connection = sampleConnection();
  const petEndpoints = [
    ["ep-1", "DELETE", "Delete a pet", true],
    ["ep-2", "GET", "Find pet by ID", false],
    ["ep-3", "GET", "Find pets by status", false],
    ["ep-4", "POST", "Add a new pet", false],
    ["ep-5", "PUT", "Update an existing pet", false],
    ["ep-6", "GET", "Get store inventory", false],
  ].map(([id, method, name, requiresApproval]) =>
    sampleTool({
      id,
      key: id,
      name,
      connectionId: connection.id,
      requiresApproval,
      inputs: [],
      savedSecretValues: [],
      http: {
        method,
        url: `https://petstore3.swagger.io/api/v3/${id}`,
        headers: {},
        query: {},
        body: null,
        timeoutMs: 10000,
        responsePath: null,
      },
    }),
  );
  const tools = [
    ...petEndpoints,
    sampleTool({ id: "t-serp", name: "SerpAPI" }),
    sampleTool({
      id: "t-fetch",
      key: "fetch_url",
      name: "Fetch URL",
      description: "Fetch a web page.",
      kind: "code",
      inputs: [],
      savedSecretValues: [],
    }),
  ];

  function Harness() {
    const [form, setForm] = useState(() => emptyAgentForm());
    return React.createElement(CustomToolsSection, {
      connections: [connection],
      disabled: false,
      errors: {},
      form,
      saved: [],
      savedConnections: [],
      set: (patch) => setForm((prev) => ({ ...prev, ...patch })),
      tools,
    });
  }

  await act(() => root.render(React.createElement(Harness)));

  const trigger = container.querySelector('button[aria-label="Custom tools and connections"]');
  await act(() => openMenu(trigger));
  const items = [...document.querySelectorAll('[role="menuitemcheckbox"]')];
  expect(items).toHaveLength(3);
  await act(() => items[0].click());
  await act(() => items[1].click());
  await act(() => items[2].click());

  expect(trigger.textContent).toContain("All tools attached");
  expect(trigger.textContent).toContain("3/3");

  // Compact rows show status badges without rendering inline input fields.
  expect(container.textContent).toContain("Demo Pets");
  expect(container.textContent).toContain("Setup required");
  expect(container.textContent).toContain("6/6 endpoints");
  expect(container.textContent).toContain("SerpAPI");
  expect(container.textContent).toContain("Fetch URL");
  expect(container.querySelector('input[placeholder="Using shared value"]')).toBeNull();
  expect(container.querySelector('button[aria-label="Configure Fetch URL"]')).toBeNull();
  expect(container.querySelector('a[aria-label="Open Fetch URL definition"]')).not.toBeNull();

  // Open the Configure modal for Demo Pets, enter required API key, filter endpoints, and toggle one off.
  const configurePets = container.querySelector('button[aria-label="Configure Demo Pets"]');
  await act(() => configurePets.click());
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  expect(dialog.textContent).toContain("Demo Pets");
  expect(dialog.textContent).toContain("6 of 6 enabled");
  expect(dialog.textContent).toContain("/ep-6");

  const keyInput = dialog.querySelector("#agent-connection-conn-pets-key");
  expect(keyInput).not.toBeNull();
  await act(() => setInputValue(keyInput, "pet-secret-123"));
  expect(container.textContent).not.toContain("Setup required");

  const filterInput = dialog.querySelector('input[aria-label="Filter endpoints"]');
  expect(filterInput).not.toBeNull();
  await act(() => setInputValue(filterInput, "inventory"));
  expect(dialog.textContent).toContain("Get store inventory");
  expect(dialog.textContent).toContain("1 shown");
  expect(dialog.textContent).not.toContain("Delete a pet");

  const inventoryCheckbox = [...dialog.querySelectorAll('button[role="checkbox"]')].at(-1);
  await act(() => inventoryCheckbox.click());
  expect(dialog.textContent).toContain("5 of 6 enabled");
  expect(container.textContent).toContain("5/6 endpoints");

  const doneButton = [...dialog.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Done");
  await act(() => doneButton.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  // Open SerpAPI modal, verify shared-secret input, and remove it from inside the modal.
  const configureSerp = container.querySelector('button[aria-label="Configure SerpAPI"]');
  await act(() => configureSerp.click());
  const serpDialog = document.querySelector('[role="dialog"]');
  expect(serpDialog?.querySelector('input[placeholder="Using shared value"]')).not.toBeNull();
  const removeFromModal = [...serpDialog.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === "Remove from agent",
  );
  await act(() => removeFromModal.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(container.textContent).not.toContain("SerpAPI");
  expect(container.textContent).toContain("Demo Pets");
  expect(container.textContent).toContain("Fetch URL");

  // Remove Fetch URL directly from its compact row.
  const removeFetch = container.querySelector('button[aria-label="Remove Fetch URL"]');
  await act(() => removeFetch.click());
  expect(container.textContent).not.toContain("Fetch URL");
  expect(container.textContent).toContain("Demo Pets");
  expect(trigger.textContent).toContain("1/3");
});

test("MarkdownCodeEditor switches between Text editor and Markdown preview and supports full-size expand", async () => {
  function Harness() {
    const [value, setValue] = useState("# Heading\n\nSome instructions.");
    return React.createElement(MarkdownCodeEditor, {
      description: "Written in Markdown.",
      id: "agent-persona",
      label: "Persona",
      onChange: setValue,
      value,
    });
  }

  await act(() => root.render(React.createElement(Harness)));

  // Starts in Text editor mode.
  expect(container.querySelector('textarea[aria-label="Persona"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="markdown-preview"]')).toBeNull();

  // Switch to Markdown preview via the View mode dropdown.
  const modeTrigger = container.querySelector('button[aria-label="View mode"]');
  expect(modeTrigger).not.toBeNull();
  expect(modeTrigger.textContent).toContain("Text editor");

  await act(() => openMenu(modeTrigger));
  const options = [...document.querySelectorAll('[role="option"]')];
  const previewOption = options.find((el) => el.textContent?.includes("Markdown preview"));
  expect(previewOption).toBeDefined();
  await act(() => previewOption.click());

  expect(container.querySelector('[data-testid="markdown-preview"]')?.textContent).toContain("# Heading");
  expect(container.querySelector('textarea[aria-label="Persona"]')).toBeNull();

  // Expand button opens the full-size editor dialog while keeping the preview active.
  const expandButton = container.querySelector('button[aria-label="Open full-size persona editor"]');
  expect(expandButton).not.toBeNull();
  await act(() => expandButton.click());
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  expect(dialog.textContent).toContain("Persona");
  expect(dialog.querySelector('[data-testid="markdown-preview"]')?.textContent).toContain("# Heading");

  // Switching between Markdown preview and Text editor inside the open dialog must keep the dialog open.
  const dialogModeTrigger = dialog.querySelector('button[aria-label="View mode"]');
  expect(dialogModeTrigger).not.toBeNull();
  await act(() => openMenu(dialogModeTrigger));
  const editorOption = [...document.querySelectorAll('[role="option"]')].find((el) =>
    el.textContent?.includes("Text editor"),
  );
  expect(editorOption).toBeDefined();
  await act(() => editorOption.click());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelector('[role="dialog"] textarea[aria-label="Persona"]')).not.toBeNull();

  // Switch back to Markdown preview inside the same open dialog and verify it stays open.
  const dialogModeTriggerAgain = document.querySelector('[role="dialog"] button[aria-label="View mode"]');
  await act(() => openMenu(dialogModeTriggerAgain));
  const previewOptionAgain = [...document.querySelectorAll('[role="option"]')].find((el) =>
    el.textContent?.includes("Markdown preview"),
  );
  expect(previewOptionAgain).toBeDefined();
  await act(() => previewOptionAgain.click());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelector('[role="dialog"] [data-testid="markdown-preview"]')?.textContent).toContain(
    "# Heading",
  );
});

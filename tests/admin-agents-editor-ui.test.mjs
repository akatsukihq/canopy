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
import { agentToForm, emptyAgentForm, parseAgentForm } from "../app/admin/(protected)/agents/components/agentForm.ts";
import {
  parseInputsInput,
  parsePairsInput,
  parseToolForm,
  parseToolJsonToForm,
  toolFormToJson,
  toolToForm,
} from "../app/admin/(protected)/agents/components/toolForm.ts";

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

test("agentToForm strips server metadata so parseAgentForm validates existing agents cleanly", () => {
  const savedAgent = {
    id: "agent-admin-copilot",
    key: "admin-copilot",
    name: "Admin assistant",
    description: "Helps admins manage the platform.",
    command: null,
    aliases: [],
    persona: "You are a helpful admin assistant.",
    model: null,
    effort: "medium",
    sections: ["admin-platform"],
    defaultFor: ["admin-platform"],
    outputSchema: null,
    proposesDocument: false,
    requiresDocument: false,
    webSearch: false,
    builtinTools: [],
    skillIds: [],
    mcpTools: [],
    subagents: { mode: "none", agentIds: [] },
    customTools: [],
    connections: [],
    enabled: true,
    version: 3,
    updatedAt: "2026-12-03T10:00:00.000Z",
    updatedBy: "user-1",
  };

  const form = agentToForm(savedAgent);
  const parsed = parseAgentForm(form);
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    expect(parsed.input.key).toBe("admin-copilot");
    expect("id" in parsed.input).toBe(false);
    expect("version" in parsed.input).toBe(false);
    expect("updatedAt" in parsed.input).toBe(false);
    expect("updatedBy" in parsed.input).toBe(false);
  }
});

test("parsePairsInput parses valid arrays and rejects malformed or partially invalid arrays with null", () => {
  const okRejected = [];
  expect(
    parsePairsInput(
      [
        { name: "Accept", value: "application/json" },
        { name: "X-Region", value: "us-east" },
      ],
      "headers",
      okRejected,
    ),
  ).toEqual([
    { name: "Accept", value: "application/json" },
    { name: "X-Region", value: "us-east" },
  ]);
  expect(okRejected).toEqual([]);

  const emptyRejected = [];
  expect(parsePairsInput([], "query", emptyRejected)).toEqual([]);
  expect(emptyRejected).toEqual([]);

  // Malformed item missing `name` returns null (never [])
  const missingNameRejected = [];
  expect(parsePairsInput([{ key: "Accept", value: "json" }], "headers", missingNameRejected)).toBeNull();
  expect(missingNameRejected).toHaveLength(1);
  expect(missingNameRejected[0]).toContain("headers[0]");

  // Mixed 1 valid + 1 invalid item rejects the whole field with null
  const mixedRejected = [];
  expect(
    parsePairsInput(
      [
        { name: "Accept", value: "application/json" },
        { name: "X-Count", value: 42 },
      ],
      "headers",
      mixedRejected,
    ),
  ).toBeNull();
  expect(mixedRejected).toHaveLength(1);
  expect(mixedRejected[0]).toContain("headers[1]");

  // Non-array returns null
  const nonArrayRejected = [];
  expect(parsePairsInput({ Accept: "application/json" }, "headers", nonArrayRejected)).toBeNull();
  expect(nonArrayRejected).toHaveLength(1);
});

test("parseInputsInput parses valid input rows and rejects malformed or partially invalid arrays with null", () => {
  const existing = [
    {
      rowKey: "row-0",
      id: "apiKey",
      label: "API Key",
      type: "secret",
      required: true,
      defaultValue: "",
      description: "",
    },
  ];

  const okRejected = [];
  const parsed = parseInputsInput(
    [
      { id: "apiKey", label: "API Key", type: "secret", defaultValue: "should-be-cleared" },
      { id: "region", label: "Region", type: "text", required: false, defaultValue: "us", description: "Region code" },
    ],
    existing,
    okRejected,
  );
  expect(okRejected).toEqual([]);
  expect(parsed).toHaveLength(2);
  expect(parsed[0]).toMatchObject({
    rowKey: "row-0",
    id: "apiKey",
    label: "API Key",
    type: "secret",
    required: true,
    defaultValue: "",
  });
  expect(parsed[1]).toMatchObject({
    id: "region",
    label: "Region",
    type: "text",
    required: false,
    defaultValue: "us",
    description: "Region code",
  });

  // Malformed item missing `label` returns null (never [])
  const missingLabelRejected = [];
  expect(parseInputsInput([{ id: "k", type: "secret" }], existing, missingLabelRejected)).toBeNull();
  expect(missingLabelRejected).toHaveLength(1);
  expect(missingLabelRejected[0]).toContain("inputs[0]");

  // Mixed 1 valid + 1 invalid item rejects the whole field with null
  const mixedRejected = [];
  expect(
    parseInputsInput(
      [
        { id: "region", label: "Region", type: "text" },
        { id: "bad", label: "Bad", type: "unknown-type" },
      ],
      existing,
      mixedRejected,
    ),
  ).toBeNull();
  expect(mixedRejected).toHaveLength(1);
  expect(mixedRejected[0]).toContain("inputs[1]");

  // Non-array returns null
  const nonArrayRejected = [];
  expect(parseInputsInput("not-an-array", existing, nonArrayRejected)).toBeNull();
  expect(nonArrayRejected).toHaveLength(1);
});

test("parseToolJsonToForm imports camelCase ToolInput JSON and validates cleanly with parseToolForm", () => {
  const baseForm = toolToForm(null);
  const raw = JSON.stringify({
    id: "ignored-db-id",
    key: "firecrawl_scrape",
    name: "Firecrawl Scrape",
    description: "Scrapes a single webpage and returns markdown.",
    kind: "http",
    argsSchema: {
      type: "object",
      properties: { url: { type: "string", description: "Target URL" } },
      required: ["url"],
    },
    inputs: [{ id: "apiKey", label: "API Key", type: "secret", required: true, defaultValue: null, description: null }],
    http: {
      method: "POST",
      url: "https://api.firecrawl.dev/v2/scrape",
      headers: { Authorization: "Bearer {{secrets.apiKey}}" },
      query: { format: "markdown" },
      body: { url: "{{args.url}}" },
      responsePath: "data.markdown",
      timeoutMs: 25000,
    },
    code: null,
    output: {
      parser: "json",
      transform: null,
      schema: { type: "object", properties: { markdown: { type: "string" } }, required: ["markdown"] },
    },
    requiresApproval: true,
    enabled: true,
    connectionId: null,
  });

  const imported = parseToolJsonToForm(raw, baseForm);
  expect(imported.ok).toBe(true);
  if (!imported.ok) return;

  expect(imported.warnings).toEqual([]);
  expect(imported.form.key).toBe("firecrawl_scrape");
  expect(imported.form.method).toBe("POST");
  expect(imported.form.timeoutSeconds).toBe("25");
  expect(imported.form.headers).toEqual([{ name: "Authorization", value: "Bearer {{secrets.apiKey}}" }]);
  expect(imported.form.query).toEqual([{ name: "format", value: "markdown" }]);
  expect(imported.form.responsePath).toBe("data.markdown");
  expect(imported.form.outputMode).toBe("schema");
  expect(imported.form.requiresApproval).toBe(true);

  const validated = parseToolForm(imported.form);
  expect(validated.ok).toBe(true);

  // Round-trip via toolFormToJson produces valid re-importable JSON
  const exported = toolFormToJson(imported.form);
  const reimported = parseToolJsonToForm(exported, baseForm);
  expect(reimported.ok).toBe(true);
});

test("parseToolJsonToForm imports Postgres snake_case ai_tools rows and skips encrypted secret blobs safely", () => {
  const baseForm = toolToForm(null);
  const dbRowJson = JSON.stringify({
    id: "uuid-123",
    key: "sum_numbers",
    name: "Sum Numbers",
    description: "Adds numbers in Python.",
    kind: "code",
    args_schema: { type: "object", properties: { values: { type: "array" } }, required: ["values"] },
    inputs: [{ id: "token", label: "Token", type: "secret", required: false, default_value: null, description: null }],
    secret_values: { token: { ciphertext: "enc_abc", iv: "iv_123" } },
    http: null,
    code: { language: "python", source: "import json, sys\nprint(json.dumps({'ok': True}))\n" },
    output: { parser: "auto", transform: null, schema: null },
    requires_approval: false,
    enabled: false,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-02T00:00:00Z",
  });

  const imported = parseToolJsonToForm(dbRowJson, baseForm);
  expect(imported.ok).toBe(true);
  if (!imported.ok) return;

  expect(imported.form.kind).toBe("code");
  expect(imported.form.language).toBe("python");
  expect(imported.form.enabled).toBe(false);
  expect(imported.form.secretValues).toEqual({});
  expect(imported.warnings).toHaveLength(1);
  expect(parseToolForm(imported.form).ok).toBe(true);
});

test("parseToolJsonToForm enforces connection endpoint rules and rejects malformed JSON", () => {
  const connForm = toolToForm(null, "conn-1");
  const badCode = parseToolJsonToForm(
    JSON.stringify({
      key: "x",
      name: "X",
      description: "D",
      kind: "code",
      code: { language: "javascript", source: "1" },
    }),
    connForm,
    { isConnectionEndpoint: true },
  );
  expect(badCode.ok).toBe(false);

  const invalidJson = parseToolJsonToForm("{bad json", connForm);
  expect(invalidJson.ok).toBe(false);

  const withInputs = parseToolJsonToForm(
    JSON.stringify({
      key: "list_items",
      name: "List Items",
      description: "Lists items.",
      kind: "http",
      inputs: [{ id: "apiKey", label: "API Key", type: "secret", required: true }],
      http: {
        method: "GET",
        url: "/v1/items",
        headers: {},
        query: {},
        body: null,
        responsePath: null,
        timeoutMs: 15000,
      },
    }),
    connForm,
    { isConnectionEndpoint: true },
  );
  expect(withInputs.ok).toBe(true);
  if (!withInputs.ok) return;
  expect(withInputs.form.connectionId).toBe("conn-1");
  expect(withInputs.form.inputs).toEqual([]);
  expect(withInputs.warnings).toHaveLength(1);
});

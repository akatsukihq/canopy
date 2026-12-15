// @vitest-environment jsdom
import React, { act } from "react";
import { expect, test, vi } from "vitest";
import { SavePopover } from "../components/tool-saves/SavePopover.tsx";
import { mountTool, setupReactTools } from "./helpers/react-tools.mjs";

setupReactTools();

function baseProps(overrides = {}) {
  return {
    activeSave: null,
    isDirty: false,
    shareUrl: null,
    quota: { used: 0, limit: 5, isAuthenticated: true, unclaimedAnonCount: 0 },
    submitting: false,
    signInHref: "/auth",
    onCreate: vi.fn(async () => ({
      ok: true,
      save: {
        id: "save-1",
        slug: "hello-save",
        toolId: "devtools.html-compiler",
        definitionKey: "html-compiler",
        toolSlug: "html-compiler",
        toolName: "HTML Compiler",
        title: "My snippet",
        description: "",
        tags: [],
        visibility: "public",
        payload: { v: 1, input: { text: "hi" }, settings: {} },
        isOwner: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        expiresAt: null,
      },
    })),
    onUpdate: vi.fn(async () => ({
      ok: true,
      save: {
        id: "save-1",
        slug: "hello-save",
        toolId: "devtools.html-compiler",
        definitionKey: "html-compiler",
        toolSlug: "html-compiler",
        toolName: "HTML Compiler",
        title: "Existing",
        description: "",
        tags: [],
        visibility: "public",
        payload: { v: 1, input: { text: "updated" }, settings: {} },
        isOwner: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        expiresAt: null,
      },
    })),
    onReport: vi.fn(async () => ({ ok: true })),
    onOpenMySaves: vi.fn(),
    ...overrides,
  };
}

test("Cmd+S opens the save form for unsaved work and submits on second Cmd+S", async () => {
  const props = baseProps();
  await mountTool(React.createElement(SavePopover, props), { appProviders: true });

  const openEvent = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true });
  await act(async () => {
    window.dispatchEvent(openEvent);
  });

  expect(openEvent.defaultPrevented).toBe(true);
  const titleInput = document.querySelector('input[placeholder="e.g. Hello world in Python"]');
  expect(titleInput).not.toBeNull();

  // Fill title and press Cmd+S to submit.
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  await act(async () => {
    nativeSetter.call(titleInput, "My snippet");
    titleInput.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const submitEvent = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
  await act(async () => {
    window.dispatchEvent(submitEvent);
  });

  expect(submitEvent.defaultPrevented).toBe(true);
  expect(props.onCreate).toHaveBeenCalledTimes(1);
  expect(props.onCreate.mock.calls[0][0].title).toBe("My snippet");
});

test("Cmd+S quick-saves an owned dirty save without opening the form", async () => {
  const activeSave = {
    id: "save-1",
    slug: "hello-save",
    toolId: "devtools.html-compiler",
    definitionKey: "html-compiler",
    toolSlug: "html-compiler",
    toolName: "HTML Compiler",
    title: "Existing",
    description: "",
    tags: [],
    visibility: "public",
    payload: { v: 1, input: { text: "old" }, settings: {} },
    isOwner: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    expiresAt: null,
  };
  const props = baseProps({
    activeSave,
    isDirty: true,
    shareUrl: "http://localhost:5000/devtools/html-compiler/hello-save",
  });
  await mountTool(React.createElement(SavePopover, props), { appProviders: true });

  const event = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true });
  await act(async () => {
    window.dispatchEvent(event);
  });

  expect(event.defaultPrevented).toBe(true);
  expect(props.onUpdate).toHaveBeenCalledTimes(1);
  expect(props.onUpdate).toHaveBeenCalledWith({ includePayload: true });
  expect(document.querySelector('input[placeholder="e.g. Hello world in Python"]')).toBeNull();
});

test("saveTriggerRef invokes the same save flow and Cmd+S ignores when another dialog is open", async () => {
  const saveTriggerRef = { current: null };
  const props = baseProps({ saveTriggerRef });
  await mountTool(React.createElement(SavePopover, props), { appProviders: true });

  // Simulate another open dialog (e.g. global search modal).
  const blocker = document.createElement("div");
  blocker.setAttribute("role", "dialog");
  document.body.appendChild(blocker);

  const blockedEvent = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true });
  await act(async () => {
    window.dispatchEvent(blockedEvent);
  });
  expect(blockedEvent.defaultPrevented).toBe(false);
  expect(document.querySelector('input[placeholder="e.g. Hello world in Python"]')).toBeNull();
  blocker.remove();

  // Triggering via saveTriggerRef (used by the bottom bar unsaved indicator) opens the save form.
  expect(typeof saveTriggerRef.current).toBe("function");
  await act(async () => {
    saveTriggerRef.current();
  });
  expect(document.querySelector('input[placeholder="e.g. Hello world in Python"]')).not.toBeNull();
});

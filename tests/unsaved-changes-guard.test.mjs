// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getCommonMessages } from "../lib/i18n/messages.ts";
import { UnsavedChangesGuardProvider, useUnsavedChangesGuard } from "../components/canopy/UnsavedChangesGuard.tsx";

const nav = vi.hoisted(() => ({
  pathname: "/devtools/json-formatter",
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
}));

let root;
let container;
let workspace;
let onConfirmCustom;

function TestPage() {
  const { confirmDiscard } = useUnsavedChangesGuard();
  return React.createElement(
    "div",
    null,
    React.createElement("a", { href: "/devtools/base64", id: "nav-link" }, "Base64"),
    React.createElement("a", { href: "/devtools/base64", id: "blank-link", target: "_blank" }, "Blank"),
    React.createElement("a", { href: "/file.txt", id: "download-link", download: "file.txt" }, "Download"),
    React.createElement("a", { href: "#faq", id: "hash-link" }, "FAQ"),
    React.createElement(
      "button",
      {
        id: "custom-action",
        type: "button",
        onClick: () => confirmDiscard(() => onConfirmCustom()),
      },
      "Sign out",
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  nav.pathname = "/devtools/json-formatter";
  nav.push.mockClear();
  nav.replace.mockClear();
  onConfirmCustom = vi.fn();
  window.history.replaceState({ __NA: true }, "", "/devtools/json-formatter");

  workspace = document.createElement("div");
  workspace.id = "tool-workspace";
  workspace.dataset.languageSwitchState = "clean";
  document.body.append(workspace);

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  workspace.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderGuard() {
  await act(async () => {
    root.render(
      React.createElement(
        NextIntlClientProvider,
        { locale: "en", messages: getCommonMessages("en"), timeZone: "UTC" },
        React.createElement(UnsavedChangesGuardProvider, null, React.createElement(TestPage)),
      ),
    );
  });
}

async function setDirtyState(state) {
  await act(async () => {
    workspace.dataset.languageSwitchState = state;
    await Promise.resolve();
  });
}

function findButton(label) {
  return [...document.querySelectorAll("button")].find((button) => button.textContent === label);
}

test("clean workspace allows link clicks and reload keys without dialog or beforeunload", async () => {
  await renderGuard();

  const link = container.querySelector("#nav-link");
  const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  link.addEventListener("click", (e) => e.preventDefault());
  await act(() => {
    link.dispatchEvent(clickEvent);
  });
  expect(document.querySelector('[data-testid="unsaved-changes-dialog"]')).toBeNull();

  const reloadEvent = new KeyboardEvent("keydown", { key: "r", metaKey: true, bubbles: true, cancelable: true });
  await act(() => {
    window.dispatchEvent(reloadEvent);
  });
  expect(reloadEvent.defaultPrevented).toBe(false);

  const unloadEvent = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unloadEvent);
  expect(unloadEvent.defaultPrevented).toBe(false);
});

test("dirty link click opens custom dialog; Stay keeps page and Leave & discard navigates", async () => {
  await renderGuard();
  await setDirtyState("dirty");

  const link = container.querySelector("#nav-link");
  const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  await act(() => {
    link.dispatchEvent(clickEvent);
  });

  expect(clickEvent.defaultPrevented).toBe(true);
  const dialog = document.querySelector('[data-testid="unsaved-changes-dialog"]');
  expect(dialog).not.toBeNull();
  expect(dialog.textContent).toContain("Leave this page?");

  await act(() => {
    findButton("Stay").click();
  });
  expect(document.querySelector('[data-testid="unsaved-changes-dialog"]')).toBeNull();
  expect(nav.push).not.toHaveBeenCalled();
  expect(nav.replace).not.toHaveBeenCalled();

  await act(() => {
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
  await act(() => {
    findButton("Leave & discard").click();
  });
  expect(nav.replace).toHaveBeenCalledWith("/devtools/base64");
});

test("dirty ignores new-tab, modified, download, and same-page hash links", async () => {
  await renderGuard();
  await setDirtyState("dirty");

  const link = container.querySelector("#nav-link");
  const modEvent = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, metaKey: true });
  await act(() => link.dispatchEvent(modEvent));
  expect(modEvent.defaultPrevented).toBe(false);

  for (const selector of ["#blank-link", "#download-link", "#hash-link"]) {
    const el = container.querySelector(selector);
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    await act(() => el.dispatchEvent(ev));
    expect(ev.defaultPrevented).toBe(false);
  }
  expect(document.querySelector('[data-testid="unsaved-changes-dialog"]')).toBeNull();
});

test("dirty intercepts Cmd+R and F5 with reload confirmation copy and triggers beforeunload", async () => {
  await renderGuard();
  await setDirtyState("dirty");

  const unloadEvent = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unloadEvent);
  expect(unloadEvent.defaultPrevented).toBe(true);

  const f5 = new KeyboardEvent("keydown", { key: "F5", bubbles: true, cancelable: true });
  await act(() => window.dispatchEvent(f5));
  expect(f5.defaultPrevented).toBe(true);
  const dialog = document.querySelector('[data-testid="unsaved-changes-dialog"]');
  expect(dialog).not.toBeNull();
  expect(dialog.textContent).toContain("Reload this page?");
  expect(findButton("Reload & discard")).toBeTruthy();

  await act(() => findButton("Stay").click());
  expect(document.querySelector('[data-testid="unsaved-changes-dialog"]')).toBeNull();
});

test("running state displays running-specific confirmation copy", async () => {
  await renderGuard();
  await setDirtyState("running");

  const cmdR = new KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true });
  await act(() => window.dispatchEvent(cmdR));
  expect(cmdR.defaultPrevented).toBe(true);
  const dialog = document.querySelector('[data-testid="unsaved-changes-dialog"]');
  expect(dialog.textContent).toContain("Reload while running?");
});

test("confirmDiscard runs immediately when clean and prompts when dirty", async () => {
  await renderGuard();
  const button = container.querySelector("#custom-action");
  await act(() => button.click());
  expect(onConfirmCustom).toHaveBeenCalledTimes(1);

  await setDirtyState("dirty");
  await act(() => button.click());
  expect(onConfirmCustom).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[data-testid="unsaved-changes-dialog"]')).not.toBeNull();

  await act(() => findButton("Leave & discard").click());
  expect(onConfirmCustom).toHaveBeenCalledTimes(2);
});

// @vitest-environment jsdom
import assert from "node:assert/strict";
import React, { act, useState } from "react";
import { test, vi } from "vitest";

import { button, click, field, fill, mountTool, setupReactTools } from "../../tests/helpers/react-tools.mjs";
import migration from "./migrations/20261228_01_create_terabox.json";
import Workspace from "./workspace.tsx";

setupReactTools();

const spec = migration.operations[0].data.spec;
const SHARE_URL = "https://1024terabox.com/s/1abcdEFG";

const file = (changes) => ({
  path: `/${changes.name}`,
  mime: "application/octet-stream",
  inlineHint: null,
  thumbnailUrl: null,
  streamUrl: null,
  downloadUrl: null,
  hlsUrl: null,
  ...changes,
});
const result = {
  render: "none",
  teraBox: {
    shareKey: "abcdEFG",
    expiresAt: "2026-12-28T12:00:00.000Z",
    fileCount: 2,
    files: [
      file({
        id: "1",
        name: "trailer.mkv",
        sizeBytes: 3 * 1024 * 1024,
        kind: "video",
        extension: "mkv",
        playableInline: false,
        hlsUrl: "/api/downloads/terabox/media/hls-token",
      }),
      file({
        id: "2",
        name: "notes.pdf",
        sizeBytes: 2048,
        kind: "pdf",
        extension: "pdf",
        playableInline: true,
        streamUrl: "/api/downloads/terabox/media/stream-token",
        downloadUrl: "/api/downloads/terabox/media/download-token",
      }),
    ],
  },
};

function Fixture({ initial = "", result = null, error, running = false, disabled = false, onRun = () => {} }) {
  const [input, setInput] = useState({ text: initial, secondary: "", files: [] });
  return React.createElement(Workspace, {
    spec,
    settings: {},
    input,
    result,
    error,
    running,
    lifecycle: running ? "running" : error ? "failed" : result ? "completed" : "ready",
    onInputChange: setInput,
    onSettingChange() {},
    primaryAction: { label: "View files", disabled, running, onRun, onCancel() {} },
  });
}

test("TeraBox workspace blocks non-TeraBox links, links the error to the field, and submits a share link with its password", async () => {
  const onRun = vi.fn();
  await mountTool(React.createElement(Fixture, { onRun }), { spec });
  assert.equal(button("View files").disabled, true);

  const link = field(/^Public TeraBox link/);
  await fill(link, "https://example.com/s/1abc");
  await act(async () => link.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  assert.equal(link.getAttribute("aria-invalid"), "true");
  assert.match(document.getElementById(link.getAttribute("aria-describedby")).textContent, /Paste a public TeraBox/);
  assert.equal(button("View files").disabled, true);

  await fill(link, SHARE_URL);
  await fill(field(/^Share password/), "ab12");
  assert.equal(link.getAttribute("aria-invalid"), "false");
  await click(button("View files"));
  assert.equal(onRun.mock.calls.length, 1);
});

test("a resolved share shows the HLS viewer at 480p, a disabled download with its note, and switches files", async () => {
  await mountTool(React.createElement(Fixture, { initial: SHARE_URL, result }), { spec });

  const quality = document.querySelector('[aria-label="Video quality"]');
  assert.ok(quality, "quality picker is shown for HLS streams");
  const active = [...quality.querySelectorAll('[role="tab"]')].find(
    (tab) => tab.getAttribute("aria-selected") === "true",
  );
  assert.equal(active?.textContent, "480p");
  assert.ok(button("Play video"));

  const download = button(/^Download \(3\.0 MiB\)$/);
  assert.equal(download.disabled, true);
  assert.match(
    document.getElementById(download.getAttribute("aria-describedby")).textContent,
    /You can still watch it here/,
  );

  await click(button(/^notes\.pdf/));
  assert.equal(document.querySelector('[aria-label="Video quality"]'), null);
  assert.ok(document.querySelector('iframe[src="/api/downloads/terabox/media/stream-token"]'));
  assert.equal(button(/^Download \(2\.0 KiB\)$/).disabled, false);
});

test("a failed resolve explains the problem and returns focus to the link", async () => {
  await mountTool(React.createElement(Fixture, { initial: SHARE_URL, error: "This TeraBox share was not found." }), {
    spec,
  });
  assert.ok(document.body.textContent.includes("This TeraBox share was not found."));
  await click(button("Edit link"));
  assert.equal(document.activeElement, field(/^Public TeraBox link/));
});

function pasteInto(element, text) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  event.clipboardData = { getData: () => text };
  return act(async () => element.dispatchEvent(event));
}

function mockClipboard(readText) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
}

test("pasting a valid share link fills the field and runs once with the new link", async () => {
  const seen = [];
  const onRun = vi.fn(() => seen.push(field(/^Public TeraBox link/).value));
  await mountTool(React.createElement(Fixture, { onRun }), { spec });
  await pasteInto(field(/^Public TeraBox link/), `  ${SHARE_URL}\n`);
  assert.equal(field(/^Public TeraBox link/).value, SHARE_URL);
  assert.equal(onRun.mock.calls.length, 1);
  assert.deepEqual(seen, [SHARE_URL]);
});

test("a pasted share link waits for the runtime to enable the action, then runs once", async () => {
  const onRun = vi.fn();
  const view = await mountTool(React.createElement(Fixture, { onRun, disabled: true }), { spec });
  await pasteInto(field(/^Public TeraBox link/), SHARE_URL);
  assert.equal(field(/^Public TeraBox link/).value, SHARE_URL);
  assert.equal(onRun.mock.calls.length, 0);
  await view.rerender(React.createElement(Fixture, { onRun, disabled: false }));
  assert.equal(onRun.mock.calls.length, 1);
});

test("pasting invalid text fills the field, shows the error, and does not run", async () => {
  const onRun = vi.fn();
  await mountTool(React.createElement(Fixture, { onRun }), { spec });
  const link = field(/^Public TeraBox link/);
  await pasteInto(link, "https://example.com/s/1abc");
  assert.equal(link.value, "https://example.com/s/1abc");
  assert.equal(link.getAttribute("aria-invalid"), "true");
  assert.equal(onRun.mock.calls.length, 0);
});

test("the Paste button reads the clipboard and runs a valid link", async () => {
  mockClipboard(vi.fn(async () => SHARE_URL));
  const onRun = vi.fn();
  await mountTool(React.createElement(Fixture, { onRun }), { spec });
  await click(button(/^Paste into Public TeraBox link/));
  assert.equal(field(/^Public TeraBox link/).value, SHARE_URL);
  assert.equal(onRun.mock.calls.length, 1);
});

test("a rejected clipboard read shows the failed label and does not run", async () => {
  mockClipboard(vi.fn(async () => Promise.reject(new Error("denied"))));
  const onRun = vi.fn();
  await mountTool(React.createElement(Fixture, { onRun }), { spec });
  await click(button(/^Paste into Public TeraBox link/));
  assert.ok(button(/failed/i));
  assert.equal(onRun.mock.calls.length, 0);
});

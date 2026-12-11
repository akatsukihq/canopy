// @vitest-environment jsdom
import React, { act, useState } from "react";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { expect, test, vi } from "vitest";

import CodeEditorImpl from "../components/content/CodeEditorImpl.tsx";
import { loadCodeEditorLanguage } from "../components/content/codeEditorLanguages.ts";
import { indentGuides } from "../components/content/indentGuides.ts";
import { tsIntelligence } from "../components/content/tsIntelligence.ts";
import { mountTool, setupReactTools } from "./helpers/react-tools.mjs";

setupReactTools();

test("CodeEditorImpl preserves document state and skips redundant external syncs on controlled edits and wrap toggles", async () => {
  let latestValue = "const a = 1;";
  let setWrapExternally = () => {};
  let setSearchExternally = () => {};

  function Harness() {
    const [value, setValue] = useState(latestValue);
    const [wrap, setWrap] = useState("soft");
    const [searchQuery, setSearchQuery] = useState("");
    setWrapExternally = setWrap;
    setSearchExternally = setSearchQuery;
    return React.createElement(CodeEditorImpl, {
      "aria-label": "Controlled code",
      language: "javascript",
      value,
      wrap,
      searchQuery,
      onChange: (next) => {
        latestValue = next;
        setValue(next);
      },
    });
  }

  const mounted = await mountTool(React.createElement(Harness));
  const cmEditor = mounted.container.querySelector(".cm-editor");
  const view = EditorView.findFromDOM(cmEditor);
  expect(view).toBeTruthy();

  const toStringSpy = vi.spyOn(view.state.doc, "toString");
  await act(async () => {
    view.dispatch({
      changes: { from: view.state.doc.length, insert: "\nconst b = 2;" },
      userEvent: "input.type",
    });
  });

  expect(latestValue).toBe("const a = 1;\nconst b = 2;");
  // The original doc should not be flattened again during React echo-back.
  expect(toStringSpy).toHaveBeenCalledTimes(0);

  // Toggling wrap or changing searchQuery must reconfigure only its own compartment without losing edits/selection.
  await act(async () => {
    view.dispatch({ selection: EditorSelection.cursor(6) });
    setWrapExternally("off");
    setSearchExternally("const");
  });
  expect(view.state.doc.toString()).toBe("const a = 1;\nconst b = 2;");
  expect(view.state.selection.main.head).toBe(6);
});

test("indentGuides skips decoration rebuilds when moving caret horizontally on the same line", async () => {
  const parent = document.createElement("div");
  document.body.append(parent);
  const jsLang = await loadCodeEditorLanguage("javascript");
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: "function demo() {\n  const x = 123456;\n  return x;\n}",
      selection: EditorSelection.cursor(20),
      extensions: [jsLang, indentGuides],
    }),
  });
  try {
    // Simulate focused editor and let initial syntax tree settle on line 2.
    Object.defineProperty(view, "hasFocus", { configurable: true, get: () => true });
    view.dispatch({ selection: EditorSelection.cursor(21) });
    const plugin = view.plugin(indentGuides);
    expect(plugin).toBeTruthy();

    const beforeSameLine = plugin.decorations;
    view.dispatch({ selection: EditorSelection.cursor(26) });
    expect(plugin.decorations).toBe(beforeSameLine);

    view.dispatch({ selection: EditorSelection.cursor(2) });
    expect(plugin.decorations).not.toBe(beforeSameLine);
  } finally {
    view.destroy();
    parent.remove();
  }
});

test("tsIntelligence coalesces document updates until a query actually runs", async () => {
  const posted = [];
  class FakeWorker {
    onmessage = null;
    postMessage(message) {
      posted.push(message);
      if (message.id !== 0) {
        queueMicrotask(() => {
          this.onmessage?.({
            data: {
              id: message.id,
              result: message.type === "complete" ? { entries: [], truncated: false } : null,
            },
          });
        });
      }
    }
    terminate() {}
  }

  const originalWorker = globalThis.Worker;
  globalThis.Worker = FakeWorker;
  const parent = document.createElement("div");
  document.body.append(parent);
  try {
    const { extension, completion } = tsIntelligence(true);
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: "const x = 1;", extensions: [extension] }),
    });
    try {
      // Only `init` is posted on creation; typing multiple characters posts zero `update` messages.
      expect(posted.map((m) => m.type)).toEqual(["init"]);
      view.dispatch({ changes: { from: view.state.doc.length, insert: "\ncon" } });
      view.dispatch({ changes: { from: view.state.doc.length, insert: "sole" } });
      view.dispatch({ changes: { from: view.state.doc.length, insert: "." } });
      expect(posted.map((m) => m.type)).toEqual(["init"]);

      // Running completion flushes exactly one fire-and-forget update right before `complete`.
      await completion({
        state: view.state,
        view,
        pos: view.state.doc.length,
        explicit: true,
        aborted: false,
        matchBefore: () => ({ from: view.state.doc.length, to: view.state.doc.length, text: "" }),
      });

      const updates = posted.filter((m) => m.type === "update");
      expect(updates).toHaveLength(1);
      expect(updates[0].id).toBe(0);
      expect(updates[0].code).toBe("const x = 1;\nconsole.");
      expect(posted.at(-1).type).toBe("complete");
    } finally {
      view.destroy();
    }
  } finally {
    globalThis.Worker = originalWorker;
    parent.remove();
  }
});

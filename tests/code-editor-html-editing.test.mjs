// @vitest-environment jsdom
import {
  acceptCompletion,
  autocompletion,
  CompletionContext,
  currentCompletions,
  startCompletion,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, redo, undo } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { python } from "@codemirror/lang-python";
import { xml } from "@codemirror/lang-xml";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { loadCodeEditorCompletions } from "../components/content/codeEditorCompletions.ts";
import { loadCodeEditorLanguage } from "../components/content/codeEditorLanguages.ts";
import { LANGUAGE_DATA } from "../components/content/codeLanguageData.ts";
import { symbolCompletionSource } from "../components/content/codeSymbols.ts";
import { htmlTagEditing } from "../components/content/htmlTagEditing.ts";
import { cssSmartCompletionSource, htmlSmartCompletionSource } from "../components/content/webCompletions.ts";

let container;
const views = [];
const rangeMeasurementDescriptors = Object.fromEntries(
  ["getClientRects", "getBoundingClientRect"].map((name) => [
    name,
    Object.getOwnPropertyDescriptor(Range.prototype, name),
  ]),
);

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  });
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  while (views.length > 0) {
    views.pop().destroy();
  }
  container.remove();
  for (const [name, descriptor] of Object.entries(rangeMeasurementDescriptors)) {
    if (descriptor) Object.defineProperty(Range.prototype, name, descriptor);
    else delete Range.prototype[name];
  }
});

function createView(doc = "", { mode = "html", cursor = doc.length, extensions = null } = {}) {
  const langExtensions =
    extensions ??
    (mode === "html"
      ? [html({ autoCloseTags: false }), htmlTagEditing("html")]
      : [xml({ autoCloseTags: false }), htmlTagEditing("xml")]);

  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(cursor),
    extensions: [history(), keymap.of(defaultKeymap), langExtensions],
  });
  const view = new EditorView({ state, parent: container });
  views.push(view);
  return view;
}

function typeChar(view, ch) {
  const { from, to } = view.state.selection.main;
  const insertTransaction = () =>
    view.state.update({
      changes: { from, to, insert: ch },
      selection: EditorSelection.cursor(from + ch.length),
      userEvent: "input.type",
    });
  for (const handler of view.state.facet(EditorView.inputHandler)) {
    if (handler(view, from, to, ch, insertTransaction)) return;
  }
  view.dispatch(insertTransaction());
}

function typeText(view, text) {
  for (const ch of text) {
    typeChar(view, ch);
  }
}

function pressKey(view, key) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  view.contentDOM.dispatchEvent(event);
}

describe("1. Auto-close < and paired Backspace", () => {
  test("typing < in HTML inserts <> with cursor between, and Backspace removes both", () => {
    const view = createView("", { mode: "html" });
    typeChar(view, "<");
    expect(view.state.doc.toString()).toBe("<>");
    expect(view.state.selection.main.head).toBe(1);

    pressKey(view, "Backspace");
    expect(view.state.doc.toString()).toBe("");
    expect(view.state.selection.main.head).toBe(0);
  });

  test("typing < in XML inserts <> with cursor between, and Backspace removes both", () => {
    const view = createView("<root></root>", { mode: "xml", cursor: 6 });
    typeChar(view, "<");
    expect(view.state.doc.toString()).toBe("<root><></root>");
    expect(view.state.selection.main.head).toBe(7);

    pressKey(view, "Backspace");
    expect(view.state.doc.toString()).toBe("<root></root>");
    expect(view.state.selection.main.head).toBe(6);
  });

  test("does NOT auto-insert > inside <script> JS expression", () => {
    const doc = "<script>if (a  b)</script>";
    const view = createView(doc, { mode: "html", cursor: 14 });
    typeChar(view, "<");
    expect(view.state.doc.toString()).toBe("<script>if (a < b)</script>");
    expect(view.state.selection.main.head).toBe(15);
  });

  test("does NOT auto-insert > inside <style>, <textarea>, or non-JS <script>", () => {
    const styleView = createView("<style>body { /*  */ }</style>", { mode: "html", cursor: 17 });
    typeChar(styleView, "<");
    expect(styleView.state.doc.toString()).toBe("<style>body { /* < */ }</style>");

    const textAreaView = createView("<textarea>a  b</textarea>", { mode: "html", cursor: 12 });
    typeChar(textAreaView, "<");
    expect(textAreaView.state.doc.toString()).toBe("<textarea>a < b</textarea>");

    const plainScriptView = createView('<script type="text/plain">a  b</script>', { mode: "html", cursor: 28 });
    typeChar(plainScriptView, "<");
    expect(plainScriptView.state.doc.toString()).toBe('<script type="text/plain">a < b</script>');
  });

  test("does NOT auto-insert > inside attribute values, comments, or XML CDATA", () => {
    const attrView = createView('<div title="a"></div>', { mode: "html", cursor: 13 });
    typeChar(attrView, "<");
    expect(attrView.state.doc.toString()).toBe('<div title="a<"></div>');

    const commentView = createView("<!-- hi  -->", { mode: "html", cursor: 8 });
    typeChar(commentView, "<");
    expect(commentView.state.doc.toString()).toBe("<!-- hi < -->");

    const cdataView = createView("<![CDATA[a  b]]>", { mode: "xml", cursor: 11 });
    typeChar(cdataView, "<");
    expect(cdataView.state.doc.toString()).toBe("<![CDATA[a < b]]>");
  });

  test("skips auto-closing < before identifier characters, >, or /", () => {
    const beforeWord = createView("hello", { mode: "html", cursor: 0 });
    typeChar(beforeWord, "<");
    expect(beforeWord.state.doc.toString()).toBe("<hello");

    const beforeGt = createView("<>", { mode: "html", cursor: 1 });
    typeChar(beforeGt, "<");
    expect(beforeGt.state.doc.toString()).toBe("<<>");

    const beforeSlash = createView("/div>", { mode: "html", cursor: 0 });
    typeChar(beforeSlash, "<");
    expect(beforeSlash.state.doc.toString()).toBe("</div>");
  });

  test("paired Backspace does NOT delete > inside script or attribute value", () => {
    const scriptView = createView("<script>a <> b</script>", { mode: "html", cursor: 11 });
    pressKey(scriptView, "Backspace");
    expect(scriptView.state.doc.toString()).toBe("<script>a > b</script>");

    const attrView = createView('<div title="<>"></div>', { mode: "html", cursor: 13 });
    pressKey(attrView, "Backspace");
    expect(attrView.state.doc.toString()).toBe('<div title=">"></div>');
  });
});

describe("2. Auto-close matching tag on > and /", () => {
  test("typing <div> character-by-character produces <div>|</div> with no double >>", () => {
    const view = createView("", { mode: "html" });
    typeText(view, "<div>");
    expect(view.state.doc.toString()).toBe("<div></div>");
    expect(view.state.selection.main.head).toBe(5);
  });

  test("typing nested <div> inside <div>|</div> closes the inner div properly", () => {
    const view = createView("<div></div>", { mode: "html", cursor: 5 });
    typeText(view, "<div>");
    expect(view.state.doc.toString()).toBe("<div><div></div></div>");
    expect(view.state.selection.main.head).toBe(10);
  });

  test("typing > without pre-closed > (<span| + >) produces <span>|</span>", () => {
    const view = createView("<span", { mode: "html", cursor: 5 });
    typeChar(view, ">");
    expect(view.state.doc.toString()).toBe("<span></span>");
    expect(view.state.selection.main.head).toBe(6);
  });

  test("typing <script> closes with </script> both with and without pre-closed >", () => {
    const v1 = createView("", { mode: "html" });
    typeText(v1, "<script>");
    expect(v1.state.doc.toString()).toBe("<script></script>");
    expect(v1.state.selection.main.head).toBe(8);

    const v2 = createView("<script", { mode: "html", cursor: 7 });
    typeChar(v2, ">");
    expect(v2.state.doc.toString()).toBe("<script></script>");
    expect(v2.state.selection.main.head).toBe(8);
  });

  test("HTML void tags do NOT generate closing tags", () => {
    for (const tag of ["<br>", "<img>", '<input type="text">', "<meta>", "<hr>", "<wbr>"]) {
      const typed = createView("", { mode: "html" });
      typeText(typed, tag);
      expect(typed.state.doc.toString()).toBe(tag);
      expect(typed.state.selection.main.head).toBe(tag.length);

      const raw = createView(tag.slice(0, -1), { mode: "html", cursor: tag.length - 1 });
      typeChar(raw, ">");
      expect(raw.state.doc.toString()).toBe(tag);
      expect(raw.state.selection.main.head).toBe(tag.length);
    }
  });

  test("self-closing tags, comments, doctype, and processing instructions do NOT generate closing tags", () => {
    for (const markup of ["<svg />", "<div/>", "<!-- hi -->", "<!DOCTYPE html>"]) {
      const typed = createView("", { mode: "html" });
      typeText(typed, markup);
      expect(typed.state.doc.toString()).toBe(markup);
      expect(typed.state.selection.main.head).toBe(markup.length);
    }

    const xmlSelfClosing = createView("", { mode: "xml" });
    typeText(xmlSelfClosing, "<item />");
    expect(xmlSelfClosing.state.doc.toString()).toBe("<item />");
    expect(xmlSelfClosing.state.selection.main.head).toBe(8);

    const xmlPi = createView("", { mode: "xml" });
    typeText(xmlPi, '<?xml version="1.0"?>');
    expect(xmlPi.state.doc.toString()).toBe('<?xml version="1.0"?>');
    expect(xmlPi.state.selection.main.head).toBe(21);
  });

  test("typing / in <div><| and <div><|> completes </div> cleanly with no extra >", () => {
    const withoutGt = createView("<div><", { mode: "html", cursor: 6 });
    typeChar(withoutGt, "/");
    expect(withoutGt.state.doc.toString()).toBe("<div></div>");
    expect(withoutGt.state.selection.main.head).toBe(11);

    const withGt = createView("<div><>", { mode: "html", cursor: 6 });
    typeChar(withGt, "/");
    expect(withGt.state.doc.toString()).toBe("<div></div>");
    expect(withGt.state.selection.main.head).toBe(11);

    const xmlWithGt = createView("<root><item><>", { mode: "xml", cursor: 13 });
    typeChar(xmlWithGt, "/");
    expect(xmlWithGt.state.doc.toString()).toBe("<root><item></item>");
    expect(xmlWithGt.state.selection.main.head).toBe(19);
  });
});

describe("3. Linked Auto-Rename Matching Tag", () => {
  test("editing opening tag <bold> -> <b> renames closing tag", () => {
    const view = createView("<bold>hello</bold>", { mode: "html" });
    view.dispatch({
      changes: { from: 1, to: 5, insert: "b" },
      selection: EditorSelection.cursor(2),
      userEvent: "input.type",
    });
    expect(view.state.doc.toString()).toBe("<b>hello</b>");
    expect(view.state.selection.main.head).toBe(2);
  });

  test("editing opening tag <div> -> <section> renames closing tag", () => {
    const view = createView("<div>hello</div>", { mode: "html" });
    view.dispatch({
      changes: { from: 1, to: 4, insert: "section" },
      selection: EditorSelection.cursor(8),
      userEvent: "input.type",
    });
    expect(view.state.doc.toString()).toBe("<section>hello</section>");
    expect(view.state.selection.main.head).toBe(8);
  });

  test("editing closing tag </section> -> </article> updates opening tag and preserves cursor", () => {
    const view = createView("<section>hello</section>", { mode: "html" });
    view.dispatch({
      changes: { from: 16, to: 23, insert: "article" },
      selection: EditorSelection.cursor(23),
      userEvent: "input.type",
    });
    expect(view.state.doc.toString()).toBe("<article>hello</article>");
    expect(view.state.selection.main.head).toBe(23);
  });

  test("editing closing tag to a different length updates opening tag and maps cursor accurately", () => {
    const view = createView("<div>hello</div>", { mode: "html", cursor: 15 });
    typeText(view, "x");
    expect(view.state.doc.toString()).toBe("<divx>hello</divx>");
    expect(view.state.selection.main.head).toBe(17);

    view.dispatch({
      changes: { from: 13, to: 17, insert: "section" },
      selection: EditorSelection.cursor(20),
      userEvent: "input.type",
    });
    expect(view.state.doc.toString()).toBe("<section>hello</section>");
    expect(view.state.selection.main.head).toBe(23);
  });

  test("deleting and re-typing entire tag name stays synced from both opening and closing tags", () => {
    const view = createView("<p>x</p>", { mode: "html", cursor: 2 });
    pressKey(view, "Backspace");
    expect(view.state.doc.toString()).toBe("<>x</>");
    expect(view.state.selection.main.head).toBe(1);

    typeText(view, "span");
    expect(view.state.doc.toString()).toBe("<span>x</span>");
    expect(view.state.selection.main.head).toBe(5);

    const fromClose = createView("<p>x</p>", { mode: "html", cursor: 7 });
    pressKey(fromClose, "Backspace");
    expect(fromClose.state.doc.toString()).toBe("<>x</>");
    expect(fromClose.state.selection.main.head).toBe(5);

    typeText(fromClose, "em");
    expect(fromClose.state.doc.toString()).toBe("<em>x</em>");
    expect(fromClose.state.selection.main.head).toBe(9);

    const fallback = createView("<>x<div>y</div></>", { mode: "html", cursor: 1 });
    typeText(fallback, "main");
    expect(fallback.state.doc.toString()).toBe("<main>x<div>y</div></main>");
  });

  test("deleting and re-typing tag name with attributes stays synced", () => {
    const view = createView('<p class="lead">x</p>', { mode: "html", cursor: 2 });
    pressKey(view, "Backspace");
    expect(view.state.doc.toString()).toBe('< class="lead">x</>');

    typeText(view, "span");
    expect(view.state.doc.toString()).toBe('<span class="lead">x</span>');
  });

  test("adding an attribute to opening tag does NOT corrupt closing tag", () => {
    const view = createView("<div>hello</div>", { mode: "html", cursor: 4 });
    typeText(view, ' class="a"');
    expect(view.state.doc.toString()).toBe('<div class="a">hello</div>');
  });

  test("mismatched tags (<div>hello</span>) do NOT rename closing tag", () => {
    const view = createView("<div>hello</span>", { mode: "html" });
    view.dispatch({
      changes: { from: 1, to: 4, insert: "section" },
      selection: EditorSelection.cursor(8),
      userEvent: "input.type",
    });
    expect(view.state.doc.toString()).toBe("<section>hello</span>");
  });

  test("undo and redo after linked rename revert and replay BOTH tags in one step", () => {
    const view = createView("<div>hello</div>", { mode: "html" });
    view.dispatch({
      changes: { from: 1, to: 4, insert: "section" },
      selection: EditorSelection.cursor(8),
      userEvent: "input.type",
    });
    expect(view.state.doc.toString()).toBe("<section>hello</section>");

    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("<div>hello</div>");

    expect(redo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("<section>hello</section>");
  });

  test("XML enforces case-sensitive tag matching for linked rename", () => {
    const mismatched = createView("<Item>x</item>", { mode: "xml" });
    mismatched.dispatch({
      changes: { from: 1, to: 5, insert: "Entry" },
      selection: EditorSelection.cursor(6),
      userEvent: "input.type",
    });
    expect(mismatched.state.doc.toString()).toBe("<Entry>x</item>");

    const matched = createView("<Item>x</Item>", { mode: "xml" });
    matched.dispatch({
      changes: { from: 1, to: 5, insert: "Entry" },
      selection: EditorSelection.cursor(6),
      userEvent: "input.type",
    });
    expect(matched.state.doc.toString()).toBe("<Entry>x</Entry>");
  });

  test("typing a new tag sharing a prefix with enclosing tag does NOT hijack outer closing tag", () => {
    const view = createView("<div></div>", { mode: "html", cursor: 5 });
    typeText(view, "<divider>");
    expect(view.state.doc.toString()).toBe("<div><divider></divider></div>");
  });

  test("editing CSS TagName inside <style> does NOT trigger HTML tag rename", () => {
    const view = createView("<style>body { color: red; }</style>", { mode: "html" });
    view.dispatch({
      changes: { from: 7, to: 11, insert: "main" },
      selection: EditorSelection.cursor(11),
      userEvent: "input.type",
    });
    expect(view.state.doc.toString()).toBe("<style>main { color: red; }</style>");
  });
});

describe("4. Smart Enter between matching tags", () => {
  test("Enter between indented <div>|</div> indents inner line and aligns closing tag", () => {
    const view = createView("  <div></div>", { mode: "html", cursor: 7 });
    pressKey(view, "Enter");
    expect(view.state.doc.toString()).toBe("  <div>\n    \n  </div>");
    expect(view.state.selection.main.head).toBe(12);
  });

  test("Enter between unindented <div>|</div> inserts 2-space inner line", () => {
    const view = createView("<div></div>", { mode: "html", cursor: 5 });
    pressKey(view, "Enter");
    expect(view.state.doc.toString()).toBe("<div>\n  \n</div>");
    expect(view.state.selection.main.head).toBe(8);
  });

  test("Enter between matching XML tags <item>|</item> formats identically", () => {
    const view = createView("  <item></item>", { mode: "xml", cursor: 8 });
    pressKey(view, "Enter");
    expect(view.state.doc.toString()).toBe("  <item>\n    \n  </item>");
    expect(view.state.selection.main.head).toBe(13);
  });

  test("Enter does NOT split mismatched tags or after a closing tag", () => {
    const mismatched = createView("<div></span>", { mode: "html", cursor: 5 });
    pressKey(mismatched, "Enter");
    expect(mismatched.state.doc.toString()).not.toBe("<div>\n  \n</span>");

    const afterClose = createView("<div><span></span></div>", { mode: "html", cursor: 18 });
    pressKey(afterClose, "Enter");
    expect(afterClose.state.doc.toString()).not.toBe("<div><span></span>\n  \n</div>");
  });
});

describe("5. codeEditorLanguages integration", () => {
  test("loadCodeEditorLanguage wires htmlTagEditing for both html and xml", async () => {
    const htmlExt = await loadCodeEditorLanguage("html");
    const htmlView = createView("", { extensions: htmlExt });
    typeText(htmlView, "<section>");
    expect(htmlView.state.doc.toString()).toBe("<section></section>");
    pressKey(htmlView, "Enter");
    expect(htmlView.state.doc.toString()).toBe("<section>\n  \n</section>");

    const xmlExt = await loadCodeEditorLanguage("xml");
    const xmlView = createView("", { extensions: xmlExt });
    typeText(xmlView, "<note>");
    expect(xmlView.state.doc.toString()).toBe("<note></note>");
    xmlView.dispatch({
      changes: { from: 1, to: 5, insert: "memo" },
      selection: EditorSelection.cursor(5),
      userEvent: "input.type",
    });
    expect(xmlView.state.doc.toString()).toBe("<memo></memo>");
  });
});

async function triggerAndWaitCompletions(view) {
  startCompletion(view);
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    const list = currentCompletions(view.state);
    if (list.length > 0) return list;
  }
  return currentCompletions(view.state);
}

describe("6. Smart HTML completions (word filtering & full-tag expansion)", () => {
  test("typing an unmatched word like 'slack' + Ctrl+Space shows zero random tag suggestions", async () => {
    const doc = "<main>\n  slack\n</main>";
    const cursor = doc.indexOf("slack") + "slack".length;
    const view = createView(doc, {
      cursor,
      extensions: [
        html({ autoCloseTags: false }),
        htmlTagEditing("html"),
        autocompletion({ override: [htmlSmartCompletionSource], interactionDelay: 0 }),
      ],
    });
    const items = await triggerAndWaitCompletions(view);
    expect(items).toHaveLength(0);
  });

  test("typing 'a' + Ctrl+Space replaces 'a' with full <a href=\"\"></a> tag (never 'a<a')", async () => {
    const doc = "<main>\n  a\n</main>";
    const cursor = doc.indexOf("\n  a") + 4;
    const view = createView(doc, {
      cursor,
      extensions: [
        html({ autoCloseTags: false }),
        htmlTagEditing("html"),
        autocompletion({ override: [htmlSmartCompletionSource], interactionDelay: 0 }),
      ],
    });
    const items = await triggerAndWaitCompletions(view);
    expect(items[0]?.label).toBe("a");
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('<main>\n  <a href=""></a>\n</main>');
    // Cursor should be placed inside href="|"
    const hrefQuotePos = view.state.doc.toString().indexOf('href="') + 'href="'.length;
    expect(view.state.selection.main.head).toBe(hrefQuotePos);
  });

  test("typing 'div' + Ctrl+Space replaces 'div' with <div>|</div>", async () => {
    const doc = "<main>\n  div\n</main>";
    const cursor = doc.indexOf("div") + 3;
    const view = createView(doc, {
      cursor,
      extensions: [
        html({ autoCloseTags: false }),
        htmlTagEditing("html"),
        autocompletion({ override: [htmlSmartCompletionSource], interactionDelay: 0 }),
      ],
    });
    const items = await triggerAndWaitCompletions(view);
    expect(items[0]?.label).toBe("div");
    expect(items[0]?.detail).toBeUndefined();
    expect(typeof items[0]?.info).toBe("function");
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("<main>\n  <div></div>\n</main>");
    expect(view.state.selection.main.head).toBe(view.state.doc.toString().indexOf("<div>") + 5);
  });

  test("typing 'br' + Ctrl+Space expands void tag <br> without closing tag", async () => {
    const doc = "<main>\n  br\n</main>";
    const cursor = doc.indexOf("br") + 2;
    const view = createView(doc, {
      cursor,
      extensions: [
        html({ autoCloseTags: false }),
        htmlTagEditing("html"),
        autocompletion({ override: [htmlSmartCompletionSource], interactionDelay: 0 }),
      ],
    });
    const items = await triggerAndWaitCompletions(view);
    expect(items[0]?.label).toBe("br");
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("<main>\n  <br>\n</main>");
  });

  test('selecting a tag inside auto-closed <a|> expands full <a href=""></a> with no double >>', async () => {
    const doc = "<main>\n  <a>\n</main>";
    const cursor = doc.indexOf("<a>") + 2; // <a|>
    const view = createView(doc, {
      cursor,
      extensions: [
        html({ autoCloseTags: false }),
        htmlTagEditing("html"),
        autocompletion({ override: [htmlSmartCompletionSource], interactionDelay: 0 }),
      ],
    });
    const items = await triggerAndWaitCompletions(view);
    expect(items[0]?.label).toBe("a");
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('<main>\n  <a href=""></a>\n</main>');
  });

  test("selecting a tag inside auto-closed <art|> expands <article>|</article>", async () => {
    const doc = "<main>\n  <art>\n</main>";
    const cursor = doc.indexOf("<art>") + 4; // <art|>
    const view = createView(doc, {
      cursor,
      extensions: [
        html({ autoCloseTags: false }),
        htmlTagEditing("html"),
        autocompletion({ override: [htmlSmartCompletionSource], interactionDelay: 0 }),
      ],
    });
    const items = await triggerAndWaitCompletions(view);
    expect(items[0]?.label).toBe("article");
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("<main>\n  <article></article>\n</main>");
    expect(view.state.selection.main.head).toBe(view.state.doc.toString().indexOf("<article>") + "<article>".length);
  });

  test("selecting a tag while renaming an already-closed tag only replaces the tag name", async () => {
    const doc = "<sect>hello</sect>";
    const view = createView(doc, {
      cursor: 5,
      extensions: [
        html({ autoCloseTags: false }),
        htmlTagEditing("html"),
        autocompletion({ override: [htmlSmartCompletionSource], interactionDelay: 0 }),
      ],
    });
    const items = await triggerAndWaitCompletions(view);
    expect(items[0]?.label).toBe("section");
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("<section>hello</section>");
  });

  test("typing <a> directly inside <main> auto-closes to <a>|</a>", () => {
    const doc = "<main>\n  \n</main>";
    const view = createView(doc, { cursor: 9 });
    typeText(view, "<a>");
    expect(view.state.doc.toString()).toBe("<main>\n  <a></a>\n</main>");
    expect(view.state.selection.main.head).toBe(12);
  });

  test('attribute completion expands non-boolean attrs to attr="|" and keeps boolean attrs bare', async () => {
    const view = createView("<button cla></button>", {
      cursor: 11,
      extensions: [
        html({ autoCloseTags: false }),
        htmlTagEditing("html"),
        autocompletion({ override: [htmlSmartCompletionSource], interactionDelay: 0 }),
      ],
    });
    const items = await triggerAndWaitCompletions(view);
    expect(items.some((item) => item.label === "class")).toBe(true);
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('<button class=""></button>');

    const boolView = createView("<button disabl></button>", {
      cursor: 14,
      extensions: [
        html({ autoCloseTags: false }),
        htmlTagEditing("html"),
        autocompletion({ override: [htmlSmartCompletionSource], interactionDelay: 0 }),
      ],
    });
    const boolItems = await triggerAndWaitCompletions(boolView);
    expect(boolItems[0]?.label).toBe("disabled");
    expect(acceptCompletion(boolView)).toBe(true);
    expect(boolView.state.doc.toString()).toBe("<button disabled></button>");
  });

  test("preserves embedded <style> CSS completions and wires cleanly through loadCodeEditorCompletions", async () => {
    const styleState = EditorState.create({
      doc: "<style>body { col }</style>",
      extensions: [html({ autoCloseTags: false })],
    });
    const cssResult = await htmlSmartCompletionSource(new CompletionContext(styleState, 17, true));
    expect(cssResult).not.toBeNull();
    expect(cssResult?.options.some((o) => o.label === "color")).toBe(true);

    const completions = await loadCodeEditorCompletions("html", true);
    const view = createView("<main>\n  slack\n</main>", {
      cursor: 14,
      extensions: [html({ autoCloseTags: false }), htmlTagEditing("html"), completions.automatic],
    });
    const items = await triggerAndWaitCompletions(view);
    expect(items).toHaveLength(0);
  });

  test("CSS property completion expands 'property: |;' and filters unmatched words cleanly", async () => {
    const view = createView("body {\n  displ\n}", {
      cursor: 14,
      extensions: [css(), autocompletion({ override: [cssSmartCompletionSource], interactionDelay: 0 })],
    });
    const items = await triggerAndWaitCompletions(view);
    expect(items[0]?.label).toBe("display");
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("body {\n  display: ;\n}");
    expect(view.state.selection.main.head).toBe("body {\n  display: ".length);

    // Does not double `: ;` when editing an existing property name before `:`
    const existingView = createView("body {\n  col: red;\n}", {
      cursor: 12,
      extensions: [css(), autocompletion({ override: [cssSmartCompletionSource], interactionDelay: 0 })],
    });
    const existingItems = await triggerAndWaitCompletions(existingView);
    expect(existingItems[0]?.label).toBe("color");
    expect(acceptCompletion(existingView)).toBe(true);
    expect(existingView.state.doc.toString()).toBe("body {\n  color: red;\n}");

    // Unmatched word returns 0 completions (never dumps unrelated properties)
    const unmatchedView = createView("body {\n  zzzzzz\n}", {
      cursor: 15,
      extensions: [css(), autocompletion({ override: [cssSmartCompletionSource], interactionDelay: 0 })],
    });
    expect(await triggerAndWaitCompletions(unmatchedView)).toHaveLength(0);
  });

  test("symbol-backed languages suppress completions inside comments and strings and filter unmatched words", async () => {
    const pySource = symbolCompletionSource(LANGUAGE_DATA.python);

    const commentView = createView("# pri", {
      cursor: 5,
      extensions: [python(), autocompletion({ override: [pySource], interactionDelay: 0 })],
    });
    expect(await triggerAndWaitCompletions(commentView)).toHaveLength(0);

    const stringView = createView('msg = "pri"', {
      cursor: 10,
      extensions: [python(), autocompletion({ override: [pySource], interactionDelay: 0 })],
    });
    expect(await triggerAndWaitCompletions(stringView)).toHaveLength(0);

    const unmatchedView = createView("slack", {
      cursor: 5,
      extensions: [python(), autocompletion({ override: [pySource], interactionDelay: 0 })],
    });
    expect(await triggerAndWaitCompletions(unmatchedView)).toHaveLength(0);
  });
});

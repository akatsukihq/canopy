// @vitest-environment jsdom
import { CompletionContext } from "@codemirror/autocomplete";
import { openSearchPanel, searchPanelOpen } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  createCallableApply,
  shouldSkipCallParens,
  signatureHasZeroParams,
} from "../components/content/callableCompletion.ts";
import { loadCodeEditorCompletions } from "../components/content/codeEditorCompletions.ts";
import { formatSnippetPreview } from "../components/content/codeIntelligence.ts";
import { LANGUAGE_DATA } from "../components/content/codeLanguageData.ts";
import { symbolCompletionSource } from "../components/content/codeSymbols.ts";
import { mermaidCompletionSource } from "../components/content/mermaidCompletions.ts";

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
  for (const view of views.splice(0)) view.destroy();
  container.remove();
  for (const [name, descriptor] of Object.entries(rangeMeasurementDescriptors)) {
    if (descriptor) Object.defineProperty(Range.prototype, name, descriptor);
    else delete Range.prototype[name];
  }
});

function createView(doc, extensions = []) {
  const view = new EditorView({
    parent: container,
    state: EditorState.create({ doc, extensions }),
  });
  views.push(view);
  return view;
}

function applyCallable(doc, from, to, label, options) {
  const view = createView(doc);
  const apply = createCallableApply(label, options);
  expect(typeof apply).toBe("function");
  apply(view, { label }, from, to);
  return {
    doc: view.state.doc.toString(),
    cursor: view.state.selection.main.head,
  };
}

describe("signatureHasZeroParams", () => {
  test("recognizes zero-parameter signatures across languages", () => {
    expect(signatureHasZeroParams("Math.random(): number")).toBe(true);
    expect(signatureHasZeroParams("str.trim()")).toBe(true);
    expect(signatureHasZeroParams("readline() -> str")).toBe(true);
    expect(signatureHasZeroParams("println!()")).toBe(true);
    expect(signatureHasZeroParams("fn pop(&mut self) -> Option<T>")).toBe(true);
    expect(signatureHasZeroParams("fn len(&self) -> usize")).toBe(true);
    expect(signatureHasZeroParams("def clear(self) -> None")).toBe(true);
    expect(signatureHasZeroParams("long currentTimeMillis()")).toBe(true);
    expect(signatureHasZeroParams("func main()")).toBe(true);
    expect(signatureHasZeroParams("func (s *Server) Start() error")).toBe(true);
    expect(signatureHasZeroParams("int getchar(void)")).toBe(true);
    expect(signatureHasZeroParams("fn empty(   )")).toBe(true);
  });

  test("returns false for parameterized or non-callable signatures", () => {
    expect(signatureHasZeroParams("len(x)")).toBe(false);
    expect(signatureHasZeroParams("int printf(const char *format, ...)")).toBe(false);
    expect(signatureHasZeroParams("void free(void *ptr)")).toBe(false);
    expect(signatureHasZeroParams("fn push(&mut self, value: T)")).toBe(false);
    expect(signatureHasZeroParams("func (s *Server) Handle(req Request)")).toBe(false);
    expect(signatureHasZeroParams('println!("format", args...)')).toBe(false);
    expect(signatureHasZeroParams("math.pi: float")).toBe(false);
    expect(signatureHasZeroParams("class java.util.Scanner")).toBe(false);
    expect(signatureHasZeroParams("broken(unclosed")).toBe(false);
  });
});

describe("createCallableApply", () => {
  test("inserts () and places caret inside parens for callables with parameters", () => {
    const result = applyCallable("console.lo", 8, 10, "log");
    expect(result.doc).toBe("console.log()");
    expect(result.cursor).toBe("console.log(".length);
  });

  test("inserts () and places caret after parens for zero-arg callables", () => {
    const result = applyCallable("Math.ran", 5, 8, "random", { hasParams: false });
    expect(result.doc).toBe("Math.random()");
    expect(result.cursor).toBe("Math.random()".length);
  });

  test("does not duplicate parentheses when ( already follows on the same line", () => {
    const direct = applyCallable("foo(1, 2)", 0, 3, "bar");
    expect(direct.doc).toBe("bar(1, 2)");
    expect(direct.cursor).toBe(3);

    const spaced = applyCallable("foo (1)", 0, 3, "bar");
    expect(spaced.doc).toBe("bar (1)");
    expect(spaced.cursor).toBe(3);
  });

  test("still inserts () when ( is on a following line", () => {
    const result = applyCallable("foo\n(1)", 0, 3, "bar");
    expect(result.doc).toBe("bar()\n(1)");
    expect(result.cursor).toBe(4);
  });

  test.each([
    ["import { ma", 9, 11, "map", "import { map"],
    ["from math import sq", 17, 19, "sqrt", "from math import sqrt"],
    ["import fo", 7, 9, "foo", "import foo"],
    ["export { fn", 9, 11, "fnName", "export { fnName"],
  ])("skips () on import/export line %j", (doc, from, to, label, expected) => {
    const result = applyCallable(doc, from, to, label);
    expect(result.doc).toBe(expected);
    expect(result.cursor).toBe(expected.length);
  });

  test.each([
    ["function myF", 9, 12, "myFunc", "function myFunc"],
    ["async function run", 15, 18, "runTask", "async function runTask"],
    ["def my_f", 4, 8, "my_func", "def my_func"],
    ["async def my_f", 10, 14, "my_func", "async def my_func"],
    ["fn my_f", 3, 7, "my_func", "fn my_func"],
    ["func my_f", 5, 9, "my_func", "func my_func"],
    ["sub my_f", 4, 8, "my_func", "sub my_func"],
    ["class MyC", 6, 9, "MyClass", "class MyClass"],
    ["interface MyI", 10, 13, "MyInterface", "interface MyInterface"],
    ["type MyT", 5, 8, "MyType", "type MyType"],
    ["struct MyS", 7, 10, "MyStruct", "struct MyStruct"],
  ])("skips () on declaration line %j", (doc, from, to, label, expected) => {
    const result = applyCallable(doc, from, to, label);
    expect(result.doc).toBe(expected);
    expect(result.cursor).toBe(expected.length);
  });

  test("does not falsely skip () inside call expressions on export or one-line function lines", () => {
    const exported = applyCallable("export const x = Math.ran", 22, 25, "random", { hasParams: false });
    expect(exported.doc).toBe("export const x = Math.random()");
    expect(exported.cursor).toBe("export const x = Math.random()".length);

    const inlineBody = applyCallable("function foo() { return ba", 24, 26, "bar");
    expect(inlineBody.doc).toBe("function foo() { return bar()");
    expect(inlineBody.cursor).toBe("function foo() { return bar(".length);
  });

  test("preserves custom insertText verbatim when it already contains ( or $", () => {
    const withParens = applyCallable("con", 0, 3, "log", { insertText: "console.log(x)" });
    expect(withParens.doc).toBe("console.log(x)");
    expect(withParens.cursor).toBe("console.log(x)".length);

    const withSnippetVar = applyCallable("pr", 0, 2, "print", { insertText: "print($1)" });
    expect(withSnippetVar.doc).toBe("print($1)");
    expect(withSnippetVar.cursor).toBe("print($1)".length);

    const plainInsertText = applyCallable("lo", 0, 2, "log", { insertText: "customLog" });
    expect(plainInsertText.doc).toBe("customLog()");
    expect(plainInsertText.cursor).toBe("customLog(".length);
  });

  test("shouldSkipCallParens helper matches state expectations directly", () => {
    const state = EditorState.create({ doc: "foo(1)" });
    expect(shouldSkipCallParens(state, 0, 3)).toBe(true);
    const callState = EditorState.create({ doc: "const x = foo" });
    expect(shouldSkipCallParens(callState, 10, 13)).toBe(false);
  });
});

describe("symbolCompletionSource callable completion", () => {
  function runCompletion(data, doc, pos, label) {
    const source = symbolCompletionSource(data);
    const view = createView(doc);
    const context = new CompletionContext(view.state, pos, true, view);
    const result = source(context);
    expect(result).not.toBeNull();
    const option = result.options.find((item) => item.label === label);
    expect(option).toBeDefined();
    if (typeof option.apply === "function") {
      option.apply(view, option, result.from, pos);
    } else {
      const insert = option.apply ?? option.label;
      view.dispatch({
        changes: { from: result.from, to: pos, insert },
        selection: { anchor: result.from + insert.length },
      });
    }
    return {
      option,
      doc: view.state.doc.toString(),
      cursor: view.state.selection.main.head,
    };
  }

  test("Python builtin functions apply () with caret inside for parameterized builtins and after for 0-arg", () => {
    const python = LANGUAGE_DATA.python;
    const lenResult = runCompletion(python, "le", 2, "len");
    expect(lenResult.doc).toBe("len()");
    expect(lenResult.cursor).toBe(4);

    const printResult = runCompletion(python, "pri", 3, "print");
    expect(printResult.doc).toBe("print()");
    expect(printResult.cursor).toBe(6);

    const readlineResult = runCompletion(python, "sys.stdin.readl", 15, "readline");
    expect(readlineResult.doc).toBe("sys.stdin.readline()");
    expect(readlineResult.cursor).toBe("sys.stdin.readline()".length);
  });

  test("C builtin functions apply () with caret inside for printf and after for getchar(void)", () => {
    const c = LANGUAGE_DATA.c;
    const printfResult = runCompletion(c, "prin", 4, "printf");
    expect(printfResult.doc).toBe("printf()");
    expect(printfResult.cursor).toBe(7);

    const getcharResult = runCompletion(c, "getch", 5, "getchar");
    expect(getcharResult.doc).toBe("getchar()");
    expect(getcharResult.cursor).toBe("getchar()".length);
  });

  test("local Python functions place caret after () for 0-arg and inside () for parameterized", () => {
    const python = LANGUAGE_DATA.python;
    const sourceDoc = "def ping():\n    return 1\n\ndef add(a, b):\n    return a + b\n\n";

    const zeroArgDoc = `${sourceDoc}pi`;
    const zeroArg = runCompletion(python, zeroArgDoc, zeroArgDoc.length, "ping");
    expect(zeroArg.doc).toBe(`${sourceDoc}ping()`);
    expect(zeroArg.cursor).toBe(`${sourceDoc}ping()`.length);

    const multiArgDoc = `${sourceDoc}ad`;
    const multiArg = runCompletion(python, multiArgDoc, multiArgDoc.length, "add");
    expect(multiArg.doc).toBe(`${sourceDoc}add()`);
    expect(multiArg.cursor).toBe(`${sourceDoc}add(`.length);
  });

  test("non-function symbols (variable, class, keyword) do NOT add ()", () => {
    const python = LANGUAGE_DATA.python;
    const base = "class Greeter:\n    pass\n\ncount = 1\n";

    const varDoc = `${base}cou`;
    const varResult = runCompletion(python, varDoc, varDoc.length, "count");
    expect(varResult.option.apply).toBeUndefined();
    expect(varResult.doc).toBe(`${base}count`);

    const classDoc = `${base}Gre`;
    const classResult = runCompletion(python, classDoc, classDoc.length, "Greeter");
    expect(classResult.option.apply).toBeUndefined();
    expect(classResult.doc).toBe(`${base}Greeter`);

    const kwDoc = `${base}ret`;
    const kwResult = runCompletion(python, kwDoc, kwDoc.length, "return");
    expect(kwResult.option.apply).toBeUndefined();
    expect(kwResult.doc).toBe(`${base}return`);
  });
});

describe("IDE ergonomics across HTML, CSS, and non-IDE editors", () => {
  test("HTML and CSS IDE editors enable search panel while non-IDE editors do not", async () => {
    const htmlIde = await loadCodeEditorCompletions("html", true);
    const htmlView = createView("<div>hello</div>", [htmlIde.automatic]);
    expect(openSearchPanel(htmlView)).toBe(true);
    expect(searchPanelOpen(htmlView.state)).toBe(true);
    expect(htmlView.dom.querySelector(".cm-panel.cm-search")).not.toBeNull();

    const cssIde = await loadCodeEditorCompletions("css", true);
    const cssView = createView("body { color: red; }", [cssIde.automatic]);
    expect(openSearchPanel(cssView)).toBe(true);
    expect(searchPanelOpen(cssView.state)).toBe(true);

    const htmlPlain = await loadCodeEditorCompletions("html", false);
    const plainView = createView("<div>hello</div>", [htmlPlain.automatic]);
    expect(searchPanelOpen(plainView.state)).toBe(false);
    expect(plainView.dom.querySelector(".cm-panel.cm-search")).toBeNull();
  });

  test("snippet completions expose readable expanded previews in the info panel across languages", () => {
    expect(formatSnippetPreview("def ${1:name}(${2:args}):\n\t${}")).toBe("def name(args):\n  ");

    const pyView = createView("def");
    const pySource = symbolCompletionSource(LANGUAGE_DATA.python);
    const pyRes = pySource(new CompletionContext(pyView.state, 3, true, pyView));
    const pySnippet = pyRes?.options.find((o) => o.type === "snippet" && o.label === "def");
    expect(typeof pySnippet?.info).toBe("function");
    const pyNode = pySnippet.info(pySnippet);
    expect(pyNode?.textContent).toContain("def ");
    expect(pyNode?.textContent).not.toContain("${");

    const mmdView = createView("flow");
    const mmdRes = mermaidCompletionSource(new CompletionContext(mmdView.state, 4, true, mmdView));
    const mmdSnippet = mmdRes?.options.find((o) => o.label === "flowchart");
    expect(typeof mmdSnippet?.info).toBe("function");
    const mmdNode = mmdSnippet.info(mmdSnippet);
    expect(mmdNode?.textContent).toContain("flowchart TD");
    expect(mmdNode?.textContent).not.toContain("${");
  });
});

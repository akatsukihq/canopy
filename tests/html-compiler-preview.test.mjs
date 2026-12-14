import assert from "node:assert/strict";
import vm from "node:vm";

const { test } = await import(process.env.VITEST ? "vitest" : "node:test");

import { buildDocument, parseWebFiles, stringifyWebFiles, WEB_STARTER } from "../tools/html-compiler/files.ts";
import { resolvePreviewOrigin } from "../tools/html-compiler/previewOrigin.ts";

function extractConsoleBridge(doc) {
  const match = doc.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/i);
  assert.ok(match && match[1], "Expected buildDocument to include an inline console bridge script in <head>");
  return match[1];
}

function createBridgeSandbox() {
  const messages = [];
  const originalCalls = [];
  const listeners = new Map();

  const consoleStub = {};
  for (const method of ["log", "info", "warn", "error", "debug", "dir", "table", "clear"]) {
    consoleStub[method] = (...args) => {
      originalCalls.push({ method, args });
    };
  }

  const sandbox = {
    console: consoleStub,
    parent: {
      postMessage(payload, targetOrigin) {
        messages.push({ payload: structuredClone(payload), targetOrigin });
      },
    },
    window: {
      addEventListener(type, handler) {
        const list = listeners.get(type) ?? [];
        list.push(handler);
        listeners.set(type, list);
      },
    },
    document: { nodeType: 9, nodeName: "#document" },
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.document = sandbox.document;

  const context = vm.createContext(sandbox);
  const bridgeCode = extractConsoleBridge(buildDocument({ html: "", css: "", js: "" }));
  vm.runInContext(bridgeCode, context);

  return {
    context,
    messages,
    originalCalls,
    dispatch(type, event) {
      for (const handler of listeners.get(type) ?? []) {
        handler(event);
      }
    },
  };
}

test("resolvePreviewOrigin accepts isolated cross-site origins and normalizes paths", () => {
  assert.equal(
    resolvePreviewOrigin("https://canopy-compiler-preview.example.workers.dev/", "https://smarttools.lol"),
    "https://canopy-compiler-preview.example.workers.dev",
  );
  assert.equal(
    resolvePreviewOrigin("https://smarttools-preview.pages.dev/nested/path?foo=1", "https://www.smarttools.lol"),
    "https://smarttools-preview.pages.dev",
  );
  assert.equal(resolvePreviewOrigin("http://127.0.0.1:5001", "http://localhost:5000"), "http://127.0.0.1:5001");
});

test("resolvePreviewOrigin rejects same-origin, same-host, and subdomain origins", () => {
  assert.equal(resolvePreviewOrigin("https://smarttools.lol", "https://smarttools.lol"), null);
  assert.equal(resolvePreviewOrigin("https://www.smarttools.lol", "https://smarttools.lol"), null);
  assert.equal(resolvePreviewOrigin("https://preview.smarttools.lol", "https://smarttools.lol"), null);
  assert.equal(resolvePreviewOrigin("https://preview.smarttools.lol", "https://www.smarttools.lol"), null);
  assert.equal(resolvePreviewOrigin("https://smarttools.lol", "https://preview.smarttools.lol"), null);
  assert.equal(resolvePreviewOrigin("http://localhost:5001", "http://localhost:5000"), null);
  assert.equal(resolvePreviewOrigin("http://preview.localhost:5001", "http://localhost:5000"), null);
});

test("resolvePreviewOrigin rejects empty, malformed, non-HTTP, and HTTP-under-HTTPS origins", () => {
  assert.equal(resolvePreviewOrigin("", "https://smarttools.lol"), null);
  assert.equal(resolvePreviewOrigin("   ", "https://smarttools.lol"), null);
  assert.equal(resolvePreviewOrigin("not-a-url", "https://smarttools.lol"), null);
  assert.equal(resolvePreviewOrigin("javascript:alert(1)", "https://smarttools.lol"), null);
  assert.equal(resolvePreviewOrigin("data:text/html,hi", "https://smarttools.lol"), null);
  assert.equal(
    resolvePreviewOrigin("http://canopy-compiler-preview.example.workers.dev", "https://smarttools.lol"),
    null,
  );
});

test("parseWebFiles, stringifyWebFiles, and buildDocument remain compatible and embed the console bridge", () => {
  const serialized = stringifyWebFiles(WEB_STARTER);
  assert.deepEqual(parseWebFiles(serialized), WEB_STARTER);
  assert.deepEqual(parseWebFiles("not json"), { html: "", css: "", js: "" });

  const doc = buildDocument({
    html: "<div id='app'>Hi</div>",
    css: "body { color: red; }",
    js: "console.log('ok');",
  });
  assert.match(doc, /<!doctype html>/i);
  assert.ok(doc.includes("<div id='app'>Hi</div>"));
  assert.ok(doc.includes("body { color: red; }"));
  assert.ok(doc.includes("console.log('ok');"));

  const bridge = extractConsoleBridge(doc);
  assert.ok(bridge.includes("canopyConsoleClear"));
  assert.ok(bridge.includes("[Circular]"));
  assert.ok(bridge.includes("console.table"));
  assert.ok(bridge.includes('"dir"'));
});

test("console bridge safely formats circular objects, Errors, Maps, Sets, primitives, functions, and DOM nodes", () => {
  const { context, messages } = createBridgeSandbox();

  vm.runInContext(
    `
      const cyclic = { name: "root" };
      cyclic.self = cyclic;

      const err = new TypeError("bad input");
      const map = new Map([["a", 1], ["b", 2]]);
      const set = new Set([10, 20]);
      function greet() {}
      const fakeEl = { nodeType: 1, tagName: "DIV", id: "app", className: "card active" };

      console.log(cyclic);
      console.log(err);
      console.log(map, set);
      console.log(undefined, null, NaN, Infinity, 10n, Symbol("tok"), greet);
      console.dir(fakeEl);
      console.debug(window, document);
    `,
    context,
  );

  assert.equal(messages.length, 6);
  for (const entry of messages) {
    assert.equal(entry.targetOrigin, "*");
    assert.equal(entry.payload.canopyConsole, true);
  }

  assert.equal(messages[0].payload.level, "log");
  assert.ok(messages[0].payload.text.includes('name: "root"'));
  assert.ok(messages[0].payload.text.includes("self: [Circular]"));

  assert.equal(messages[1].payload.level, "log");
  assert.ok(messages[1].payload.text.startsWith("TypeError: bad input"));

  assert.equal(messages[2].payload.level, "log");
  assert.ok(messages[2].payload.text.includes('Map(2) { "a" => 1, "b" => 2 }'));
  assert.ok(messages[2].payload.text.includes("Set(2) { 10, 20 }"));

  assert.equal(messages[3].payload.level, "log");
  assert.equal(messages[3].payload.text, "undefined null NaN Infinity 10n Symbol(tok) [Function: greet]");

  assert.equal(messages[4].payload.level, "dir");
  assert.equal(messages[4].payload.text, "<div#app.card.active>");

  assert.equal(messages[5].payload.level, "debug");
  assert.equal(messages[5].payload.text, "[Window] [Document]");
});

test("console.clear emits canopyConsoleClear and calls original console.clear", () => {
  const { context, messages, originalCalls } = createBridgeSandbox();

  vm.runInContext(`console.clear();`, context);

  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].payload, { canopyConsoleClear: true });
  assert.equal(messages[0].targetOrigin, "*");
  assert.equal(
    originalCalls.some((call) => call.method === "clear"),
    true,
  );
});

test("console.table formats arrays and objects into readable tabular output with level info", () => {
  const { context, messages } = createBridgeSandbox();

  vm.runInContext(
    `
      console.table([{ a: 1, b: 2 }, { a: 3, b: 4 }]);
      console.table(42);
    `,
    context,
  );

  assert.equal(messages.length, 2);
  assert.equal(messages[0].payload.level, "info");
  const lines = messages[0].payload.text.split("\n");
  assert.equal(lines.length, 4);
  assert.match(lines[0], /\(index\)\s+\|\s+a\s+\|\s+b/);
  assert.match(lines[1], /-+\+-+\+-+/);
  assert.match(lines[2], /0\s+\|\s+1\s+\|\s+2/);
  assert.match(lines[3], /1\s+\|\s+3\s+\|\s+4/);

  assert.equal(messages[1].payload.level, "info");
  assert.equal(messages[1].payload.text, "42");
});

test("console bridge formats unhandledrejection and window error events safely", () => {
  const { context, messages, dispatch } = createBridgeSandbox();

  const cyclicReason = vm.runInContext(`const r = { code: 500 }; r.loop = r; r;`, context);
  dispatch("unhandledrejection", { reason: cyclicReason });
  dispatch("error", { error: new RangeError("out of bounds"), lineno: 12 });

  assert.equal(messages.length, 2);
  assert.equal(messages[0].payload.level, "error");
  assert.ok(messages[0].payload.text.startsWith("Unhandled promise rejection: "));
  assert.ok(messages[0].payload.text.includes("code: 500"));
  assert.ok(messages[0].payload.text.includes("[Circular]"));

  assert.equal(messages[1].payload.level, "error");
  assert.ok(messages[1].payload.text.includes("RangeError: out of bounds"));
  assert.ok(messages[1].payload.text.includes("(line 12)"));
});

test("console bridge caps deep structures so huge objects do not hang", () => {
  const { context, messages } = createBridgeSandbox();

  vm.runInContext(
    `
      let deep = { leaf: true };
      for (let i = 0; i < 20; i++) deep = { nested: deep };
      console.log(deep);
    `,
    context,
  );

  assert.equal(messages.length, 1);
  assert.ok(messages[0].payload.text.includes("[Object]"));
});

test("console bridge preserves full strings, arrays, objects, tables, and stack traces without trimming", () => {
  const { context, messages } = createBridgeSandbox();

  vm.runInContext(
    `
      const longStr = "x".repeat(12000);
      const longArr = Array.from({ length: 80 }, (_, i) => i);
      const wideObj = Object.fromEntries(Array.from({ length: 45 }, (_, i) => ["k" + i, "v".repeat(600)]));
      const err = new Error("boom");
      err.stack = "Error: boom\\n" + Array.from({ length: 8 }, (_, i) => "    at fn" + i + " (app.js:" + (i + 1) + ":1)").join("\\n");
      const longCell = "cell-".repeat(20) + "END";

      console.log(longStr);
      console.log(longArr);
      console.log(wideObj);
      console.error(err);
      console.table([{ col: longCell }]);
    `,
    context,
  );

  assert.equal(messages.length, 5);
  assert.equal(messages[0].payload.text.length, 12000);
  assert.ok(messages[1].payload.text.includes("79]"));
  assert.ok(!messages[1].payload.text.includes("more"));
  assert.ok(messages[2].payload.text.includes("k44:"));
  assert.ok(messages[2].payload.text.includes("v".repeat(600)));
  assert.ok(messages[3].payload.text.includes("at fn7 (app.js:8:1)"));
  assert.ok(messages[4].payload.text.includes("END"));
});

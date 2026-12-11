/// <reference lib="webworker" />
// TypeScript 5 language service for the JS/TS code editors. The app's own `typescript` is the native
// v7 compiler, which has no in-browser API, so the worker bundles the JS build under an alias.
import ts from "typescript-browser";

import type { TsRequest, TsResponse } from "./tsIntelligence";

const LIB_URL = `/code/vendor/typescript/${ts.version}/lib.json`;
const DEFAULT_LIB = "/lib.es2023.d.ts";
const SHIM = "/runtime.d.ts";
const JSX_SHIM = "/jsx-runtime.d.ts";
// Ambient JSX + React 19 typings for TSX/JSX editors so standard React code has zero false squiggles.
const JSX_SHIM_TEXT = `
declare namespace JSX {
  type Element = any;
  interface ElementAttributesProperty { props: {}; }
  interface ElementChildrenAttribute { children: {}; }
  interface IntrinsicAttributes { key?: string | number | bigint | null; }
  interface IntrinsicElements { [elemName: string]: any; }
}
declare var window: any;
declare var document: any;
declare var navigator: any;
declare var localStorage: any;
declare var sessionStorage: any;
declare function fetch(input: any, init?: any): Promise<any>;
declare function requestAnimationFrame(callback: (time: number) => void): number;
declare function cancelAnimationFrame(handle: number): void;
declare module "react/jsx-runtime" {
  export function jsx(type: any, props: any, key?: any): any;
  export function jsxs(type: any, props: any, key?: any): any;
  export const Fragment: any;
}
declare module "react" {
  export type ReactNode = any;
  export type ReactElement<P = any> = any;
  export type FC<P = {}> = (props: P & { children?: ReactNode }) => ReactNode;
  export type CSSProperties = Record<string, any>;
  export type ChangeEvent<T = any> = { target: T & { value: string; checked: boolean }; currentTarget: T & { value: string; checked: boolean }; preventDefault(): void; stopPropagation(): void };
  export type FormEvent<T = any> = { target: T; currentTarget: T; preventDefault(): void; stopPropagation(): void };
  export type MouseEvent<T = any> = { target: T; currentTarget: T; preventDefault(): void; stopPropagation(): void; clientX: number; clientY: number };
  export type KeyboardEvent<T = any> = { key: string; code: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; preventDefault(): void; stopPropagation(): void };
  export type RefObject<T> = { current: T };
  export type Dispatch<A> = (value: A) => void;
  export type SetStateAction<S> = S | ((prevState: S) => S);
  export function useState<S>(initialState: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  export function useState<S = undefined>(): [S | undefined, Dispatch<SetStateAction<S | undefined>>];
  export function useEffect(effect: () => void | (() => void), deps?: readonly any[]): void;
  export function useLayoutEffect(effect: () => void | (() => void), deps?: readonly any[]): void;
  export function useRef<T>(initialValue: T): RefObject<T>;
  export function useRef<T = undefined>(): RefObject<T | undefined>;
  export function useMemo<T>(factory: () => T, deps: readonly any[]): T;
  export function useCallback<T extends (...args: any[]) => any>(callback: T, deps: readonly any[]): T;
  export function useReducer<R extends (state: any, action: any) => any>(reducer: R, initialState: Parameters<R>[0]): [Parameters<R>[0], Dispatch<Parameters<R>[1]>];
  export function useContext<T>(context: any): T;
  export function createContext<T>(defaultValue: T): any;
  export function useId(): string;
  export function useTransition(): [boolean, (fn: () => void) => void];
  export function useDeferredValue<T>(value: T): T;
  export function memo<T>(component: T): T;
  export function forwardRef<T, P = {}>(render: (props: P, ref: RefObject<T | null>) => ReactNode): FC<P>;
  export const Fragment: any;
  export const StrictMode: any;
  export const Suspense: any;
  const React: any;
  export default React;
}
declare module "react-dom/client" {
  export function createRoot(container: any): { render(element: any): void; unmount(): void };
}
`;
// ponytail: loose Node/runtime globals instead of @types/node; bundle real typings if precise Node APIs matter.
const SHIM_TEXT = `
interface Console {
  /** Prints values to standard output, separated by spaces. */
  log(...data: any[]): void;
  /** Prints values to standard error. */
  error(...data: any[]): void;
  warn(...data: any[]): void;
  info(...data: any[]): void;
  debug(...data: any[]): void;
  /** Prints an array or object as a table. */
  table(tabularData: any, properties?: string[]): void;
  dir(item: any, options?: any): void;
  time(label?: string): void;
  timeEnd(label?: string): void;
}
declare var console: Console;
/** The running Node.js process: argv, env, stdin, stdout, exit(). */
declare var process: any;
declare var Buffer: any;
declare var module: any;
declare var exports: any;
declare var __dirname: string;
declare var __filename: string;
/** Loads a CommonJS module, such as require("fs") or require("readline"). */
declare function require(id: string): any;
declare function setTimeout(handler: (...args: any[]) => void, timeout?: number, ...args: any[]): number;
declare function clearTimeout(id?: number): void;
declare function setInterval(handler: (...args: any[]) => void, timeout?: number, ...args: any[]): number;
declare function clearInterval(id?: number): void;
declare function queueMicrotask(callback: () => void): void;
declare function structuredClone<T>(value: T): T;
declare module "*";
`;

let fileName = "/main.ts";
let useJsx = false;
let code = "";
let version = 0;
const libs = new Map<string, ts.IScriptSnapshot>([
  [SHIM, ts.ScriptSnapshot.fromString(SHIM_TEXT)],
  [JSX_SHIM, ts.ScriptSnapshot.fromString(JSX_SHIM_TEXT)],
]);
let service: ts.LanguageService | null = null;

function readSnapshot(path: string) {
  return path === fileName ? ts.ScriptSnapshot.fromString(code) : libs.get(path);
}

async function initialize(javascript: boolean, jsx: boolean) {
  useJsx = jsx;
  fileName = javascript ? (jsx ? "/main.jsx" : "/main.js") : jsx ? "/main.tsx" : "/main.ts";
  const response = await fetch(LIB_URL);
  if (!response.ok) throw new Error(`TypeScript libraries failed to load (${response.status})`);
  const files = (await response.json()) as Record<string, string>;
  for (const [name, text] of Object.entries(files)) libs.set(`/${name}`, ts.ScriptSnapshot.fromString(text));
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowJs: true,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    ...(jsx ? { jsx: ts.JsxEmit.ReactJSX } : {}),
  };
  const host: ts.LanguageServiceHost = {
    getCompilationSettings: () => options,
    getScriptFileNames: () => (useJsx ? [fileName, SHIM, JSX_SHIM] : [fileName, SHIM]),
    getScriptVersion: (path) => (path === fileName ? String(version) : "0"),
    getScriptSnapshot: readSnapshot,
    getCurrentDirectory: () => "/",
    getDefaultLibFileName: () => DEFAULT_LIB,
    fileExists: (path) => path === fileName || libs.has(path),
    readFile: (path) => {
      const snapshot = readSnapshot(path);
      return snapshot?.getText(0, snapshot.getLength());
    },
  };
  service = ts.createLanguageService(host, ts.createDocumentRegistry());
}

const text = ts.displayPartsToString;

function documentation(parts?: ts.SymbolDisplayPart[], tags?: ts.JSDocTagInfo[]) {
  const lines = [text(parts)];
  for (const tag of tags ?? []) lines.push(`@${tag.name} ${text(tag.text)}`.trim());
  return lines.filter(Boolean).join("\n\n");
}

const COMPLETION_TYPES: Partial<Record<string, string>> = {
  function: "function",
  "local function": "function",
  method: "method",
  constructor: "class",
  class: "class",
  "local class": "class",
  interface: "interface",
  type: "type",
  enum: "enum",
  "enum member": "enum",
  module: "namespace",
  keyword: "keyword",
  const: "constant",
  property: "property",
  getter: "property",
  setter: "property",
  parameter: "variable",
  let: "variable",
  var: "variable",
  "local var": "variable",
};

const MAX_COMPLETION_ENTRIES = 300;

function matchesSubsequence(label: string, query: string): boolean {
  let qi = 0;
  for (let i = 0; i < label.length && qi < query.length; i++) {
    if (label.charCodeAt(i) === query.charCodeAt(qi)) qi++;
  }
  return qi === query.length;
}

function handle(request: TsRequest): unknown {
  if (!service) return null;
  switch (request.type) {
    case "update":
      code = request.code;
      version += 1;
      return null;
    case "complete": {
      const result = service.getCompletionsAtPosition(fileName, request.pos, {
        includeCompletionsWithInsertText: true,
        includeCompletionsWithSnippetText: false,
      });
      if (!result) return null;
      const prefix = (request.prefix ?? "").toLowerCase();
      let entries = result.entries;
      if (prefix) {
        entries = entries.filter((entry) => matchesSubsequence(entry.name.toLowerCase(), prefix));
      }
      let truncated = false;
      if (entries.length > MAX_COMPLETION_ENTRIES) {
        truncated = true;
        entries = [...entries]
          .sort((a, b) => {
            if (prefix) {
              const aStarts = a.name.toLowerCase().startsWith(prefix) ? 0 : 1;
              const bStarts = b.name.toLowerCase().startsWith(prefix) ? 0 : 1;
              if (aStarts !== bStarts) return aStarts - bStarts;
            }
            return a.sortText.localeCompare(b.sortText) || a.name.localeCompare(b.name);
          })
          .slice(0, MAX_COMPLETION_ENTRIES);
      }
      return {
        entries: entries.map((entry) => ({
          label: entry.name,
          type: COMPLETION_TYPES[entry.kind] ?? "text",
          sortText: entry.sortText,
          insertText: entry.insertText,
          source: entry.source,
        })),
        truncated,
      };
    }
    case "completionDetails": {
      const details = service.getCompletionEntryDetails(
        fileName,
        request.pos,
        request.name,
        undefined,
        request.source,
        undefined,
        undefined,
      );
      return details
        ? { signature: text(details.displayParts), docs: documentation(details.documentation, details.tags) }
        : null;
    }
    case "hover": {
      const info = service.getQuickInfoAtPosition(fileName, request.pos);
      if (!info) return null;
      return {
        from: info.textSpan.start,
        to: info.textSpan.start + info.textSpan.length,
        signature: text(info.displayParts),
        docs: documentation(info.documentation, info.tags),
      };
    }
    case "definition": {
      const target = service
        .getDefinitionAtPosition(fileName, request.pos)
        ?.find((entry) => entry.fileName === fileName);
      return target ? target.textSpan.start : null;
    }
    case "signature": {
      const help = service.getSignatureHelpItems(fileName, request.pos, undefined);
      const item = help?.items[help.selectedItemIndex];
      if (!help || !item) return null;
      const separator = text(item.separatorDisplayParts);
      return {
        prefix: text(item.prefixDisplayParts),
        params: item.parameters.map((parameter) => ({
          label: text(parameter.displayParts),
          docs: text(parameter.documentation),
        })),
        separator,
        suffix: text(item.suffixDisplayParts),
        // Parameter docs already show beside the active parameter.
        docs: documentation(
          item.documentation,
          item.tags.filter((tag) => tag.name !== "param"),
        ),
        active: help.argumentIndex,
      };
    }
    case "diagnostics":
      return [...service.getSyntacticDiagnostics(fileName), ...service.getSemanticDiagnostics(fileName)].flatMap(
        (diagnostic) =>
          diagnostic.start === undefined
            ? []
            : [
                {
                  from: diagnostic.start,
                  to: diagnostic.start + (diagnostic.length ?? 0),
                  message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
                  severity:
                    diagnostic.category === ts.DiagnosticCategory.Error
                      ? "error"
                      : diagnostic.category === ts.DiagnosticCategory.Warning
                        ? "warning"
                        : "info",
                },
              ],
      );
    default:
      return null;
  }
}

let ready: Promise<void> | null = null;

self.onmessage = async (event: MessageEvent<TsRequest>) => {
  const request = event.data;
  let response: TsResponse;
  try {
    if (request.type === "init") {
      ready ??= initialize(request.javascript, Boolean(request.jsx));
      await ready;
      response = { id: request.id, result: null };
    } else {
      await ready;
      response = { id: request.id, result: handle(request) };
    }
  } catch (error) {
    response = { id: request.id, error: error instanceof Error ? error.message : String(error) };
  }
  if (request.id !== 0) self.postMessage(response);
};

import { autocompletion, closeBrackets, closeBracketsKeymap, type CompletionSource } from "@codemirror/autocomplete";
import { indentWithTab } from "@codemirror/commands";
import { lintKeymap } from "@codemirror/lint";
import {
  highlightSelectionMatches,
  search,
  searchKeymap,
  selectNextOccurrence,
  selectSelectionMatches,
} from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

const COMPLETION_OPTIONS = { activateOnTypingDelay: 100, maxRenderedOptions: 50, icons: true };
const TS_LANGUAGES: Partial<Record<string, { readonly javascript: boolean; readonly jsx: boolean }>> = {
  js: { javascript: true, jsx: false },
  javascript: { javascript: true, jsx: false },
  jsx: { javascript: true, jsx: true },
  ts: { javascript: false, jsx: false },
  typescript: { javascript: false, jsx: false },
  tsx: { javascript: false, jsx: true },
};

const COMPLETION_LANGUAGES = new Set([
  "js",
  "javascript",
  "jsx",
  "ts",
  "typescript",
  "tsx",
  "html",
  "xml",
  "css",
  "sql",
  "mermaid",
  "python",
  "c",
  "cpp",
  "java",
  "csharp",
  "kotlin",
  "go",
  "rust",
  "ruby",
  "php",
  "bash",
  "sh",
  "shell",
]);

type CompletionExtensions = { automatic: Extension; manual: Extension };
const loadedCompletions = new Map<string, Promise<CompletionExtensions>>();

const IDE_FALLBACK_EXTENSIONS: Extension = [
  highlightSelectionMatches({ highlightWordAroundCursor: true, minSelectionLength: 2, wholeWords: true }),
  EditorView.clickAddsSelectionRange.of((event) => event.altKey),
  keymap.of([
    { key: "Mod-d", run: selectNextOccurrence, preventDefault: true },
    { key: "Mod-Shift-l", run: selectSelectionMatches, preventDefault: true },
    indentWithTab,
  ]),
];

async function build(language: string, ide: boolean): Promise<CompletionExtensions> {
  const support: Extension[] = [closeBrackets(), keymap.of([...closeBracketsKeymap, ...lintKeymap])];
  if (ide) support.push(search(), keymap.of(searchKeymap));
  // Other languages (JSON, YAML, Markdown...) only get quote/bracket auto-closing (plus IDE search/multi-cursor when `ide` is enabled).
  if (!COMPLETION_LANGUAGES.has(language)) {
    if (ide) support.push(IDE_FALLBACK_EXTENSIONS);
    return { automatic: support, manual: support };
  }
  // `override` replaces the grammar's own suggestions when a richer source exists.
  let override: CompletionSource[] | undefined;
  let hasIdeExtensions = false;
  if (language === "mermaid") {
    const { mermaidCompletionSource } = await import("./mermaidCompletions");
    support.push(EditorState.languageData.of(() => [{ autocomplete: mermaidCompletionSource }]));
  }
  if (language === "html" || language === "css") {
    const { cssSmartCompletionSource, htmlSmartCompletionSource } = await import("./webCompletions");
    override = [language === "html" ? htmlSmartCompletionSource : cssSmartCompletionSource];
  }
  const tsConfig = TS_LANGUAGES[language];
  if (ide && tsConfig !== undefined) {
    const { tsIntelligence } = await import("./tsIntelligence");
    const service = tsIntelligence(tsConfig.javascript, tsConfig.jsx);
    support.push(service.extension);
    override = [service.completion];
    hasIdeExtensions = true;
  }
  if (ide && (language === "css" || language === "html")) {
    const { cssLint, htmlLint } = await import("./webLint");
    support.push(language === "css" ? cssLint : htmlLint);
  }
  if (ide) {
    const { syntaxLintFor } = await import("./codeSyntaxLint");
    const lint = syntaxLintFor(language);
    if (lint) support.push(lint);
  }
  const { LANGUAGE_DATA } = await import("./codeLanguageData");
  const data = LANGUAGE_DATA[language];
  if (data) {
    const [{ symbolCompletionSource, documentWordSource, createSymbolProvider }, { ideExtensions }] = await Promise.all(
      [import("./codeSymbols"), import("./codeIntelligence")],
    );
    override = [symbolCompletionSource(data), documentWordSource(data)];
    if (ide) {
      support.push(ideExtensions(() => createSymbolProvider(data)));
      hasIdeExtensions = true;
    }
  }
  if (ide && !hasIdeExtensions) support.push(IDE_FALLBACK_EXTENSIONS);
  return {
    automatic: [...support, autocompletion({ ...COMPLETION_OPTIONS, override })],
    manual: [...support, autocompletion({ ...COMPLETION_OPTIONS, override, activateOnTyping: false })],
  };
}

/**
 * Imported only after page load and idle, when an editable editor is focused. `ide` adds hover docs,
 * go-to-definition, signature help and (for JS/TS) a TypeScript language-service worker.
 */
export function loadCodeEditorCompletions(language: string, ide = false): Promise<CompletionExtensions> {
  const key = `${language}:${ide}`;
  let loading = loadedCompletions.get(key);
  if (!loading) {
    loading = build(language, ide).catch((error: unknown) => {
      loadedCompletions.delete(key);
      throw error;
    });
    loadedCompletions.set(key, loading);
  }
  return loading;
}

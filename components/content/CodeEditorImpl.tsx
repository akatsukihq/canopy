"use client";

import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { Annotation, Compartment, EditorState, type Extension, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  WidgetType,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder as editorPlaceholder,
  rectangularSelection,
  type ViewUpdate,
} from "@codemirror/view";
import {
  HighlightStyle,
  bracketMatching,
  codeFolding,
  foldKeymap,
  foldGutter,
  foldedRanges,
  indentOnInput,
  syntaxHighlighting,
  unfoldEffect,
} from "@codemirror/language";
import { SearchQuery } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import { ChevronDown, ChevronRight, createElement as createIcon } from "lucide";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { CodeEditorHandle, CodeEditorProps } from "./CodeEditor";
import { loadCodeEditorLanguage } from "./codeEditorLanguages";
import { scheduleEditorFeatures } from "./deferredEditorFeatures";
import { indentGuides } from "./indentGuides";
import { placeholderChipsExtension } from "./placeholderChips";
import { rainbowBrackets } from "./rainbowBrackets";
import { createRunActions } from "./codeEditorRunActions";

const EMPTY_EXTENSION: Extension = [];
const EXTERNAL_CHANGE = Annotation.define<boolean>();
// Keep the editing core independent of UIW/basicSetup, which eagerly imports autocomplete.
const BASIC_EXTENSIONS = [
  highlightSpecialChars(),
  history(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  bracketMatching(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightActiveLineGutter(),
  keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap]),
];

const AUTO_COMPLETION_MAX_LENGTH = 100_000;
type CompletionExtensions = Awaited<ReturnType<typeof import("./codeEditorCompletions").loadCodeEditorCompletions>>;

function colorAlpha(color: string): number {
  const normalized = color.trim().toLowerCase();
  if (!normalized || normalized === "transparent") return 0;
  const slashIndex = normalized.lastIndexOf("/");
  if (slashIndex !== -1) {
    const raw = normalized.slice(slashIndex + 1, normalized.lastIndexOf(")")).trim();
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return 1;
    return Math.max(0, Math.min(1, raw.endsWith("%") ? parsed / 100 : parsed));
  }
  const legacyAlpha = /^(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,\s*([^)]+)\)$/.exec(normalized);
  if (legacyAlpha) {
    const parsed = Number.parseFloat(legacyAlpha[1]);
    return Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 1;
  }
  if (normalized.startsWith("color-mix(") && normalized.includes("transparent")) return 0.5;
  return 1;
}

function resolveSurfaceBackground(element: HTMLElement): { backgroundColor: string; backgroundImage: string } {
  const view = element.ownerDocument.defaultView;
  if (!view) return { backgroundColor: "var(--background)", backgroundImage: "none" };
  const layers: string[] = [];
  let base = "var(--background)";
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    const bg = view.getComputedStyle(current).backgroundColor;
    const alpha = colorAlpha(bg);
    if (alpha <= 0) continue;
    if (alpha >= 1) {
      base = bg;
      break;
    }
    layers.push(`linear-gradient(${bg}, ${bg})`);
  }
  return {
    backgroundColor: base,
    backgroundImage: layers.length > 0 ? layers.join(", ") : "none",
  };
}

class ColorPreviewWidget extends WidgetType {
  constructor(readonly color: string) {
    super();
  }

  eq(other: ColorPreviewWidget) {
    return this.color === other.color;
  }

  toDOM(view: EditorView) {
    const swatch = view.dom.ownerDocument.createElement("span");
    swatch.className = "cm-colorPreview";
    swatch.style.backgroundColor = this.color;
    swatch.setAttribute("aria-hidden", "true");
    return swatch;
  }
}

const colorPreviewMatcher = new MatchDecorator({
  regexp: /#[\da-f]{3,8}/gi,
  decorate(add, from, to, match, view) {
    const color = match[0];
    if (![4, 5, 7, 9].includes(color.length)) return;
    const before = view.state.doc.sliceString(Math.max(0, from - 1), from);
    const after = view.state.doc.sliceString(to, Math.min(view.state.doc.length, to + 1));
    if (/[\p{L}\p{N}_#-]/u.test(before) || /[\p{L}\p{N}_#-]/u.test(after)) return;
    add(from, from, Decoration.widget({ widget: new ColorPreviewWidget(color), side: -1 }));
  },
});

const colorPreviewExtension = ViewPlugin.fromClass(
  class {
    decorations;
    constructor(view: EditorView) {
      this.decorations = colorPreviewMatcher.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = colorPreviewMatcher.updateDeco(update, this.decorations);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const foldingExtensions = [
  foldGutter({
    markerDOM(open) {
      const marker = document.createElement("span");
      marker.append(
        createIcon(open ? ChevronDown : ChevronRight, { width: "14", height: "14", "aria-hidden": "true" }),
      );
      return marker;
    },
  }),
  codeFolding({
    placeholderDOM(_view, onclick) {
      const placeholder = document.createElement("button");
      placeholder.type = "button";
      placeholder.className = "cm-foldPlaceholder";
      placeholder.textContent = "…";
      placeholder.setAttribute("aria-label", "Expand folded code");
      placeholder.setAttribute("aria-expanded", "false");
      placeholder.onclick = onclick;
      return placeholder;
    },
  }),
];

const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    minHeight: "0",
    backgroundColor: "transparent",
    color: "var(--foreground)",
    "--code-guide": "color-mix(in srgb, var(--muted-foreground) 13%, transparent)",
    "--code-guide-active": "color-mix(in srgb, var(--primary) 35%, transparent)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    height: "100%",
    overflow: "auto",
    overscrollBehavior: "contain",
    fontFamily: "var(--font-mono)",
    fontSize: "var(--text-code, 0.75rem)",
    lineHeight: "var(--text-code--line-height, 1.55)",
  },
  ".cm-content": { padding: "18px 0", caretColor: "var(--foreground)" },
  ".cm-line": { padding: "0 16px 0 4px" },
  ".cm-gutters": {
    backgroundColor: "var(--cm-gutter-bg, transparent)",
    backgroundImage: "var(--cm-gutter-bg-image, none)",
    color: "var(--muted-foreground)",
    border: "none",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--muted) 55%, transparent)" },
  ".cm-activeLine:has(.cm-placeholder)": { backgroundColor: "transparent" },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in srgb, var(--muted) 75%, transparent)",
    color: "var(--foreground)",
  },
  ".cm-scroller:has(.cm-placeholder) .cm-activeLineGutter": {
    backgroundColor: "transparent",
    color: "var(--muted-foreground)",
  },
  ".cm-panels": {
    backgroundColor: "var(--card)",
    color: "var(--foreground)",
    borderColor: "var(--border)",
  },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--border)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-panel.cm-search": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "6px",
    padding: "8px 32px 8px 12px",
    fontFamily: "var(--font-sans, sans-serif)",
    fontSize: "0.75rem",
    lineHeight: "1.4",
  },
  ".cm-panel.cm-search br": { flexBasis: "100%", height: "0" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": { margin: "0" },
  ".cm-panel.cm-search label": {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    color: "var(--muted-foreground)",
    fontSize: "0.75rem",
    cursor: "pointer",
  },
  ".cm-panel.cm-search input[type=checkbox]": { accentColor: "var(--primary)", margin: "0" },
  ".cm-panel.cm-search .cm-textfield": {
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
    border: "1px solid var(--border)",
    borderRadius: "6px",
    padding: "4px 8px",
    fontSize: "0.75rem",
    lineHeight: "1.4",
    outline: "none",
  },
  ".cm-panel.cm-search .cm-textfield:focus": {
    borderColor: "var(--primary)",
    boxShadow: "0 0 0 1px var(--primary)",
  },
  ".cm-panel.cm-search .cm-button": {
    backgroundColor: "var(--muted)",
    backgroundImage: "none",
    color: "var(--foreground)",
    border: "1px solid var(--border)",
    borderRadius: "6px",
    padding: "4px 8px",
    fontSize: "0.75rem",
    lineHeight: "1.4",
    cursor: "pointer",
  },
  ".cm-panel.cm-search .cm-button:hover": {
    backgroundColor: "var(--accent)",
    borderColor: "var(--primary)",
  },
  ".cm-panel.cm-search .cm-button:active": {
    backgroundColor: "var(--accent)",
    backgroundImage: "none",
  },
  ".cm-panel.cm-search .cm-button:focus-visible, .cm-panel.cm-search [name=close]:focus-visible": {
    outline: "2px solid var(--ring)",
    outlineOffset: "1px",
  },
  ".cm-panel.cm-search [name=close]": {
    top: "6px",
    right: "8px",
    width: "22px",
    height: "22px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: "4px",
    color: "var(--muted-foreground)",
    backgroundColor: "transparent",
    cursor: "pointer",
  },
  ".cm-panel.cm-search [name=close]:hover": {
    color: "var(--foreground)",
    backgroundColor: "var(--muted)",
  },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "30px", padding: "0 0 0 16px" },
  ".cm-run-gutter .cm-gutterElement": { padding: "0 2px 0 6px", display: "flex", alignItems: "center" },
  ".cm-foldGutter": { paddingLeft: "8px" },
  ".cm-lineNumbers + .cm-foldGutter": { paddingLeft: "3px" },
  ".cm-foldGutter .cm-gutterElement": { padding: "0 2px" },
  ".cm-foldGutter span": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "18px",
    height: "14px",
    padding: "0",
    verticalAlign: "middle",
    borderRadius: "4px",
  },
  ".cm-foldGutter span:hover": { color: "var(--foreground)", backgroundColor: "var(--accent)" },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--accent)",
    color: "var(--primary)",
    border: "1px solid var(--border)",
    borderRadius: "4px",
    padding: "0 5px",
    font: "inherit",
    lineHeight: "1",
  },
  ".cm-foldPlaceholder:hover": { borderColor: "var(--primary)" },
  ".cm-foldPlaceholder:focus-visible": { outline: "2px solid var(--ring)", outlineOffset: "2px" },
  ".cm-placeholder": { color: "var(--muted-foreground)" },
  ".cm-colorPreview": {
    display: "inline-block",
    width: "0.85em",
    height: "0.85em",
    marginRight: "0.3em",
    verticalAlign: "-0.05em",
    border: "1px solid var(--muted-foreground)",
    borderRadius: "1px",
    boxSizing: "border-box",
  },
  ".cm-placeholderChip": {
    backgroundColor: "var(--accent)",
    color: "var(--primary)",
    borderRadius: "4px",
    padding: "0 4px",
    font: "inherit",
    cursor: "default",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "6px",
    boxShadow: "0 8px 24px -6px rgb(0 0 0 / 0.14), 0 2px 6px -2px rgb(0 0 0 / 0.08)",
    overflow: "hidden",
  },
  ".cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)", fontSize: "var(--text-code, 0.75rem)" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
  ".cm-completionIcon": {
    display: "inline-block",
    width: "1.1em",
    paddingRight: "0.5em",
    textAlign: "center",
    fontFamily: "ui-serif, Georgia, Cambria, 'Times New Roman', serif",
    fontStyle: "italic",
    fontWeight: "500",
    fontSize: "0.95em",
    lineHeight: "1",
    opacity: "0.65",
    boxSizing: "content-box",
  },
  ".cm-completionIcon-function:after, .cm-completionIcon-method:after": { content: "'f'" },
  ".cm-completionIcon-class:after": { content: "'c'" },
  ".cm-completionIcon-interface:after": { content: "'i'" },
  ".cm-completionIcon-variable:after": { content: "'x'" },
  ".cm-completionIcon-constant:after": { content: "'C'" },
  ".cm-completionIcon-type:after": { content: "'t'" },
  ".cm-completionIcon-enum:after": { content: "'e'" },
  ".cm-completionIcon-property:after": { content: "'p'" },
  ".cm-completionIcon-keyword:after": { content: "'k'" },
  ".cm-completionIcon-namespace:after": { content: "'n'" },
  ".cm-completionIcon-snippet:after": { content: "'s'" },
  ".cm-completionIcon-text:after": { content: "'a'", fontSize: "inherit", verticalAlign: "baseline" },
  ".cm-completionDetail": { marginLeft: "1em", fontStyle: "normal", color: "var(--muted-foreground)" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "600", color: "var(--primary)" },
  ".cm-tooltip.cm-completionInfo": { padding: "0", maxWidth: "min(480px, 60vw)" },
  ".cm-tooltip.cm-completionInfo.cm-completionInfo-right": { marginLeft: "4px" },
  ".cm-tooltip.cm-completionInfo.cm-completionInfo-left": { marginRight: "4px" },
  ".cm-ide-info": {
    display: "grid",
    gap: "6px",
    maxWidth: "min(560px, 70vw)",
    maxHeight: "320px",
    overflow: "auto",
    padding: "8px 10px",
    fontSize: "0.8125rem",
    lineHeight: "1.5",
  },
  ".cm-ide-code": {
    display: "block",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    fontFamily: "var(--font-mono)",
    fontSize: "var(--text-code, 0.75rem)",
  },
  ".cm-ide-note": { color: "var(--muted-foreground)", fontSize: "0.75rem" },
  ".cm-ide-docs": { whiteSpace: "pre-wrap", borderTop: "1px solid var(--border)", paddingTop: "6px" },
  ".cm-ide-docs code": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.92em",
    backgroundColor: "var(--accent)",
    borderRadius: "3px",
    padding: "0 3px",
  },
  ".cm-ide-activeParam": { fontWeight: "700", textDecoration: "underline", textUnderlineOffset: "3px" },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--primary) 12%, transparent)" },
  ".cm-tooltip-lint": { padding: "0" },
  ".cm-diagnostic": { padding: "6px 10px", fontSize: "0.8125rem" },
  ".cm-lintRange-error": {
    backgroundImage: "none",
    textDecoration: "underline wavy var(--destructive)",
    textUnderlineOffset: "3px",
  },
  ".cm-lintRange-warning": {
    backgroundImage: "none",
    textDecoration: "underline wavy var(--warning)",
    textUnderlineOffset: "3px",
  },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "var(--accent)",
  },
  ".cm-matchingBracket": { backgroundColor: "var(--accent)", outline: "1px solid var(--input)" },
  ".cm-searchMatch": { backgroundColor: "var(--warning-soft)" },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "var(--accent)",
    outline: "1px solid var(--primary)",
  },
  ".cm-searchMatchLine": { backgroundColor: "var(--accent)" },
  ".cm-errorLine": {
    backgroundColor: "var(--destructive-soft)",
    boxShadow: "inset 2px 0 0 var(--destructive)",
  },
  ".cm-yaml-scalar, .cm-yaml-scalar span": { color: "var(--warning)" },
  ".cm-rainbow-0": { color: "var(--syntax-bracket-1)" },
  ".cm-rainbow-1": { color: "var(--syntax-bracket-2)" },
  ".cm-rainbow-2": { color: "var(--syntax-bracket-3)" },
  ".cm-rainbow-3": { color: "var(--syntax-bracket-4)" },
  ".cm-rainbow-4": { color: "var(--syntax-bracket-5)" },
  ".cm-rainbow-5": { color: "var(--syntax-bracket-6)" },
});

function createEditorHighlighting(dataKeys: boolean, yamlContent = false) {
  return syntaxHighlighting(
    // Token roles follow VS Code's default themes: control flow, calls, types and constants each read
    // differently while sharing the app's syntax palette.
    HighlightStyle.define([
      { tag: [tags.keyword, tags.tagName, tags.self, tags.definitionKeyword, tags.modifier], color: "var(--primary)" },
      {
        tag: [tags.controlKeyword, tags.moduleKeyword, tags.processingInstruction, tags.macroName],
        color: "var(--syntax-bracket-5)",
      },
      { tag: [tags.variableName, tags.attributeName], color: "var(--foreground)" },
      { tag: tags.propertyName, color: dataKeys ? "var(--primary)" : "var(--foreground)" },
      {
        tag: [
          tags.function(tags.variableName),
          tags.function(tags.propertyName),
          tags.function(tags.definition(tags.variableName)),
        ],
        color: "var(--syntax-bracket-3)",
      },
      { tag: [tags.typeName, tags.className, tags.namespace], color: "var(--syntax-bracket-4)" },
      { tag: [tags.standard(tags.typeName), tags.standard(tags.variableName)], color: "var(--syntax-bracket-4)" },
      { tag: [tags.string, tags.regexp, tags.monospace, tags.character], color: "var(--syntax-string)" },
      { tag: tags.escape, color: "var(--syntax-bracket-5)" },
      { tag: tags.content, color: yamlContent ? "var(--syntax-string)" : "var(--foreground)" },
      { tag: tags.labelName, color: yamlContent ? "var(--syntax-bracket-2)" : "var(--foreground)" },
      {
        tag: [tags.number, tags.bool, tags.null, tags.atom],
        color: dataKeys ? "var(--warning)" : "var(--syntax-bracket-1)",
      },
      { tag: tags.constant(tags.variableName), color: "var(--syntax-bracket-1)" },
      { tag: tags.comment, color: "var(--muted-foreground)", fontStyle: "italic" },
      { tag: tags.meta, color: "var(--muted-foreground)" },
      { tag: [tags.heading, tags.link], color: "var(--primary)" },
      { tag: tags.strong, fontWeight: "600" },
      { tag: tags.emphasis, fontStyle: "italic" },
      { tag: tags.invalid, color: "var(--validation)" },
    ]),
  );
}

const codeHighlighting = createEditorHighlighting(false);
const jsonHighlighting = createEditorHighlighting(true);
const yamlHighlighting = createEditorHighlighting(true, true);

function createSearchHighlighting(queryText: string, activeMatch: CodeEditorProps["activeMatch"]) {
  const query = new SearchQuery({ search: queryText, literal: true });
  if (!query.valid) return EMPTY_EXTENSION;
  const matchMark = Decoration.mark({ class: "cm-searchMatch" });
  const activeMark = Decoration.mark({ class: "cm-searchMatch cm-searchMatch-selected" });

  function decorate(view: EditorView) {
    const ranges: Range<Decoration>[] = [];
    let previousEnd = -1;
    for (const visible of view.visibleRanges) {
      const from = Math.max(0, visible.from - queryText.length);
      const to = Math.min(view.state.doc.length, visible.to + queryText.length);
      const cursor = query.getCursor(view.state, from, to);
      for (let match = cursor.next(); !match.done && ranges.length < 5_000; match = cursor.next()) {
        const { from: start, to: end } = match.value;
        if (end <= visible.from || start >= visible.to || start < previousEnd) continue;
        const mark = start === activeMatch?.from && end === activeMatch.to ? activeMark : matchMark;
        ranges.push(mark.range(start, end));
        previousEnd = end;
      }
    }
    if (activeMatch && activeMatch.from >= 0 && activeMatch.from <= view.state.doc.length) {
      const line = view.state.doc.lineAt(activeMatch.from);
      ranges.push(Decoration.line({ class: "cm-searchMatchLine" }).range(line.from));
    }
    return Decoration.set(ranges, true);
  }

  return ViewPlugin.fromClass(
    class {
      decorations;
      constructor(view: EditorView) {
        this.decorations = decorate(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) this.decorations = decorate(update.view);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}

function createErrorLineExtension(errorLine: number | null | undefined): Extension {
  if (typeof errorLine !== "number" || !Number.isInteger(errorLine) || errorLine < 1) {
    return EMPTY_EXTENSION;
  }
  const lineDecoration = Decoration.line({ class: "cm-errorLine" });
  const targetLine = errorLine;

  function decorate(view: EditorView) {
    if (targetLine > view.state.doc.lines) return Decoration.none;
    const line = view.state.doc.line(targetLine);
    return Decoration.set([lineDecoration.range(line.from)]);
  }

  return ViewPlugin.fromClass(
    class {
      decorations;
      constructor(view: EditorView) {
        this.decorations = decorate(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged) this.decorations = decorate(update.view);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}

export default function CodeEditorImpl({
  value,
  language,
  onChange,
  id,
  disabled = false,
  readOnly = false,
  required = false,
  maxLength,
  placeholder,
  showLineNumbers = true,
  colorPreviews = false,
  placeholderChips = false,
  wrap = "soft",
  onCaretChange,
  onScroll,
  editorRef,
  scrollRef,
  searchQuery = "",
  activeMatch,
  ide = false,
  runActions,
  editorTheme: colorTheme,
  errorLine,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const coreCompartment = useMemo(() => new Compartment(), []);
  const languageCompartment = useMemo(() => new Compartment(), []);
  const completionCompartment = useMemo(() => new Compartment(), []);
  const searchCompartment = useMemo(() => new Compartment(), []);
  const wrapCompartment = useMemo(() => new Compartment(), []);
  const errorLineCompartment = useMemo(() => new Compartment(), []);
  const [view, setView] = useState<EditorView | null>(null);
  const [focused, setFocused] = useState(false);
  // IDE editors also load on pointer entry so hover docs work before the first click.
  const [engaged, setEngaged] = useState(false);
  const [loadedLanguage, setLoadedLanguage] = useState<{ name: string; extension: Extension } | null>(null);
  const [loadedCompletion, setLoadedCompletion] = useState<{
    name: string;
    extensions: CompletionExtensions;
  } | null>(null);
  const callbacks = useRef({ onChange, onCaretChange, onScroll, maxLength });
  callbacks.current = { onChange, onCaretChange, onScroll, maxLength };
  const runActionsRef = useRef(runActions);
  runActionsRef.current = runActions;
  const hasRunActions = Boolean(runActions);
  const runActionsExtension = useMemo(
    () => (hasRunActions ? createRunActions(() => runActionsRef.current!) : EMPTY_EXTENSION),
    [hasRunActions],
  );
  const languageName = language.trim().toLowerCase();
  const languageExtension = loadedLanguage?.name === languageName ? loadedLanguage.extension : EMPTY_EXTENSION;
  const isReadOnly = readOnly || disabled || !onChange;
  // Suggestions are optional: editing works before their deferred import resolves.
  const completionExtension =
    isReadOnly || loadedCompletion?.name !== languageName
      ? EMPTY_EXTENSION
      : value.length > AUTO_COMPLETION_MAX_LENGTH
        ? loadedCompletion.extensions.manual
        : loadedCompletion.extensions.automatic;
  const searchHighlighting = useMemo(
    () => createSearchHighlighting(searchQuery, activeMatch),
    [searchQuery, activeMatch?.from, activeMatch?.to],
  );

  useEffect(() => {
    let active = true;
    // Native language packages can themselves import autocomplete. Defer the whole
    // language boundary until after page load, not just the completion extension.
    const cancel = scheduleEditorFeatures(() => {
      loadCodeEditorLanguage(languageName).then(
        (extension) => {
          if (active) setLoadedLanguage({ name: languageName, extension });
        },
        () => {
          if (active) setLoadedLanguage({ name: languageName, extension: EMPTY_EXTENSION });
        },
      );
    });
    return () => {
      active = false;
      cancel();
    };
  }, [languageName]);

  useEffect(() => {
    if (!(focused || engaged) || isReadOnly || loadedCompletion?.name === languageName) return;
    let active = true;
    const cancel = scheduleEditorFeatures(() => {
      import("./codeEditorCompletions")
        .then(({ loadCodeEditorCompletions }) => loadCodeEditorCompletions(languageName, ide))
        .then((extensions) => {
          if (active) setLoadedCompletion({ name: languageName, extensions });
        })
        // A failed optional chunk must not interrupt typing; a later focus retries.
        .catch(() => {});
    });
    return () => {
      active = false;
      cancel();
    };
  }, [focused, engaged, ide, isReadOnly, languageName, loadedCompletion?.name]);

  const horizontalScrollRef = useRef(false);
  const syncGutterBackground = useCallback((currentView: EditorView, force = false) => {
    const scrolled = currentView.scrollDOM.scrollLeft !== 0;
    if (!scrolled) {
      if (!horizontalScrollRef.current && !force) return;
      horizontalScrollRef.current = false;
      currentView.dom.style.removeProperty("--cm-gutter-bg");
      currentView.dom.style.removeProperty("--cm-gutter-bg-image");
      return;
    }
    if (horizontalScrollRef.current && !force) return;
    horizontalScrollRef.current = true;
    const { backgroundColor, backgroundImage } = resolveSurfaceBackground(currentView.dom);
    currentView.dom.style.setProperty("--cm-gutter-bg", backgroundColor);
    currentView.dom.style.setProperty("--cm-gutter-bg-image", backgroundImage);
  }, []);

  const interactionExtensions = useMemo(
    () => [
      EditorState.transactionFilter.of((transaction) => {
        const limit = callbacks.current.maxLength;
        if (
          transaction.docChanged &&
          !transaction.annotation(EXTERNAL_CHANGE) &&
          !transaction.isUserEvent("undo") &&
          !transaction.isUserEvent("redo") &&
          limit !== undefined &&
          limit >= 0 &&
          transaction.newDoc.length > limit &&
          transaction.newDoc.length > transaction.startState.doc.length
        ) {
          return [];
        }
        return transaction;
      }),
      EditorView.domEventHandlers({
        scroll(event, currentView) {
          if (event.target === currentView.scrollDOM) {
            syncGutterBackground(currentView);
            callbacks.current.onScroll?.(currentView.scrollDOM);
          }
        },
        focus(_event, currentView) {
          if (horizontalScrollRef.current) syncGutterBackground(currentView, true);
        },
        blur(_event, currentView) {
          if (horizontalScrollRef.current) syncGutterBackground(currentView, true);
        },
      }),
    ],
    [syncGutterBackground],
  );

  const wrapExtension = wrap === "off" ? EMPTY_EXTENSION : EditorView.lineWrapping;
  const languageBundle = useMemo(
    () => [
      languageName === "json"
        ? jsonHighlighting
        : languageName === "yaml" || languageName === "yml"
          ? yamlHighlighting
          : codeHighlighting,
      languageExtension,
      ...(languageName === "csv" || languageName === "tsv" ? [] : [indentGuides]),
    ],
    [languageName, languageExtension],
  );
  const coreExtensions = useMemo(() => {
    const contentAttributes: Record<string, string> = {
      role: "textbox",
      "aria-multiline": "true",
      "aria-readonly": String(isReadOnly),
      "aria-disabled": String(disabled),
      "aria-required": String(required),
      tabindex: disabled ? "-1" : "0",
      spellcheck: "false",
      autocapitalize: "off",
      autocorrect: "off",
    };
    if (id) contentAttributes.id = id;
    if (ariaLabel) contentAttributes["aria-label"] = ariaLabel;
    if (ariaLabelledBy) contentAttributes["aria-labelledby"] = ariaLabelledBy;
    if (ariaDescribedBy) contentAttributes["aria-describedby"] = ariaDescribedBy;
    if (ariaInvalid !== undefined) contentAttributes["aria-invalid"] = String(ariaInvalid);
    return [
      ...(colorPreviews ? [colorPreviewExtension] : []),
      ...(placeholderChips ? [placeholderChipsExtension] : []),
      rainbowBrackets,
      interactionExtensions,
      EditorView.contentAttributes.of(contentAttributes),
      EditorState.readOnly.of(isReadOnly),
      EditorView.editable.of(!disabled),
      ...(placeholder ? [editorPlaceholder(placeholder)] : []),
      ...(showLineNumbers ? [lineNumbers()] : []),
      runActionsExtension,
      ...(hasRunActions ? [] : [foldingExtensions]),
    ];
  }, [
    id,
    isReadOnly,
    disabled,
    required,
    placeholder,
    ariaLabel,
    ariaLabelledBy,
    ariaDescribedBy,
    ariaInvalid,
    interactionExtensions,
    showLineNumbers,
    colorPreviews,
    placeholderChips,
    runActionsExtension,
    hasRunActions,
  ]);

  const reportCaret = useCallback((currentView: EditorView) => {
    const head = currentView.state.selection.main.head;
    const line = currentView.state.doc.lineAt(head);
    callbacks.current.onCaretChange?.({ line: line.number, column: head - line.from + 1 });
  }, []);

  const lastDocValueRef = useRef(value);
  const handleUpdate = useCallback(
    (update: ViewUpdate) => {
      if (update.selectionSet || update.docChanged || update.focusChanged) reportCaret(update.view);
      if (update.focusChanged) {
        setFocused(update.view.hasFocus);
        if (horizontalScrollRef.current) syncGutterBackground(update.view, true);
      }
      if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(EXTERNAL_CHANGE))) {
        const nextValue = update.state.doc.toString();
        lastDocValueRef.current = nextValue;
        callbacks.current.onChange?.(nextValue);
      }
    },
    [reportCaret, syncGutterBackground],
  );
  const initialEditor = useRef({
    value,
    coreExtensions,
    languageBundle,
    completionExtension,
    searchHighlighting,
    wrapExtension,
    errorLine,
  });
  const appliedRef = useRef<{
    view: EditorView | null;
    core: Extension;
    language: Extension;
    completion: Extension;
    search: Extension;
    wrap: Extension;
    errorLine: number | null | undefined;
  }>({
    view: null,
    core: coreExtensions,
    language: languageBundle,
    completion: completionExtension,
    search: searchHighlighting,
    wrap: wrapExtension,
    errorLine,
  });
  useLayoutEffect(() => {
    if (!containerRef.current) return;
    horizontalScrollRef.current = false;
    const init = initialEditor.current;
    lastDocValueRef.current = init.value;
    const currentView = new EditorView({
      parent: containerRef.current,
      doc: init.value,
      extensions: [
        BASIC_EXTENSIONS,
        editorTheme,
        EditorView.updateListener.of(handleUpdate),
        coreCompartment.of(init.coreExtensions),
        languageCompartment.of(init.languageBundle),
        completionCompartment.of(init.completionExtension),
        searchCompartment.of(init.searchHighlighting),
        wrapCompartment.of(init.wrapExtension),
        errorLineCompartment.of(createErrorLineExtension(init.errorLine)),
      ],
    });
    appliedRef.current = {
      view: currentView,
      core: init.coreExtensions,
      language: init.languageBundle,
      completion: init.completionExtension,
      search: init.searchHighlighting,
      wrap: init.wrapExtension,
      errorLine: init.errorLine,
    };
    setView(currentView);
    return () => {
      horizontalScrollRef.current = false;
      appliedRef.current.view = null;
      currentView.destroy();
    };
  }, [
    coreCompartment,
    languageCompartment,
    completionCompartment,
    searchCompartment,
    wrapCompartment,
    errorLineCompartment,
    handleUpdate,
  ]);

  useEffect(() => {
    if (!view || appliedRef.current.view !== view) return;
    const effects = [];
    let gutterMayChange = false;
    if (appliedRef.current.core !== coreExtensions) {
      appliedRef.current.core = coreExtensions;
      effects.push(coreCompartment.reconfigure(coreExtensions));
      gutterMayChange = true;
    }
    if (appliedRef.current.language !== languageBundle) {
      appliedRef.current.language = languageBundle;
      effects.push(languageCompartment.reconfigure(languageBundle));
    }
    if (appliedRef.current.completion !== completionExtension) {
      appliedRef.current.completion = completionExtension;
      effects.push(completionCompartment.reconfigure(completionExtension));
    }
    if (appliedRef.current.search !== searchHighlighting) {
      appliedRef.current.search = searchHighlighting;
      effects.push(searchCompartment.reconfigure(searchHighlighting));
    }
    if (appliedRef.current.wrap !== wrapExtension) {
      appliedRef.current.wrap = wrapExtension;
      effects.push(wrapCompartment.reconfigure(wrapExtension));
      gutterMayChange = true;
    }
    if (appliedRef.current.errorLine !== errorLine) {
      appliedRef.current.errorLine = errorLine;
      effects.push(errorLineCompartment.reconfigure(createErrorLineExtension(errorLine)));
    }
    if (effects.length === 0) return;
    view.dispatch({ effects });
    if (gutterMayChange) syncGutterBackground(view);
  }, [
    view,
    coreCompartment,
    coreExtensions,
    languageCompartment,
    languageBundle,
    completionCompartment,
    completionExtension,
    searchCompartment,
    searchHighlighting,
    wrapCompartment,
    wrapExtension,
    errorLineCompartment,
    errorLine,
    syncGutterBackground,
  ]);

  useEffect(() => {
    if (!view || !horizontalScrollRef.current) return;
    syncGutterBackground(view, true);
  }, [view, colorTheme, syncGutterBackground]);

  useEffect(() => {
    if (!view || value === lastDocValueRef.current) return;
    lastDocValueRef.current = value;
    if (value === view.state.doc.toString()) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: EXTERNAL_CHANGE.of(true),
    });
  }, [view, value]);

  useImperativeHandle<CodeEditorHandle | null, CodeEditorHandle | null>(
    editorRef,
    () =>
      view
        ? {
            focus: () => view.focus(),
            insertText(text) {
              view.dispatch(view.state.replaceSelection(text), { userEvent: "input", scrollIntoView: true });
              view.focus();
            },
            scrollDOM: view.scrollDOM,
            scrollToLine(lineNumber, column = 1) {
              const line = view.state.doc.line(
                Math.max(1, Math.min(view.state.doc.lines, Math.trunc(lineNumber) || 1)),
              );
              const position = line.from + Math.max(0, Math.min(line.length, Math.trunc(column) - 1 || 0));
              view.dispatch({
                selection: { anchor: position },
                effects: EditorView.scrollIntoView(position, { y: "center" }),
              });
            },
          }
        : null,
    [view],
  );

  useEffect(() => {
    if (!view) return;
    reportCaret(view);
    if (!scrollRef) return;
    if (typeof scrollRef !== "function") {
      scrollRef.current = view.scrollDOM;
      return () => {
        scrollRef.current = null;
      };
    }
    const cleanup = scrollRef(view.scrollDOM);
    return () => {
      if (typeof cleanup === "function") cleanup();
      else scrollRef(null);
    };
  }, [view, scrollRef, reportCaret]);

  useEffect(() => {
    if (!view || !activeMatch) return;
    const from = Math.max(0, Math.min(view.state.doc.length, activeMatch.from));
    const to = Math.max(from, Math.min(view.state.doc.length, activeMatch.to));
    const unfoldEffects: ReturnType<typeof unfoldEffect.of>[] = [];
    foldedRanges(view.state).between(from, to, (foldFrom, foldTo) => {
      if (foldFrom < to && foldTo > from) unfoldEffects.push(unfoldEffect.of({ from: foldFrom, to: foldTo }));
    });
    view.dispatch({
      effects: [...unfoldEffects, EditorView.scrollIntoView(from, { y: "center" })],
    });
  }, [view, activeMatch?.from, activeMatch?.to, value]);

  return (
    <div
      className="h-full min-h-0 min-w-0 flex-1"
      onPointerEnter={ide && !engaged ? () => setEngaged(true) : undefined}
      ref={containerRef}
    />
  );
}

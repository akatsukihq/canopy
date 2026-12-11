import {
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
  snippet,
} from "@codemirror/autocomplete";
import { cssCompletionSource, cssLanguage } from "@codemirror/lang-css";
import { htmlCompletionSource, htmlLanguage } from "@codemirror/lang-html";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { renderInfo } from "./codeIntelligence";

const HTML_VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const HTML_BOOLEAN_ATTRS = new Set([
  "allowfullscreen",
  "async",
  "autofocus",
  "autoplay",
  "checked",
  "controls",
  "default",
  "defer",
  "disabled",
  "download",
  "formnovalidate",
  "hidden",
  "inert",
  "ismap",
  "itemscope",
  "loop",
  "multiple",
  "muted",
  "nomodule",
  "novalidate",
  "open",
  "playsinline",
  "readonly",
  "required",
  "reversed",
  "scoped",
  "selected",
]);

/**
 * VS Code / Emmet-style tag bodies (without the leading `<`) for tags with standard attributes.
 * All other paired tags default to `${tag}>${}</${tag}>` and void tags default to `${tag}>`.
 */
const TAG_BODY_SNIPPETS: Record<string, { template: string; preview: string }> = {
  a: { template: 'a href="${1}">${2}</a>', preview: '<a href=""></a>' },
  abbr: { template: 'abbr title="${1}">${2}</abbr>', preview: '<abbr title=""></abbr>' },
  area: { template: 'area shape="${1}" coords="${2}" href="${3}" alt="${4}">', preview: "<area ...>" },
  audio: { template: 'audio src="${1}" controls>${2}</audio>', preview: '<audio src="" controls></audio>' },
  base: { template: 'base href="${1}">', preview: '<base href="">' },
  form: { template: 'form action="${1}">${2}</form>', preview: '<form action=""></form>' },
  iframe: { template: 'iframe src="${1}">${2}</iframe>', preview: '<iframe src=""></iframe>' },
  img: { template: 'img src="${1}" alt="${2}">', preview: '<img src="" alt="">' },
  input: { template: 'input type="${1:text}">', preview: '<input type="text">' },
  label: { template: 'label for="${1}">${2}</label>', preview: '<label for=""></label>' },
  link: { template: 'link rel="stylesheet" href="${1}">', preview: '<link rel="stylesheet" href="">' },
  source: { template: 'source src="${1}" type="${2}">', preview: '<source src="" type="">' },
  video: { template: 'video src="${1}" controls>${2}</video>', preview: '<video src="" controls></video>' },
};

const NON_MARKUP_NODES = new Set([
  "Comment",
  "DoctypeDecl",
  "ProcessingInst",
  "ScriptText",
  "StyleText",
  "TextareaText",
]);

const BARE_WORD_RE = /[A-Za-z][A-Za-z0-9-]*/;
const VALID_TAG_RE = /^\/?[:\-\.\w\u00b7-\uffff]*$/;

function getTagSnippetSpec(tagName: string): { bodyTemplate: string; preview: string } {
  const lower = tagName.toLowerCase();
  const custom = TAG_BODY_SNIPPETS[lower];
  if (custom) {
    return { bodyTemplate: custom.template, preview: custom.preview };
  }
  if (HTML_VOID_TAGS.has(lower)) {
    return { bodyTemplate: `${tagName}>`, preview: `<${tagName}>` };
  }
  return { bodyTemplate: `${tagName}>\${}</${tagName}>`, preview: `<${tagName}></${tagName}>` };
}

function createSnippetApply(template: string, consumeTrailingGt: boolean) {
  const runSnippet = snippet(template);
  return (view: EditorView, completion: Completion, from: number, to: number) => {
    const end = consumeTrailingGt && view.state.doc.sliceString(to, to + 1) === ">" ? to + 1 : to;
    runSnippet(view, completion, from, end);
  };
}

function createCloseTagApply(insertWithoutGt: string) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const hasTrailingGt = view.state.doc.sliceString(to, to + 1) === ">";
    const end = hasTrailingGt ? to + 1 : to;
    const text = `${insertWithoutGt}>`;
    view.dispatch({
      changes: { from, to: end, insert: text },
      selection: EditorSelection.cursor(from + text.length),
      userEvent: "input.complete",
      scrollIntoView: true,
    });
  };
}

function isInsideNonMarkup(node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>): boolean {
  for (let cur: typeof node | null = node; cur; cur = cur.parent) {
    if (NON_MARKUP_NODES.has(cur.name)) return true;
  }
  return false;
}

function shouldExpandFullOpenTag(
  state: CompletionContext["state"],
  node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>,
  pos: number,
): boolean {
  let openTag: typeof node | null = null;
  for (let cur: typeof node | null = node; cur; cur = cur.parent) {
    if (cur.name === "OpenTag" || cur.name === "SelfClosingTag") {
      openTag = cur;
      break;
    }
    if (cur.name === "Element" || cur.name === "Document") break;
  }
  if (!openTag) return true;
  if (openTag.name === "SelfClosingTag") return false;
  if (openTag.getChild("Attribute")) return false;

  // If the user is editing a tag that already has a matching closing tag (e.g. `<di|>hi</div>`),
  // replace only the tag name so linked auto-rename stays clean without inserting a duplicate closing tag.
  const element = openTag.parent;
  if (element?.name === "Element" && element.lastChild?.name === "CloseTag") {
    return false;
  }

  // Also avoid expanding full tag if non-whitespace content already exists between cursor and `>`.
  const afterCursor = state.doc.sliceString(pos, Math.min(openTag.to, pos + 32));
  if (/^[^\s>]/.test(afterCursor)) return false;

  return true;
}

function buildTagOption(
  state: CompletionContext["state"],
  tagName: string,
  options: { includeOpeningLt: boolean; consumeTrailingGt: boolean; boost?: number },
): Completion {
  const { bodyTemplate, preview } = getTagSnippetSpec(tagName);
  const template = options.includeOpeningLt ? `<${bodyTemplate}` : bodyTemplate;
  const note = HTML_VOID_TAGS.has(tagName.toLowerCase()) ? "HTML void element" : "HTML element";
  return {
    label: tagName,
    type: "type",
    boost: options.boost,
    info: () => renderInfo(state, preview, undefined, note),
    apply: createSnippetApply(template, options.consumeTrailingGt),
  };
}

function buildCloseOption(label: string, insertWithoutGt: string, boost?: number): Completion {
  return {
    label,
    type: "type",
    boost,
    apply: createCloseTagApply(insertWithoutGt),
  };
}

/**
 * VS Code-grade CSS completion source:
 * - Expands selected CSS properties to `property: |;` (unless `:` already follows on the line).
 * - Preserves `@codemirror/lang-css` value, pseudo-class, variable, tag, and at-rule completions.
 */
export async function cssSmartCompletionSource(context: CompletionContext): Promise<CompletionResult | null> {
  const result = await cssCompletionSource(context);
  if (!result) return null;

  const { state, pos } = context;
  const lineAfter = state.doc.sliceString(pos, state.doc.lineAt(pos).to);
  const hasColonAfter = /^\s*:/.test(lineAfter);
  const hasSemicolonAfter = /^\s*;/.test(lineAfter);

  return {
    ...result,
    options: result.options.map((option) => {
      if (option.type !== "property" || typeof option.apply === "function") return option;
      if (hasColonAfter) {
        return { ...option, apply: option.label };
      }
      return {
        ...option,
        info: option.info ?? (() => renderInfo(state, `${option.label}: ;`, undefined, "CSS property")),
        apply: createSnippetApply(hasSemicolonAfter ? `${option.label}: \${}` : `${option.label}: \${};`, false),
      };
    }),
  };
}

async function delegateEmbeddedCompletion(context: CompletionContext): Promise<CompletionResult | null> {
  if (cssLanguage.isActiveAt(context.state, context.pos, -1)) {
    return cssSmartCompletionSource(context);
  }
  const sources = context.state.languageDataAt<CompletionSource>("autocomplete", context.pos);
  for (const source of sources) {
    if (
      typeof source !== "function" ||
      source === htmlCompletionSource ||
      source === htmlSmartCompletionSource ||
      source === cssCompletionSource ||
      source === cssSmartCompletionSource
    ) {
      continue;
    }
    const result = await source(context);
    if (result && result.options.length > 0) return result;
  }
  return null;
}

function enhanceAttributeCompletions(state: CompletionContext["state"], result: CompletionResult): CompletionResult {
  const endPos = result.to ?? state.selection.main.head;
  const hasEqualsAfter = /^\s*=/.test(state.doc.sliceString(endPos, endPos + 8));
  if (hasEqualsAfter) return result;
  return {
    ...result,
    options: result.options.map((option) => {
      if (option.type !== "property" || option.apply) return option;
      if (HTML_BOOLEAN_ATTRS.has(option.label.toLowerCase())) return option;
      return {
        ...option,
        apply: createSnippetApply(`${option.label}="\${}"`, false),
      };
    }),
  };
}

function enhanceCloseTagCompletions(result: CompletionResult): CompletionResult {
  return {
    ...result,
    options: result.options.map((option) => {
      const cleanName = option.label.replace(/>$/, "");
      return buildCloseOption(option.label, cleanName, option.boost);
    }),
  };
}

/**
 * VS Code-grade HTML completion source:
 * - Filters bare words properly on Ctrl+Space (never dumps all `<a` tags for `slack`, never produces `a<a`).
 * - Expands selected tags into full opening + closing elements (or void tags) both from bare words and `<tag`.
 * - Preserves `@codemirror/lang-html` parent-child schema, attribute completions, and embedded `<style>`/`<script>` completions.
 */
export async function htmlSmartCompletionSource(context: CompletionContext): Promise<CompletionResult | null> {
  const { state, pos } = context;

  // Inside embedded <script>, <style>, onclick="...", or style="...", delegate to the embedded language's completions.
  if (!htmlLanguage.isActiveAt(state, pos, -1)) {
    return delegateEmbeddedCompletion(context);
  }

  const tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
  const node = tree.resolveInner(pos, -1);
  if (isInsideNonMarkup(node)) return null;

  // 1. Inside an opening tag name or right after `<` (e.g. `<|`, `<|>`, `<a|`, `<a|>`).
  if (
    node.name === "StartTag" ||
    node.name === "IncompleteTag" ||
    (node.name === "TagName" && (!node.parent || !/CloseTag$/.test(node.parent.name)))
  ) {
    const base = htmlCompletionSource(context);
    if (!base) return null;

    const expandFull = shouldExpandFullOpenTag(state, node, pos);
    const options: Completion[] = base.options.map((option) => {
      if (option.label.startsWith("/")) {
        return buildCloseOption(option.label, option.label.replace(/>$/, ""), option.boost);
      }
      if (!expandFull) return option;
      return buildTagOption(state, option.label, {
        includeOpeningLt: false,
        consumeTrailingGt: true,
        boost: option.boost,
      });
    });

    return {
      from: base.from,
      to: base.to,
      options,
      validFor: VALID_TAG_RE,
    };
  }

  // 2. Inside a closing tag (`</|`, `</d|>`, `</main|`).
  if (
    node.name === "StartCloseTag" ||
    node.name === "IncompleteCloseTag" ||
    (node.name === "TagName" && node.parent && /CloseTag$/.test(node.parent.name))
  ) {
    const base = htmlCompletionSource(context);
    return base ? enhanceCloseTagCompletions(base) : null;
  }

  // 3. Attribute names and values (`<div cla|>`, `<a target="|">`).
  if (
    node.name === "OpenTag" ||
    node.name === "SelfClosingTag" ||
    node.name === "AttributeName" ||
    node.name === "Is" ||
    node.name === "AttributeValue" ||
    node.name === "UnquotedAttributeValue"
  ) {
    const base = htmlCompletionSource(context);
    if (!base) return null;
    if (node.name === "OpenTag" || node.name === "SelfClosingTag" || node.name === "AttributeName") {
      return enhanceAttributeCompletions(state, base);
    }
    return base;
  }

  // 4. HTML markup text / element / document context (bare word or explicit Ctrl+Space without `<`).
  if (!context.explicit) return null;

  const base = htmlCompletionSource(context);
  if (!base) return null;

  const word = context.matchBefore(BARE_WORD_RE);
  const charBeforeWord = word && word.from > 0 ? state.doc.sliceString(word.from - 1, word.from) : "";
  const validWord = word && charBeforeWord !== "<" && charBeforeWord !== "/" && charBeforeWord !== "&" ? word : null;

  const options: Completion[] = [];
  for (const option of base.options) {
    if (option.label.startsWith("</")) {
      // Only suggest closing tags on empty explicit Ctrl+Space, not when filtering a typed tag name like `slack`.
      if (!validWord) {
        options.push(option);
      }
      continue;
    }
    const tagName = option.label.startsWith("<") ? option.label.slice(1) : option.label;
    if (!tagName) continue;
    options.push(
      buildTagOption(state, tagName, {
        includeOpeningLt: true,
        consumeTrailingGt: false,
        boost: option.boost,
      }),
    );
  }

  if (options.length === 0) return null;

  return {
    from: validWord ? validWord.from : pos,
    to: pos,
    options,
    validFor: /^[A-Za-z][A-Za-z0-9-]*$/,
  };
}

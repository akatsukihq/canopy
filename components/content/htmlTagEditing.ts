import { ensureSyntaxTree, getIndentUnit, indentString, language, syntaxTree } from "@codemirror/language";
import {
  Annotation,
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  StateField,
  type Text,
  type Transaction,
} from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

export type HtmlTagEditingMode = "html" | "xml";

type SyntaxTree = ReturnType<typeof syntaxTree>;
type SyntaxNode = SyntaxTree["topNode"];

interface EmptyTagPair {
  openPos: number;
  closePos: number;
}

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

const HTML_RAW_TEXT_TAGS = new Set(["script", "style", "textarea"]);
const ALWAYS_NON_MARKUP_NODES = new Set(["ScriptText", "StyleText", "TextareaText"]);
const TAG_CONTAINER_NODES = new Set(["OpenTag", "CloseTag", "SelfClosingTag", "MismatchedCloseTag"]);
const SKIP_AUTO_CLOSE_LT_NEXT_RE = /^[A-Za-z0-9_>/]$/;
const TAG_NAME_EDIT_CHARS_RE = /^[A-Za-z0-9:._-]*$/;
const HTML_TAG_NAME_RE = /^[A-Za-z][A-Za-z0-9:._-]*$/;
const XML_TAG_NAME_RE = /^[A-Za-z_][A-Za-z0-9:._-]*$/;
const EMPTY_PAIR_SCAN_LIMIT = 20_000;
const LOCAL_PARSE_LOOKAHEAD = 8_000;

const LINKED_TAG_EDIT = Annotation.define<boolean>();
const SET_EMPTY_TAG_PAIR = Annotation.define<EmptyTagPair | null>();

function getTree(state: EditorState, upto?: number): SyntaxTree {
  const target = upto === undefined ? state.doc.length : Math.min(state.doc.length, upto);
  return ensureSyntaxTree(state, target, 35) ?? syntaxTree(state);
}

function isValidTagName(name: string, mode: HtmlTagEditingMode): boolean {
  return (mode === "html" ? HTML_TAG_NAME_RE : XML_TAG_NAME_RE).test(name);
}

function tagNamesEqual(a: string, b: string, mode: HtmlTagEditingMode): boolean {
  return mode === "html" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isVoidTag(name: string, mode: HtmlTagEditingMode): boolean {
  return mode === "html" && HTML_VOID_TAGS.has(name.toLowerCase());
}

function getTagName(doc: Text, tagNode: SyntaxNode | null): string {
  const nameNode = tagNode?.getChild("TagName");
  return nameNode ? doc.sliceString(nameNode.from, nameNode.to) : "";
}

function getElementName(doc: Text, elementNode: SyntaxNode | null): string {
  if (!elementNode || elementNode.name !== "Element") return "";
  const first = elementNode.firstChild;
  if (!first || first.name !== "OpenTag") return "";
  return getTagName(doc, first);
}

function isSelfClosingOpenTag(doc: Text, openTag: SyntaxNode): boolean {
  if (openTag.name === "SelfClosingTag") return true;
  if (openTag.getChild("SelfClosingEndTag") || openTag.getChild("SelfCloseEndTag")) return true;
  return openTag.to >= 2 && doc.sliceString(openTag.to - 2, openTag.to) === "/>";
}

function isClosedElement(doc: Text, element: SyntaxNode, name: string, mode: HtmlTagEditingMode): boolean {
  let current: SyntaxNode | null = element;
  while (current) {
    if (current.lastChild?.name !== "CloseTag") return false;
    const parent: SyntaxNode | null = current.parent;
    if (!parent || !tagNamesEqual(getElementName(doc, parent), name, mode)) return true;
    current = parent;
  }
  return true;
}

function isInsideEmbeddedLanguage(node: SyntaxNode): boolean {
  for (let cur: SyntaxNode | null = node; cur; cur = cur.parent) {
    if (cur.type.isTop && cur.name !== "Document") return true;
  }
  return false;
}

function nodeEndsWith(doc: Text, node: SyntaxNode, suffix: string): boolean {
  return node.to - node.from >= suffix.length && doc.sliceString(node.to - suffix.length, node.to) === suffix;
}

function isClosedQuotedAttribute(doc: Text, node: SyntaxNode): boolean {
  if (node.to - node.from < 2) return false;
  const open = doc.sliceString(node.from, node.from + 1);
  if (open !== '"' && open !== "'") return true;
  return doc.sliceString(node.to - 1, node.to) === open;
}

function hasClosedTagEnd(node: SyntaxNode): boolean {
  return Boolean(node.getChild("EndTag") || node.getChild("SelfClosingEndTag") || node.getChild("SelfCloseEndTag"));
}

function isInsideRawTextElementBody(doc: Text, elementNode: SyntaxNode, pos: number): boolean {
  const openTag = elementNode.firstChild;
  if (!openTag || openTag.name !== "OpenTag" || !hasClosedTagEnd(openTag)) return false;
  const name = getTagName(doc, openTag).toLowerCase();
  if (!HTML_RAW_TEXT_TAGS.has(name)) return false;
  if (pos < openTag.to) return false;
  const closeTag = elementNode.lastChild;
  if (closeTag && closeTag.name === "CloseTag" && pos > closeTag.from) return false;
  return true;
}

function isModeLanguageLoaded(state: EditorState, mode: HtmlTagEditingMode): boolean {
  return state.facet(language)?.name === mode;
}

function isModeLanguageActiveAt(state: EditorState, pos: number, mode: HtmlTagEditingMode): boolean {
  const lang = state.facet(language);
  return Boolean(lang && lang.name === mode && lang.isActiveAt(state, pos, -1));
}

function isNonMarkupPosition(
  state: EditorState,
  tree: SyntaxTree,
  pos: number,
  mode: HtmlTagEditingMode,
  options: { allowInsideTag: boolean; allowClosingBoundaryOnDelimited: boolean },
): boolean {
  const at = tree.resolveInner(pos, -1);
  if (isInsideEmbeddedLanguage(at)) return true;

  for (let cur: SyntaxNode | null = at; cur; cur = cur.parent) {
    if (ALWAYS_NON_MARKUP_NODES.has(cur.name)) return true;

    if (cur.name === "Comment") {
      const closed = nodeEndsWith(state.doc, cur, "-->");
      if (options.allowClosingBoundaryOnDelimited && closed && pos === cur.to - 1) continue;
      if (pos < cur.to || !closed) return true;
    } else if (cur.name === "Cdata") {
      if (pos < cur.to || !nodeEndsWith(state.doc, cur, "]]>")) return true;
    } else if (cur.name === "ProcessingInst") {
      const closed = nodeEndsWith(state.doc, cur, "?>");
      if (options.allowClosingBoundaryOnDelimited && closed && pos === cur.to - 1) continue;
      if (pos < cur.to || !closed) return true;
    } else if (cur.name === "DoctypeDecl") {
      const closed = nodeEndsWith(state.doc, cur, ">");
      if (options.allowClosingBoundaryOnDelimited && closed && pos === cur.to - 1) continue;
      if (pos < cur.to || !closed) return true;
    } else if (cur.name === "AttributeValue") {
      if (pos < cur.to || !isClosedQuotedAttribute(state.doc, cur)) return true;
    } else if (cur.name === "UnquotedAttributeValue") {
      if (pos < cur.to) return true;
    } else if (!options.allowInsideTag && TAG_CONTAINER_NODES.has(cur.name)) {
      if (pos < cur.to || !hasClosedTagEnd(cur)) return true;
    } else if (mode === "html" && cur.name === "Element") {
      if (isInsideRawTextElementBody(state.doc, cur, pos)) return true;
    }
  }

  return false;
}

function isValidEmptyTagPair(doc: Text, pair: EmptyTagPair): boolean {
  if (pair.openPos < 1 || pair.closePos < 2 || pair.openPos >= pair.closePos || pair.closePos > doc.length) {
    return false;
  }
  if (doc.sliceString(pair.openPos - 1, pair.openPos) !== "<") return false;
  if (doc.sliceString(pair.closePos - 2, pair.closePos) !== "</") return false;
  const afterOpen = doc.sliceString(pair.openPos, pair.openPos + 1);
  if (afterOpen !== ">" && !/^\s$/.test(afterOpen)) return false;
  return doc.sliceString(pair.closePos, pair.closePos + 1) === ">";
}

const emptyTagPairField = StateField.define<EmptyTagPair | null>({
  create() {
    return null;
  },
  update(value, tr) {
    const explicit = tr.annotation(SET_EMPTY_TAG_PAIR);
    if (explicit !== undefined) {
      return explicit && isValidEmptyTagPair(tr.newDoc, explicit) ? explicit : null;
    }
    if (!value || !tr.docChanged) return value;
    const mapped: EmptyTagPair = {
      openPos: tr.changes.mapPos(value.openPos),
      closePos: tr.changes.mapPos(value.closePos),
    };
    return isValidEmptyTagPair(tr.newDoc, mapped) ? mapped : null;
  },
});

function shouldSkipExistingGt(state: EditorState, tree: SyntaxTree, pos: number): boolean {
  if (state.doc.sliceString(pos, pos + 1) !== ">") return false;
  const at = tree.resolveInner(pos, -1);
  for (let cur: SyntaxNode | null = at; cur; cur = cur.parent) {
    if (TAG_CONTAINER_NODES.has(cur.name) && pos < cur.to) {
      return true;
    }
    if (
      cur.name === "IncompleteTag" ||
      cur.name === "IncompleteCloseTag" ||
      cur.name === "StartTag" ||
      cur.name === "StartCloseTag"
    ) {
      if (cur.to === pos) return true;
    }
    if ((cur.name === "Comment" || cur.name === "DoctypeDecl" || cur.name === "ProcessingInst") && pos === cur.to - 1) {
      return true;
    }
  }
  return false;
}

function handleOpenAngleBracket(view: EditorView, from: number, to: number, mode: HtmlTagEditingMode): boolean {
  const { state } = view;
  if (!isModeLanguageActiveAt(state, from, mode)) return false;
  const tree = getTree(state, from + LOCAL_PARSE_LOOKAHEAD);
  if (
    isNonMarkupPosition(state, tree, from, mode, {
      allowInsideTag: false,
      allowClosingBoundaryOnDelimited: false,
    })
  ) {
    return false;
  }

  const nextChar = state.doc.sliceString(to, to + 1);
  if (nextChar && SKIP_AUTO_CLOSE_LT_NEXT_RE.test(nextChar)) return false;

  view.dispatch({
    changes: { from, to, insert: "<>" },
    selection: EditorSelection.cursor(from + 1),
    userEvent: "input.type",
    scrollIntoView: true,
  });
  return true;
}

function handleCloseAngleBracket(
  view: EditorView,
  from: number,
  insertTransaction: () => Transaction,
  mode: HtmlTagEditingMode,
): boolean {
  const { state } = view;
  if (!isModeLanguageLoaded(state, mode)) return false;
  const treeBefore = getTree(state, from + LOCAL_PARSE_LOOKAHEAD);
  if (
    isNonMarkupPosition(state, treeBefore, from, mode, {
      allowInsideTag: true,
      allowClosingBoundaryOnDelimited: true,
    })
  ) {
    return false;
  }

  const skipExistingGt = shouldSkipExistingGt(state, treeBefore, from);
  const baseTr = skipExistingGt
    ? state.update({
        selection: EditorSelection.cursor(from + 1),
        userEvent: "input.type",
        scrollIntoView: true,
      })
    : insertTransaction();

  const stateAfter = baseTr.state;
  const afterGt = from + 1;
  const treeAfter = getTree(stateAfter, afterGt + LOCAL_PARSE_LOOKAHEAD);
  const afterNode = treeAfter.resolveInner(afterGt, -1);

  let closeInsert: string | null = null;
  if (
    afterNode.name === "EndTag" &&
    afterNode.to === afterGt &&
    stateAfter.doc.sliceString(afterNode.from, afterNode.to) === ">" &&
    stateAfter.doc.sliceString(Math.max(0, afterGt - 2), afterGt) !== "/>" &&
    afterNode.parent?.name === "OpenTag" &&
    !isInsideEmbeddedLanguage(afterNode)
  ) {
    const openTag = afterNode.parent;
    const element = openTag.parent;
    const tagName = getTagName(stateAfter.doc, openTag);
    if (
      tagName &&
      isValidTagName(tagName, mode) &&
      !isVoidTag(tagName, mode) &&
      !isSelfClosingOpenTag(stateAfter.doc, openTag) &&
      element &&
      element.name === "Element" &&
      !isClosedElement(stateAfter.doc, element, tagName, mode)
    ) {
      closeInsert = `</${tagName}>`;
    }
  }

  if (closeInsert) {
    if (skipExistingGt) {
      view.dispatch({
        changes: { from: afterGt, to: afterGt, insert: closeInsert },
        selection: EditorSelection.cursor(afterGt),
        userEvent: "input.complete",
        scrollIntoView: true,
      });
    } else {
      view.dispatch([
        baseTr,
        stateAfter.update({
          changes: { from: afterGt, to: afterGt, insert: closeInsert },
          selection: EditorSelection.cursor(afterGt),
          userEvent: "input.complete",
          scrollIntoView: true,
        }),
      ]);
    }
    return true;
  }

  if (skipExistingGt) {
    view.dispatch(baseTr);
    return true;
  }

  return false;
}

function findUnclosedAncestorTagName(doc: Text, startNode: SyntaxNode, mode: HtmlTagEditingMode): string | null {
  for (let cur: SyntaxNode | null = startNode; cur; cur = cur.parent) {
    if (cur.name !== "Element") continue;
    const openTag = cur.firstChild;
    if (!openTag || openTag.name !== "OpenTag") continue;
    const name = getTagName(doc, openTag);
    if (!name || !isValidTagName(name, mode) || isVoidTag(name, mode) || isSelfClosingOpenTag(doc, openTag)) {
      continue;
    }
    if (!isClosedElement(doc, cur, name, mode)) {
      return name;
    }
  }
  return null;
}

function handleSlashAfterOpenAngle(
  view: EditorView,
  from: number,
  insertTransaction: () => Transaction,
  mode: HtmlTagEditingMode,
): boolean {
  const { state } = view;
  if (from < 1 || state.doc.sliceString(from - 1, from) !== "<") return false;
  if (!isModeLanguageLoaded(state, mode)) return false;

  const treeBefore = getTree(state, from + LOCAL_PARSE_LOOKAHEAD);
  if (
    isNonMarkupPosition(state, treeBefore, from, mode, {
      allowInsideTag: true,
      allowClosingBoundaryOnDelimited: false,
    })
  ) {
    return false;
  }

  const baseTr = insertTransaction();
  const stateAfter = baseTr.state;
  const head = from + 1;
  if (stateAfter.doc.sliceString(head - 2, head) !== "</") return false;

  const treeAfter = getTree(stateAfter, head + LOCAL_PARSE_LOOKAHEAD);
  const afterNode = treeAfter.resolveInner(head, -1);
  if (
    (afterNode.name !== "IncompleteCloseTag" && afterNode.name !== "StartCloseTag") ||
    afterNode.from !== head - 2 ||
    isInsideEmbeddedLanguage(afterNode)
  ) {
    return false;
  }

  const enclosingName = findUnclosedAncestorTagName(stateAfter.doc, afterNode.parent ?? afterNode, mode);
  if (!enclosingName) return false;

  const consumeTrailingGt = stateAfter.doc.sliceString(head, head + 1) === ">" ? 1 : 0;
  const insert = `${enclosingName}>`;

  view.dispatch([
    baseTr,
    stateAfter.update({
      changes: { from: head, to: head + consumeTrailingGt, insert },
      selection: EditorSelection.cursor(head + insert.length),
      userEvent: "input.complete",
      scrollIntoView: true,
    }),
  ]);
  return true;
}

function createInputHandler(mode: HtmlTagEditingMode): Extension {
  return EditorView.inputHandler.of((view, from, to, text, insertTransaction) => {
    if (view.composing || view.state.readOnly || from !== to || view.state.selection.ranges.length !== 1) {
      return false;
    }
    if (text === "<") {
      return handleOpenAngleBracket(view, from, to, mode);
    }
    if (text === ">") {
      return handleCloseAngleBracket(view, from, insertTransaction, mode);
    }
    if (text === "/") {
      return handleSlashAfterOpenAngle(view, from, insertTransaction, mode);
    }
    return false;
  });
}

function findTagNameNodeForEdit(tree: SyntaxTree, from: number, to: number): SyntaxNode | null {
  const left = tree.resolveInner(from, -1);
  if (left.name === "TagName" && left.from <= from && to <= left.to) return left;
  const right = tree.resolveInner(from, 1);
  if (right.name === "TagName" && right.from <= from && to <= right.to) return right;
  return null;
}

function findEndOfTag(text: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function findMatchingEmptyClosePos(doc: Text, openPos: number, mode: HtmlTagEditingMode): number | null {
  const sliceEnd = Math.min(doc.length, openPos + EMPTY_PAIR_SCAN_LIMIT);
  const text = doc.sliceString(openPos, sliceEnd);
  const openTagEnd = findEndOfTag(text, 0);
  if (openTagEnd === -1) return null;
  if (openTagEnd > 0 && text[openTagEnd - 1] === "/") return null;

  let depth = 0;
  let i = openTagEnd + 1;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt === -1) return null;

    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end === -1) return null;
      i = end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      if (end === -1) return null;
      i = end + 3;
      continue;
    }
    if (text.startsWith("<?", lt) || text.startsWith("<!", lt)) {
      const end = findEndOfTag(text, lt + 2);
      if (end === -1) return null;
      i = end + 1;
      continue;
    }
    if (text.startsWith("</>", lt)) {
      if (depth === 0) return openPos + lt + 2;
      depth = Math.max(0, depth - 1);
      i = lt + 3;
      continue;
    }
    if (text.startsWith("</", lt)) {
      const end = findEndOfTag(text, lt + 2);
      if (end === -1) return null;
      if (depth > 0) depth--;
      i = end + 1;
      continue;
    }

    const end = findEndOfTag(text, lt + 1);
    if (end === -1) return null;
    const inside = text.slice(lt + 1, end);
    const nameMatch = /^([A-Za-z_][A-Za-z0-9:._-]*)/.exec(inside);
    const selfClosing = inside.trimEnd().endsWith("/");
    if (!selfClosing && (!nameMatch || !isVoidTag(nameMatch[1], mode))) {
      depth++;
    }
    i = end + 1;
  }

  return null;
}

function findMatchingEmptyOpenPos(doc: Text, closePos: number, mode: HtmlTagEditingMode): number | null {
  const sliceStart = Math.max(0, closePos - 2 - EMPTY_PAIR_SCAN_LIMIT);
  const text = doc.sliceString(sliceStart, closePos - 2);

  // Collect all tags forward in the bounded slice and match backwards with a stack.
  const openEmptyPositions: number[] = [];
  const stack: Array<{ emptyPos: number | null }> = [];
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt === -1) break;

    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    if (text.startsWith("<?", lt) || text.startsWith("<!", lt)) {
      const end = findEndOfTag(text, lt + 2);
      if (end === -1) break;
      i = end + 1;
      continue;
    }
    if (text.startsWith("</", lt)) {
      const end = findEndOfTag(text, lt + 2);
      if (end === -1) break;
      stack.pop();
      i = end + 1;
      continue;
    }

    const end = findEndOfTag(text, lt + 1);
    if (end === -1) break;
    const inside = text.slice(lt + 1, end);
    const selfClosing = inside.trimEnd().endsWith("/");
    if (!selfClosing) {
      if (inside.length === 0 || /^\s/.test(inside)) {
        const absOpenPos = sliceStart + lt + 1;
        stack.push({ emptyPos: absOpenPos });
        openEmptyPositions.push(absOpenPos);
      } else {
        const nameMatch = /^([A-Za-z_][A-Za-z0-9:._-]*)/.exec(inside);
        if (!nameMatch || !isVoidTag(nameMatch[1], mode)) {
          stack.push({ emptyPos: null });
        }
      }
    }
    i = end + 1;
  }

  if (openEmptyPositions.length === 0) return null;
  const top = stack[stack.length - 1];
  return top?.emptyPos ?? null;
}

function createLinkedTagRenameFilter(mode: HtmlTagEditingMode): Extension {
  return EditorState.transactionFilter.of((tr) => {
    if (
      !tr.docChanged ||
      tr.annotation(LINKED_TAG_EDIT) ||
      tr.isUserEvent("undo") ||
      tr.isUserEvent("redo") ||
      tr.startState.readOnly
    ) {
      return tr;
    }

    const startState = tr.startState;
    if (!isModeLanguageLoaded(startState, mode)) return tr;

    let changeCount = 0;
    let changeFrom = 0;
    let changeTo = 0;
    let insertedText = "";
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      changeCount++;
      changeFrom = fromA;
      changeTo = toA;
      insertedText = inserted.toString();
    });

    if (changeCount !== 1) return tr;
    if (!TAG_NAME_EDIT_CHARS_RE.test(insertedText)) return tr;

    let tree = getTree(startState, changeTo + LOCAL_PARSE_LOOKAHEAD);
    let ownTagName = findTagNameNodeForEdit(tree, changeFrom, changeTo);
    // If editing an opening tag whose closing tag lies beyond the local parse window,
    // extend the syntax tree only for this actual tag-name edit.
    if (
      ownTagName &&
      ownTagName.parent?.name === "OpenTag" &&
      ownTagName.parent.parent?.lastChild?.name !== "CloseTag" &&
      tree.length < startState.doc.length
    ) {
      tree = getTree(startState);
      ownTagName = findTagNameNodeForEdit(tree, changeFrom, changeTo);
    }

    if (ownTagName) {
      const ownTag = ownTagName.parent;
      if (!ownTag || (ownTag.name !== "OpenTag" && ownTag.name !== "CloseTag")) return tr;
      if (isInsideEmbeddedLanguage(ownTag)) return tr;

      const element = ownTag.parent;
      if (!element || element.name !== "Element") return tr;

      const openTag = element.firstChild;
      const closeTag = element.lastChild;
      if (!openTag || openTag.name !== "OpenTag" || !closeTag || closeTag.name !== "CloseTag") return tr;
      if (ownTag.from !== openTag.from && ownTag.from !== closeTag.from) return tr;
      if (isSelfClosingOpenTag(startState.doc, openTag)) return tr;

      const openNameNode = openTag.getChild("TagName");
      const closeNameNode = closeTag.getChild("TagName");
      if (!openNameNode || !closeNameNode) return tr;

      const openName = startState.doc.sliceString(openNameNode.from, openNameNode.to);
      const closeName = startState.doc.sliceString(closeNameNode.from, closeNameNode.to);
      if (!openName || !tagNamesEqual(openName, closeName, mode) || isVoidTag(openName, mode)) return tr;
      if (!isClosedElement(startState.doc, element, openName, mode)) return tr;

      const isEditingOpen = ownTag.from === openTag.from;
      const pairTagName = isEditingOpen ? closeNameNode : openNameNode;

      const relFrom = changeFrom - ownTagName.from;
      const relTo = changeTo - ownTagName.from;
      const pairFrom = Math.min(pairTagName.to, Math.max(pairTagName.from, pairTagName.from + relFrom));
      const pairTo = Math.min(pairTagName.to, Math.max(pairTagName.from, pairTagName.from + relTo));

      const mappedPairFrom = tr.changes.mapPos(pairFrom);
      const mappedPairTo = tr.changes.mapPos(pairTo);

      const becomesEmpty = changeFrom === ownTagName.from && changeTo === ownTagName.to && insertedText.length === 0;

      const annotations: Annotation<unknown>[] = [LINKED_TAG_EDIT.of(true)];
      if (becomesEmpty) {
        const deltaPair = insertedText.length - (mappedPairTo - mappedPairFrom);
        const openPosAfterFirst = tr.changes.mapPos(openNameNode.from);
        const closePosAfterFirst = tr.changes.mapPos(closeNameNode.from);
        const emptyPair: EmptyTagPair = isEditingOpen
          ? { openPos: openPosAfterFirst, closePos: closePosAfterFirst }
          : { openPos: openPosAfterFirst, closePos: closePosAfterFirst + deltaPair };
        annotations.push(SET_EMPTY_TAG_PAIR.of(emptyPair));
      } else {
        annotations.push(SET_EMPTY_TAG_PAIR.of(null));
      }

      return [
        tr,
        {
          changes: { from: mappedPairFrom, to: mappedPairTo, insert: insertedText },
          sequential: true,
          annotations,
        },
      ];
    }

    // Re-typing the first character(s) of an empty paired tag (`<>x</>` -> `<span>x</span>`).
    if (changeFrom !== changeTo || insertedText.length === 0 || !isValidTagName(insertedText, mode)) {
      return tr;
    }

    const tracked = startState.field(emptyTagPairField, false);
    let mirrorPos: number | null = null;
    if (tracked && isValidEmptyTagPair(startState.doc, tracked)) {
      if (changeFrom === tracked.openPos) {
        mirrorPos = tracked.closePos;
      } else if (changeFrom === tracked.closePos) {
        mirrorPos = tracked.openPos;
      }
    } else if (
      !isNonMarkupPosition(startState, tree, changeFrom, mode, {
        allowInsideTag: true,
        allowClosingBoundaryOnDelimited: false,
      })
    ) {
      if (
        changeFrom >= 1 &&
        startState.doc.sliceString(changeFrom - 1, changeFrom) === "<" &&
        /^[\s>]$/.test(startState.doc.sliceString(changeFrom, changeFrom + 1))
      ) {
        mirrorPos = findMatchingEmptyClosePos(startState.doc, changeFrom, mode);
      } else if (
        changeFrom >= 2 &&
        startState.doc.sliceString(changeFrom - 2, changeFrom) === "</" &&
        startState.doc.sliceString(changeFrom, changeFrom + 1) === ">"
      ) {
        mirrorPos = findMatchingEmptyOpenPos(startState.doc, changeFrom, mode);
      }
    }

    if (mirrorPos === null) return tr;

    const mappedMirrorPos = tr.changes.mapPos(mirrorPos);
    return [
      tr,
      {
        changes: { from: mappedMirrorPos, to: mappedMirrorPos, insert: insertedText },
        sequential: true,
        annotations: [LINKED_TAG_EDIT.of(true), SET_EMPTY_TAG_PAIR.of(null)],
      },
    ];
  });
}

function createTagKeymap(mode: HtmlTagEditingMode): Extension {
  return Prec.high(
    keymap.of([
      {
        key: "Backspace",
        run(view) {
          const { state } = view;
          if (state.readOnly || state.selection.ranges.length !== 1) return false;
          const range = state.selection.main;
          if (!range.empty) return false;
          const { head } = range;
          if (head < 1 || head >= state.doc.length) return false;
          if (state.doc.sliceString(head - 1, head + 1) !== "<>") return false;
          if (!isModeLanguageActiveAt(state, head, mode)) return false;

          const tree = getTree(state, head + LOCAL_PARSE_LOOKAHEAD);
          if (
            isNonMarkupPosition(state, tree, head - 1, mode, {
              allowInsideTag: false,
              allowClosingBoundaryOnDelimited: false,
            })
          ) {
            return false;
          }

          view.dispatch({
            changes: { from: head - 1, to: head + 1, insert: "" },
            selection: EditorSelection.cursor(head - 1),
            userEvent: "delete.backward",
            scrollIntoView: true,
          });
          return true;
        },
      },
      {
        key: "Enter",
        run(view) {
          const { state } = view;
          if (state.readOnly || state.selection.ranges.length !== 1) return false;
          const range = state.selection.main;
          if (!range.empty) return false;
          const { head } = range;
          if (head < 1 || head + 2 > state.doc.length) return false;
          if (state.doc.sliceString(head - 1, head) !== ">") return false;
          if (state.doc.sliceString(head, head + 2) !== "</") return false;
          if (!isModeLanguageLoaded(state, mode)) return false;

          const tree = getTree(state, head + LOCAL_PARSE_LOOKAHEAD);
          const beforeNode = tree.resolveInner(head, -1);
          const afterNode = tree.resolveInner(head, 1);

          if (beforeNode.name !== "EndTag" || beforeNode.to !== head || beforeNode.parent?.name !== "OpenTag") {
            return false;
          }
          if (afterNode.name !== "StartCloseTag" || afterNode.from !== head || afterNode.parent?.name !== "CloseTag") {
            return false;
          }

          const openElement = beforeNode.parent.parent;
          const closeElement = afterNode.parent.parent;
          if (
            !openElement ||
            !closeElement ||
            openElement.name !== "Element" ||
            openElement.from !== closeElement.from ||
            openElement.to !== closeElement.to
          ) {
            return false;
          }

          const openName = getTagName(state.doc, beforeNode.parent);
          const closeName = getTagName(state.doc, afterNode.parent);
          if (!openName || !tagNamesEqual(openName, closeName, mode)) return false;

          const openLine = state.doc.lineAt(beforeNode.parent.from);
          const baseIndent = /^\s*/.exec(openLine.text)?.[0] ?? "";
          const indentUnitText = indentString(state, getIndentUnit(state)) || "  ";
          const insert = `\n${baseIndent}${indentUnitText}\n${baseIndent}`;
          const cursorPos = head + 1 + baseIndent.length + indentUnitText.length;

          view.dispatch({
            changes: { from: head, to: head, insert },
            selection: EditorSelection.cursor(cursorPos),
            userEvent: "input.enter",
            scrollIntoView: true,
          });
          return true;
        },
      },
    ]),
  );
}

export function htmlTagEditing(mode: HtmlTagEditingMode): Extension {
  return [emptyTagPairField, createInputHandler(mode), createLinkedTagRenameFilter(mode), createTagKeymap(mode)];
}

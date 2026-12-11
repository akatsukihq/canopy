import type { Completion } from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";

/**
 * Returns `true` when the first parameter list `(...)` in `signature` explicitly accepts
 * zero caller-supplied arguments — e.g. `()`, `(self)`, `(&self)`, `(&mut self)`, or C `(void)`.
 */
export function signatureHasZeroParams(signature: string): boolean {
  // Skip Go method receivers like `func (s *Server) Start()`.
  const normalized = signature.replace(/^\s*func\s+\([^)]*\)\s+/, "");
  const open = normalized.indexOf("(");
  if (open < 0) return false;
  let depth = 0;
  for (let index = open; index < normalized.length; index++) {
    const char = normalized[index];
    if (char === "(") depth++;
    else if (char === ")" && --depth === 0) {
      const inner = normalized.slice(open + 1, index).trim();
      return inner === "" || inner === "void" || /^(?:&(?:\s*mut\s+)?|mut\s+)?self$/.test(inner);
    }
  }
  return false;
}

const IMPORT_OR_EXPORT_PREFIX =
  /^(?:import(?:\s|\{|$)[^;]*|from\s+\S+\s+import(?:\s|\(|$)[^;]*|export\s+(?:type\s+)?\{[^}]*|export\s+\*[^;]*)$/;
const DECLARATION_PREFIX =
  /(?:^|[\s;{(])(?:(?:async\s+)?(?:function\*?|def)|fn|func(?:\s*\([^)]*\))?|fun|sub|class|interface|type|enum|struct|trait)$/;

/**
 * Returns `true` when inserting `()` after a callable completion would be unwanted:
 * an opening `(` already follows on the same line, or the cursor is in an import/export
 * clause or a function/type declaration header.
 */
export function shouldSkipCallParens(state: EditorState, from: number, to: number): boolean {
  const endLine = state.doc.lineAt(to);
  const after = endLine.text.slice(to - endLine.from);
  if (/^\s*\(/.test(after)) return true;

  const startLine = state.doc.lineAt(from);
  const prefix = startLine.text.slice(0, from - startLine.from).trim();
  if (!prefix) return false;
  return IMPORT_OR_EXPORT_PREFIX.test(prefix) || DECLARATION_PREFIX.test(prefix);
}

/**
 * VS Code-style `completeFunctionCalls` apply handler: inserts `()` for functions/methods
 * and places the caret inside `(|)` when parameters are expected, or after `()|` for
 * zero-argument callables.
 */
export function createCallableApply(
  label: string,
  options?: { readonly hasParams?: boolean; readonly insertText?: string },
): Completion["apply"] {
  return (view, _completion, from, to) => {
    const baseText = options?.insertText ?? label;
    if (baseText.includes("(") || baseText.includes("$") || shouldSkipCallParens(view.state, from, to)) {
      view.dispatch({
        changes: { from, to, insert: baseText },
        selection: { anchor: from + baseText.length },
        userEvent: "input.complete",
      });
      return;
    }
    const insert = `${baseText}()`;
    const cursor = options?.hasParams === false ? from + baseText.length + 2 : from + baseText.length + 1;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: cursor },
      userEvent: "input.complete",
    });
  };
}

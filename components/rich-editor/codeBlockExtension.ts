import { InputRule } from "@tiptap/core";
import type { NodeType } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

export const CODE_FENCE_INPUT_REGEX = /(```|~~~)([a-zA-Z0-9_+#.-]+)?[\s\n]$/;

/**
 * Converts fenced code markers (``` or ~~~ with optional language) followed by Space or Enter
 * into a codeBlock, both at the start of a paragraph and immediately after a hardBreak (Shift+Enter).
 */
export function createCodeFenceInputRule(type: NodeType): InputRule {
  return new InputRule({
    find: CODE_FENCE_INPUT_REGEX,
    handler: ({ state, range, match }) => {
      const $start = state.doc.resolve(range.from);
      const $end = state.doc.resolve(range.to);
      if ($start.parent !== $end.parent || $start.parent.type.name !== "paragraph") return null;

      const attributes = { language: match[2]?.trim() || null };

      if ($start.parentOffset === 0) {
        if (!$start.node(-1).canReplaceWith($start.index(-1), $start.indexAfter(-1), type)) return null;
        state.tr.delete(range.from, range.to).setBlockType(range.from, range.from, type, attributes);
        return;
      }

      const before = $start.nodeBefore;
      if (!before || before.type.name !== "hardBreak") return null;
      if (!$start.node(-1).canReplaceWith($start.indexAfter(-1), $start.indexAfter(-1), type)) return null;

      const paragraphEnd = $start.end();
      const trailingText = range.to < paragraphEnd ? state.doc.textBetween(range.to, paragraphEnd, "\n") : "";
      const deleteFrom = range.from - before.nodeSize;
      state.tr.delete(deleteFrom, paragraphEnd);

      const insertPos = state.tr.mapping.map($start.after());
      const codeNode = type.create(attributes, trailingText ? state.schema.text(trailingText) : undefined);
      state.tr.insert(insertPos, codeNode);
      state.tr.setSelection(TextSelection.near(state.tr.doc.resolve(insertPos + 1)));
    },
  });
}

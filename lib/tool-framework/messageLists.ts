/**
 * The repeatable lists in a tool's messages (keywords, how-to steps, limitations, FAQs).
 *
 * A message list is stored as numbered keys (`content.faq.0.q`, `content.faq.0.a`, …) and the
 * numbers must mean the same item in every language. English decides how many items exist; a
 * translation only supplies the text at each position. So removing or moving an item has to be
 * applied to every language's messages, not just English.
 */
type ToolMessages = Record<string, string>;

export const LIST_KINDS = {
  keywords: { prefix: "keywords", fields: [""] },
  howToUse: { prefix: "content.howToUse", fields: [""] },
  limitations: { prefix: "content.limitations", fields: [""] },
  faq: { prefix: "content.faq", fields: ["q", "a"] },
} as const;

export type ListKind = keyof typeof LIST_KINDS;
export const LIST_KIND_NAMES = Object.keys(LIST_KINDS) as ListKind[];

export type ListOp =
  | { readonly kind: ListKind; readonly type: "remove"; readonly index: number }
  | { readonly kind: ListKind; readonly type: "move"; readonly from: number; readonly to: number };

/** One position in a list: the text of each field, `undefined` where a language has none yet. */
export type ListItem = readonly (string | undefined)[];

const fieldKey = (kind: ListKind, index: number, field: string) =>
  `${LIST_KINDS[kind].prefix}.${index}${field ? `.${field}` : ""}`;

function parseKey(key: string, kind: ListKind): { index: number; field: number } | null {
  const { prefix, fields } = LIST_KINDS[kind];
  if (!key.startsWith(`${prefix}.`)) return null;
  const [index, ...field] = key.slice(prefix.length + 1).split(".");
  const position = (fields as readonly string[]).indexOf(field.join("."));
  return /^\d+$/.test(index!) && position >= 0 ? { index: Number(index), field: position } : null;
}

/** Items by position. Gaps stay as empty items so a translation keeps its place. */
export function readList(messages: ToolMessages, kind: ListKind): ListItem[] {
  const { fields } = LIST_KINDS[kind];
  const items: (string | undefined)[][] = [];
  for (const [key, value] of Object.entries(messages)) {
    const parsed = parseKey(key, kind);
    if (!parsed) continue;
    items[parsed.index] ??= fields.map(() => undefined);
    items[parsed.index]![parsed.field] = value;
  }
  return Array.from(items, (item) => item ?? fields.map(() => undefined));
}

/** Messages with the list replaced. Positions are kept; fields without text are left out. */
export function writeList(messages: ToolMessages, kind: ListKind, items: readonly ListItem[]): ToolMessages {
  const { fields } = LIST_KINDS[kind];
  const next = Object.fromEntries(Object.entries(messages).filter(([key]) => parseKey(key, kind) === null));
  items.forEach((item, index) =>
    fields.forEach((field, position) => {
      const value = item[position];
      if (value !== undefined && value !== "") next[fieldKey(kind, index, field)] = value;
    }),
  );
  return next;
}

/** Apply a remove or move to one language's messages. Out-of-range positions change nothing. */
export function applyListOp(messages: ToolMessages, op: ListOp): ToolMessages {
  const items = [...readList(messages, op.kind)];
  const empty = LIST_KINDS[op.kind].fields.map(() => undefined);
  if (op.type === "remove") {
    if (op.index < 0 || op.index >= items.length) return messages;
    items.splice(op.index, 1);
  } else {
    if (op.from < 0 || op.from >= items.length || op.to < 0) return messages;
    while (items.length <= op.to) items.push(empty);
    const [moved] = items.splice(op.from, 1);
    items.splice(op.to, 0, moved!);
  }
  return writeList(messages, op.kind, items);
}

/** Why `messages` is not a valid English list structure: gaps, or half an FAQ entry. */
export function listProblem(messages: ToolMessages): string | null {
  for (const kind of LIST_KIND_NAMES) {
    const items = readList(messages, kind);
    for (const [index, item] of items.entries()) {
      if (item.every((value) => value === undefined)) return `${LIST_KINDS[kind].prefix}.${index} is missing.`;
      if (item.some((value) => value === undefined))
        return `${LIST_KINDS[kind].prefix}.${index} needs both a question and an answer.`;
    }
  }
  return null;
}

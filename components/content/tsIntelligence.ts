import type { Completion, CompletionSource } from "@codemirror/autocomplete";
import { linter, type Diagnostic } from "@codemirror/lint";
import type { Extension, Text } from "@codemirror/state";
import { ViewPlugin, type EditorView } from "@codemirror/view";

import { createCallableApply } from "./callableCompletion";
import {
  ideExtensions,
  renderInfo,
  type HoverInfo,
  type IntelligenceProvider,
  type SignatureInfo,
} from "./codeIntelligence";

const TS_INTELLIGENCE_MAX_LENGTH = 200_000;

type TsCommand =
  | { type: "init"; javascript: boolean; jsx?: boolean }
  | { type: "update"; code: string }
  | { type: "complete"; pos: number; prefix?: string }
  | { type: "hover" | "definition" | "signature"; pos: number }
  | { type: "completionDetails"; pos: number; name: string; source?: string }
  | { type: "diagnostics" };
export type TsRequest = TsCommand & { id: number };
export type TsResponse = { id: number; result?: unknown; error?: string };

type TsCompletion = { label: string; type: string; sortText: string; insertText?: string; source?: string };
type TsCompleteResult = { entries: TsCompletion[]; truncated?: boolean };

class TsClient {
  private readonly worker = new Worker(new URL("./tsLanguageService.worker.ts", import.meta.url), { type: "module" });
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private nextId = 0;
  private dirtyDoc: Text | null = null;
  private destroyed = false;

  constructor(javascript: boolean, jsx: boolean, doc: Text) {
    this.worker.onmessage = ({ data }: MessageEvent<TsResponse>) => {
      const waiter = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.error) waiter?.reject(new Error(data.error));
      else waiter?.resolve(data.result);
    };
    // Optional feature: a failed load leaves plain editing and highlighting untouched.
    this.request({ type: "init", javascript, jsx }, false).catch(() => this.destroy());
    this.markDirty(doc);
  }

  private flushDirty() {
    if (this.destroyed || !this.dirtyDoc) return;
    const doc = this.dirtyDoc;
    this.dirtyDoc = null;
    if (doc.length > TS_INTELLIGENCE_MAX_LENGTH) return;
    // Fire-and-forget update: worker processes messages FIFO so the next query sees it.
    this.worker.postMessage({ type: "update", code: doc.toString(), id: 0 } satisfies TsRequest);
  }

  request<T>(command: TsCommand, flush = true): Promise<T> {
    if (this.destroyed) return Promise.reject(new Error("TypeScript worker stopped"));
    if (flush) this.flushDirty();
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.worker.postMessage({ ...command, id } satisfies TsRequest);
    });
  }

  markDirty(doc: Text) {
    this.dirtyDoc = doc;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.dirtyDoc = null;
    this.worker.terminate();
    for (const waiter of this.pending.values()) waiter.reject(new Error("TypeScript worker stopped"));
    this.pending.clear();
  }
}

const clientPlugin = (javascript: boolean, jsx: boolean) =>
  ViewPlugin.define((view) => {
    const client = new TsClient(javascript, jsx, view.state.doc);
    return {
      client,
      update(update) {
        if (update.docChanged) client.markDirty(update.state.doc);
      },
      destroy: () => client.destroy(),
    };
  });

function quiet<T>(promise: Promise<T>): Promise<T | null> {
  return promise.catch(() => null);
}

/** Full TypeScript language service (types, JSDoc, diagnostics) for JS, TS, JSX, and TSX editors. */
export function tsIntelligence(
  javascript: boolean,
  jsx = false,
): { extension: Extension; completion: CompletionSource } {
  const plugin = clientPlugin(javascript, jsx);
  const clientOf = (view: EditorView | undefined) => (view ? view.plugin(plugin)?.client : undefined);

  const provider = (view: EditorView): IntelligenceProvider => ({
    hover: (_view, pos) =>
      view.state.doc.length > TS_INTELLIGENCE_MAX_LENGTH
        ? Promise.resolve(null)
        : quiet(clientOf(view)?.request<HoverInfo | null>({ type: "hover", pos }) ?? Promise.resolve(null)),
    definition: (_view, pos) =>
      view.state.doc.length > TS_INTELLIGENCE_MAX_LENGTH
        ? Promise.resolve(null)
        : quiet(clientOf(view)?.request<number | null>({ type: "definition", pos }) ?? Promise.resolve(null)),
    signature: (_view, pos) =>
      view.state.doc.length > TS_INTELLIGENCE_MAX_LENGTH
        ? Promise.resolve(null)
        : quiet(clientOf(view)?.request<SignatureInfo | null>({ type: "signature", pos }) ?? Promise.resolve(null)),
  });

  const completion: CompletionSource = async (context) => {
    const client = clientOf(context.view);
    if (!client || context.state.doc.length > TS_INTELLIGENCE_MAX_LENGTH) return null;
    const word = context.matchBefore(/[\w$]*/);
    if (!word) return null;
    const member = /[.?]$/.test(context.state.sliceDoc(Math.max(0, word.from - 1), word.from));
    if (word.from === word.to && !member && !context.explicit) return null;
    const response = await quiet(
      client.request<TsCompleteResult | TsCompletion[] | undefined>({
        type: "complete",
        pos: context.pos,
        prefix: word.text,
      }),
    );
    if (!response || context.aborted) return null;
    const entries = Array.isArray(response) ? response : response.entries;
    const truncated = !Array.isArray(response) && Boolean(response.truncated);
    if (!entries?.length) return null;
    const options: Completion[] = entries.map((entry) => {
      const callable =
        (entry.type === "function" || entry.type === "method") &&
        !entry.insertText?.includes("(") &&
        !entry.insertText?.includes("$");
      return {
        label: entry.label,
        type: entry.type,
        apply: callable ? createCallableApply(entry.label, { insertText: entry.insertText }) : entry.insertText,
        // TypeScript ranks locals ("11") above globals ("15") and auto-imports; keep that order.
        boost: -Math.min(99, Number.parseInt(entry.sortText, 10) || 0),
        info: async () => {
          const details = await quiet(
            client.request<{ signature: string; docs: string } | null>({
              type: "completionDetails",
              pos: context.pos,
              name: entry.label,
              source: entry.source,
            }),
          );
          return details && context.view ? renderInfo(context.view.state, details.signature, details.docs) : null;
        },
      };
    });
    return { from: word.from, options, ...(truncated ? {} : { validFor: /^[\w$]*$/ }) };
  };

  const diagnostics = linter(
    async (view) => {
      if (view.state.doc.length > TS_INTELLIGENCE_MAX_LENGTH) return [];
      const result = await quiet(clientOf(view)?.request<Diagnostic[]>({ type: "diagnostics" }) ?? Promise.resolve([]));
      const length = view.state.doc.length;
      return (result ?? []).filter((diagnostic) => diagnostic.to <= length);
    },
    { delay: 500 },
  );

  return { extension: [plugin, ideExtensions(provider), diagnostics], completion };
}

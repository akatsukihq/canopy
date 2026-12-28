/**
 * Main-thread execution host for SQLite Explorer. Inspects an uploaded SQLite
 * database file inside `explorer.worker.ts` and returns a structured summary
 * for the tool framework while `workspace.tsx` drives interactive browsing.
 */
import { formatBytes } from "../../utils/bytes.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { EXPLORER_LIMITS, type WorkerResponse } from "./types.ts";

const run: ToolRun = async (ctx): Promise<ToolResult> => {
  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose a SQLite database file to inspect.");
  }

  const bytes = new Uint8Array(await file.source.arrayBuffer());
  ctx.signal.throwIfAborted();

  const worker = new Worker(new URL("./explorer.worker.ts", import.meta.url), {
    name: "canopy-sqlite-explorer-inspect",
  });

  try {
    const response = await new Promise<WorkerResponse>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        if (timer !== undefined) clearTimeout(timer);
        ctx.signal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException("Aborted", "AbortError"));
      };
      if (ctx.signal.aborted) {
        onAbort();
        return;
      }
      ctx.signal.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => {
        cleanup();
        reject(new ToolError("sqlite-timeout", "Opening the database took too long."));
      }, EXPLORER_LIMITS.loadTimeoutMs);
      worker.onerror = () => {
        cleanup();
        reject(new ToolError("sqlite-load", "The database engine could not be loaded."));
      };
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        cleanup();
        resolve(event.data);
      };
      worker.postMessage({ id: 1, type: "open-bytes", bytes, label: file.name });
    });

    if (!response.ok) {
      throw new ToolError(response.code, response.message);
    }
    if (response.type !== "open") {
      throw new ToolError("sqlite-unexpected", "Could not inspect the database schema.");
    }

    const { schema } = response;
    const summaryText = `Loaded ${schema.label} (${formatBytes(schema.sizeBytes)}): ${schema.tables.length} ${schema.tables.length === 1 ? "table" : "tables"}, ${schema.views.length} ${schema.views.length === 1 ? "view" : "views"}, ${schema.indexes.length} ${schema.indexes.length === 1 ? "index" : "indexes"}.`;

    return {
      render: "json-tree",
      text: summaryText,
      value: schema,
      stats: [
        { label: "Tables", value: String(schema.tables.length) },
        { label: "Views", value: String(schema.views.length) },
        { label: "Indexes", value: String(schema.indexes.length) },
        { label: "Size", value: formatBytes(schema.sizeBytes) },
      ],
      verdict: {
        level: "ok",
        label: summaryText,
      },
    };
  } finally {
    worker.terminate();
  }
};

export default run;

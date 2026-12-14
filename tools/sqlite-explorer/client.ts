/**
 * Main-thread client for `explorer.worker.ts`. Keeps one database worker alive
 * across table browsing and SQL queries, and cleanly terminates + replaces it
 * if a query times out or is cancelled.
 */
import {
  EXPLORER_LIMITS,
  type BrowseRequest,
  type BrowseResult,
  type DatabaseSchema,
  type ExportResult,
  type QueryOutcome,
  type WorkerRequest,
  type WorkerResponse,
} from "./types.ts";

type WorkerRequestPayload = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, "id"> : never) : never;

type PendingCall = {
  resolve: (response: WorkerResponse) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class SqliteExplorerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./explorer.worker.ts", import.meta.url), {
      name: "canopy-sqlite-explorer",
    });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const response = event.data;
      const entry = this.pending.get(response.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(response.id);
      entry.resolve(response);
    };
    worker.onerror = (event: ErrorEvent) => {
      const detail = event.message?.trim();
      this.resetWorker(
        new Error(
          detail ? `The database worker failed: ${detail}` : "The database worker encountered an unexpected error.",
        ),
      );
    };
    this.worker = worker;
    return worker;
  }

  private resetWorker(reason: Error): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(reason);
    }
    this.pending.clear();
  }

  private call(request: WorkerRequestPayload, timeoutMs: number): Promise<WorkerResponse> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    const payload = { ...request, id } as WorkerRequest;
    return new Promise<WorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.resetWorker(new Error("The query timed out. Add a LIMIT clause and try again."));
        reject(new Error("The query timed out. Add a LIMIT clause and try again."));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      worker.postMessage(payload);
    });
  }

  async openBytes(bytes: Uint8Array, label: string): Promise<DatabaseSchema> {
    const res = await this.call({ type: "open-bytes", bytes, label }, EXPLORER_LIMITS.loadTimeoutMs);
    if (!res.ok) throw new Error(res.message);
    if (res.type !== "open") throw new Error("Unexpected response while opening database.");
    return res.schema;
  }

  async openFile(file: File): Promise<DatabaseSchema> {
    const buffer = await file.arrayBuffer();
    return this.openBytes(new Uint8Array(buffer), file.name);
  }

  async openSample(): Promise<DatabaseSchema> {
    const res = await this.call({ type: "open-sample" }, EXPLORER_LIMITS.loadTimeoutMs);
    if (!res.ok) throw new Error(res.message);
    if (res.type !== "open") throw new Error("Unexpected response while creating sample database.");
    return res.schema;
  }

  async browseTable(params: BrowseRequest): Promise<BrowseResult> {
    const res = await this.call({ type: "browse-table", params }, EXPLORER_LIMITS.queryTimeoutMs);
    if (!res.ok) throw new Error(res.message);
    if (res.type !== "browse") throw new Error("Unexpected response while loading table rows.");
    return res.data;
  }

  async exportTable(params: Omit<BrowseRequest, "page" | "pageSize">): Promise<ExportResult> {
    const res = await this.call({ type: "export-table", params }, EXPLORER_LIMITS.loadTimeoutMs);
    if (!res.ok) throw new Error(res.message);
    if (res.type !== "export") throw new Error("Unexpected response while exporting table.");
    return res.data;
  }

  async runQuery(sql: string): Promise<QueryOutcome> {
    const res = await this.call({ type: "run-query", sql }, EXPLORER_LIMITS.queryTimeoutMs);
    if (!res.ok) throw new Error(res.message);
    if (res.type !== "query") throw new Error("Unexpected response while executing SQL query.");
    return res.outcome;
  }

  dispose(): void {
    this.resetWorker(new Error("Explorer session closed."));
  }
}

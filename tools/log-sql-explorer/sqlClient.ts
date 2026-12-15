/**
 * Main-thread client for `sql.worker.ts`. Syncs loaded log/CSV tables into the
 * local SQL query worker and executes queries with timeout and clean recovery.
 */

import { buildWorkerTablePayload } from "./sqlEngine.ts";
import {
  LOG_EXPLORER_LIMITS,
  type ParsedFileDataset,
  type QueryOutcome,
  type SqlTableInfo,
  type SqlWorkerRequest,
  type SqlWorkerResponse,
} from "./types.ts";

type RequestPayload = SqlWorkerRequest extends infer R ? (R extends SqlWorkerRequest ? Omit<R, "id"> : never) : never;

interface PendingCall {
  resolve: (response: SqlWorkerResponse) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class LogSqlClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./sql.worker.ts", import.meta.url), {
      name: "canopy-log-sql-explorer",
    });
    worker.onmessage = (event: MessageEvent<SqlWorkerResponse>) => {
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
        new Error(detail ? `The SQL worker failed: ${detail}` : "The SQL worker encountered an unexpected error."),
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

  private call(request: RequestPayload, timeoutMs: number): Promise<SqlWorkerResponse> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    const payload = { ...request, id } as SqlWorkerRequest;
    return new Promise<SqlWorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.resetWorker(new Error("The SQL query timed out. Add a LIMIT clause and try again."));
        reject(new Error("The SQL query timed out. Add a LIMIT clause and try again."));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      worker.postMessage(payload);
    });
  }

  async syncDatasets(datasets: readonly ParsedFileDataset[]): Promise<readonly SqlTableInfo[]> {
    const tables = datasets.map(buildWorkerTablePayload);
    const res = await this.call({ type: "sync-tables", tables }, LOG_EXPLORER_LIMITS.syncTimeoutMs);
    if (!res.ok) throw new Error(res.message);
    if (res.type !== "synced") throw new Error("Unexpected response while syncing SQL tables.");
    return res.tables;
  }

  async runQuery(sql: string): Promise<QueryOutcome> {
    const res = await this.call({ type: "run-query", sql }, LOG_EXPLORER_LIMITS.queryTimeoutMs);
    if (!res.ok) throw new Error(res.message);
    if (res.type !== "query") throw new Error("Unexpected response while executing SQL query.");
    return res.outcome;
  }

  dispose(): void {
    this.resetWorker(new Error("Log SQL session closed."));
  }
}

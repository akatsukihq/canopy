/**
 * Dedicated SQL query worker for Log Viewer & SQL Explorer.
 * Loads every parsed file as an in-memory SQL table and executes arbitrary JOINs
 * and analytical queries off the UI thread.
 */

import { executeSqlQuery, loadTablesIntoDb, type SqliteApi, type SqliteDb } from "./sqlEngine.ts";
import { SQLITE_VENDOR_URL } from "@/lib/browser-sql/vendor.ts";
import { type SqlWorkerRequest, type SqlWorkerResponse } from "./types.ts";

type WorkerScope = {
  onmessage: ((event: MessageEvent<SqlWorkerRequest>) => void) | null;
  postMessage(message: SqlWorkerResponse): void;
  location: Location;
};

const scope = globalThis as unknown as WorkerScope;
const ERROR_PREFIX = /^SQLITE_\w+: sqlite3 result code \d+: /;

const loadSqlite = (): Promise<SqliteApi> =>
  (
    import(
      /* webpackIgnore: true */ /* turbopackIgnore: true */ new URL(
        `${SQLITE_VENDOR_URL}/index.mjs`,
        scope.location.origin,
      ).href
    ) as Promise<{ default: () => Promise<SqliteApi> }>
  ).then((module) => module.default());

const sqliteReady = loadSqlite();
sqliteReady.catch(() => undefined);

let activeDb: SqliteDb | null = null;

function closeActiveDb(): void {
  if (activeDb) {
    try {
      activeDb.close();
    } catch {
      // Ignore double-close errors.
    }
    activeDb = null;
  }
}

scope.onmessage = async (event) => {
  const req = event.data;
  const fail = (code: string, message: string) => {
    scope.postMessage({ id: req.id, ok: false, code, message });
  };

  if (req.type === "close") {
    closeActiveDb();
    scope.postMessage({ id: req.id, ok: true, type: "close" });
    return;
  }

  let sqlite3: SqliteApi;
  try {
    sqlite3 = await sqliteReady;
  } catch {
    fail("engine-load", "The local SQL query engine could not be initialized. Refresh and try again.");
    return;
  }

  try {
    if (req.type === "sync-tables") {
      closeActiveDb();
      const db = new sqlite3.oo1.DB(":memory:", "c");
      try {
        const tables = loadTablesIntoDb(db, req.tables);
        activeDb = db;
        scope.postMessage({ id: req.id, ok: true, type: "synced", tables });
      } catch (err) {
        db.close();
        throw err;
      }
      return;
    }

    if (req.type === "run-query") {
      if (!activeDb) {
        fail("no-tables", "Load at least one log or CSV file before running SQL queries.");
        return;
      }
      const outcome = executeSqlQuery(sqlite3, activeDb, req.sql);
      scope.postMessage({ id: req.id, ok: true, type: "query", outcome });
    }
  } catch (caught) {
    const rawMessage = caught instanceof Error ? caught.message : String(caught);
    fail("sql-error", rawMessage.replace(ERROR_PREFIX, ""));
  }
};

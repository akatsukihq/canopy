/**
 * Genuine binary SQLite 3 (.sqlite) builder for Mock Data Generator.
 * Compiles all tables in FK topological order with PRAGMA foreign_keys = ON,
 * executes fast transactional inserts, verifies foreign key integrity,
 * and exports the binary database bytes.
 */
import { buildCreateTableSql, quoteSqlIdent } from "./exporters.ts";
import { topologicalSortTables, type GeneratedDataset, type MockSchema } from "./schema.ts";

export const SQLITE_VENDOR_VERSION = "3.54.1-build1";
export const SQLITE_VENDOR_URL = `/code/vendor/sqlite/${SQLITE_VENDOR_VERSION}`;

export interface SqlitePreparedStmt {
  bind(values: readonly unknown[]): void;
  step(): boolean;
  reset(clearBindings?: boolean): void;
  finalize(): void;
}

export interface SqliteDbInstance {
  exec(options: { sql: string; bind?: unknown[]; rowMode?: "array"; callback?: (row: unknown[]) => void }): unknown;
  prepare(sql: string): SqlitePreparedStmt;
  close(): void;
}

export interface SqliteEngineApi {
  readonly oo1: {
    readonly DB: new (filename?: string, flags?: string) => SqliteDbInstance;
  };
  readonly capi: {
    sqlite3_js_db_export(db: SqliteDbInstance): Uint8Array;
  };
}

let cachedEnginePromise: Promise<SqliteEngineApi> | null = null;

async function loadSqliteEngine(): Promise<SqliteEngineApi> {
  if (!cachedEnginePromise) {
    cachedEnginePromise = (async () => {
      const origin =
        typeof globalThis !== "undefined" &&
        "location" in globalThis &&
        typeof globalThis.location?.origin === "string" &&
        globalThis.location.origin !== "null"
          ? globalThis.location.origin
          : null;
      if (!origin) {
        throw new Error("SQLite database export requires a browser origin or an injected engine instance.");
      }
      const vendorUrl = new URL(`${SQLITE_VENDOR_URL}/index.mjs`, origin).href;
      const mod = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ vendorUrl)) as {
        default: () => Promise<SqliteEngineApi>;
      };
      return mod.default();
    })().catch((err) => {
      cachedEnginePromise = null;
      throw err;
    });
  }
  return cachedEnginePromise;
}

export interface SqliteBuildResult {
  readonly bytes: Uint8Array;
  readonly tableCount: number;
  readonly totalRows: number;
  readonly foreignKeyViolations: number;
  readonly durationMs: number;
}

/**
 * Builds a complete, genuine binary SQLite 3 database (.sqlite) containing
 * every generated table with full rows and foreign-key constraints enabled.
 */
export async function buildSqliteDatabaseBytes(
  dataset: GeneratedDataset,
  schema: MockSchema,
  injectedEngine?: SqliteEngineApi,
): Promise<SqliteBuildResult> {
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  const engine = injectedEngine ?? (await loadSqliteEngine());
  const { ordered } = topologicalSortTables(schema.tables);
  const generatedByName = new Map(dataset.tables.map((t) => [t.tableName.toLowerCase(), t]));

  const db = new engine.oo1.DB(":memory:", "c");
  try {
    db.exec({ sql: "PRAGMA foreign_keys = ON;" });
    db.exec({ sql: "PRAGMA synchronous = OFF;" });
    db.exec({ sql: "PRAGMA journal_mode = MEMORY;" });

    // 1. Create all tables in topological order
    for (const tableSpec of ordered) {
      const ddl = buildCreateTableSql(tableSpec, schema.tables, "sqlite");
      db.exec({ sql: ddl });
    }

    // 2. Insert all rows inside a single transaction using prepared statements for maximum throughput
    let totalRows = 0;
    db.exec({ sql: "BEGIN TRANSACTION;" });
    try {
      for (const tableSpec of ordered) {
        const genTable = generatedByName.get(tableSpec.name.toLowerCase());
        if (!genTable || genTable.rows.length === 0) continue;

        const colIdents = tableSpec.columns.map((c) => quoteSqlIdent(c.name, "sqlite")).join(", ");
        const placeholders = tableSpec.columns.map(() => "?").join(", ");
        const insertSql = `INSERT INTO ${quoteSqlIdent(tableSpec.name, "sqlite")} (${colIdents}) VALUES (${placeholders})`;
        const stmt = db.prepare(insertSql);
        try {
          const colNames = tableSpec.columns.map((c) => c.name);
          const colLen = colNames.length;
          const bindBuf = new Array<unknown>(colLen);

          for (let r = 0; r < genTable.rows.length; r++) {
            const row = genTable.rows[r];
            for (let c = 0; c < colLen; c++) {
              const raw = row[colNames[c]];
              if (raw === null || raw === undefined) {
                bindBuf[c] = null;
              } else if (typeof raw === "boolean") {
                bindBuf[c] = raw ? 1 : 0;
              } else {
                bindBuf[c] = raw;
              }
            }
            stmt.bind(bindBuf);
            stmt.step();
            stmt.reset(true);
            totalRows++;
          }
        } finally {
          stmt.finalize();
        }
      }
      db.exec({ sql: "COMMIT;" });
    } catch (err) {
      try {
        db.exec({ sql: "ROLLBACK;" });
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }

    // 3. Verify foreign key integrity
    let foreignKeyViolations = 0;
    db.exec({
      sql: "PRAGMA foreign_key_check;",
      rowMode: "array",
      callback: () => {
        foreignKeyViolations++;
      },
    });

    // 4. Export binary SQLite 3 database bytes
    const exported = engine.capi.sqlite3_js_db_export(db);
    const bytes = new Uint8Array(exported.byteLength);
    bytes.set(exported);

    const end = typeof performance !== "undefined" ? performance.now() : Date.now();
    return {
      bytes,
      tableCount: ordered.length,
      totalRows,
      foreignKeyViolations,
      durationMs: Math.max(0, Math.round((end - start) * 10) / 10),
    };
  } finally {
    db.close();
  }
}

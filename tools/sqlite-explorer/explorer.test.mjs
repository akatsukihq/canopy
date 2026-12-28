import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";

import {
  SAMPLE_DATABASE_SQL,
  diagnoseSqliteBytes,
  extractDeclaredRelations,
  inferForeignKeyRelations,
  isSqliteHeader,
  prepareBytesForDeserialize,
} from "./types.ts";
import { splitStatements } from "@/lib/browser-sql/statements.ts";

let sqlite3;
let tempDir;

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
  tempDir = mkdtempSync(join(tmpdir(), "canopy-sqlite-explorer-"));
});

afterAll(() => {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

function deserializeAndInspect(rawBytes) {
  expect(diagnoseSqliteBytes(rawBytes, "test.db")).toBeNull();
  const normalized = prepareBytesForDeserialize(rawBytes);
  const db = new sqlite3.oo1.DB(":memory:", "c");
  try {
    const ptr = sqlite3.wasm.allocFromTypedArray(normalized);
    const flags =
      (sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE ?? 1) | (sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE ?? 2);
    const rc = sqlite3.capi.sqlite3_deserialize(
      db.pointer,
      "main",
      ptr,
      normalized.byteLength,
      normalized.byteLength,
      flags,
    );
    expect(rc).toBe(0);

    const tables = [];
    db.exec({
      sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      rowMode: "array",
      callback: (row) => tables.push(String(row[0])),
    });

    const foreignKeys = {};
    for (const table of tables) {
      const fks = [];
      db.exec({
        sql: `PRAGMA foreign_key_list("${table.replaceAll('"', '""')}")`,
        rowMode: "array",
        callback: (row) => {
          fks.push({
            id: Number(row[0]),
            seq: Number(row[1]),
            table: String(row[2]),
            from: String(row[3]),
            to: row[4] == null ? "" : String(row[4]),
            onUpdate: String(row[5] ?? ""),
            onDelete: String(row[6] ?? ""),
          });
        },
      });
      foreignKeys[table] = fks;
    }

    return { tables, foreignKeys };
  } finally {
    db.close();
  }
}

describe("SQLite Explorer .db loading & diagnostics", () => {
  it("opens a standard rollback-journal .db file and reads tables + foreign keys", () => {
    const dbPath = join(tempDir, "standard.db");
    execFileSync("sqlite3", [
      dbPath,
      [
        "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL);",
        "CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), total INTEGER);",
        "INSERT INTO customers VALUES (1, 'Maya'), (2, 'Devon');",
        "INSERT INTO orders VALUES (10, 1, 5000);",
      ].join(" "),
    ]);

    const bytes = new Uint8Array(readFileSync(dbPath));
    expect(isSqliteHeader(bytes)).toBe(true);
    const inspected = deserializeAndInspect(bytes);
    expect(inspected.tables).toEqual(["customers", "orders"]);
    expect(inspected.foreignKeys.orders).toHaveLength(1);
    expect(inspected.foreignKeys.orders[0]).toMatchObject({
      table: "customers",
      from: "customer_id",
      to: "id",
    });
  });

  it("normalizes and opens a WAL-mode .db file (header bytes 18-19 = 2)", () => {
    const walPath = join(tempDir, "wal-mode.db");
    execFileSync("sqlite3", [
      walPath,
      [
        "PRAGMA journal_mode = WAL;",
        "CREATE TABLE products (id INTEGER PRIMARY KEY, sku TEXT);",
        "INSERT INTO products VALUES (1, 'HW-01'), (2, 'HW-02');",
        "PRAGMA wal_checkpoint(TRUNCATE);",
      ].join(" "),
    ]);

    const bytes = new Uint8Array(readFileSync(walPath));
    expect(bytes[18]).toBe(2);
    expect(bytes[19]).toBe(2);

    const normalized = prepareBytesForDeserialize(bytes);
    expect(normalized[18]).toBe(1);
    expect(normalized[19]).toBe(1);
    // Original buffer must not be mutated in place
    expect(bytes[18]).toBe(2);

    const inspected = deserializeAndInspect(bytes);
    expect(inspected.tables).toEqual(["products"]);
  });

  it("diagnoses empty files, WAL sidecars, plain SQL dumps, UTF-16 DBs, and invalid files", () => {
    expect(diagnoseSqliteBytes(new Uint8Array(0), "empty.db")?.code).toBe("empty-database");

    const walSidecar = new Uint8Array([0x37, 0x7f, 0x06, 0x82, 0, 0, 0, 0]);
    expect(diagnoseSqliteBytes(walSidecar, "app.db-wal")?.code).toBe("sidecar-file");

    const sqlDump = new TextEncoder().encode("CREATE TABLE t (id INTEGER PRIMARY KEY);\nINSERT INTO t VALUES (1);\n");
    expect(diagnoseSqliteBytes(sqlDump, "backup.sql")?.code).toBe("sql-text-file");

    const utf16Header = new Uint8Array(100);
    utf16Header.set(new TextEncoder().encode("SQLite format 3\0"));
    utf16Header[59] = 2; // UTF-16le
    expect(diagnoseSqliteBytes(utf16Header, "utf16.db")?.code).toBe("unsupported-encoding");

    const randomBytes = new Uint8Array(256).fill(0xab);
    expect(diagnoseSqliteBytes(randomBytes, "encrypted.db")?.code).toBe("invalid-database");
  });
});

describe("SQLite Explorer per-statement splitting & ER relations", () => {
  it("returns exact character ranges for per-statement Run gutter buttons", () => {
    const script = [
      "-- Comment before first query",
      "SELECT * FROM customers LIMIT 10;",
      "",
      "SELECT count(*)",
      "FROM orders;",
    ].join("\n");

    const stmts = splitStatements(script);
    expect(stmts).toHaveLength(2);
    expect(stmts[0].line).toBe(2);
    expect(script.slice(stmts[0].start, stmts[0].end)).toBe("SELECT * FROM customers LIMIT 10");
    expect(stmts[1].line).toBe(4);
    expect(script.slice(stmts[1].start, stmts[1].end)).toBe("SELECT count(*)\nFROM orders");
  });

  it("extracts declared foreign keys from the sample database and infers *_id relations when absent", () => {
    const db = new sqlite3.oo1.DB(":memory:", "c");
    try {
      for (const stmt of splitStatements(SAMPLE_DATABASE_SQL)) {
        db.exec({ sql: stmt.sql });
      }
      const exported = sqlite3.capi.sqlite3_js_db_export(db);
      const inspected = deserializeAndInspect(exported);
      expect(inspected.tables).toEqual(["customers", "order_items", "orders", "products"]);
      expect(inspected.foreignKeys.orders).toHaveLength(1);
      expect(inspected.foreignKeys.order_items).toHaveLength(2);
    } finally {
      db.close();
    }

    // Simulate a schema without explicit PRAGMA foreign_key_list constraints (e.g. Northwind SQLite)
    const tables = [
      {
        name: "Customers",
        kind: "table",
        tableName: "Customers",
        rowCount: 91,
        sql: null,
        columns: [
          { cid: 0, name: "Id", type: "TEXT", notnull: true, defaultValue: null, pk: 1 },
          { cid: 1, name: "CompanyName", type: "TEXT", notnull: false, defaultValue: null, pk: 0 },
        ],
        foreignKeys: [],
      },
      {
        name: "Orders",
        kind: "table",
        tableName: "Orders",
        rowCount: 830,
        sql: null,
        columns: [
          { cid: 0, name: "Id", type: "INTEGER", notnull: true, defaultValue: null, pk: 1 },
          { cid: 1, name: "CustomerId", type: "TEXT", notnull: false, defaultValue: null, pk: 0 },
        ],
        foreignKeys: [],
      },
    ];

    const declared = extractDeclaredRelations(tables);
    expect(declared).toHaveLength(0);
    const inferred = inferForeignKeyRelations(tables, declared);
    expect(inferred).toHaveLength(1);
    expect(inferred[0]).toMatchObject({
      sourceTable: "Orders",
      sourceColumn: "CustomerId",
      targetTable: "Customers",
      targetColumn: "Id",
      inferred: true,
    });
  });
});

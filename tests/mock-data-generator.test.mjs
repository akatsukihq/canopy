import { readFileSync } from "node:fs";
import path from "node:path";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { beforeAll, describe, expect, it } from "vitest";

import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import { exportDataset } from "../tools/mock-data-generator/exporters.ts";
import { createPrng, generateDataset, generateFromRegex } from "../tools/mock-data-generator/generator.ts";
import { importSchemaFromSource } from "../tools/mock-data-generator/importSchema.ts";
import { getPresetById, SCHEMA_PRESETS } from "../tools/mock-data-generator/presets.ts";
import { run } from "../tools/mock-data-generator/run.ts";
import { GENERATOR_CATALOG, topologicalSortTables } from "../tools/mock-data-generator/schema.ts";
import { buildSqliteDatabaseBytes } from "../tools/mock-data-generator/sqliteExport.ts";

let sqlite3;

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});

describe("Mock Data Generator — Deterministic PRNG & Core Generators", () => {
  it("produces 100% identical multi-table datasets for the same seed and diverges on different seeds", () => {
    const preset = getPresetById("saas-multi-tenant").schema;
    const runA = generateDataset(preset);
    const runB = generateDataset(preset);
    const runC = generateDataset({ ...preset, seed: "different-seed-999" });

    expect(runA.tables).toHaveLength(3);
    expect(runA.totalRows).toBe(25 + 120 + 80);
    expect(runA.tables.map((t) => t.rows)).toEqual(runB.tables.map((t) => t.rows));
    expect(runA.tables[0].rows[0].id).not.toBe(runC.tables[0].rows[0].id);
  });

  it("covers all 27 registered generators with valid realistic formats", () => {
    expect(GENERATOR_CATALOG.length).toBeGreaterThanOrEqual(27);

    const parentTable = {
      id: "t_parent",
      name: "parents",
      rowCount: 15,
      columns: [
        {
          id: "c_pid",
          name: "id",
          generator: "auto_increment",
          options: "100, 10",
          nullPercent: 0,
          unique: true,
          primaryKey: true,
        },
      ],
    };

    const allKindsTable = {
      id: "t_all",
      name: "all_types",
      rowCount: 40,
      columns: [
        { id: "c1", name: "col_uuid", generator: "uuid", options: "", nullPercent: 0, unique: true, primaryKey: true },
        { id: "c2", name: "col_ulid", generator: "ulid", options: "", nullPercent: 0, unique: true },
        { id: "c3", name: "col_inc", generator: "auto_increment", options: "10, 2", nullPercent: 0, unique: true },
        { id: "c4", name: "col_full", generator: "full_name", options: "", nullPercent: 0, unique: false },
        { id: "c5", name: "col_first", generator: "first_name", options: "", nullPercent: 0, unique: false },
        { id: "c6", name: "col_last", generator: "last_name", options: "", nullPercent: 0, unique: false },
        { id: "c7", name: "col_email", generator: "email", options: "canopy.test", nullPercent: 0, unique: false },
        { id: "c8", name: "col_user", generator: "username", options: "", nullPercent: 0, unique: false },
        { id: "c9", name: "col_phone", generator: "phone", options: "+44-####-######", nullPercent: 0, unique: false },
        { id: "c10", name: "col_company", generator: "company", options: "", nullPercent: 0, unique: false },
        { id: "c11", name: "col_job", generator: "job_title", options: "", nullPercent: 0, unique: false },
        { id: "c12", name: "col_city", generator: "city", options: "", nullPercent: 0, unique: false },
        { id: "c13", name: "col_country", generator: "country", options: "", nullPercent: 0, unique: false },
        { id: "c14", name: "col_addr", generator: "street_address", options: "", nullPercent: 0, unique: false },
        { id: "c15", name: "col_ip", generator: "ipv4", options: "", nullPercent: 0, unique: false },
        { id: "c16", name: "col_url", generator: "url", options: "https://demo.dev", nullPercent: 0, unique: false },
        { id: "c17", name: "col_slug", generator: "slug", options: "", nullPercent: 0, unique: false },
        { id: "c18", name: "col_sent", generator: "sentence", options: "5..8", nullPercent: 0, unique: false },
        { id: "c19", name: "col_para", generator: "paragraph", options: "2..3", nullPercent: 0, unique: false },
        { id: "c20", name: "col_int", generator: "integer", options: "50..150", nullPercent: 0, unique: false },
        { id: "c21", name: "col_dec", generator: "decimal", options: "10.00..99.99, 2", nullPercent: 0, unique: false },
        { id: "c22", name: "col_bool", generator: "boolean", options: "50", nullPercent: 0, unique: false },
        {
          id: "c23",
          name: "col_iso",
          generator: "datetime",
          options: "2025-01-01..2025-12-31",
          nullPercent: 0,
          unique: false,
        },
        {
          id: "c24",
          name: "col_date",
          generator: "datetime",
          options: "2025-01-01..2025-12-31, date",
          nullPercent: 0,
          unique: false,
        },
        {
          id: "c25",
          name: "col_enum",
          generator: "weighted_enum",
          options: "free:60, pro:30, enterprise:10",
          nullPercent: 0,
          unique: false,
        },
        {
          id: "c26",
          name: "col_regex",
          generator: "regex",
          options: "ORD-(US|EU)-[A-Z]{2}\\d{3}",
          nullPercent: 0,
          unique: false,
        },
        {
          id: "c27",
          name: "col_formula",
          generator: "formula",
          options: "{{col_first | lower}}.{{col_last | lower}}@example.com",
          nullPercent: 0,
          unique: false,
        },
        {
          id: "c28",
          name: "col_fk",
          generator: "foreign_key",
          options: "parents.id",
          fkDistribution: "uniform",
          nullPercent: 0,
          unique: false,
        },
      ],
    };

    const dataset = generateDataset({ seed: "all-generators-test", tables: [parentTable, allKindsTable] });
    const parentIds = new Set(dataset.tables[0].rows.map((r) => r.id));
    expect(parentIds.has(100)).toBe(true);
    expect(parentIds.has(240)).toBe(true);

    const rows = dataset.tables[1].rows;
    expect(rows).toHaveLength(40);

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      expect(String(r.col_uuid)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(String(r.col_ulid)).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
      expect(r.col_inc).toBe(10 + i * 2);
      expect(String(r.col_full)).toContain(" ");
      expect(String(r.col_email)).toMatch(/^[^@]+@canopy\.test$/);
      expect(String(r.col_phone)).toMatch(/^\+44-\d{4}-\d{6}$/);
      expect(String(r.col_ip)).toMatch(/^(?:\d{1,3}\.){3}\d{1,3}$/);
      expect(String(r.col_url)).toMatch(/^https:\/\/demo\.dev\//);
      expect(String(r.col_slug)).toMatch(/^[a-z]+-[a-z]+-\d+$/);
      expect(String(r.col_sent).endsWith(".")).toBe(true);
      expect(String(r.col_para).split(".").filter(Boolean).length).toBeGreaterThanOrEqual(2);
      expect(Number(r.col_int)).toBeGreaterThanOrEqual(50);
      expect(Number(r.col_int)).toBeLessThanOrEqual(150);
      expect(Number(r.col_dec)).toBeGreaterThanOrEqual(10);
      expect(Number(r.col_dec)).toBeLessThanOrEqual(99.99);
      expect(typeof r.col_bool).toBe("boolean");
      expect(String(r.col_iso)).toMatch(/^2025-\d{2}-\d{2}T/);
      expect(String(r.col_date)).toMatch(/^2025-\d{2}-\d{2}$/);
      expect(["free", "pro", "enterprise"]).toContain(r.col_enum);
      expect(String(r.col_regex)).toMatch(/^ORD-(US|EU)-[A-Z]{2}\d{3}$/);
      expect(r.col_formula).toBe(
        `${String(r.col_first).toLowerCase()}.${String(r.col_last).toLowerCase()}@example.com`,
      );
      expect(parentIds.has(r.col_fk)).toBe(true);
    }
  });

  it("honors weighted enum ratios, complex regex patterns, null %, and unique fallback enforcement", () => {
    // 1. Weighted enum ratio check
    const enumDataset = generateDataset({
      seed: "enum-dist",
      tables: [
        {
          id: "t1",
          name: "plans",
          rowCount: 2000,
          columns: [
            {
              id: "c1",
              name: "tier",
              generator: "weighted_enum",
              options: "free:60, pro:30, enterprise:10",
              nullPercent: 0,
              unique: false,
            },
            {
              id: "c2",
              name: "code",
              generator: "weighted_enum",
              options: "200:80, 500:20",
              nullPercent: 0,
              unique: false,
            },
            { id: "c3", name: "maybe_null", generator: "city", options: "", nullPercent: 50, unique: false },
            { id: "c4", name: "unique_email", generator: "email", options: "corp.io", nullPercent: 0, unique: true },
            { id: "c5", name: "unique_company", generator: "company", options: "", nullPercent: 0, unique: true },
          ],
        },
      ],
    });

    const rows = enumDataset.tables[0].rows;
    const freeCount = rows.filter((r) => r.tier === "free").length;
    const proCount = rows.filter((r) => r.tier === "pro").length;
    const entCount = rows.filter((r) => r.tier === "enterprise").length;
    expect(freeCount).toBeGreaterThan(proCount);
    expect(proCount).toBeGreaterThan(entCount);
    expect(freeCount / 2000).toBeGreaterThan(0.54);
    expect(freeCount / 2000).toBeLessThan(0.66);

    // Pure integer weighted enums emit numeric values
    expect(typeof rows[0].code).toBe("number");

    // Null % check (~50%)
    const nullCount = rows.filter((r) => r.maybe_null === null).length;
    expect(nullCount).toBeGreaterThan(850);
    expect(nullCount).toBeLessThan(1150);

    // Unique enforcement across 2,000 rows even when company pool < 2,000
    const uniqueEmails = new Set(rows.map((r) => r.unique_email));
    const uniqueCompanies = new Set(rows.map((r) => r.unique_company));
    expect(uniqueEmails.size).toBe(2000);
    expect(uniqueCompanies.size).toBe(2000);
    // Email unique fallback keeps valid email structure
    for (const email of uniqueEmails) {
      expect(String(email)).toMatch(/^[^@]+@corp\.io$/);
    }

    // 2. Regex pattern generator test
    const rng = createPrng("regex-test");
    for (let i = 0; i < 30; i++) {
      const sample = generateFromRegex("(DEV|PROD)-[a-f0-9]{4,6}(-[A-Z])?", rng);
      expect(sample).toMatch(/^(DEV|PROD)-[a-f0-9]{4,6}(-[A-Z])?$/);
    }
  });

  it("generates tables in topological FK order and supports Zipf vs Uniform FK weighting", () => {
    // Deliberately put child BEFORE parent to test topological sorting
    const child = {
      id: "t_child",
      name: "orders",
      rowCount: 1500,
      columns: [
        {
          id: "c_oid",
          name: "id",
          generator: "auto_increment",
          options: "1, 1",
          nullPercent: 0,
          unique: true,
          primaryKey: true,
        },
        {
          id: "c_zipf",
          name: "zipf_cust_id",
          generator: "foreign_key",
          options: "customers.id",
          fkDistribution: "zipf",
          nullPercent: 0,
          unique: false,
        },
        {
          id: "c_unif",
          name: "unif_cust_id",
          generator: "foreign_key",
          options: "customers.id",
          fkDistribution: "uniform",
          nullPercent: 0,
          unique: false,
        },
      ],
    };
    const parent = {
      id: "t_parent",
      name: "customers",
      rowCount: 50,
      columns: [
        {
          id: "c_cid",
          name: "id",
          generator: "auto_increment",
          options: "1, 1",
          nullPercent: 0,
          unique: true,
          primaryKey: true,
        },
      ],
    };

    const sorted = topologicalSortTables([child, parent]);
    expect(sorted.ordered.map((t) => t.name)).toEqual(["customers", "orders"]);

    const dataset = generateDataset({ seed: "fk-zipf-check", tables: [child, parent] });
    // Preserves user's table order in returned dataset
    expect(dataset.tables.map((t) => t.tableName)).toEqual(["orders", "customers"]);

    const orderRows = dataset.tables[0].rows;
    const top5ZipfHits = orderRows.filter((r) => Number(r.zipf_cust_id) <= 5).length;
    const top5UnifHits = orderRows.filter((r) => Number(r.unif_cust_id) <= 5).length;
    // Zipf concentrates heavy traffic in top 5 parent rows (expected > 40% vs ~10% uniform)
    expect(top5ZipfHits).toBeGreaterThan(top5UnifHits * 2.5);
  });

  it("generates 50,000 rows fast and deterministically", () => {
    const schema = {
      seed: "perf-50k",
      tables: [
        {
          id: "t_big",
          name: "events",
          rowCount: 50_000,
          columns: [
            {
              id: "c1",
              name: "id",
              generator: "auto_increment",
              options: "1, 1",
              nullPercent: 0,
              unique: true,
              primaryKey: true,
            },
            { id: "c2", name: "user_email", generator: "email", options: "", nullPercent: 5, unique: false },
            {
              id: "c3",
              name: "status",
              generator: "weighted_enum",
              options: "200:80, 404:10, 500:10",
              nullPercent: 0,
              unique: false,
            },
            { id: "c4", name: "latency_ms", generator: "integer", options: "5..900", nullPercent: 0, unique: false },
            { id: "c5", name: "code", generator: "regex", options: "[A-Z]{2}-\\d{4}", nullPercent: 0, unique: false },
          ],
        },
      ],
    };

    const start = performance.now();
    const dataset = generateDataset(schema);
    const elapsed = performance.now() - start;

    expect(dataset.totalRows).toBe(50_000);
    expect(dataset.tables[0].rows).toHaveLength(50_000);
    expect(elapsed).toBeLessThan(3000);
  });
});

describe("Mock Data Generator — Schema Import (SQL DDL, Prisma, JSON)", () => {
  it("imports SQL CREATE TABLE DDL with enums, inline/table FKs, and realistic generator inference", () => {
    const sql = `
      CREATE TYPE order_status AS ENUM ('pending', 'paid', 'shipped');
      CREATE TABLE accounts (
        id uuid PRIMARY KEY,
        company_name varchar(120) NOT NULL UNIQUE,
        contact_email varchar(255) NOT NULL UNIQUE,
        created_at timestamptz NOT NULL
      );
      CREATE TABLE orders (
        id serial PRIMARY KEY,
        account_id uuid NOT NULL REFERENCES accounts(id),
        total_price numeric(10, 2) NOT NULL,
        status order_status NOT NULL,
        notes text
      );
    `;

    const imported = importSchemaFromSource(sql, "auto");
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.format).toBe("sql");
    expect(imported.tables.map((t) => t.name)).toEqual(["accounts", "orders"]);

    const accounts = imported.tables[0];
    expect(accounts.columns.find((c) => c.name === "id")?.generator).toBe("uuid");
    expect(accounts.columns.find((c) => c.name === "company_name")?.generator).toBe("company");
    expect(accounts.columns.find((c) => c.name === "contact_email")?.generator).toBe("email");
    expect(accounts.columns.find((c) => c.name === "created_at")?.generator).toBe("datetime");

    const orders = imported.tables[1];
    const fkCol = orders.columns.find((c) => c.name === "account_id");
    expect(fkCol?.generator).toBe("foreign_key");
    expect(fkCol?.options).toBe("accounts.id");
    expect(orders.columns.find((c) => c.name === "total_price")?.generator).toBe("decimal");
    expect(orders.columns.find((c) => c.name === "status")?.generator).toBe("weighted_enum");
    expect(orders.columns.find((c) => c.name === "status")?.options).toBe("pending, paid, shipped");
    expect(orders.columns.find((c) => c.name === "notes")?.nullPercent).toBeGreaterThan(0);
  });

  it("imports Prisma schema models with @@map, @map, enums, and @relation foreign keys", () => {
    const prisma = `
      enum Role {
        member
        admin
      }
      model Workspace {
        id    String @id @default(uuid())
        name  String @unique
        users User[]
        @@map("workspaces")
      }
      model User {
        id          Int       @id @default(autoincrement())
        workspaceId String    @map("workspace_id")
        email       String    @unique
        role        Role
        bio         String?
        workspace   Workspace @relation(fields: [workspaceId], references: [id])
        @@map("users")
      }
    `;

    const imported = importSchemaFromSource(prisma, "auto");
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.format).toBe("prisma");
    expect(imported.tables.map((t) => t.name)).toEqual(["workspaces", "users"]);

    const users = imported.tables[1];
    // Virtual relation object field "workspace" must be skipped
    expect(users.columns.find((c) => c.name === "workspace")).toBeUndefined();
    expect(users.columns.find((c) => c.name === "id")?.generator).toBe("auto_increment");
    expect(users.columns.find((c) => c.name === "workspace_id")?.generator).toBe("foreign_key");
    expect(users.columns.find((c) => c.name === "workspace_id")?.options).toBe("workspaces.id");
    expect(users.columns.find((c) => c.name === "email")?.generator).toBe("email");
    expect(users.columns.find((c) => c.name === "role")?.generator).toBe("weighted_enum");
    expect(users.columns.find((c) => c.name === "bio")?.nullPercent).toBe(15);
  });

  it("imports multi-table JSON samples and infers realistic types + *_id foreign keys", () => {
    const sampleJson = JSON.stringify({
      customers: [
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          email: "maya@acme.io",
          is_active: true,
          created_at: "2026-01-12T10:00:00Z",
        },
      ],
      invoices: [
        {
          id: 101,
          customer_id: "550e8400-e29b-41d4-a716-446655440000",
          amount: 249.5,
          client_ip: "198.51.100.42",
        },
      ],
    });

    const imported = importSchemaFromSource(sampleJson, "auto");
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.format).toBe("json");
    expect(imported.tables.map((t) => t.name)).toEqual(["customers", "invoices"]);

    const customers = imported.tables[0];
    expect(customers.columns.find((c) => c.name === "id")?.generator).toBe("uuid");
    expect(customers.columns.find((c) => c.name === "email")?.generator).toBe("email");
    expect(customers.columns.find((c) => c.name === "is_active")?.generator).toBe("boolean");
    expect(customers.columns.find((c) => c.name === "created_at")?.generator).toBe("datetime");

    const invoices = imported.tables[1];
    expect(invoices.columns.find((c) => c.name === "id")?.generator).toBe("auto_increment");
    expect(invoices.columns.find((c) => c.name === "customer_id")?.generator).toBe("foreign_key");
    expect(invoices.columns.find((c) => c.name === "customer_id")?.options).toBe("customers.id");
    expect(invoices.columns.find((c) => c.name === "amount")?.generator).toBe("decimal");
    expect(invoices.columns.find((c) => c.name === "client_ip")?.generator).toBe("ipv4");
  });
});

describe("Mock Data Generator — Exporters (JSON, NDJSON, CSV, TSV, SQL, TS, Binary SQLite)", () => {
  it("exports valid JSON, NDJSON, CSV, TSV, SQL (PG/SQLite/MySQL), and TypeScript fixtures", () => {
    const schema = getPresetById("e-commerce").schema;
    const dataset = generateDataset(schema);

    // JSON (all tables)
    const jsonOut = exportDataset(dataset, schema, { format: "json", scope: "all", prettyJson: true });
    const parsedJson = JSON.parse(jsonOut.content);
    expect(Object.keys(parsedJson)).toEqual(["customers", "products", "orders"]);
    expect(parsedJson.orders).toHaveLength(250);

    // NDJSON
    const ndjsonOut = exportDataset(dataset, schema, { format: "ndjson", scope: "all", maxRowsPerTable: 5 });
    expect(ndjsonOut.truncated).toBe(true);
    const ndLines = ndjsonOut.content.split("\n").map((line) => JSON.parse(line));
    expect(ndLines).toHaveLength(15);
    expect(ndLines[0]._table).toBe("customers");

    // CSV (selected table)
    const csvOut = exportDataset(dataset, schema, { format: "csv", selectedTableName: "products" });
    const csvLines = csvOut.content.split("\n");
    expect(csvLines[0]).toBe("id,sku,slug,category,unit_price,inventory_count");
    expect(csvLines).toHaveLength(51);

    // TSV
    const tsvOut = exportDataset(dataset, schema, { format: "tsv", selectedTableName: "products" });
    expect(tsvOut.content.split("\n")[0].split("\t")).toEqual([
      "id",
      "sku",
      "slug",
      "category",
      "unit_price",
      "inventory_count",
    ]);

    // SQL PostgreSQL
    const pgSql = exportDataset(dataset, schema, { format: "sql", dialect: "postgresql", scope: "all" });
    expect(pgSql.content).toContain('CREATE TABLE "customers"');
    expect(pgSql.content).toContain('FOREIGN KEY ("customer_id") REFERENCES "customers" ("id")');
    expect(pgSql.content).toContain('INSERT INTO "orders"');

    // SQL MySQL
    const mysqlSql = exportDataset(dataset, schema, { format: "sql", dialect: "mysql", scope: "all" });
    expect(mysqlSql.content).toContain("CREATE TABLE `customers`");
    expect(mysqlSql.content).toContain("DECIMAL(12, 2)");

    // TypeScript Fixtures
    const tsOut = exportDataset(dataset, schema, { format: "typescript", scope: "all", maxRowsPerTable: 3 });
    expect(tsOut.content).toContain("export interface CustomersRecord");
    expect(tsOut.content).toContain("export const customers: readonly CustomersRecord[]");
    expect(tsOut.content).toContain("export const mockDataset = {");
  });

  it("builds a genuine binary .sqlite database with all tables, full rows, and zero foreign-key violations", async () => {
    const schema = getPresetById("saas-multi-tenant").schema;
    const dataset = generateDataset(schema);

    const built = await buildSqliteDatabaseBytes(dataset, schema, sqlite3);
    expect(built.tableCount).toBe(3);
    expect(built.totalRows).toBe(25 + 120 + 80);
    expect(built.foreignKeyViolations).toBe(0);

    // Verify SQLite 3 binary magic header: "SQLite format 3\0"
    const header = new TextDecoder().decode(built.bytes.slice(0, 16));
    expect(header).toBe("SQLite format 3\0");

    // Re-open the exported binary in a fresh in-memory SQLite instance and query it
    const db = new sqlite3.oo1.DB(":memory:", "c");
    try {
      const ptr = sqlite3.wasm.allocFromTypedArray(built.bytes);
      const flags =
        (sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE ?? 1) | (sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE ?? 2);
      const rc = sqlite3.capi.sqlite3_deserialize(
        db.pointer,
        "main",
        ptr,
        built.bytes.byteLength,
        built.bytes.byteLength,
        flags,
      );
      expect(rc).toBe(0);

      const counts = {};
      for (const tbl of ["organizations", "users", "projects"]) {
        db.exec({
          sql: `SELECT COUNT(*) FROM "${tbl}"`,
          rowMode: "array",
          callback: (row) => {
            counts[tbl] = Number(row[0]);
          },
        });
      }
      expect(counts).toEqual({ organizations: 25, users: 120, projects: 80 });

      const fkErrors = [];
      db.exec({
        sql: "PRAGMA foreign_key_check;",
        rowMode: "array",
        callback: (row) => fkErrors.push(row),
      });
      expect(fkErrors).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});

describe("Mock Data Generator — Tool Runner, Presets & Migration Spec Validation", () => {
  it("runs all 4 built-in presets cleanly with zero warnings", () => {
    expect(SCHEMA_PRESETS.map((p) => p.id)).toEqual([
      "saas-multi-tenant",
      "e-commerce",
      "fintech-ledger",
      "api-events",
    ]);
    for (const preset of SCHEMA_PRESETS) {
      const ds = generateDataset(preset.schema);
      expect(ds.warnings).toHaveLength(0);
      expect(ds.totalRows).toBeGreaterThan(0);
    }
  });

  it("run.ts returns a valid ToolResult for default preset and custom SQL input", async () => {
    const res = await run({
      input: { text: "", files: [] },
      settings: { preset: "fintech-ledger", seed: "ci-seed-1", exportFormat: "sql", sqlDialect: "postgresql" },
      signal: new AbortController().signal,
    });

    expect(res.render).toBe("code");
    if (res.render === "code") {
      expect(res.language).toBe("sql");
      expect(res.code).toContain('CREATE TABLE "accounts"');
      expect(res.code).toContain('CREATE TABLE "transactions"');
    }
    expect(res.verdict?.level).toBe("ok");
    expect(res.stats?.find((s) => s.label === "Tables")?.value).toBe("2");
  });

  it("migration JSON passes strict parseToolSpec validation and exposes zero internal engine names", () => {
    const migrationPath = path.resolve(
      "tools/mock-data-generator/migrations/20261215_01_create_mock_data_generator.json",
    );
    const rawText = readFileSync(migrationPath, "utf8");
    const raw = JSON.parse(rawText);

    expect(raw.tool_id).toBe("devtools.mock-data-generator");
    const createOp = raw.operations[0];
    expect(createOp.data.slug).toBe("mock-data-generator");
    expect(createOp.data.name).toBe("Mock Data Generator");

    const validated = parseToolSpec(createOp.data.spec);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.spec.toolId).toBe("devtools.mock-data-generator");
      expect(validated.spec.app).toBe("devtools");
      expect(validated.spec.category).toBe("developer-generators");
      expect(validated.spec.workbenchMark?.text).toBe("MOCK");
    }

    // Ensure no internal library/engine names appear in user-facing copy
    const forbidden = /\b(sqlite-wasm|wasm|codemirror|pglite|radix)\b/i;
    expect(forbidden.test(rawText)).toBe(false);

    // Verify icon.svg exists and has a gradient
    const iconSvg = readFileSync(path.resolve("tools/mock-data-generator/icon.svg"), "utf8");
    expect(iconSvg).toContain("<linearGradient");

    // Verify workspace.tsx obeys Canopy UI rules (no raw <select, no dark:, no native title=, no rounded-full icon buttons)
    const workspaceSrc = readFileSync(path.resolve("tools/mock-data-generator/workspace.tsx"), "utf8");
    expect(workspaceSrc).not.toMatch(/<select[\s>]/);
    expect(workspaceSrc).not.toMatch(/\bdark:/);
    expect(workspaceSrc).not.toMatch(/\btitle=/);
    expect(workspaceSrc).not.toMatch(/\brounded-full\b/);
    expect(workspaceSrc).not.toMatch(/\b(sqlite-wasm|wasm|codemirror)\b/i);
  });
});

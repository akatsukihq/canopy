import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import {
  EXPORT_TARGETS,
  generateCode,
  generateDbml,
  generateDrizzleSchema,
  generateErdSvg,
  generateMysqlDdl,
  generatePostgresDdl,
  generatePrismaSchema,
  generateSqliteDdl,
  generateTypeScriptInterfaces,
} from "../tools/erd-studio/generators.ts";
import { detectSchemaFormat, parseDbml, parsePrisma, parseSchema, parseSqlDdl } from "../tools/erd-studio/parsers.ts";
import run from "../tools/erd-studio/run.ts";
import {
  generateDefaultSampleQuery,
  generateSeedSql,
  SchemaSandboxSession,
  splitSqlStatements,
} from "../tools/erd-studio/sandbox.ts";
import {
  computeGridLayout,
  lintSchema,
  STARTER_TEMPLATES,
  topologicalSortTables,
} from "../tools/erd-studio/schemaModel.ts";

describe("ERD Studio — Format Detection & Multi-Format Parsing", () => {
  it("auto-detects SQL DDL, DBML, and Prisma formats", () => {
    expect(detectSchemaFormat("CREATE TABLE users (id uuid PRIMARY KEY);")).toBe("sql");
    expect(detectSchemaFormat("Table users {\n  id uuid [pk]\n}")).toBe("dbml");
    expect(detectSchemaFormat("model User {\n  id String @id\n}")).toBe("prisma");
  });

  it("parses PostgreSQL DDL with enums, inline REFERENCES, composite PK, ALTER TABLE FK, and CREATE INDEX", () => {
    const sql = `
      CREATE TYPE user_status AS ENUM ('active', 'invited', 'suspended');

      CREATE TABLE IF NOT EXISTS "organizations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "name" varchar(120) NOT NULL,
        "slug" varchar(80) NOT NULL UNIQUE
      );

      CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        email varchar(255) NOT NULL UNIQUE,
        status user_status NOT NULL DEFAULT 'active',
        metadata jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE memberships (
        org_id uuid NOT NULL,
        user_id uuid NOT NULL,
        role varchar(40) NOT NULL,
        PRIMARY KEY (org_id, user_id)
      );

      ALTER TABLE memberships
        ADD CONSTRAINT fk_memberships_org FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;
      ALTER TABLE memberships
        ADD FOREIGN KEY (user_id) REFERENCES users(id);

      CREATE INDEX idx_users_org ON users (organization_id);
    `;

    const { format, graph, warnings } = parseSchema(sql);
    expect(format).toBe("sql");
    expect(warnings).toHaveLength(0);
    expect(graph.enums).toEqual([{ name: "user_status", values: ["active", "invited", "suspended"] }]);
    expect(graph.tables.map((t) => t.name)).toEqual(["organizations", "users", "memberships"]);

    const users = graph.tables.find((t) => t.name === "users");
    expect(users?.columns.find((c) => c.name === "id")?.primaryKey).toBe(true);
    expect(users?.columns.find((c) => c.name === "email")?.unique).toBe(true);
    expect(users?.columns.find((c) => c.name === "metadata")?.nullable).toBe(true);
    expect(users?.columns.find((c) => c.name === "organization_id")?.references).toEqual({
      table: "organizations",
      column: "id",
      onDelete: "CASCADE",
    });
    expect(users?.indexes).toHaveLength(1);
    expect(users?.indexes[0].columns).toEqual(["organization_id"]);

    const memberships = graph.tables.find((t) => t.name === "memberships");
    expect(memberships?.columns.filter((c) => c.primaryKey).map((c) => c.name)).toEqual(["org_id", "user_id"]);
    expect(graph.relations).toHaveLength(3);
  });

  it("parses MySQL backtick DDL with AUTO_INCREMENT, inline KEY, and table-level FOREIGN KEY", () => {
    const mysql = `
      CREATE TABLE \`accounts\` (
        \`id\` BIGINT NOT NULL AUTO_INCREMENT,
        \`email\` VARCHAR(255) NOT NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_email\` (\`email\`)
      ) ENGINE=InnoDB;

      CREATE TABLE \`invoices\` (
        \`id\` BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        \`account_id\` BIGINT NOT NULL,
        \`amount\` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
        KEY \`idx_invoices_account\` (\`account_id\`),
        CONSTRAINT \`fk_invoices_account\` FOREIGN KEY (\`account_id\`) REFERENCES \`accounts\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB;
    `;

    const { graph } = parseSqlDdl(mysql);
    expect(graph.tables).toHaveLength(2);
    const invoices = graph.tables.find((t) => t.name === "invoices");
    expect(invoices?.columns.find((c) => c.name === "amount")?.type).toBe("DECIMAL(10, 2)");
    expect(invoices?.columns.find((c) => c.name === "account_id")?.references?.table).toBe("accounts");
    expect(invoices?.indexes.some((i) => i.columns[0] === "account_id")).toBe(true);
    expect(graph.relations).toHaveLength(1);
    expect(graph.relations[0].cardinality).toBe("N:1");
  });

  it("parses SQLite DDL with INTEGER PRIMARY KEY AUTOINCREMENT and inline REFERENCES", () => {
    const sqlite = `
      CREATE TABLE IF NOT EXISTS authors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL
      );
      CREATE TABLE books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        author_id INTEGER NOT NULL REFERENCES authors(id),
        isbn TEXT UNIQUE
      );
      CREATE INDEX idx_books_author ON books (author_id);
    `;
    const { graph } = parseSqlDdl(sqlite);
    expect(graph.tables).toHaveLength(2);
    expect(graph.relations).toHaveLength(1);
    expect(lintSchema(graph)).toHaveLength(0);
  });

  it("parses DBML tables, enums, aliases, indexes, and all 4 Ref cardinalities (>, <, -, <>)", () => {
    const dbml = `
      Enum role_type {
        admin
        member
      }

      Table users as u {
        id uuid [pk]
        email varchar(255) [not null, unique]
        role role_type [not null, default: 'member']
      }

      Table profiles {
        id uuid [pk]
        user_id uuid [not null, unique, ref: - u.id]
      }

      Table posts {
        id uuid [pk]
        author_id uuid [not null]
        indexes {
          author_id
        }
      }

      Table tags {
        id uuid [pk]
        name varchar(64) [not null, unique]
      }

      Ref: posts.author_id > u.id
      Ref: users.id < posts.author_id
      Ref: posts.id <> tags.id
    `;

    const { graph } = parseDbml(dbml);
    expect(graph.enums).toHaveLength(1);
    expect(graph.tables.map((t) => t.name)).toEqual(["users", "profiles", "posts", "tags"]);

    const profileRel = graph.relations.find((r) => r.fromTable === "profiles" && r.toTable === "users");
    expect(profileRel?.cardinality).toBe("1:1");

    const postRel = graph.relations.find((r) => r.fromTable === "posts" && r.toTable === "users");
    expect(postRel?.cardinality).toBe("N:1");

    const tagRel = graph.relations.find((r) => r.fromTable === "posts" && r.toTable === "tags");
    expect(tagRel?.cardinality).toBe("N:M");
  });

  it("parses Prisma models, enums, @relation, @@map, @map, @@index, and aligns uuid FK types", () => {
    const prisma = `
      enum Plan {
        FREE
        PRO
      }

      model Organization {
        id        String    @id @default(uuid())
        name      String
        plan      Plan      @default(FREE)
        projects  Project[]

        @@map("organizations")
      }

      model Project {
        id             String       @id @default(uuid())
        organizationId String       @map("organization_id")
        title          String
        notes          String?
        organization   Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

        @@index([organizationId])
        @@map("projects")
      }
    `;

    const { graph } = parsePrisma(prisma);
    expect(graph.enums).toEqual([{ name: "Plan", values: ["FREE", "PRO"] }]);
    expect(graph.tables.map((t) => t.name)).toEqual(["organizations", "projects"]);

    const projects = graph.tables.find((t) => t.name === "projects");
    // Virtual relation object `organization` must NOT be emitted as a physical column
    expect(projects?.columns.some((c) => c.name === "organization")).toBe(false);
    const orgFk = projects?.columns.find((c) => c.name === "organization_id");
    expect(orgFk?.type).toBe("uuid");
    expect(orgFk?.references).toEqual({ table: "organizations", column: "id", onDelete: "CASCADE" });
    expect(projects?.columns.find((c) => c.name === "notes")?.nullable).toBe(true);
    expect(projects?.indexes[0].columns).toEqual(["organization_id"]);
    expect(graph.relations).toHaveLength(1);
    expect(lintSchema(graph)).toHaveLength(0);
  });
});

describe("ERD Studio — Schema Linter & Deterministic Layout", () => {
  it("reports missing PK, unindexed FK, broken FK reference, and duplicate columns", () => {
    const flawedSql = `
      CREATE TABLE accounts (
        id uuid PRIMARY KEY,
        email varchar(255) NOT NULL,
        email varchar(255) NOT NULL
      );

      CREATE TABLE audit_logs (
        account_id uuid NOT NULL REFERENCES accounts(id),
        ghost_id uuid REFERENCES missing_table(id),
        bad_col_ref uuid REFERENCES accounts(nonexistent_col)
      );
    `;

    const { graph } = parseSqlDdl(flawedSql);
    const issues = lintSchema(graph);
    const codes = new Set(issues.map((i) => i.code));

    expect(codes.has("duplicate-column")).toBe(true);
    expect(codes.has("missing-primary-key")).toBe(true);
    expect(codes.has("unindexed-foreign-key")).toBe(true);
    expect(codes.has("broken-reference")).toBe(true);
    expect(issues.filter((i) => i.code === "broken-reference").length).toBeGreaterThanOrEqual(2);
  });

  it("all 3 starter templates parse cleanly with 0 lint issues and deterministic layout positions", () => {
    for (const tpl of STARTER_TEMPLATES) {
      const parsed = parseSchema(tpl.source);
      expect(parsed.format).toBe(tpl.format);
      expect(parsed.graph.tables.length).toBeGreaterThanOrEqual(5);
      expect(parsed.graph.relations.length).toBeGreaterThanOrEqual(4);
      expect(lintSchema(parsed.graph)).toEqual([]);

      const layout1 = computeGridLayout(parsed.graph);
      const layout2 = computeGridLayout(parsed.graph);
      expect(layout1).toEqual(layout2);
      for (const table of parsed.graph.tables) {
        expect(layout1[table.name]).toBeDefined();
        expect(Number.isFinite(layout1[table.name].x)).toBe(true);
        expect(Number.isFinite(layout1[table.name].y)).toBe(true);
      }
    }
  });

  it("topologicalSortTables places parent tables before child tables", () => {
    const { graph } = parseSchema(STARTER_TEMPLATES[0].source);
    const sortedNames = topologicalSortTables(graph).map((t) => t.name);
    expect(sortedNames.indexOf("organizations")).toBeLessThan(sortedNames.indexOf("projects"));
    expect(sortedNames.indexOf("projects")).toBeLessThan(sortedNames.indexOf("api_keys"));
    expect(sortedNames.indexOf("users")).toBeLessThan(sortedNames.indexOf("memberships"));
  });
});

describe("ERD Studio — All 8 Exporters & DBML Round-Trip", () => {
  const { graph } = parseSchema(STARTER_TEMPLATES[0].source);

  it("generates all 8 export targets with valid syntax markers", () => {
    expect(EXPORT_TARGETS).toHaveLength(8);

    const pg = generatePostgresDdl(graph);
    expect(pg).toContain("CREATE TYPE plan_tier AS ENUM");
    expect(pg).toContain("CREATE TABLE organizations");
    expect(pg).toContain("REFERENCES organizations(id)");
    expect(pg).toContain("CREATE INDEX idx_api_keys_project");

    const mysql = generateMysqlDdl(graph);
    expect(mysql).toContain("CREATE TABLE `organizations`");
    expect(mysql).toContain("CHAR(36)");
    expect(mysql).toContain("ENGINE=InnoDB");

    const sqlite = generateSqliteDdl(graph);
    expect(sqlite).toContain("PRAGMA foreign_keys = ON;");
    expect(sqlite).toContain("CREATE TABLE organizations");

    const dbml = generateDbml(graph);
    expect(dbml).toContain("Enum plan_tier");
    expect(dbml).toContain("Table organizations");
    expect(dbml).toContain("Ref: api_keys.project_id > projects.id");

    const prisma = generatePrismaSchema(graph);
    expect(prisma).toContain("model Organizations");
    expect(prisma).toContain("@relation(fields: [project_id], references: [id]");

    const drizzle = generateDrizzleSchema(graph);
    expect(drizzle).toContain('from "drizzle-orm/pg-core"');
    expect(drizzle).toContain("pgTable(");
    expect(drizzle).toContain(".references(() =>");

    const ts = generateTypeScriptInterfaces(graph);
    expect(ts).toContain('export type PlanTier = "free" | "pro" | "enterprise";');
    expect(ts).toContain("export interface Organizations");
    expect(ts).toContain("last_used_at: string | null;");

    const svg = generateErdSvg(graph);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("</svg>");
    expect(svg).toContain("organizations");
    expect(svg).toContain("api_keys");

    // Verify dispatcher covers every target
    for (const target of EXPORT_TARGETS) {
      expect(generateCode(graph, target.id).length).toBeGreaterThan(20);
    }
  });

  it("round-trips SchemaGraph -> DBML -> parseDbml without losing tables, columns, enums, or relations", () => {
    const dbml = generateDbml(graph);
    const roundTripped = parseSchema(dbml);
    expect(roundTripped.format).toBe("dbml");
    expect(roundTripped.graph.tables.map((t) => t.name)).toEqual(graph.tables.map((t) => t.name));
    expect(roundTripped.graph.enums).toEqual(graph.enums);
    expect(roundTripped.graph.relations).toHaveLength(graph.relations.length);
    for (const origTable of graph.tables) {
      const rtTable = roundTripped.graph.tables.find((t) => t.name === origTable.name);
      expect(rtTable?.columns.map((c) => c.name)).toEqual(origTable.columns.map((c) => c.name));
    }
  });

  it("format-conversion pipeline SQL -> Prisma -> DBML -> SQL preserves all tables and relations", () => {
    const asPrisma = generatePrismaSchema(graph);
    const parsedPrisma = parseSchema(asPrisma, "prisma");
    expect(parsedPrisma.graph.tables.map((t) => t.name)).toEqual(graph.tables.map((t) => t.name));
    expect(parsedPrisma.graph.relations).toHaveLength(graph.relations.length);

    const asDbml = generateDbml(parsedPrisma.graph);
    const parsedDbml = parseSchema(asDbml, "dbml");
    expect(parsedDbml.graph.tables.map((t) => t.name)).toEqual(graph.tables.map((t) => t.name));
    expect(parsedDbml.graph.relations).toHaveLength(graph.relations.length);

    const asSql = generatePostgresDdl(parsedDbml.graph);
    const parsedSql = parseSchema(asSql, "sql");
    expect(parsedSql.graph.tables).toHaveLength(graph.tables.length);
    expect(parsedSql.graph.relations).toHaveLength(graph.relations.length);
  });
});

describe("ERD Studio — Topological Seed SQL & PGlite Sandbox Session", () => {
  it("generates FK-valid INSERT statements in strict parent-before-child topological order", () => {
    const { graph } = parseSchema(STARTER_TEMPLATES[0].source);
    const seedSql = generateSeedSql(graph, 2);

    const orgIdx = seedSql.indexOf("INSERT INTO organizations");
    const usersIdx = seedSql.indexOf("INSERT INTO users");
    const projectsIdx = seedSql.indexOf("INSERT INTO projects");
    const keysIdx = seedSql.indexOf("INSERT INTO api_keys");

    expect(orgIdx).toBeGreaterThan(-1);
    expect(usersIdx).toBeGreaterThan(-1);
    expect(orgIdx).toBeLessThan(projectsIdx);
    expect(usersIdx).toBeLessThan(projectsIdx);
    expect(projectsIdx).toBeLessThan(keysIdx);

    // Every child FK UUID must match a parent PK UUID emitted in the same seed script
    expect(seedSql).toContain("00000000-0001-4000-8000-000000000001");
    expect(seedSql).toContain("ON CONFLICT DO NOTHING;");
  });

  it("generates valid single-quoted PostgreSQL DEFAULT literals after Prisma round-trip", () => {
    const ecommerce = parseSchema(STARTER_TEMPLATES[1].source).graph;
    const prisma = generatePrismaSchema(ecommerce);
    expect(prisma).toContain('@default("US")');
    const reparsed = parseSchema(prisma, "prisma").graph;
    const pgDdl = generatePostgresDdl(reparsed);
    expect(pgDdl).toContain("DEFAULT 'US'");
    expect(pgDdl).not.toContain('DEFAULT "US"');
    expect(pgDdl).toContain("DEFAULT 'pending'");
  });

  it("generates a default JOIN query when relations exist", () => {
    const { graph } = parseSchema(STARTER_TEMPLATES[1].source);
    const q = generateDefaultSampleQuery(graph);
    expect(q).toContain("JOIN");
    expect(q).toContain("LIMIT 20;");
  });

  it("SchemaSandboxSession boots DDL, seeds rows, runs queries, and reports SQL error lines", async () => {
    const executed = [];
    const mockDb = {
      async query(sql) {
        executed.push(sql);
        if (sql.includes("SELECT version()")) {
          return { rows: [["PostgreSQL 18.6 on wasm32"]], fields: [{ name: "version" }] };
        }
        if (sql.includes("BROKEN_SQL")) {
          const err = new Error('syntax error at or near "BROKEN_SQL"');
          err.position = "10";
          throw err;
        }
        if (/^\s*SELECT\b/i.test(sql)) {
          return {
            rows: [
              ["Acme Corp", "pro"],
              ["Northwind Labs", "free"],
            ],
            fields: [{ name: "name" }, { name: "plan" }],
          };
        }
        return { rows: [], fields: [], affectedRows: 3 };
      },
      async close() {},
    };

    const { graph } = parseSchema(STARTER_TEMPLATES[0].source);
    const session = new SchemaSandboxSession(async () => mockDb);

    const boot = await session.bootSchema(graph);
    expect(boot.ok).toBe(true);
    expect(boot.version).toBe("PostgreSQL 18.6");
    expect(boot.tablesCreated).toBe(5);
    expect(boot.summary).toContain("Schema compiled cleanly in PostgreSQL 18.6");
    expect(session.isBooted).toBe(true);
    expect(session.isBootedFor(graph)).toBe(true);
    const otherGraph = parseSchema(STARTER_TEMPLATES[1].source).graph;
    expect(session.isBootedFor(otherGraph)).toBe(false);

    const seed = await session.seedSampleData(graph, 3);
    expect(seed.ok).toBe(true);
    expect(seed.statementsRun).toBe(5);
    expect(seed.rowsInserted).toBe(15);
    expect(executed.some((s) => s.startsWith("TRUNCATE TABLE "))).toBe(true);

    const seedAgain = await session.seedSampleData(graph, 3);
    expect(seedAgain.ok).toBe(true);
    expect(seedAgain.rowsInserted).toBe(15);

    const queryOk = await session.runQuery("SELECT name, plan FROM organizations;");
    expect(queryOk.ok).toBe(true);
    expect(queryOk.columns).toEqual(["name", "plan"]);
    expect(queryOk.rows).toHaveLength(2);

    const queryErr = await session.runQuery("SELECT *\nFROM BROKEN_SQL;");
    expect(queryErr.ok).toBe(false);
    expect(queryErr.error?.line).toBe(2);
    expect(queryErr.error?.message).toContain("BROKEN_SQL");

    const pieces = splitSqlStatements("SELECT 1; -- comment\nSELECT 'a;b';\nSELECT $$x;y$$;");
    expect(pieces).toHaveLength(3);
    expect(pieces[0]).toEqual({ sql: "SELECT 1", line: 1, start: 0, end: 8 });
    expect(pieces[1].sql).toBe("SELECT 'a;b'");
    expect(pieces[1].line).toBe(2);
    expect(pieces[2].sql).toBe("SELECT $$x;y$$");
    expect(pieces[2].line).toBe(3);
    await session.close();
    expect(session.isBooted).toBe(false);
    expect(session.isBootedFor(graph)).toBe(false);
    expect(executed.length).toBeGreaterThan(10);
  });

  it("boots, seeds twice idempotently, and queries all 3 starter templates in real PostgreSQL (direct and via Prisma)", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const createDb = () => PGlite.create();

    for (const tpl of STARTER_TEMPLATES) {
      const directGraph = parseSchema(tpl.source).graph;
      const viaPrismaGraph = parseSchema(generatePrismaSchema(directGraph), "prisma").graph;

      for (const graph of [directGraph, viaPrismaGraph]) {
        const session = new SchemaSandboxSession(createDb);
        const boot = await session.bootSchema(graph);
        expect(boot.ok, `${tpl.id}: ${boot.summary}`).toBe(true);
        expect(session.isBootedFor(graph)).toBe(true);

        const seed1 = await session.seedSampleData(graph, 3);
        expect(seed1.ok, `${tpl.id} seed1: ${seed1.error?.message}`).toBe(true);
        expect(seed1.rowsInserted).toBe(graph.tables.length * 3);

        const seed2 = await session.seedSampleData(graph, 3);
        expect(seed2.ok, `${tpl.id} seed2: ${seed2.error?.message}`).toBe(true);
        expect(seed2.rowsInserted).toBe(graph.tables.length * 3);

        const q = await session.runQuery(tpl.sampleQuery);
        expect(q.ok, `${tpl.id} query: ${q.error?.message}`).toBe(true);
        expect(q.rows.length).toBeGreaterThan(0);

        await session.close();
      }
    }
  }, 30_000);
});

describe("ERD Studio — ToolRun & Migration Spec Validation", () => {
  it("run.ts parses, lints, and returns clear stats, verdict, Postgres DDL, and DBML/SVG artifacts", async () => {
    const res = await run({
      input: { text: STARTER_TEMPLATES[0].source, files: [] },
      settings: { inputFormat: "auto", exportTarget: "postgresql" },
      signal: new AbortController().signal,
      progress: () => {},
      writeArtifact: async () => {
        throw new Error("not used");
      },
    });

    expect(res.render).toBe("code");
    if (res.render === "code") {
      expect(res.language).toBe("sql");
      expect(res.code).toContain("CREATE TABLE organizations");
      expect(res.downloadName).toBe("schema.postgres.sql");
    }
    expect(res.verdict?.level).toBe("ok");
    expect(res.stats?.find((s) => s.label === "Tables")?.value).toBe("5");
    expect(res.stats?.find((s) => s.label === "Lint Issues")?.value).toBe("0");
    expect(res.artifacts?.map((a) => a.name)).toEqual(["schema.dbml", "erd-diagram.svg"]);
  });

  it("migration JSON passes Canopy's strict parseToolSpec schema validator", () => {
    const migrationPath = path.resolve("tools/erd-studio/migrations/20261214_01_create_erd_studio.json");
    const raw = JSON.parse(readFileSync(migrationPath, "utf8"));
    expect(raw.tool_id).toBe("devtools.erd-studio");
    const specData = raw.operations[0].data.spec;
    const validated = parseToolSpec(specData);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.spec.toolId).toBe("devtools.erd-studio");
      expect(validated.spec.app).toBe("devtools");
      expect(validated.spec.slug).toBe("erd-studio");
      expect(validated.spec.category).toBe("database-tools");
      expect(validated.spec.workbenchMark?.text).toBe("ERD");
      expect(validated.spec.content.relatedToolIds).toEqual([
        "devtools.sqlite-explorer",
        "devtools.sql-compiler",
        "design.diagram-generator",
      ]);
    }
  });
});

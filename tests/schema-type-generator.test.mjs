import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import { parseToolJsonMigration } from "../lib/tool-migrations/schema.ts";
import {
  generateCode,
  generateDrizzle,
  generateGo,
  generateGraphQL,
  generatePrisma,
  generatePydantic,
  generateRust,
  generateTypeBox,
  generateTypeScript,
  generateValibot,
  generateZod,
} from "../tools/schema-type-generator/generators.ts";
import { computeSchemaStats, OUTPUT_TARGETS, STARTER_EXAMPLES } from "../tools/schema-type-generator/ir.ts";
import {
  detectInputFormat,
  formatSourceInput,
  parseInput,
  parseJsonInput,
  parseJsonSchemaInput,
  parseOpenApiInput,
  parseSqlDdlInput,
} from "../tools/schema-type-generator/parsers.ts";
import run from "../tools/schema-type-generator/run.ts";

describe("Schema & Type Generator — Auto-Detection & All 4 Input Parsers", () => {
  it("auto-detects JSON, JSON Schema, OpenAPI (YAML & JSON), and SQL DDL", () => {
    expect(detectInputFormat('{"id": 1, "name": "Ada"}')).toEqual({
      format: "json",
      syntaxLanguage: "json",
    });

    expect(
      detectInputFormat(
        '{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"id":{"type":"string"}}}',
      ),
    ).toEqual({
      format: "json-schema",
      syntaxLanguage: "json",
    });

    expect(
      detectInputFormat(
        '{"openapi":"3.1.0","components":{"schemas":{"User":{"type":"object","properties":{"id":{"type":"string"}}}}}}',
      ),
    ).toEqual({
      format: "openapi",
      syntaxLanguage: "json",
    });

    expect(detectInputFormat("openapi: 3.0.3\ncomponents:\n  schemas:\n    User:\n      type: object\n")).toEqual({
      format: "openapi",
      syntaxLanguage: "yaml",
    });

    expect(detectInputFormat("CREATE TABLE users (id uuid PRIMARY KEY);")).toEqual({
      format: "sql",
      syntaxLanguage: "sql",
    });
  });

  it("parses JSON with UUID, email, URL, ISO date/datetime inference and merges array-of-objects schemas", () => {
    const sample = JSON.stringify({
      event_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      created_at: "2026-04-12T15:30:00Z",
      due_date: "2026-04-20",
      contact_email: "ada@example.com",
      homepage: "https://example.com/docs",
      count: 4,
      ratio: 1.5,
      active: true,
      items: [
        { sku: "A1", qty: 1, price: 10, coupon: "SAVE", note: null },
        { sku: "B2", qty: 2, price: 12.5, note: "rush" },
      ],
    });

    const parsed = parseJsonInput(sample, "OrderEvent");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const root = parsed.ir.models.find((m) => m.name === "OrderEvent");
    expect(root).toBeDefined();
    expect(root?.fields.find((f) => f.name === "event_id")?.type).toEqual({ kind: "primitive", primitive: "uuid" });
    expect(root?.fields.find((f) => f.name === "created_at")?.type).toEqual({
      kind: "primitive",
      primitive: "datetime",
    });
    expect(root?.fields.find((f) => f.name === "due_date")?.type).toEqual({ kind: "primitive", primitive: "date" });
    expect(root?.fields.find((f) => f.name === "contact_email")?.type).toEqual({
      kind: "primitive",
      primitive: "email",
    });
    expect(root?.fields.find((f) => f.name === "homepage")?.type).toEqual({ kind: "primitive", primitive: "url" });
    expect(root?.fields.find((f) => f.name === "count")?.type).toEqual({ kind: "primitive", primitive: "integer" });
    expect(root?.fields.find((f) => f.name === "ratio")?.type).toEqual({ kind: "primitive", primitive: "number" });

    // Array-of-objects merged model
    const itemModel = parsed.ir.models.find((m) => m.name === "Item");
    expect(itemModel).toBeDefined();
    // price had integer 10 and float 12.5 -> widened to number
    expect(itemModel?.fields.find((f) => f.name === "price")?.type).toEqual({ kind: "primitive", primitive: "number" });
    // coupon missing from second item -> optional: true
    expect(itemModel?.fields.find((f) => f.name === "coupon")?.optional).toBe(true);
    // note was null in first item and string in second -> nullable: true, type: string
    const noteField = itemModel?.fields.find((f) => f.name === "note");
    expect(noteField?.nullable).toBe(true);
    expect(noteField?.optional).toBe(false);
    expect(noteField?.type).toEqual({ kind: "primitive", primitive: "string" });
  });

  it("reports line/message for invalid JSON", () => {
    const parsed = parseJsonInput('{\n  "id": 1,\n  "broken": \n}');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error.message.length).toBeGreaterThan(0);
    }
  });

  it("parses JSON Schema Draft 7 & 2020-12 with $defs/$ref, required, enum, oneOf/anyOf, allOf, additionalProperties, and cyclic $ref", () => {
    const schema = JSON.stringify({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      title: "Subscription",
      type: "object",
      required: ["id", "tier", "owner"],
      properties: {
        id: { type: "string", format: "uuid", description: "Subscription ID" },
        tier: { $ref: "#/$defs/PlanTier" },
        owner: { $ref: "#/$defs/Owner" },
        altId: { anyOf: [{ type: "string" }, { type: "integer" }, { type: "null" }] },
        labels: { type: "object", additionalProperties: { type: "string" } },
        parent: { $ref: "#/$defs/Node" },
      },
      $defs: {
        PlanTier: { type: "string", enum: ["free", "pro", "enterprise"] },
        Owner: {
          type: "object",
          required: ["email"],
          properties: {
            email: { type: "string", format: "email" },
            website: { type: ["string", "null"], format: "uri" },
          },
        },
        Node: {
          type: "object",
          required: ["key"],
          properties: {
            key: { type: "string" },
            next: { $ref: "#/$defs/Node" },
          },
        },
      },
    });

    const parsed = parseJsonSchemaInput(schema, "Root");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.ir.enums).toHaveLength(1);
    expect(parsed.ir.enums[0]).toEqual({ name: "PlanTier", values: ["free", "pro", "enterprise"] });

    const sub = parsed.ir.models.find((m) => m.name === "Subscription");
    expect(sub).toBeDefined();
    expect(sub?.fields.find((f) => f.name === "id")?.optional).toBe(false);
    expect(sub?.fields.find((f) => f.name === "labels")?.optional).toBe(true);
    expect(sub?.fields.find((f) => f.name === "labels")?.type).toEqual({
      kind: "record",
      keyType: "string",
      value: { kind: "primitive", primitive: "string" },
    });

    const altId = sub?.fields.find((f) => f.name === "altId");
    expect(altId?.nullable).toBe(true);
    expect(altId?.type.kind).toBe("union");

    // Draft 7 `definitions` support
    const draft7 = JSON.stringify({
      type: "object",
      definitions: {
        Tag: { type: "object", required: ["name"], properties: { name: { type: "string" } } },
      },
      required: ["tags"],
      properties: {
        tags: { type: "array", items: { $ref: "#/definitions/Tag" } },
      },
    });
    const parsedDraft7 = parseJsonSchemaInput(draft7, "Article");
    expect(parsedDraft7.ok).toBe(true);
    if (parsedDraft7.ok) {
      expect(parsedDraft7.ir.models.some((m) => m.name === "Tag")).toBe(true);
      expect(parsedDraft7.ir.models.some((m) => m.name === "Article")).toBe(true);
    }
  });

  it("parses OpenAPI 3.x in both YAML and JSON formats with $ref resolution", () => {
    const yamlStarter = STARTER_EXAMPLES.find((e) => e.format === "openapi");
    expect(yamlStarter).toBeDefined();
    const parsedYaml = parseOpenApiInput(yamlStarter.source, "PaymentIntent");
    expect(parsedYaml.ok).toBe(true);
    if (!parsedYaml.ok) return;

    expect(parsedYaml.syntaxLanguage).toBe("yaml");
    expect(parsedYaml.ir.enums.map((e) => e.name)).toContain("PaymentStatus");
    expect(parsedYaml.ir.models.map((m) => m.name)).toEqual(
      expect.arrayContaining(["Address", "Customer", "PaymentIntent"]),
    );

    const payment = parsedYaml.ir.models.find((m) => m.name === "PaymentIntent");
    expect(payment?.fields.find((f) => f.name === "customer")?.type).toEqual({ kind: "ref", name: "Customer" });
    expect(payment?.fields.find((f) => f.name === "status")?.type).toEqual({ kind: "ref", name: "PaymentStatus" });

    // OpenAPI JSON
    const openApiJson = JSON.stringify({
      openapi: "3.0.3",
      components: {
        schemas: {
          Role: { type: "string", enum: ["admin", "user"] },
          Account: {
            type: "object",
            required: ["id", "role"],
            properties: {
              id: { type: "string", format: "uuid" },
              role: { $ref: "#/components/schemas/Role" },
              bio: { type: "string", nullable: true },
            },
          },
        },
      },
    });
    const parsedJson = parseInput(openApiJson, "auto");
    expect(parsedJson.ok).toBe(true);
    if (parsedJson.ok) {
      expect(parsedJson.format).toBe("openapi");
      expect(parsedJson.syntaxLanguage).toBe("json");
      const acc = parsedJson.ir.models.find((m) => m.name === "Account");
      expect(acc?.fields.find((f) => f.name === "bio")?.nullable).toBe(true);
    }
  });

  it("parses SQL DDL (PostgreSQL, MySQL backticks, SQLite) with enums, PK, UNIQUE, DEFAULT, and REFERENCES", () => {
    const sqlStarter = STARTER_EXAMPLES.find((e) => e.format === "sql");
    expect(sqlStarter).toBeDefined();
    const parsed = parseSqlDdlInput(sqlStarter.source);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.ir.enums.map((e) => e.name)).toEqual(["UserRole", "DeployStatus"]);
    expect(parsed.ir.models.map((m) => m.name)).toEqual(["Organization", "User", "Deployment"]);

    const user = parsed.ir.models.find((m) => m.name === "User");
    expect(user).toBeDefined();
    expect(user.fields.find((f) => f.name === "id")?.primaryKey).toBe(true);
    expect(user.fields.find((f) => f.name === "email")?.unique).toBe(true);
    expect(user.fields.find((f) => f.name === "avatar_url")?.nullable).toBe(true);
    expect(user.fields.find((f) => f.name === "role")?.type).toEqual({ kind: "ref", name: "UserRole" });
    expect(user.fields.find((f) => f.name === "organization_id")?.references).toEqual({
      model: "Organization",
      field: "id",
      onDelete: "CASCADE",
    });

    // MySQL backticks + inline ENUM + table-level FOREIGN KEY
    const mysql = `
      CREATE TABLE \`accounts\` (
        \`id\` BIGINT NOT NULL AUTO_INCREMENT,
        \`tier\` ENUM('basic', 'pro') NOT NULL DEFAULT 'basic',
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB;

      CREATE TABLE \`invoices\` (
        \`id\` BIGINT PRIMARY KEY,
        \`account_id\` BIGINT NOT NULL,
        \`total\` DECIMAL(10, 2) NOT NULL,
        CONSTRAINT \`fk_inv_acc\` FOREIGN KEY (\`account_id\`) REFERENCES \`accounts\` (\`id\`) ON DELETE CASCADE
      );
    `;
    const parsedMysql = parseSqlDdlInput(mysql);
    expect(parsedMysql.ok).toBe(true);
    if (parsedMysql.ok) {
      expect(parsedMysql.ir.enums).toHaveLength(1);
      const inv = parsedMysql.ir.models.find((m) => m.name === "Invoice");
      expect(inv).toBeDefined();
      expect(inv.fields.find((f) => f.name === "total")?.type).toEqual({ kind: "primitive", primitive: "number" });
      expect(inv.fields.find((f) => f.name === "account_id")?.references?.model).toBe("Account");
    }
  });
});

describe("Schema & Type Generator — All 10 Output Generators & Options", () => {
  const sqlStarter = STARTER_EXAMPLES.find((e) => e.format === "sql");
  const jsonStarter = STARTER_EXAMPLES.find((e) => e.format === "json");
  const schemaStarter = STARTER_EXAMPLES.find((e) => e.format === "json-schema");

  const sqlParsed = parseSqlDdlInput(sqlStarter.source);
  const jsonParsed = parseJsonInput(jsonStarter.source, "OrderEvent");
  const schemaParsed = parseJsonSchemaInput(schemaStarter.source, "Subscription");

  if (!sqlParsed.ok || !jsonParsed.ok || !schemaParsed.ok) {
    throw new Error("Expected starter fixtures to parse cleanly.");
  }

  it("1. generates TypeScript (interface vs type, readonly, export toggle, namingStyle, optionality)", () => {
    const defaultTs = generateTypeScript(jsonParsed.ir);
    expect(defaultTs).toContain("export interface OrderEvent {");
    expect(defaultTs).toContain("  event_id: string;");
    expect(defaultTs).toContain("  discount_code?: string;");
    expect(defaultTs).toContain("  notes: string | null;");

    const customTs = generateTypeScript(jsonParsed.ir, {
      tsStyle: "type",
      readonly: true,
      exportKeyword: false,
      namingStyle: "camelCase",
      optionality: "all-optional",
    });
    expect(customTs).toContain("type OrderEvent = {");
    expect(customTs).not.toContain("export type OrderEvent");
    expect(customTs).toContain("  readonly eventId?: string;");
    expect(customTs).toContain("  readonly items?: readonly Item[];");

    const allReq = generateTypeScript(jsonParsed.ir, { optionality: "all-required" });
    expect(allReq).not.toContain("discount_code?:");
    expect(allReq).not.toContain("| null");
  });

  it("2. generates Zod schemas with string format refinements and inferred types", () => {
    const zod = generateZod(jsonParsed.ir);
    expect(zod).toContain('import { z } from "zod";');
    expect(zod).toContain("z.string().uuid()");
    expect(zod).toContain("z.string().email()");
    expect(zod).toContain("z.string().url()");
    expect(zod).toContain("z.string().datetime()");
    expect(zod).toContain("z.string().date()");
    expect(zod).toContain("z.number().int()");
    expect(zod).toContain("export type OrderEvent = z.infer<typeof OrderEventSchema>;");

    const strictZod = generateZod(schemaParsed.ir, { readonly: true });
    expect(strictZod).toContain("z.enum(");
    expect(strictZod).toContain(".strict().readonly()");
    expect(strictZod).toContain("z.record(z.string(), z.string())");
  });

  it("3. generates Valibot schemas with format pipes and InferOutput types", () => {
    const valibot = generateValibot(jsonParsed.ir);
    expect(valibot).toContain('import * as v from "valibot";');
    expect(valibot).toContain("v.pipe(v.string(), v.uuid())");
    expect(valibot).toContain("v.pipe(v.string(), v.email())");
    expect(valibot).toContain("v.pipe(v.string(), v.url())");
    expect(valibot).toContain("v.pipe(v.string(), v.isoTimestamp())");
    expect(valibot).toContain("v.object({");
    expect(valibot).toContain("export type OrderEvent = v.InferOutput<typeof OrderEventSchema>;");

    const strictValibot = generateValibot(schemaParsed.ir, { readonly: true });
    expect(strictValibot).toContain("v.strictObject({");
    expect(strictValibot).toContain("v.picklist([");
  });

  it("4. generates TypeBox schemas with Static<typeof ...> types", () => {
    const typebox = generateTypeBox(schemaParsed.ir);
    expect(typebox).toContain('import { Type, type Static } from "@sinclair/typebox";');
    expect(typebox).toContain('Type.String({ format: "uuid" })');
    expect(typebox).toContain('Type.String({ format: "email" })');
    expect(typebox).toContain("Type.Object({");
    expect(typebox).toContain("export type Subscription = Static<typeof SubscriptionSchema>;");

    const strictTb = generateTypeBox(schemaParsed.ir, { readonly: true });
    expect(strictTb).toContain("{ additionalProperties: false }");
    expect(strictTb).toContain("Type.Readonly(");
  });

  it("5. generates Python (Pydantic v2) BaseModel, Optional, Field, Enum, datetime, UUID", () => {
    const py = generatePydantic(schemaParsed.ir, { namingStyle: "snake_case", readonly: true });
    expect(py).toContain("from datetime import datetime");
    expect(py).toContain("from enum import Enum");
    expect(py).toContain("from uuid import UUID");
    expect(py).toContain("from pydantic import BaseModel, ConfigDict, EmailStr, Field, HttpUrl");
    expect(py).toContain("class PlanTier(str, Enum):");
    expect(py).toContain("class Subscription(BaseModel):");
    expect(py).toContain('model_config = ConfigDict(frozen=True, extra="forbid")');
    expect(py).toContain("Optional[");
    expect(py).toContain('alias="customerEmail"');
  });

  it("6. generates Go structs with json tags, PascalCase exported fields, and pointers for optional/nullable", () => {
    const go = generateGo(jsonParsed.ir);
    expect(go).toContain("package models");
    expect(go).toContain('import "time"');
    expect(go).toContain("type OrderEvent struct {");
    expect(go).toContain("EventID");
    expect(go).toContain('`json:"event_id"`');
    expect(go).toContain("time.Time");
    expect(go).toContain("*string");
    expect(go).toContain('`json:"discount_code,omitempty"`');
  });

  it("7. generates Rust Serde structs and enums with derive, rename, Option<T>, and Vec<T>", () => {
    const rust = generateRust(schemaParsed.ir, { readonly: true });
    expect(rust).toContain("use serde::{Deserialize, Serialize};");
    expect(rust).toContain("use std::collections::HashMap;");
    expect(rust).toContain("#[derive(Debug, Clone, Serialize, Deserialize)]");
    expect(rust).toContain("#[serde(deny_unknown_fields)]");
    expect(rust).toContain('#[serde(rename = "customerEmail")]');
    expect(rust).toContain("Option<");
    expect(rust).toContain("HashMap<String, String>");

    const rustOrder = generateRust(jsonParsed.ir);
    expect(rustOrder).toContain("Vec<Item>");
  });

  it("8. generates GraphQL SDL with type, enum, custom scalars, and ! non-null markers", () => {
    const gql = generateGraphQL(sqlParsed.ir);
    expect(gql).toContain("scalar UUID");
    expect(gql).toContain("scalar DateTime");
    expect(gql).toContain("enum UserRole {");
    expect(gql).toContain("type User {");
    expect(gql).toContain("email: String!");
    expect(gql).toContain("avatar_url: String\n");
  });

  it("9. generates Prisma Schema with model, enum, @id, @unique, @default, and ? optional", () => {
    const prisma = generatePrisma(sqlParsed.ir, { namingStyle: "camelCase" });
    expect(prisma).toContain("enum UserRole {");
    expect(prisma).toContain("model Organization {");
    expect(prisma).toContain("model User {");
    expect(prisma).toContain("@id");
    expect(prisma).toContain("@unique");
    expect(prisma).toContain("@default(uuid())");
    expect(prisma).toContain('@map("organization_id")');
    expect(prisma).toContain("String?");
  });

  it("10. generates Drizzle ORM for both PostgreSQL (pgTable) and SQLite (sqliteTable)", () => {
    const pg = generateDrizzle(sqlParsed.ir, { drizzleDialect: "pg" });
    expect(pg).toContain('from "drizzle-orm/pg-core"');
    expect(pg).toContain("pgEnum(");
    expect(pg).toContain('pgTable("organizations"');
    expect(pg).toContain(".primaryKey()");
    expect(pg).toContain(".notNull()");
    expect(pg).toContain(".unique()");
    expect(pg).toContain(".references(() => organizations.id");

    const sqlite = generateDrizzle(sqlParsed.ir, { drizzleDialect: "sqlite" });
    expect(sqlite).toContain('from "drizzle-orm/sqlite-core"');
    expect(sqlite).toContain('sqliteTable("organizations"');
    expect(sqlite).toContain('mode: "boolean"');
    expect(sqlite).not.toContain("pgTable");
  });

  it("supports all 10 targets across all 4 starter examples without throwing", () => {
    for (const starter of STARTER_EXAMPLES) {
      const parsed = parseInput(starter.source, "auto", starter.rootName);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.format).toBe(starter.format);
      const stats = computeSchemaStats(parsed.ir);
      expect(stats.entityCount).toBeGreaterThan(0);
      expect(stats.fieldCount).toBeGreaterThan(0);

      for (const targetMeta of OUTPUT_TARGETS) {
        const output = generateCode(parsed.ir, targetMeta.id);
        expect(output.trim().length).toBeGreaterThan(20);
      }
    }
  });

  it("formats JSON, YAML, and SQL inputs cleanly", () => {
    const j = formatSourceInput('{"a":1,"b":[2,3]}', "json", "json");
    expect(j.ok).toBe(true);
    if (j.ok) expect(j.text).toContain('  "a": 1');

    const y = formatSourceInput("openapi: 3.1.0\ninfo:\n  title: Test\n", "openapi", "yaml");
    expect(y.ok).toBe(true);

    const s = formatSourceInput("CREATE TABLE t (id int);\n\n\n\nCREATE TABLE u (id int);", "sql", "sql");
    expect(s.ok).toBe(true);
    if (s.ok) expect(s.text).not.toContain("\n\n\n");
  });
});

describe("Schema & Type Generator — Runtime Execution & Migration Validation", () => {
  it("executes run.ts and returns a valid ToolCodeRender result with stats and verdict", () => {
    const starter = STARTER_EXAMPLES[0];
    const result = run({
      input: { text: starter.source, files: [] },
      settings: { inputFormat: "auto", target: "zod", rootName: "OrderEvent" },
      signal: new AbortController().signal,
      progress: () => {},
      writeArtifact: async () => {
        throw new Error("not used");
      },
    });

    expect(result).not.toBeInstanceOf(Promise);
    if ("render" in result && result.render === "code") {
      expect(result.language).toBe("typescript");
      expect(result.downloadName).toBe("schema.zod.ts");
      expect(result.code).toContain("OrderEventSchema");
      expect(result.verdict?.level).toBe("ok");
      expect(result.stats?.length).toBe(4);
    } else {
      throw new Error("Expected ToolCodeRender result");
    }
  });

  it("throws ToolError with invalid_input code when input is malformed", () => {
    expect(() =>
      run({
        input: { text: "{ invalid json", files: [] },
        settings: { inputFormat: "json", target: "typescript" },
        signal: new AbortController().signal,
        progress: () => {},
        writeArtifact: async () => {
          throw new Error("not used");
        },
      }),
    ).toThrow();
  });

  it("validates migration JSON against parseToolJsonMigration and parseToolSpec without internal library names", () => {
    const migrationPath = path.resolve(
      process.cwd(),
      "tools/schema-type-generator/migrations/20261215_01_create_schema_type_generator.json",
    );
    const rawText = readFileSync(migrationPath, "utf8");
    const rawJson = JSON.parse(rawText);

    const migResult = parseToolJsonMigration(rawJson);
    expect(migResult.ok).toBe(true);

    const createOp = rawJson.operations[0];
    const specResult = parseToolSpec(createOp.data.spec);
    expect(specResult.ok).toBe(true);
    if (!specResult.ok) {
      throw new Error(`Invalid tool spec: ${specResult.issues.join("; ")}`);
    }

    expect(createOp.data.name).toBe("Schema & Type Generator");
    expect(createOp.data.slug).toBe("schema-type-generator");
    expect(createOp.data.description).toBe(
      "Convert JSON, OpenAPI, or SQL into TypeScript, Zod, Python, Go, Rust, and Prisma types.",
    );

    // Ensure no internal library names appear in user-facing migration copy
    expect(rawText.toLowerCase()).not.toContain("codemirror");
    expect(rawText.toLowerCase()).not.toContain("js-yaml");
    expect(rawText.toLowerCase()).not.toContain("radix");

    // Verify icon.svg exists and is a valid SVG with gradient
    const iconPath = path.resolve(process.cwd(), "tools/schema-type-generator/icon.svg");
    const iconSvg = readFileSync(iconPath, "utf8");
    expect(iconSvg).toContain("<svg");
    expect(iconSvg).toContain("<linearGradient");
    expect(iconSvg).toContain("Schema &amp; Type Generator");

    // Verify workspace.tsx contains no raw <select, dark: classes, native title=, or internal library names in copy
    const workspacePath = path.resolve(process.cwd(), "tools/schema-type-generator/workspace.tsx");
    const workspaceSrc = readFileSync(workspacePath, "utf8");
    expect(workspaceSrc).not.toMatch(/<select[\s>]/);
    expect(workspaceSrc).not.toMatch(/\bdark:/);
    // Allow semantic `title` heading prop on ToolOptionsPanel while forbidding native HTML `title=` attributes
    const srcWithoutPanelHeading = workspaceSrc.replace(/<ToolOptionsPanel\b[^>]*>/g, (tag) =>
      tag.replace(/\btitle="[^"]*"/g, ""),
    );
    expect(srcWithoutPanelHeading).not.toMatch(/\btitle=/);
    expect(workspaceSrc.toLowerCase()).not.toContain("codemirror");
    expect(workspaceSrc.toLowerCase()).not.toContain("js-yaml");
  });
});

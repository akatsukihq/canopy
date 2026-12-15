/**
 * Multi-target schema, ORM, TypeScript, and vector SVG ERD generators from
 * the canonical SchemaGraph.
 *
 * Pure TypeScript — no React or DOM dependencies.
 */

import {
  computeGridLayout,
  ERD_LAYOUT,
  estimateTableCardHeight,
  topologicalSortTables,
  type Cardinality,
  type ColumnDef,
  type EnumDef,
  type NodePosition,
  type SchemaGraph,
  type TableDef,
} from "./schemaModel.ts";

export type ExportTarget = "postgresql" | "mysql" | "sqlite" | "dbml" | "prisma" | "drizzle" | "typescript" | "svg";

export interface ExportTargetMeta {
  readonly id: ExportTarget;
  readonly label: string;
  readonly extension: string;
  readonly mimeType: string;
  readonly highlightLanguage: string;
  readonly fileName: string;
}

export const EXPORT_TARGETS: readonly ExportTargetMeta[] = [
  {
    id: "postgresql",
    label: "PostgreSQL",
    extension: "sql",
    mimeType: "text/sql;charset=utf-8",
    highlightLanguage: "sql",
    fileName: "schema.postgres.sql",
  },
  {
    id: "mysql",
    label: "MySQL",
    extension: "sql",
    mimeType: "text/sql;charset=utf-8",
    highlightLanguage: "sql",
    fileName: "schema.mysql.sql",
  },
  {
    id: "sqlite",
    label: "SQLite",
    extension: "sql",
    mimeType: "text/sql;charset=utf-8",
    highlightLanguage: "sql",
    fileName: "schema.sqlite.sql",
  },
  {
    id: "dbml",
    label: "DBML",
    extension: "dbml",
    mimeType: "text/plain;charset=utf-8",
    highlightLanguage: "dbml",
    fileName: "schema.dbml",
  },
  {
    id: "prisma",
    label: "Prisma",
    extension: "prisma",
    mimeType: "text/plain;charset=utf-8",
    highlightLanguage: "prisma",
    fileName: "schema.prisma",
  },
  {
    id: "drizzle",
    label: "Drizzle TS",
    extension: "ts",
    mimeType: "text/typescript;charset=utf-8",
    highlightLanguage: "typescript",
    fileName: "schema.drizzle.ts",
  },
  {
    id: "typescript",
    label: "TypeScript",
    extension: "ts",
    mimeType: "text/typescript;charset=utf-8",
    highlightLanguage: "typescript",
    fileName: "schema.types.ts",
  },
  {
    id: "svg",
    label: "SVG",
    extension: "svg",
    mimeType: "image/svg+xml;charset=utf-8",
    highlightLanguage: "xml",
    fileName: "erd-diagram.svg",
  },
];

const SQL_RESERVED = new Set([
  "all",
  "and",
  "as",
  "between",
  "case",
  "check",
  "column",
  "constraint",
  "create",
  "default",
  "delete",
  "desc",
  "distinct",
  "else",
  "end",
  "false",
  "foreign",
  "from",
  "group",
  "in",
  "index",
  "insert",
  "into",
  "is",
  "join",
  "key",
  "limit",
  "not",
  "null",
  "offset",
  "on",
  "or",
  "order",
  "primary",
  "references",
  "select",
  "set",
  "table",
  "then",
  "to",
  "true",
  "union",
  "unique",
  "update",
  "user",
  "values",
  "when",
  "where",
]);

export function quotePgIdent(name: string): string {
  if (/^[a-z_][a-z0-9_]*$/.test(name) && !SQL_RESERVED.has(name)) return name;
  return `"${name.replace(/"/g, '""')}"`;
}

function quoteMysqlIdent(name: string): string {
  return `\`${name.replace(/`/g, "``")}\``;
}

function toPascalCase(input: string): string {
  return input
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join("");
}

function toCamelCase(input: string): string {
  const pascal = toPascalCase(input);
  if (!pascal) return "item";
  return pascal[0].toLowerCase() + pascal.slice(1);
}

function findEnum(enums: readonly EnumDef[], rawType: string): EnumDef | undefined {
  const lower = rawType.trim().toLowerCase();
  return enums.find((e) => e.name.toLowerCase() === lower);
}

function normalizePgType(rawType: string, enums: readonly EnumDef[]): string {
  const enumDef = findEnum(enums, rawType);
  if (enumDef) return quotePgIdent(enumDef.name);

  const lower = rawType.trim().toLowerCase();
  if (lower === "string") return "varchar(255)";
  if (lower === "int" || lower === "int4") return "integer";
  if (lower === "int8") return "bigint";
  if (lower === "bool") return "boolean";
  if (lower === "datetime") return "timestamptz";
  if (lower === "timestamp") return "timestamptz";
  if (lower === "json") return "jsonb";
  if (lower === "tinyint(1)") return "boolean";
  if (lower === "float" || lower === "double") return "double precision";
  return rawType.trim() || "text";
}

function formatPgDefault(rawDefault: string, colType: string, enums: readonly EnumDef[]): string {
  const trimmed = rawDefault.trim();
  const enumDef = findEnum(enums, colType);
  if (enumDef) {
    const unquoted = trimmed.replace(/^['"`]|['"`]$/g, "");
    return `'${unquoted.replace(/'/g, "''")}'`;
  }
  // Convert DBML backtick expressions like `now()` to SQL expressions
  if (trimmed.startsWith("`") && trimmed.endsWith("`")) {
    return trimmed.slice(1, -1);
  }
  if (/^uuid\(\)$/i.test(trimmed)) return "gen_random_uuid()";
  if (/^CURRENT_TIMESTAMP$/i.test(trimmed)) return "now()";
  // Convert double-quoted string literals (e.g. Prisma @default("US")) to SQL single-quoted strings
  const dqMatch = /^"((?:\\.|[^"\\])*)"$/.exec(trimmed);
  if (dqMatch) {
    const unescaped = dqMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    return `'${unescaped.replace(/'/g, "''")}'`;
  }
  const lowerType = colType.trim().toLowerCase();
  if (
    /^(?:varchar|character|char|text|string)\b/.test(lowerType) &&
    !trimmed.startsWith("'") &&
    !/^(?:null|true|false|current_timestamp|current_date|current_time|current_user)$/i.test(trimmed) &&
    !/^-?\d+(?:\.\d+)?$/.test(trimmed) &&
    !/[()::]/.test(trimmed)
  ) {
    return `'${trimmed.replace(/'/g, "''")}'`;
  }
  return trimmed;
}

/**
 * Generates PostgreSQL 18 / PGlite-compatible DDL.
 */
export function generatePostgresDdl(graph: SchemaGraph): string {
  if (graph.tables.length === 0 && graph.enums.length === 0) {
    return "-- Add tables to generate PostgreSQL DDL.\n";
  }

  const lines: string[] = [];
  const tableByLower = new Map<string, TableDef>();
  for (const t of graph.tables) tableByLower.set(t.name.toLowerCase(), t);

  // Enums first
  for (const en of graph.enums) {
    const vals = en.values.map((v) => `'${v.replace(/'/g, "''")}'`).join(", ");
    lines.push(`CREATE TYPE ${quotePgIdent(en.name)} AS ENUM (${vals});`);
  }
  if (graph.enums.length > 0) lines.push("");

  // Tables in topological order so FKs resolve cleanly
  const orderedTables = topologicalSortTables(graph);
  for (const table of orderedTables) {
    const pkCols = table.columns.filter((c) => c.primaryKey);
    const compositePk = pkCols.length > 1;
    const bodyLines: string[] = [];

    for (const col of table.columns) {
      const pgType = normalizePgType(col.type, graph.enums);
      const parts: string[] = [`  ${quotePgIdent(col.name)} ${pgType}`];
      if (col.primaryKey && !compositePk) parts.push("PRIMARY KEY");
      if (!col.nullable && !(col.primaryKey && !compositePk)) parts.push("NOT NULL");
      if (col.unique && !col.primaryKey) parts.push("UNIQUE");
      if (col.defaultValue !== undefined && col.defaultValue !== "") {
        parts.push(`DEFAULT ${formatPgDefault(col.defaultValue, col.type, graph.enums)}`);
      }
      if (col.references) {
        const refTable = tableByLower.get(col.references.table.toLowerCase());
        const targetTableName = refTable ? refTable.name : col.references.table;
        let refClause = `REFERENCES ${quotePgIdent(targetTableName)}(${quotePgIdent(col.references.column)})`;
        if (col.references.onDelete) refClause += ` ON DELETE ${col.references.onDelete}`;
        if (col.references.onUpdate) refClause += ` ON UPDATE ${col.references.onUpdate}`;
        parts.push(refClause);
      }
      bodyLines.push(parts.join(" "));
    }

    if (compositePk) {
      bodyLines.push(`  PRIMARY KEY (${pkCols.map((c) => quotePgIdent(c.name)).join(", ")})`);
    }

    lines.push(`CREATE TABLE ${quotePgIdent(table.name)} (`);
    lines.push(bodyLines.join(",\n"));
    lines.push(");");
    lines.push("");
  }

  // Indexes
  const indexLines: string[] = [];
  for (const table of orderedTables) {
    for (const idx of table.indexes) {
      if (idx.columns.length === 0) continue;
      const uniq = idx.unique ? "UNIQUE " : "";
      const cols = idx.columns.map((c) => quotePgIdent(c)).join(", ");
      indexLines.push(`CREATE ${uniq}INDEX ${quotePgIdent(idx.name)} ON ${quotePgIdent(table.name)} (${cols});`);
    }
  }
  if (indexLines.length > 0) {
    lines.push(...indexLines);
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

function normalizeMysqlType(rawType: string, enums: readonly EnumDef[]): string {
  const enumDef = findEnum(enums, rawType);
  if (enumDef) {
    return `ENUM(${enumDef.values.map((v) => `'${v.replace(/'/g, "''")}'`).join(", ")})`;
  }
  const lower = rawType.trim().toLowerCase();
  if (lower === "uuid") return "CHAR(36)";
  if (lower === "serial") return "INT AUTO_INCREMENT";
  if (lower === "bigserial") return "BIGINT AUTO_INCREMENT";
  if (lower === "integer" || lower === "int" || lower === "int4") return "INT";
  if (lower === "bigint" || lower === "int8") return "BIGINT";
  if (lower === "boolean" || lower === "bool") return "TINYINT(1)";
  if (lower === "timestamptz" || lower === "timestamp" || lower === "datetime") return "DATETIME";
  if (lower === "jsonb" || lower === "json") return "JSON";
  if (lower === "text") return "TEXT";
  if (lower === "bytea") return "BLOB";
  if (lower.startsWith("varchar")) return rawType.toUpperCase();
  if (lower.startsWith("numeric") || lower.startsWith("decimal")) return rawType.toUpperCase();
  return rawType.toUpperCase() || "VARCHAR(255)";
}

function formatMysqlDefault(rawDefault: string, colType: string, enums: readonly EnumDef[]): string | null {
  const trimmed = rawDefault.trim().replace(/^`|`$/g, "");
  if (/gen_random_uuid|uuid\(\)/i.test(trimmed)) return null;
  if (/^now\(\)$/i.test(trimmed)) return "CURRENT_TIMESTAMP";
  if (trimmed.toLowerCase() === "true") return "1";
  if (trimmed.toLowerCase() === "false") return "0";
  const enumDef = findEnum(enums, colType);
  if (enumDef) {
    const unquoted = trimmed.replace(/^['"]|['"]$/g, "");
    return `'${unquoted.replace(/'/g, "''")}'`;
  }
  const dqMatch = /^"((?:\\.|[^"\\])*)"$/.exec(trimmed);
  if (dqMatch) {
    const unescaped = dqMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    return `'${unescaped.replace(/'/g, "''")}'`;
  }
  return trimmed;
}

/**
 * Generates MySQL 8 InnoDB DDL.
 */
export function generateMysqlDdl(graph: SchemaGraph): string {
  if (graph.tables.length === 0) return "-- Add tables to generate MySQL DDL.\n";

  const lines: string[] = [];
  const orderedTables = topologicalSortTables(graph);

  for (const table of orderedTables) {
    const pkCols = table.columns.filter((c) => c.primaryKey);
    const bodyLines: string[] = [];
    const fkLines: string[] = [];

    for (const col of table.columns) {
      const mType = normalizeMysqlType(col.type, graph.enums);
      const parts = [`  ${quoteMysqlIdent(col.name)} ${mType}`];
      if (!col.nullable) parts.push("NOT NULL");
      if (col.unique && !col.primaryKey) parts.push("UNIQUE");
      if (col.defaultValue !== undefined && col.defaultValue !== "") {
        const def = formatMysqlDefault(col.defaultValue, col.type, graph.enums);
        if (def !== null) parts.push(`DEFAULT ${def}`);
      }
      bodyLines.push(parts.join(" "));

      if (col.references) {
        let fk = `  CONSTRAINT ${quoteMysqlIdent(`fk_${table.name}_${col.name}`)} FOREIGN KEY (${quoteMysqlIdent(col.name)}) REFERENCES ${quoteMysqlIdent(col.references.table)} (${quoteMysqlIdent(col.references.column)})`;
        if (col.references.onDelete) fk += ` ON DELETE ${col.references.onDelete}`;
        fkLines.push(fk);
      }
    }

    if (pkCols.length > 0) {
      bodyLines.push(`  PRIMARY KEY (${pkCols.map((c) => quoteMysqlIdent(c.name)).join(", ")})`);
    }
    bodyLines.push(...fkLines);

    lines.push(`CREATE TABLE ${quoteMysqlIdent(table.name)} (`);
    lines.push(bodyLines.join(",\n"));
    lines.push(") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");
    lines.push("");
  }

  for (const table of orderedTables) {
    for (const idx of table.indexes) {
      if (idx.columns.length === 0) continue;
      const uniq = idx.unique ? "UNIQUE " : "";
      const cols = idx.columns.map((c) => quoteMysqlIdent(c)).join(", ");
      lines.push(`CREATE ${uniq}INDEX ${quoteMysqlIdent(idx.name)} ON ${quoteMysqlIdent(table.name)} (${cols});`);
    }
  }

  return lines.join("\n").trimEnd() + "\n";
}

function normalizeSqliteType(rawType: string, enums: readonly EnumDef[]): string {
  if (findEnum(enums, rawType)) return "TEXT";
  const lower = rawType.trim().toLowerCase();
  if (/^(serial|bigserial|int|integer|bigint|smallint|tinyint|bool|boolean)/.test(lower)) return "INTEGER";
  if (/^(real|float|double|numeric|decimal)/.test(lower)) return "REAL";
  if (/^(blob|bytea|binary)/.test(lower)) return "BLOB";
  return "TEXT";
}

function formatSqliteDefault(rawDefault: string): string | null {
  const trimmed = rawDefault.trim().replace(/^`|`$/g, "");
  if (/gen_random_uuid|uuid\(\)/i.test(trimmed)) return null;
  if (/^now\(\)$/i.test(trimmed)) return "CURRENT_TIMESTAMP";
  if (trimmed.toLowerCase() === "true") return "1";
  if (trimmed.toLowerCase() === "false") return "0";
  const dqMatch = /^"((?:\\.|[^"\\])*)"$/.exec(trimmed);
  if (dqMatch) {
    const unescaped = dqMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    return `'${unescaped.replace(/'/g, "''")}'`;
  }
  return trimmed;
}

/**
 * Generates SQLite 3 DDL.
 */
export function generateSqliteDdl(graph: SchemaGraph): string {
  if (graph.tables.length === 0) return "-- Add tables to generate SQLite DDL.\n";

  const lines: string[] = ["PRAGMA foreign_keys = ON;", ""];
  const orderedTables = topologicalSortTables(graph);

  for (const table of orderedTables) {
    const pkCols = table.columns.filter((c) => c.primaryKey);
    const compositePk = pkCols.length > 1;
    const bodyLines: string[] = [];

    for (const col of table.columns) {
      const sType = normalizeSqliteType(col.type, graph.enums);
      const parts = [`  ${quotePgIdent(col.name)} ${sType}`];
      if (col.primaryKey && !compositePk) parts.push("PRIMARY KEY");
      if (!col.nullable && !(col.primaryKey && !compositePk)) parts.push("NOT NULL");
      if (col.unique && !col.primaryKey) parts.push("UNIQUE");
      if (col.defaultValue !== undefined && col.defaultValue !== "") {
        const def = formatSqliteDefault(col.defaultValue);
        if (def !== null) parts.push(`DEFAULT ${def}`);
      }
      if (col.references) {
        let ref = `REFERENCES ${quotePgIdent(col.references.table)}(${quotePgIdent(col.references.column)})`;
        if (col.references.onDelete) ref += ` ON DELETE ${col.references.onDelete}`;
        parts.push(ref);
      }
      bodyLines.push(parts.join(" "));
    }

    if (compositePk) {
      bodyLines.push(`  PRIMARY KEY (${pkCols.map((c) => quotePgIdent(c.name)).join(", ")})`);
    }

    lines.push(`CREATE TABLE ${quotePgIdent(table.name)} (`);
    lines.push(bodyLines.join(",\n"));
    lines.push(");");
    lines.push("");
  }

  for (const table of orderedTables) {
    for (const idx of table.indexes) {
      if (idx.columns.length === 0) continue;
      const uniq = idx.unique ? "UNIQUE " : "";
      const cols = idx.columns.map((c) => quotePgIdent(c)).join(", ");
      lines.push(`CREATE ${uniq}INDEX ${quotePgIdent(idx.name)} ON ${quotePgIdent(table.name)} (${cols});`);
    }
  }

  return lines.join("\n").trimEnd() + "\n";
}

function cardinalityToDbmlSymbol(card: Cardinality): string {
  if (card === "1:1") return "-";
  if (card === "1:N") return "<";
  if (card === "N:M") return "<>";
  return ">";
}

/**
 * Generates clean DBML that round-trips cleanly back through `parseDbml`.
 */
export function generateDbml(graph: SchemaGraph): string {
  if (graph.tables.length === 0 && graph.enums.length === 0) {
    return "// Add tables to generate DBML.\n";
  }

  const lines: string[] = [];

  for (const en of graph.enums) {
    lines.push(`Enum ${en.name} {`);
    for (const v of en.values) {
      lines.push(`  ${v}`);
    }
    lines.push("}");
    lines.push("");
  }

  for (const table of graph.tables) {
    lines.push(`Table ${table.name} {`);
    for (const col of table.columns) {
      const attrs: string[] = [];
      if (col.primaryKey) attrs.push("pk");
      if (!col.nullable && !col.primaryKey) attrs.push("not null");
      if (col.unique && !col.primaryKey) attrs.push("unique");
      if (col.defaultValue !== undefined && col.defaultValue !== "") {
        const def = col.defaultValue.trim();
        const needsBackticks = /[()]/.test(def) && !def.startsWith("`") && !def.startsWith("'");
        attrs.push(`default: ${needsBackticks ? `\`${def}\`` : def}`);
      }
      if (col.note) {
        attrs.push(`note: '${col.note.replace(/'/g, "\\'")}'`);
      }
      const attrStr = attrs.length > 0 ? ` [${attrs.join(", ")}]` : "";
      lines.push(`  ${col.name} ${col.type}${attrStr}`);
    }

    if (table.indexes.length > 0) {
      lines.push("");
      lines.push("  indexes {");
      for (const idx of table.indexes) {
        if (idx.columns.length === 0) continue;
        const colsExpr = idx.columns.length === 1 ? idx.columns[0] : `(${idx.columns.join(", ")})`;
        const idxAttrs: string[] = [];
        if (idx.unique) idxAttrs.push("unique");
        if (idx.name) idxAttrs.push(`name: '${idx.name}'`);
        const suffix = idxAttrs.length > 0 ? ` [${idxAttrs.join(", ")}]` : "";
        lines.push(`    ${colsExpr}${suffix}`);
      }
      lines.push("  }");
    }

    if (table.note) {
      lines.push(`  Note: '${table.note.replace(/'/g, "\\'")}'`);
    }

    lines.push("}");
    lines.push("");
  }

  if (graph.relations.length > 0) {
    for (const rel of graph.relations) {
      const sym = cardinalityToDbmlSymbol(rel.cardinality);
      lines.push(`Ref: ${rel.fromTable}.${rel.fromColumn} ${sym} ${rel.toTable}.${rel.toColumn}`);
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

function sqlTypeToPrisma(rawType: string, enums: readonly EnumDef[]): string {
  const enumDef = findEnum(enums, rawType);
  if (enumDef) return toPascalCase(enumDef.name);
  const lower = rawType.trim().toLowerCase();
  if (/^(serial|integer|int|int4|smallint)/.test(lower)) return "Int";
  if (/^(bigserial|bigint|int8)/.test(lower)) return "BigInt";
  if (/^(float|double|real)/.test(lower)) return "Float";
  if (/^(numeric|decimal)/.test(lower)) return "Decimal";
  if (/^(bool|boolean|tinyint\(1\))/.test(lower)) return "Boolean";
  if (/^(timestamp|timestamptz|datetime|date)/.test(lower)) return "DateTime";
  if (/^(json|jsonb)/.test(lower)) return "Json";
  if (/^(bytea|blob|binary)/.test(lower)) return "Bytes";
  return "String";
}

/**
 * Generates a Prisma schema file (`datasource`, `generator`, `enum`, `model` with `@relation`).
 */
export function generatePrismaSchema(graph: SchemaGraph): string {
  if (graph.tables.length === 0 && graph.enums.length === 0) {
    return "// Add tables to generate a Prisma schema.\n";
  }

  const lines: string[] = [
    "datasource db {",
    '  provider = "postgresql"',
    '  url      = env("DATABASE_URL")',
    "}",
    "",
    "generator client {",
    '  provider = "prisma-client-js"',
    "}",
    "",
  ];

  for (const en of graph.enums) {
    lines.push(`enum ${toPascalCase(en.name)} {`);
    for (const val of en.values) {
      lines.push(`  ${val}`);
    }
    lines.push("}");
    lines.push("");
  }

  const modelNameByTable = new Map<string, string>();
  for (const t of graph.tables) {
    modelNameByTable.set(t.name.toLowerCase(), toPascalCase(t.name));
  }

  // Track inverse relations per target table
  const incomingByTable = new Map<string, Array<{ fromTable: string; fromColumn: string; cardinality: Cardinality }>>();
  for (const rel of graph.relations) {
    const key = rel.toTable.toLowerCase();
    const list = incomingByTable.get(key) ?? [];
    list.push({ fromTable: rel.fromTable, fromColumn: rel.fromColumn, cardinality: rel.cardinality });
    incomingByTable.set(key, list);
  }

  for (const table of graph.tables) {
    const modelName = modelNameByTable.get(table.name.toLowerCase()) ?? toPascalCase(table.name);
    const pkCols = table.columns.filter((c) => c.primaryKey);
    const compositePk = pkCols.length > 1;

    lines.push(`model ${modelName} {`);
    const usedFieldNames = new Set<string>();

    for (const col of table.columns) {
      usedFieldNames.add(col.name);
      const prismaType = sqlTypeToPrisma(col.type, graph.enums);
      const opt = col.nullable && !col.primaryKey ? "?" : "";
      const attrs: string[] = [];

      if (col.primaryKey && !compositePk) attrs.push("@id");
      if (col.unique && !col.primaryKey) attrs.push("@unique");

      if (/^serial|bigserial$/i.test(col.type.trim())) {
        attrs.push("@default(autoincrement())");
      } else if (col.defaultValue !== undefined && col.defaultValue !== "") {
        const def = col.defaultValue.trim().replace(/^`|`$/g, "");
        if (/gen_random_uuid|uuid\(\)/i.test(def)) attrs.push("@default(uuid())");
        else if (/^now\(\)|CURRENT_TIMESTAMP$/i.test(def)) attrs.push("@default(now())");
        else if (findEnum(graph.enums, col.type)) attrs.push(`@default(${def.replace(/^['"]|['"]$/g, "")})`);
        else attrs.push(`@default(${def.replace(/^'(.*)'$/, '"$1"')})`);
      }

      const attrStr = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
      lines.push(`  ${col.name} ${prismaType}${opt}${attrStr}`);
    }

    // Forward @relation fields for outgoing FKs
    for (const col of table.columns) {
      if (!col.references) continue;
      const targetModel =
        modelNameByTable.get(col.references.table.toLowerCase()) ?? toPascalCase(col.references.table);
      let relFieldName = toCamelCase(col.name.replace(/_id$/i, ""));
      if (!relFieldName || usedFieldNames.has(relFieldName)) {
        relFieldName = toCamelCase(col.references.table);
      }
      if (usedFieldNames.has(relFieldName)) {
        relFieldName = `${relFieldName}Ref`;
      }
      usedFieldNames.add(relFieldName);
      const opt = col.nullable ? "?" : "";
      const onDel =
        col.references.onDelete === "CASCADE"
          ? ", onDelete: Cascade"
          : col.references.onDelete === "SET NULL"
            ? ", onDelete: SetNull"
            : "";
      lines.push(
        `  ${relFieldName} ${targetModel}${opt} @relation(fields: [${col.name}], references: [${col.references.column}]${onDel})`,
      );
    }

    // Inverse relation lists
    for (const inc of incomingByTable.get(table.name.toLowerCase()) ?? []) {
      const fromModel = modelNameByTable.get(inc.fromTable.toLowerCase()) ?? toPascalCase(inc.fromTable);
      let invName = toCamelCase(inc.fromTable);
      if (usedFieldNames.has(invName)) invName = `${invName}By${toPascalCase(inc.fromColumn)}`;
      usedFieldNames.add(invName);
      lines.push(`  ${invName} ${fromModel}${inc.cardinality === "1:1" ? "?" : "[]"}`);
    }

    if (compositePk) {
      lines.push("");
      lines.push(`  @@id([${pkCols.map((c) => c.name).join(", ")}])`);
    }
    for (const idx of table.indexes) {
      if (idx.columns.length === 0) continue;
      lines.push(`  @@${idx.unique ? "unique" : "index"}([${idx.columns.join(", ")}])`);
    }
    if (modelName !== table.name) {
      lines.push(`  @@map("${table.name}")`);
    }

    lines.push("}");
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

function drizzleColumnBuilder(col: ColumnDef, enums: readonly EnumDef[], usedImports: Set<string>): string {
  const enumDef = findEnum(enums, col.type);
  if (enumDef) {
    return `${toCamelCase(enumDef.name)}Enum("${col.name}")`;
  }

  const lower = col.type.trim().toLowerCase();
  const varcharMatch = /^varchar\((\d+)\)$/i.exec(lower);
  if (varcharMatch) {
    usedImports.add("varchar");
    return `varchar("${col.name}", { length: ${varcharMatch[1]} })`;
  }
  if (lower === "uuid") {
    usedImports.add("uuid");
    return `uuid("${col.name}")`;
  }
  if (lower === "serial") {
    usedImports.add("serial");
    return `serial("${col.name}")`;
  }
  if (lower === "bigserial" || lower === "bigint" || lower === "int8") {
    usedImports.add("bigint");
    return `bigint("${col.name}", { mode: "number" })`;
  }
  if (/^(integer|int|int4|smallint)/.test(lower)) {
    usedImports.add("integer");
    return `integer("${col.name}")`;
  }
  if (/^(bool|boolean|tinyint\(1\))/.test(lower)) {
    usedImports.add("boolean");
    return `boolean("${col.name}")`;
  }
  if (/^(timestamptz|timestamp|datetime)/.test(lower)) {
    usedImports.add("timestamp");
    return `timestamp("${col.name}", { withTimezone: true })`;
  }
  if (/^(numeric|decimal)/.test(lower)) {
    usedImports.add("numeric");
    return `numeric("${col.name}")`;
  }
  if (/^(json|jsonb)/.test(lower)) {
    usedImports.add("jsonb");
    return `jsonb("${col.name}")`;
  }
  if (/^(float|double|real)/.test(lower)) {
    usedImports.add("doublePrecision");
    return `doublePrecision("${col.name}")`;
  }
  usedImports.add("text");
  return `text("${col.name}")`;
}

/**
 * Generates Drizzle ORM PostgreSQL TypeScript schema (`pgTable(...)`).
 */
export function generateDrizzleSchema(graph: SchemaGraph): string {
  if (graph.tables.length === 0 && graph.enums.length === 0) {
    return "// Add tables to generate a Drizzle ORM schema.\n";
  }

  const usedImports = new Set<string>(["pgTable"]);
  if (graph.enums.length > 0) usedImports.add("pgEnum");

  const orderedTables = topologicalSortTables(graph);
  const varNameByTable = new Map<string, string>();
  for (const t of orderedTables) {
    varNameByTable.set(t.name.toLowerCase(), toCamelCase(t.name));
  }

  const enumBlocks: string[] = [];
  for (const en of graph.enums) {
    const vals = en.values.map((v) => JSON.stringify(v)).join(", ");
    enumBlocks.push(`export const ${toCamelCase(en.name)}Enum = pgEnum(${JSON.stringify(en.name)}, [${vals}]);`);
  }

  const tableBlocks: string[] = [];
  for (const table of orderedTables) {
    const varName = varNameByTable.get(table.name.toLowerCase()) ?? toCamelCase(table.name);
    const pkCols = table.columns.filter((c) => c.primaryKey);
    const compositePk = pkCols.length > 1;
    if (compositePk) usedImports.add("primaryKey");

    const colLines: string[] = [];
    for (const col of table.columns) {
      let expr = drizzleColumnBuilder(col, graph.enums, usedImports);
      if (col.primaryKey && !compositePk) expr += ".primaryKey()";
      if (!col.nullable && !(col.primaryKey && !compositePk)) expr += ".notNull()";
      if (col.unique && !col.primaryKey) expr += ".unique()";

      if (col.defaultValue !== undefined && col.defaultValue !== "") {
        const def = col.defaultValue.trim().replace(/^`|`$/g, "");
        if (/gen_random_uuid|uuid\(\)/i.test(def)) expr += ".defaultRandom()";
        else if (/^now\(\)|CURRENT_TIMESTAMP$/i.test(def)) expr += ".defaultNow()";
        else if (def.toLowerCase() === "true") expr += ".default(true)";
        else if (def.toLowerCase() === "false") expr += ".default(false)";
        else if (/^-?\d+(\.\d+)?$/.test(def)) expr += `.default(${def})`;
        else expr += `.default(${JSON.stringify(def.replace(/^'|'$/g, ""))})`;
      }

      if (col.references) {
        const targetVar = varNameByTable.get(col.references.table.toLowerCase()) ?? toCamelCase(col.references.table);
        const onDel =
          col.references.onDelete === "CASCADE"
            ? ', { onDelete: "cascade" }'
            : col.references.onDelete === "SET NULL"
              ? ', { onDelete: "set null" }'
              : "";
        expr += `.references(() => ${targetVar}.${toCamelCase(col.references.column)}${onDel})`;
      }

      colLines.push(`    ${toCamelCase(col.name)}: ${expr},`);
    }

    const extraEntries: string[] = [];
    if (compositePk) {
      extraEntries.push(
        `    primaryKey({ columns: [${pkCols.map((c) => `table.${toCamelCase(c.name)}`).join(", ")}] }),`,
      );
    }
    for (const idx of table.indexes) {
      if (idx.columns.length === 0) continue;
      const fn = idx.unique ? "uniqueIndex" : "index";
      usedImports.add(fn);
      const onCols = idx.columns.map((c) => `table.${toCamelCase(c)}`).join(", ");
      extraEntries.push(`    ${fn}(${JSON.stringify(idx.name)}).on(${onCols}),`);
    }

    const block: string[] = [];
    if (extraEntries.length > 0) {
      block.push(`export const ${varName} = pgTable(`);
      block.push(`  ${JSON.stringify(table.name)},`);
      block.push("  {");
      block.push(...colLines);
      block.push("  },");
      block.push("  (table) => [");
      block.push(...extraEntries);
      block.push("  ],");
      block.push(");");
    } else {
      block.push(`export const ${varName} = pgTable(${JSON.stringify(table.name)}, {`);
      block.push(...colLines);
      block.push("});");
    }
    tableBlocks.push(block.join("\n"));
  }

  const importList = [...usedImports].sort().join(", ");
  const sections: string[] = [`import { ${importList} } from "drizzle-orm/pg-core";`];
  if (enumBlocks.length > 0) sections.push(enumBlocks.join("\n"));
  if (tableBlocks.length > 0) sections.push(tableBlocks.join("\n\n"));

  return sections.join("\n\n") + "\n";
}

function sqlTypeToTs(rawType: string, enums: readonly EnumDef[]): string {
  const enumDef = findEnum(enums, rawType);
  if (enumDef) return toPascalCase(enumDef.name);
  const lower = rawType.trim().toLowerCase();
  if (lower.endsWith("[]")) {
    return `${sqlTypeToTs(rawType.slice(0, -2), enums)}[]`;
  }
  if (/^(serial|bigserial|integer|int|int4|int8|bigint|smallint|float|double|real|numeric|decimal)/.test(lower)) {
    return "number";
  }
  if (/^(bool|boolean|tinyint\(1\))/.test(lower)) return "boolean";
  if (/^(timestamp|timestamptz|datetime|date)/.test(lower)) return "string";
  if (/^(json|jsonb)/.test(lower)) return "Record<string, unknown>";
  if (/^(bytea|blob|binary)/.test(lower)) return "Uint8Array";
  return "string";
}

/**
 * Generates clean TypeScript union types and table row interfaces.
 */
export function generateTypeScriptInterfaces(graph: SchemaGraph): string {
  if (graph.tables.length === 0 && graph.enums.length === 0) {
    return "// Add tables to generate TypeScript interfaces.\n";
  }

  const sections: string[] = [];

  for (const en of graph.enums) {
    const vals = en.values.map((v) => JSON.stringify(v)).join(" | ");
    sections.push(`export type ${toPascalCase(en.name)} = ${vals || "never"};`);
  }

  for (const table of graph.tables) {
    const ifaceName = toPascalCase(table.name);
    const lines: string[] = [];
    if (table.note) {
      lines.push(`/** ${table.note} */`);
    }
    lines.push(`export interface ${ifaceName} {`);
    for (const col of table.columns) {
      const tsType = sqlTypeToTs(col.type, graph.enums);
      const nullableSuffix = col.nullable ? " | null" : "";
      const comments: string[] = [];
      if (col.primaryKey) comments.push("PK");
      if (col.references) comments.push(`FK -> ${col.references.table}.${col.references.column}`);
      if (col.unique && !col.primaryKey) comments.push("UNIQUE");
      const commentSuffix = comments.length > 0 ? ` // ${comments.join(", ")}` : "";
      lines.push(`  ${col.name}: ${tsType}${nullableSuffix};${commentSuffix}`);
    }
    lines.push("}");
    sections.push(lines.join("\n"));
  }

  return sections.join("\n\n") + "\n";
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateLabel(value: string, maxChars: number): string {
  return value.length > maxChars ? `${value.slice(0, maxChars - 1)}…` : value;
}

/**
 * Generates a standalone downloadable vector SVG diagram of the ERD.
 */
export function generateErdSvg(graph: SchemaGraph, customPositions?: Readonly<Record<string, NodePosition>>): string {
  const { nodeWidth, headerHeight, rowHeight } = ERD_LAYOUT;

  if (graph.tables.length === 0) {
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="160" viewBox="0 0 520 160">`,
      `  <rect width="520" height="160" fill="#f8fafc" rx="12"/>`,
      `  <text x="260" y="84" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="14" fill="#64748b">No tables defined yet</text>`,
      `</svg>`,
    ].join("\n");
  }

  const autoPositions = computeGridLayout(graph);
  const posMap = new Map<string, { x: number; y: number; height: number; table: TableDef; fkSet: Set<string> }>();

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const table of graph.tables) {
    const pos = customPositions?.[table.name] ?? autoPositions[table.name] ?? { x: 40, y: 40 };
    const height = estimateTableCardHeight(table);
    const fkSet = new Set<string>();
    for (const col of table.columns) {
      if (col.references) fkSet.add(col.name.toLowerCase());
    }
    for (const rel of graph.relations) {
      if (rel.fromTable.toLowerCase() === table.name.toLowerCase()) {
        fkSet.add(rel.fromColumn.toLowerCase());
      }
    }
    posMap.set(table.name.toLowerCase(), { x: pos.x, y: pos.y, height, table, fkSet });
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + nodeWidth);
    maxY = Math.max(maxY, pos.y + height);
  }

  const pad = 48;
  const width = Math.max(480, Math.ceil(maxX - minX + pad * 2));
  const height = Math.max(240, Math.ceil(maxY - minY + pad * 2));
  const offsetX = pad - minX;
  const offsetY = pad - minY;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <defs>`,
    `    <marker id="erd-crow" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="10" markerHeight="10" orient="auto-start-reverse">`,
    `      <path d="M 1 2 L 10 6 L 1 10 M 10 2 L 10 10" fill="none" stroke="#64748b" stroke-width="1.35" stroke-linecap="round"/>`,
    `    </marker>`,
    `    <marker id="erd-one" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="10" markerHeight="10" orient="auto-start-reverse">`,
    `      <path d="M 7 2 L 7 10 M 10 2 L 10 10" fill="none" stroke="#64748b" stroke-width="1.35" stroke-linecap="round"/>`,
    `    </marker>`,
    `  </defs>`,
    `  <rect width="${width}" height="${height}" fill="#f8fafc"/>`,
  ];

  // Edges underneath table cards
  parts.push(`  <g fill="none">`);
  for (const rel of graph.relations) {
    const src = posMap.get(rel.fromTable.toLowerCase());
    const dst = posMap.get(rel.toTable.toLowerCase());
    if (!src || !dst) continue;

    const srcColIdx = Math.max(
      0,
      src.table.columns.findIndex((c) => c.name.toLowerCase() === rel.fromColumn.toLowerCase()),
    );
    const dstColIdx = Math.max(
      0,
      dst.table.columns.findIndex((c) => c.name.toLowerCase() === rel.toColumn.toLowerCase()),
    );

    const srcY = src.y + offsetY + headerHeight + srcColIdx * rowHeight + rowHeight / 2;
    const dstY = dst.y + offsetY + headerHeight + dstColIdx * rowHeight + rowHeight / 2;

    const srcCenterX = src.x + nodeWidth / 2;
    const dstCenterX = dst.x + nodeWidth / 2;
    const goRight = dstCenterX >= srcCenterX;

    const sx = (goRight ? src.x + nodeWidth : src.x) + offsetX;
    const tx = (goRight ? dst.x : dst.x + nodeWidth) + offsetX;
    const midX = rel.fromTable.toLowerCase() === rel.toTable.toLowerCase() ? sx + 40 : (sx + tx) / 2;
    const pathD = `M ${sx} ${srcY} L ${midX} ${srcY} L ${midX} ${dstY} L ${tx} ${dstY}`;

    const startMarker = rel.cardinality === "1:1" || rel.cardinality === "1:N" ? "url(#erd-one)" : "url(#erd-crow)";
    const endMarker = rel.cardinality === "1:1" || rel.cardinality === "N:1" ? "url(#erd-one)" : "url(#erd-crow)";

    parts.push(
      `    <path d="${pathD}" stroke="#64748b" stroke-width="1.5" marker-start="${startMarker}" marker-end="${endMarker}"/>`,
    );
  }
  parts.push(`  </g>`);

  // Table cards
  for (const table of graph.tables) {
    const info = posMap.get(table.name.toLowerCase());
    if (!info) continue;
    const x = info.x + offsetX;
    const y = info.y + offsetY;
    const h = info.height;
    const clipId = `clip-${table.name.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

    parts.push(`  <g transform="translate(${x}, ${y})">`);
    parts.push(
      `    <defs><clipPath id="${clipId}"><rect width="${nodeWidth}" height="${h}" rx="10" ry="10"/></clipPath></defs>`,
    );
    parts.push(
      `    <rect width="${nodeWidth}" height="${h}" rx="10" ry="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.25"/>`,
    );
    parts.push(`    <g clip-path="url(#${clipId})">`);
    parts.push(`      <rect width="${nodeWidth}" height="${headerHeight}" fill="#f1f5f9"/>`);
    parts.push(
      `      <line x1="0" y1="${headerHeight}" x2="${nodeWidth}" y2="${headerHeight}" stroke="#e2e8f0" stroke-width="1"/>`,
    );
    parts.push(
      `      <text x="14" y="25" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12" font-weight="700" fill="#0f172a">${escapeXml(truncateLabel(table.name, 26))}</text>`,
    );
    parts.push(
      `      <text x="${nodeWidth - 12}" y="24" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10" fill="#64748b">${table.columns.length} cols</text>`,
    );

    table.columns.forEach((col, idx) => {
      const rowY = headerHeight + idx * rowHeight;
      const isPk = col.primaryKey;
      const isFk = info.fkSet.has(col.name.toLowerCase());
      if (idx > 0) {
        parts.push(
          `      <line x1="0" y1="${rowY}" x2="${nodeWidth}" y2="${rowY}" stroke="#f1f5f9" stroke-width="1"/>`,
        );
      }
      if (isPk || isFk) {
        parts.push(`      <rect x="0" y="${rowY}" width="${nodeWidth}" height="${rowHeight}" fill="#f8fafc"/>`);
      }

      let nameX = 14;
      if (isPk) {
        parts.push(
          `      <text x="${nameX}" y="${rowY + 18}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9" font-weight="700" fill="#0066ff">PK</text>`,
        );
        nameX += 20;
      }
      if (isFk) {
        parts.push(
          `      <text x="${nameX}" y="${rowY + 18}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9" font-weight="700" fill="#059669">FK</text>`,
        );
        nameX += 20;
      }

      parts.push(
        `      <text x="${nameX}" y="${rowY + 18}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" font-weight="${isPk || isFk ? "600" : "400"}" fill="#0f172a">${escapeXml(truncateLabel(col.name, 19))}</text>`,
      );

      const flags = [col.unique && !col.primaryKey ? "UQ" : "", !col.nullable ? "NN" : ""].filter(Boolean).join(" ");
      const rightLabel = flags ? `${flags} ${truncateLabel(col.type, 11)}` : truncateLabel(col.type, 14);
      parts.push(
        `      <text x="${nodeWidth - 12}" y="${rowY + 18}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10" fill="#64748b">${escapeXml(rightLabel)}</text>`,
      );
    });

    parts.push(`    </g>`);
    parts.push(`  </g>`);
  }

  parts.push(`</svg>`);
  return parts.join("\n");
}

/**
 * Dispatcher for all 8 export targets.
 */
export function generateCode(
  graph: SchemaGraph,
  target: ExportTarget,
  positions?: Readonly<Record<string, NodePosition>>,
): string {
  switch (target) {
    case "postgresql":
      return generatePostgresDdl(graph);
    case "mysql":
      return generateMysqlDdl(graph);
    case "sqlite":
      return generateSqliteDdl(graph);
    case "dbml":
      return generateDbml(graph);
    case "prisma":
      return generatePrismaSchema(graph);
    case "drizzle":
      return generateDrizzleSchema(graph);
    case "typescript":
      return generateTypeScriptInterfaces(graph);
    case "svg":
      return generateErdSvg(graph, positions);
  }
}

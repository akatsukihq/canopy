/**
 * Schema importer for Mock Data Generator.
 * Parses SQL DDL (CREATE TABLE), Prisma schema (model / enum), or JSON sample arrays/objects
 * and automatically infers realistic generator types and foreign-key relationships.
 */
import {
  GENERATOR_MAP,
  sanitizeIdentifier,
  type ColumnSpec,
  type ForeignKeyDistribution,
  type GeneratorKind,
  type TableSpec,
} from "./schema.ts";

export type ImportFormat = "auto" | "sql" | "prisma" | "json";
export type DetectedImportFormat = "sql" | "prisma" | "json";

export interface ImportSchemaResult {
  readonly ok: true;
  readonly format: DetectedImportFormat;
  readonly tables: readonly TableSpec[];
  readonly warnings: readonly string[];
}

export interface ImportSchemaError {
  readonly ok: false;
  readonly error: string;
}

export type ImportSchemaOutcome = ImportSchemaResult | ImportSchemaError;

interface ColumnInference {
  readonly generator: GeneratorKind;
  readonly options: string;
  readonly fkDistribution?: ForeignKeyDistribution;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const URL_RE = /^https?:\/\/[^\s]+$/i;
const PHONE_RE = /^\+?[0-9][0-9\-().\s]{6,18}[0-9]$/;

/** Infers the best generator + default options from column name and optional SQL/Prisma type hint. */
export function inferGeneratorForColumn(
  columnName: string,
  typeHint = "",
  enumValues?: readonly string[],
  isPrimaryKey = false,
): ColumnInference {
  const name = columnName.toLowerCase();
  const type = typeHint.toLowerCase();

  if (enumValues && enumValues.length > 0) {
    return {
      generator: "weighted_enum",
      options: enumValues.join(", "),
    };
  }

  // Primary key & IDs
  if (name === "id" || name.endsWith("_uuid") || type.includes("uuid")) {
    if (type.includes("int") || type.includes("serial")) {
      return { generator: "auto_increment", options: "1, 1" };
    }
    if (name.includes("ulid")) {
      return { generator: "ulid", options: "" };
    }
    return { generator: "uuid", options: "" };
  }
  if (name.includes("ulid")) return { generator: "ulid", options: "" };
  if (isPrimaryKey && (type.includes("int") || type.includes("serial"))) {
    return { generator: "auto_increment", options: "1, 1" };
  }

  // Contact & person
  if (name.includes("email")) return { generator: "email", options: "" };
  if (name === "first_name" || name === "firstname" || name === "given_name") {
    return { generator: "first_name", options: "" };
  }
  if (name === "last_name" || name === "lastname" || name === "surname" || name === "family_name") {
    return { generator: "last_name", options: "" };
  }
  if (
    name === "full_name" ||
    name === "fullname" ||
    name === "holder_name" ||
    name === "customer_name" ||
    name === "author"
  ) {
    return { generator: "full_name", options: "" };
  }
  if (name.includes("username") || name === "handle" || name === "login") {
    return { generator: "username", options: "" };
  }
  if (name.includes("phone") || name.includes("mobile") || name.includes("tel")) {
    return { generator: "phone", options: "+1-###-###-####" };
  }

  // Business & location
  if (name.includes("company") || name.includes("organization") || name === "org_name" || name === "vendor") {
    return { generator: "company", options: "" };
  }
  if (name.includes("job_title") || name === "position" || name === "occupation") {
    return { generator: "job_title", options: "" };
  }
  if (name === "city" || name.endsWith("_city")) return { generator: "city", options: "" };
  if (name === "country" || name.endsWith("_country")) return { generator: "country", options: "" };
  if (name.includes("address") || name.includes("street")) return { generator: "street_address", options: "" };

  // Internet & text
  if (name === "ip" || name.includes("ip_address") || name.includes("client_ip") || type.includes("inet")) {
    return { generator: "ipv4", options: "" };
  }
  if (name.includes("url") || name.includes("website") || name.includes("homepage") || name.includes("avatar")) {
    return { generator: "url", options: "" };
  }
  if (name === "slug" || name.endsWith("_slug")) return { generator: "slug", options: "" };
  if (name === "sku" || name.endsWith("_sku")) return { generator: "regex", options: "SKU-[A-Z]{2}-\\d{4}" };
  if (name.includes("description") || name.includes("bio") || name.includes("body") || name.includes("notes")) {
    return { generator: "paragraph", options: "2..3" };
  }
  if (name === "title" || name === "summary" || name === "subject" || name === "headline") {
    return { generator: "sentence", options: "5..10" };
  }

  // Dates & timestamps
  if (
    name.endsWith("_at") ||
    name.endsWith("_on") ||
    name.includes("timestamp") ||
    name.includes("date") ||
    type.includes("timestamp") ||
    type.includes("datetime") ||
    type === "date"
  ) {
    const dateOnly = type === "date" || name.endsWith("_on") || name.endsWith("_date");
    return {
      generator: "datetime",
      options: dateOnly ? "2024-01-01..2026-12-31, date" : "2024-01-01..2026-12-31",
    };
  }

  // Booleans
  if (
    name.startsWith("is_") ||
    name.startsWith("has_") ||
    name.startsWith("can_") ||
    name === "active" ||
    name === "enabled" ||
    name === "verified" ||
    type.includes("bool")
  ) {
    return { generator: "boolean", options: "75" };
  }

  // Prices / decimals
  if (
    name.includes("price") ||
    name.includes("amount") ||
    name.includes("cost") ||
    name.includes("total") ||
    name.includes("balance") ||
    name.includes("salary") ||
    name.includes("rate") ||
    type.includes("decimal") ||
    type.includes("numeric") ||
    type.includes("float") ||
    type.includes("double") ||
    type.includes("real") ||
    type.includes("money")
  ) {
    return { generator: "decimal", options: "9.99..499.99, 2" };
  }

  // Common categorical columns
  if (name === "status" || name.endsWith("_status")) {
    return { generator: "weighted_enum", options: "active:65, pending:20, archived:15" };
  }
  if (name === "role" || name.endsWith("_role")) {
    return { generator: "weighted_enum", options: "member:70, admin:20, owner:10" };
  }
  if (name === "plan" || name === "tier") {
    return { generator: "weighted_enum", options: "free:55, pro:35, enterprise:10" };
  }
  if (name === "currency") {
    return { generator: "weighted_enum", options: "USD:60, EUR:25, GBP:15" };
  }

  // Integers
  if (
    type.includes("int") ||
    type.includes("serial") ||
    name.includes("count") ||
    name.includes("quantity") ||
    name.includes("qty") ||
    name.includes("age") ||
    name.includes("limit") ||
    name.includes("latency") ||
    name.includes("cents")
  ) {
    return { generator: "integer", options: "1..1000" };
  }

  // Generic name fallback
  if (name === "name") return { generator: "full_name", options: "" };

  return { generator: "sentence", options: "4..8" };
}

/** Auto-detects whether pasted source is JSON, Prisma, or SQL DDL. */
export function detectImportFormat(source: string): DetectedImportFormat {
  const trimmed = source.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return "json";
  }
  if (/\bmodel\s+[A-Za-z_]\w*\s*\{/.test(trimmed)) {
    return "prisma";
  }
  return "sql";
}

// ---------------------------------------------------------------------------
// SQL DDL Parser
// ---------------------------------------------------------------------------

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, "");
}

function unquoteSqlIdent(raw: string): string {
  const trimmed = raw.trim();
  const lastDot = trimmed.lastIndexOf(".");
  const leaf = lastDot >= 0 ? trimmed.slice(lastDot + 1).trim() : trimmed;
  return leaf.replace(/^[`"\[]|[`"\]]$/g, "").trim();
}

function splitTopLevelCommas(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let current = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      current += ch;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
    } else if (!inSingle && !inDouble) {
      if (ch === "(") {
        depth++;
        current += ch;
      } else if (ch === ")") {
        depth = Math.max(0, depth - 1);
        current += ch;
      } else if (ch === "," && depth === 0) {
        if (current.trim()) parts.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function parseSqlDdl(source: string): ImportSchemaOutcome {
  const clean = stripSqlComments(source);
  const warnings: string[] = [];

  // 1. Parse CREATE TYPE ... AS ENUM ('a', 'b')
  const enumMap = new Map<string, string[]>();
  const enumRegex = /CREATE\s+TYPE\s+([`"\[\w.\]]+)\s+AS\s+ENUM\s*\(([^)]+)\)/gi;
  let enumMatch: RegExpExecArray | null;
  while ((enumMatch = enumRegex.exec(clean)) !== null) {
    const typeName = unquoteSqlIdent(enumMatch[1]).toLowerCase();
    const values = [...enumMatch[2].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    if (values.length > 0) enumMap.set(typeName, values);
  }

  // 2. Parse CREATE TABLE blocks using balanced parenthesis scanning
  const tables: {
    name: string;
    columns: {
      name: string;
      type: string;
      primaryKey: boolean;
      unique: boolean;
      notNull: boolean;
      fkTarget?: { table: string; column: string };
      enumValues?: string[];
    }[];
  }[] = [];

  const createTableRe = /CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[\w.\]]+)\s*\(/gi;
  let match: RegExpExecArray | null;
  while ((match = createTableRe.exec(clean)) !== null) {
    const tableName = sanitizeIdentifier(unquoteSqlIdent(match[1]), "table");
    const openIdx = match.index + match[0].length - 1;
    let depth = 1;
    let inSingle = false;
    let inDouble = false;
    let pos = openIdx + 1;
    while (pos < clean.length && depth > 0) {
      const ch = clean[pos];
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle) inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (ch === "(") depth++;
        else if (ch === ")") depth--;
      }
      pos++;
    }
    const body = clean.slice(openIdx + 1, pos - 1);
    const items = splitTopLevelCommas(body);

    const parsedCols: (typeof tables)[number]["columns"] = [];
    const tablePks = new Set<string>();
    const tableUniques = new Set<string>();
    const tableFks = new Map<string, { table: string; column: string }>();

    for (const item of items) {
      const trimmed = item.trim();
      if (!trimmed) continue;

      // Table-level PRIMARY KEY
      const pkMatch = /^(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(trimmed);
      if (pkMatch) {
        for (const col of pkMatch[1].split(",")) {
          tablePks.add(unquoteSqlIdent(col).toLowerCase());
        }
        continue;
      }

      // Table-level UNIQUE
      const uqMatch = /^(?:CONSTRAINT\s+\S+\s+)?UNIQUE(?:\s+KEY|\s+INDEX)?(?:\s+\S+)?\s*\(([^)]+)\)/i.exec(trimmed);
      if (uqMatch) {
        const cols = uqMatch[1].split(",").map((c) => unquoteSqlIdent(c).toLowerCase());
        if (cols.length === 1) tableUniques.add(cols[0]);
        continue;
      }

      // Table-level FOREIGN KEY
      const fkMatch =
        /^(?:CONSTRAINT\s+\S+\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([`"\[\w.\]]+)\s*\(([^)]+)\)/i.exec(
          trimmed,
        );
      if (fkMatch) {
        const srcCol = unquoteSqlIdent(fkMatch[1].split(",")[0]).toLowerCase();
        const refTable = sanitizeIdentifier(unquoteSqlIdent(fkMatch[2]));
        const refCol = sanitizeIdentifier(unquoteSqlIdent(fkMatch[3].split(",")[0]));
        tableFks.set(srcCol, { table: refTable, column: refCol });
        continue;
      }

      // Skip standalone INDEX / KEY / CHECK constraints
      if (/^(?:CONSTRAINT\s+\S+\s+)?(?:CHECK|INDEX|KEY|FULLTEXT|SPATIAL)\b/i.test(trimmed)) {
        continue;
      }

      // Column definition: <name> <type> [constraints...]
      const colMatch =
        /^([`"\[]?[A-Za-z_]\w*[`"\]]?)\s+([A-Za-z_][\w\s(),']*?)(?=\s+(?:NOT\s+NULL|NULL|PRIMARY\s+KEY|UNIQUE|DEFAULT|REFERENCES|CHECK|AUTO_INCREMENT|AUTOINCREMENT|GENERATED|COLLATE|COMMENT|CONSTRAINT)\b|$)/i.exec(
          trimmed,
        );
      if (!colMatch) continue;

      const colName = sanitizeIdentifier(unquoteSqlIdent(colMatch[1]));
      const rawType = colMatch[2].trim();
      const rest = trimmed.slice(colMatch[0].length);

      const isPk = /\bPRIMARY\s+KEY\b/i.test(rest);
      const isUnique = isPk || /\bUNIQUE\b/i.test(rest);
      const isNotNull = isPk || /\bNOT\s+NULL\b/i.test(rest);

      let enumValues: string[] | undefined;
      const inlineEnum = /^ENUM\s*\(([^)]+)\)/i.exec(rawType);
      if (inlineEnum) {
        enumValues = [...inlineEnum[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
      } else {
        const typeKey = unquoteSqlIdent(rawType.split("(")[0]).toLowerCase();
        if (enumMap.has(typeKey)) enumValues = enumMap.get(typeKey);
      }

      const checkIn = /CHECK\s*\([^)]*\bIN\s*\(([^)]+)\)/i.exec(rest);
      if (!enumValues && checkIn) {
        const vals = [...checkIn[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
        if (vals.length > 0) enumValues = vals;
      }

      let fkTarget: { table: string; column: string } | undefined;
      const inlineRef = /\bREFERENCES\s+([`"\[\w.\]]+)\s*\(([^)]+)\)/i.exec(rest);
      if (inlineRef) {
        fkTarget = {
          table: sanitizeIdentifier(unquoteSqlIdent(inlineRef[1])),
          column: sanitizeIdentifier(unquoteSqlIdent(inlineRef[2])),
        };
      }

      parsedCols.push({
        name: colName,
        type: rawType,
        primaryKey: isPk,
        unique: isUnique,
        notNull: isNotNull,
        fkTarget,
        enumValues,
      });
    }

    if (parsedCols.length > 0) {
      for (const col of parsedCols) {
        const lower = col.name.toLowerCase();
        if (tablePks.has(lower)) {
          col.primaryKey = true;
          col.unique = true;
          col.notNull = true;
        }
        if (tableUniques.has(lower)) col.unique = true;
        if (!col.fkTarget && tableFks.has(lower)) col.fkTarget = tableFks.get(lower);
      }
      tables.push({ name: tableName, columns: parsedCols });
    }
  }

  // 3. Parse ALTER TABLE ... ADD FOREIGN KEY ...
  const alterFkRe =
    /ALTER\s+TABLE\s+([`"\[\w.\]]+)\s+ADD\s+(?:CONSTRAINT\s+\S+\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([`"\[\w.\]]+)\s*\(([^)]+)\)/gi;
  let alterMatch: RegExpExecArray | null;
  while ((alterMatch = alterFkRe.exec(clean)) !== null) {
    const srcTable = sanitizeIdentifier(unquoteSqlIdent(alterMatch[1])).toLowerCase();
    const srcCol = sanitizeIdentifier(unquoteSqlIdent(alterMatch[2].split(",")[0])).toLowerCase();
    const refTable = sanitizeIdentifier(unquoteSqlIdent(alterMatch[3]));
    const refCol = sanitizeIdentifier(unquoteSqlIdent(alterMatch[4].split(",")[0]));
    const tbl = tables.find((t) => t.name.toLowerCase() === srcTable);
    const col = tbl?.columns.find((c) => c.name.toLowerCase() === srcCol);
    if (col) col.fkTarget = { table: refTable, column: refCol };
  }

  if (tables.length === 0) {
    return { ok: false, error: "No CREATE TABLE statements found in the SQL input." };
  }

  const finalTables: TableSpec[] = tables.map((tbl, tIdx) => ({
    id: `imp_sql_${tIdx}_${tbl.name}`,
    name: tbl.name,
    rowCount: 100,
    columns: tbl.columns.map((col, cIdx): ColumnSpec => {
      if (col.fkTarget) {
        return {
          id: `imp_sql_c_${tIdx}_${cIdx}`,
          name: col.name,
          generator: "foreign_key",
          options: `${col.fkTarget.table}.${col.fkTarget.column}`,
          fkDistribution: "uniform",
          nullPercent: col.notNull ? 0 : 15,
          unique: col.unique,
          primaryKey: col.primaryKey,
        };
      }
      const inferred = inferGeneratorForColumn(col.name, col.type, col.enumValues, col.primaryKey);
      return {
        id: `imp_sql_c_${tIdx}_${cIdx}`,
        name: col.name,
        generator: inferred.generator,
        options: inferred.options,
        nullPercent: col.notNull || col.primaryKey ? 0 : 15,
        unique: col.unique || col.primaryKey,
        primaryKey: col.primaryKey,
      };
    }),
  }));

  linkImplicitForeignKeys(finalTables);
  return { ok: true, format: "sql", tables: finalTables, warnings };
}

// ---------------------------------------------------------------------------
// Prisma Schema Parser
// ---------------------------------------------------------------------------

function parsePrismaSchema(source: string): ImportSchemaOutcome {
  const clean = source.replace(/\/\/[^\n]*/g, "");
  const warnings: string[] = [];

  // Parse enum blocks
  const enums = new Map<string, string[]>();
  const enumRe = /\benum\s+([A-Za-z_]\w*)\s*\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = enumRe.exec(clean)) !== null) {
    const vals = m[2]
      .split(/\r?\n/)
      .map((l) => l.trim().split(/\s+/)[0] ?? "")
      .filter((v) => v && !v.startsWith("@"));
    if (vals.length > 0) enums.set(m[1], vals);
  }

  // First pass: collect model names -> mapped table names
  const rawModels: { modelName: string; tableName: string; body: string }[] = [];
  const modelRe = /\bmodel\s+([A-Za-z_]\w*)\s*\{([^}]*)\}/g;
  while ((m = modelRe.exec(clean)) !== null) {
    const modelName = m[1];
    const body = m[2];
    const mapMatch = /@@map\(\s*"([^"]+)"\s*\)/.exec(body);
    const tableName = sanitizeIdentifier(mapMatch ? mapMatch[1] : `${modelName.toLowerCase()}s`);
    rawModels.push({ modelName, tableName, body });
  }

  if (rawModels.length === 0) {
    return { ok: false, error: "No Prisma model blocks found in the input." };
  }

  const modelTableMap = new Map<string, string>(rawModels.map((rm) => [rm.modelName, rm.tableName]));
  // Track fieldName -> mappedColumnName per model so @relation references resolve accurately
  const modelFieldMap = new Map<string, Map<string, string>>();
  for (const rm of rawModels) {
    const fmap = new Map<string, string>();
    for (const line of rm.body.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("@@")) continue;
      const fieldMatch = /^([A-Za-z_]\w*)\s+([A-Za-z_]\w*)(\[\]|\?)?(.*)$/.exec(trimmed);
      if (!fieldMatch) continue;
      const attrMap = /@map\(\s*"([^"]+)"\s*\)/.exec(fieldMatch[4]);
      fmap.set(fieldMatch[1], sanitizeIdentifier(attrMap ? attrMap[1] : fieldMatch[1]));
    }
    modelFieldMap.set(rm.modelName, fmap);
  }

  const tables: TableSpec[] = rawModels.map((rm, mIdx) => {
    const fkByField = new Map<string, { table: string; column: string }>();
    const lines = rm.body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("@@"));

    // Extract @relation(fields: [orgId], references: [id])
    for (const line of lines) {
      const fieldMatch = /^([A-Za-z_]\w*)\s+([A-Za-z_]\w*)(\[\]|\?)?(.*)$/.exec(line);
      if (!fieldMatch) continue;
      const targetModel = fieldMatch[2];
      const attrs = fieldMatch[4];
      const relMatch = /@relation\([^)]*fields:\s*\[([^\]]+)\][^)]*references:\s*\[([^\]]+)\]/i.exec(attrs);
      if (relMatch && modelTableMap.has(targetModel)) {
        const localField = relMatch[1].split(",")[0].trim();
        const remoteField = relMatch[2].split(",")[0].trim();
        const remoteTable = modelTableMap.get(targetModel)!;
        const remoteCol = modelFieldMap.get(targetModel)?.get(remoteField) ?? sanitizeIdentifier(remoteField);
        fkByField.set(localField, { table: remoteTable, column: remoteCol });
      }
    }

    const columns: ColumnSpec[] = [];
    for (const line of lines) {
      const fieldMatch = /^([A-Za-z_]\w*)\s+([A-Za-z_]\w*)(\[\]|\?)?(.*)$/.exec(line);
      if (!fieldMatch) continue;
      const fieldName = fieldMatch[1];
      const prismaType = fieldMatch[2];
      const modifier = fieldMatch[3] ?? "";
      const attrs = fieldMatch[4] ?? "";

      // Skip relation object / array fields pointing to another model
      if (modelTableMap.has(prismaType)) continue;

      const mapAttr = /@map\(\s*"([^"]+)"\s*\)/.exec(attrs);
      const colName = sanitizeIdentifier(mapAttr ? mapAttr[1] : fieldName);
      const isPk = /@id\b/.test(attrs);
      const isUnique = isPk || /@unique\b/.test(attrs);
      const isOptional = modifier === "?";
      const fk = fkByField.get(fieldName);

      if (fk) {
        columns.push({
          id: `imp_pr_${mIdx}_${columns.length}`,
          name: colName,
          generator: "foreign_key",
          options: `${fk.table}.${fk.column}`,
          fkDistribution: "uniform",
          nullPercent: isOptional ? 15 : 0,
          unique: isUnique,
          primaryKey: isPk,
        });
        continue;
      }

      let inferred: ColumnInference;
      if (/@default\(\s*autoincrement\(\)\s*\)/.test(attrs)) {
        inferred = { generator: "auto_increment", options: "1, 1" };
      } else if (/@default\(\s*uuid\(\)\s*\)/.test(attrs)) {
        inferred = { generator: "uuid", options: "" };
      } else if (/@default\(\s*ulid\(\)\s*\)/.test(attrs)) {
        inferred = { generator: "ulid", options: "" };
      } else {
        inferred = inferGeneratorForColumn(colName, prismaType, enums.get(prismaType), isPk);
      }

      columns.push({
        id: `imp_pr_${mIdx}_${columns.length}`,
        name: colName,
        generator: inferred.generator,
        options: inferred.options,
        nullPercent: isOptional && !isPk ? 15 : 0,
        unique: isUnique,
        primaryKey: isPk,
      });
    }

    return {
      id: `imp_pr_t_${mIdx}_${rm.tableName}`,
      name: rm.tableName,
      rowCount: 100,
      columns:
        columns.length > 0
          ? columns
          : [
              {
                id: `imp_pr_${mIdx}_id`,
                name: "id",
                generator: "uuid",
                options: "",
                nullPercent: 0,
                unique: true,
                primaryKey: true,
              },
            ],
    };
  });

  linkImplicitForeignKeys(tables);
  return { ok: true, format: "prisma", tables, warnings };
}

// ---------------------------------------------------------------------------
// JSON Sample Parser
// ---------------------------------------------------------------------------

function inferColumnFromJsonSamples(
  colName: string,
  samples: readonly unknown[],
): { generator: GeneratorKind; options: string; nullPercent: number; unique: boolean; primaryKey: boolean } {
  const nonNull = samples.filter((v) => v !== null && v !== undefined);
  const nullCount = samples.length - nonNull.length;
  const nullPercent =
    samples.length > 0 && nullCount > 0 ? Math.min(95, Math.max(5, Math.round((nullCount / samples.length) * 100))) : 0;

  const isPk = colName.toLowerCase() === "id";
  const allUnique = nonNull.length >= 2 && new Set(nonNull.map((v) => String(v))).size === nonNull.length;

  if (nonNull.length === 0) {
    const byName = inferGeneratorForColumn(colName, "", undefined, isPk);
    return { ...byName, nullPercent: 25, unique: isPk, primaryKey: isPk };
  }

  // Booleans
  if (nonNull.every((v) => typeof v === "boolean")) {
    const trues = nonNull.filter((v) => v === true).length;
    const pct = Math.round((trues / nonNull.length) * 100);
    return {
      generator: "boolean",
      options: String(pct || 50),
      nullPercent,
      unique: false,
      primaryKey: false,
    };
  }

  // Numbers
  if (nonNull.every((v) => typeof v === "number")) {
    const nums = nonNull as number[];
    const allInts = nums.every((n) => Number.isInteger(n));
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    if (allInts) {
      if (isPk) {
        return {
          generator: "auto_increment",
          options: `${min}, 1`,
          nullPercent: 0,
          unique: true,
          primaryKey: true,
        };
      }
      const lo = min === max ? Math.max(0, min - 10) : min;
      const hi = min === max ? max + 100 : max;
      return {
        generator: "integer",
        options: `${lo}..${hi}`,
        nullPercent,
        unique: allUnique && colName.toLowerCase().endsWith("_id"),
        primaryKey: false,
      };
    }
    const lo = min === max ? 0 : Math.floor(min);
    const hi = min === max ? Math.ceil(max * 2 || 100) : Math.ceil(max);
    return {
      generator: "decimal",
      options: `${lo}..${hi}, 2`,
      nullPercent,
      unique: false,
      primaryKey: false,
    };
  }

  // Strings
  if (nonNull.every((v) => typeof v === "string")) {
    const strs = nonNull as string[];
    if (strs.every((s) => UUID_RE.test(s))) {
      return { generator: "uuid", options: "", nullPercent, unique: isPk || allUnique, primaryKey: isPk };
    }
    if (strs.every((s) => ULID_RE.test(s))) {
      return { generator: "ulid", options: "", nullPercent, unique: isPk || allUnique, primaryKey: isPk };
    }
    if (strs.every((s) => EMAIL_RE.test(s))) {
      return { generator: "email", options: "", nullPercent, unique: allUnique, primaryKey: false };
    }
    if (strs.every((s) => IPV4_RE.test(s))) {
      return { generator: "ipv4", options: "", nullPercent, unique: false, primaryKey: false };
    }
    if (strs.every((s) => URL_RE.test(s))) {
      return { generator: "url", options: "", nullPercent, unique: false, primaryKey: false };
    }
    if (strs.every((s) => ISO_DATE_RE.test(s))) {
      const dateOnly = strs.every((s) => s.length === 10);
      return {
        generator: "datetime",
        options: dateOnly ? "2024-01-01..2026-12-31, date" : "2024-01-01..2026-12-31",
        nullPercent,
        unique: false,
        primaryKey: false,
      };
    }
    if (strs.every((s) => PHONE_RE.test(s)) && colName.toLowerCase().includes("phone")) {
      return { generator: "phone", options: "+1-###-###-####", nullPercent, unique: false, primaryKey: false };
    }

    // Low-cardinality enum detection when multiple sample rows share values
    const distinct = [...new Set(strs)];
    if (strs.length >= 3 && distinct.length <= Math.min(6, Math.ceil(strs.length / 2))) {
      const counts = new Map<string, number>();
      for (const s of strs) counts.set(s, (counts.get(s) ?? 0) + 1);
      const weighted = [...counts.entries()].map(([val, cnt]) => `${val}:${cnt}`).join(", ");
      return { generator: "weighted_enum", options: weighted, nullPercent, unique: false, primaryKey: false };
    }
  }

  const byName = inferGeneratorForColumn(colName, "", undefined, isPk);
  return {
    generator: byName.generator,
    options: byName.options || GENERATOR_MAP[byName.generator].defaultOptions,
    nullPercent,
    unique: isPk,
    primaryKey: isPk,
  };
}

function parseJsonSample(source: string): ImportSchemaOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON sample: ${err instanceof Error ? err.message : "parse error"}`,
    };
  }

  const rawTables: { name: string; rows: Record<string, unknown>[] }[] = [];

  if (Array.isArray(parsed)) {
    const objRows = parsed.filter(
      (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item),
    );
    if (objRows.length === 0) {
      return { ok: false, error: "JSON array must contain at least one object row." };
    }
    rawTables.push({ name: "records", rows: objRows });
  } else if (parsed && typeof parsed === "object") {
    const entries = Object.entries(parsed as Record<string, unknown>);
    const arrayEntries = entries.filter(
      ([, v]) =>
        Array.isArray(v) &&
        v.length > 0 &&
        v.every((item) => Boolean(item) && typeof item === "object" && !Array.isArray(item)),
    );

    if (arrayEntries.length > 0) {
      for (const [key, val] of arrayEntries) {
        rawTables.push({
          name: sanitizeIdentifier(key, "table"),
          rows: val as Record<string, unknown>[],
        });
      }
    } else {
      rawTables.push({ name: "records", rows: [parsed as Record<string, unknown>] });
    }
  } else {
    return { ok: false, error: "Provide a JSON object, an array of objects, or a map of table arrays." };
  }

  const tables: TableSpec[] = rawTables.map((rt, tIdx) => {
    const keyOrder: string[] = [];
    const seenKeys = new Set<string>();
    for (const row of rt.rows) {
      for (const key of Object.keys(row)) {
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          keyOrder.push(key);
        }
      }
    }

    const columns: ColumnSpec[] = keyOrder.map((key, cIdx) => {
      const colName = sanitizeIdentifier(key, `col_${cIdx + 1}`);
      const samples = rt.rows.map((r) => r[key]);
      const inferred = inferColumnFromJsonSamples(colName, samples);
      return {
        id: `imp_js_${tIdx}_${cIdx}`,
        name: colName,
        generator: inferred.generator,
        options: inferred.options,
        nullPercent: inferred.nullPercent,
        unique: inferred.unique,
        primaryKey: inferred.primaryKey,
      };
    });

    return {
      id: `imp_js_t_${tIdx}_${rt.name}`,
      name: rt.name,
      rowCount: Math.max(50, rt.rows.length),
      columns,
    };
  });

  linkImplicitForeignKeys(tables);
  return { ok: true, format: "json", tables, warnings: [] };
}

// ---------------------------------------------------------------------------
// Implicit *_id foreign key linking across imported tables
// ---------------------------------------------------------------------------

function singularize(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith("ies")) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith("ses") || lower.endsWith("xes") || lower.endsWith("ches")) return lower.slice(0, -2);
  if (lower.endsWith("s") && !lower.endsWith("ss")) return lower.slice(0, -1);
  return lower;
}

function linkImplicitForeignKeys(tables: TableSpec[]): void {
  const tableLookup = new Map<string, { table: TableSpec; pkCol: string }>();
  for (const table of tables) {
    const pkCol =
      table.columns.find((c) => c.primaryKey)?.name ??
      table.columns.find((c) => c.name.toLowerCase() === "id")?.name ??
      table.columns[0]?.name;
    if (!pkCol) continue;
    tableLookup.set(table.name.toLowerCase(), { table, pkCol });
    tableLookup.set(singularize(table.name), { table, pkCol });
  }

  for (let tIdx = 0; tIdx < tables.length; tIdx++) {
    const table = tables[tIdx];
    const updatedCols = table.columns.map((col): ColumnSpec => {
      if (col.generator === "foreign_key" || col.primaryKey) return col;
      const lower = col.name.toLowerCase();
      if (!lower.endsWith("_id") || lower === "id") return col;
      const prefix = lower.slice(0, -3);
      const match = tableLookup.get(prefix) ?? tableLookup.get(singularize(prefix));
      if (!match || match.table.name.toLowerCase() === table.name.toLowerCase()) return col;
      return {
        ...col,
        generator: "foreign_key",
        options: `${match.table.name}.${match.pkCol}`,
        fkDistribution: "uniform",
      };
    });
    tables[tIdx] = { ...table, columns: updatedCols };
  }
}

/** Main entry point: parses SQL DDL, Prisma models, or JSON sample into TableSpec[]. */
export function importSchemaFromSource(source: string, format: ImportFormat = "auto"): ImportSchemaOutcome {
  const trimmed = source.trim();
  if (!trimmed) {
    return { ok: false, error: "Paste SQL DDL, Prisma models, or a JSON sample to import." };
  }
  const resolvedFormat: DetectedImportFormat = format === "auto" ? detectImportFormat(trimmed) : format;
  if (resolvedFormat === "json") return parseJsonSample(trimmed);
  if (resolvedFormat === "prisma") return parsePrismaSchema(trimmed);
  return parseSqlDdl(trimmed);
}

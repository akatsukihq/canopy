/**
 * Multi-format schema parsers (SQL DDL, DBML, Prisma) that produce a canonical
 * SchemaGraph with auto-detection and structured parse warnings.
 *
 * Pure TypeScript — no React or DOM dependencies.
 */

import {
  makeRelationId,
  type Cardinality,
  type ColumnDef,
  type ColumnReference,
  type EnumDef,
  type IndexDef,
  type RelationDef,
  type SchemaFormat,
  type SchemaGraph,
  type TableDef,
} from "./schemaModel.ts";

export type ParseFormatOption = "auto" | SchemaFormat;

export interface ParseWarning {
  readonly line?: number;
  readonly message: string;
}

export interface ParseResult {
  readonly format: SchemaFormat;
  readonly graph: SchemaGraph;
  readonly warnings: readonly ParseWarning[];
}

type MutableColumn = {
  name: string;
  type: string;
  primaryKey: boolean;
  nullable: boolean;
  unique: boolean;
  defaultValue?: string;
  references?: ColumnReference;
  note?: string;
};

type MutableTable = {
  name: string;
  columns: MutableColumn[];
  indexes: IndexDef[];
  note?: string;
};

function stripIdentifierQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("`") && trimmed.endsWith("`")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizeTableIdentifier(raw: string): string {
  const trimmed = raw.trim();
  // Handle schema.table like public."users" or `mydb`.`orders`
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quote) {
      current += ch;
      if ((quote === "[" && ch === "]") || (quote !== "[" && ch === quote)) {
        quote = null;
      }
    } else if (ch === '"' || ch === "`" || ch === "[") {
      quote = ch;
      current += ch;
    } else if (ch === ".") {
      if (current.trim()) parts.push(stripIdentifierQuotes(current));
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(stripIdentifierQuotes(current));
  return parts[parts.length - 1] ?? stripIdentifierQuotes(trimmed);
}

/**
 * Strips SQL / C-style comments while preserving string literals and newlines
 * so line numbers remain accurate for diagnostics.
 */
function stripCommentsPreservingNewlines(source: string, allowHashComment = false): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    // Single-quoted string
    if (ch === "'") {
      out += ch;
      i++;
      while (i < source.length) {
        const c = source[i];
        out += c;
        if (c === "\\" && i + 1 < source.length) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        if (c === "'") {
          if (source[i + 1] === "'") {
            out += source[i + 1];
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Double-quoted or backtick identifier
    if (ch === '"' || ch === "`") {
      const q = ch;
      out += ch;
      i++;
      while (i < source.length) {
        const c = source[i];
        out += c;
        i++;
        if (c === q) break;
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }

    // Line comment -- or //
    if ((ch === "-" && next === "-") || (ch === "/" && next === "/")) {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }

    // Optional # line comment (MySQL)
    if (allowHashComment && ch === "#") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

/**
 * Splits a string on a delimiter at nesting depth 0 (outside parens, brackets, and quotes).
 */
function splitTopLevel(input: string, delimiter = ","): string[] {
  const parts: string[] = [];
  let current = "";
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let quote: string | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < input.length) {
        current += input[i + 1];
        i++;
        continue;
      }
      if (ch === quote) {
        if (quote === "'" && input[i + 1] === "'") {
          current += input[i + 1];
          i++;
          continue;
        }
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === "(") parenDepth++;
    else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === "{") braceDepth++;
    else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);

    if (ch === delimiter && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) parts.push(current);
  return parts;
}

function findMatchingDelimiter(source: string, openIndex: number, openChar: string, closeChar: string): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\" && i + 1 < source.length) {
        i++;
        continue;
      }
      if (ch === quote) {
        if (quote === "'" && source[i + 1] === "'") {
          i++;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Auto-detects whether schema source is SQL DDL, DBML, or Prisma.
 */
export function detectSchemaFormat(source: string): SchemaFormat {
  const cleaned = stripCommentsPreservingNewlines(source, false);

  const hasPrismaModel = /(?:^|\n)\s*model\s+[A-Za-z_]\w*\s*\{/.test(cleaned);
  const hasPrismaBlock = /(?:^|\n)\s*(?:datasource|generator)\s+[A-Za-z_]\w*\s*\{/.test(cleaned);
  if (hasPrismaModel || hasPrismaBlock) return "prisma";

  const hasDbmlTable = /(?:^|\n)\s*Table\s+[^\s{]+(?:\s+as\s+\w+)?\s*\{/i.test(cleaned);
  const hasDbmlRef = /(?:^|\n)\s*Ref(?:\s+\w+)?\s*[:{]/i.test(cleaned);
  const hasDbmlEnum = /(?:^|\n)\s*Enum\s+[^\s{]+\s*\{/i.test(cleaned);
  if (hasDbmlTable || hasDbmlRef || hasDbmlEnum) return "dbml";

  return "sql";
}

function finalizeRelations(tables: readonly MutableTable[], explicitRelations: readonly RelationDef[]): RelationDef[] {
  const tableByLower = new Map<string, MutableTable>();
  for (const t of tables) tableByLower.set(t.name.toLowerCase(), t);

  const seen = new Set<string>();
  const relations: RelationDef[] = [];

  const pushRel = (rel: RelationDef) => {
    const key = `${rel.fromTable.toLowerCase()}.${rel.fromColumn.toLowerCase()}->${rel.toTable.toLowerCase()}.${rel.toColumn.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    relations.push(rel);
  };

  for (const rel of explicitRelations) {
    const fromTable = tableByLower.get(rel.fromTable.toLowerCase());
    const toTable = tableByLower.get(rel.toTable.toLowerCase());
    const normFrom = fromTable?.name ?? rel.fromTable;
    const normTo = toTable?.name ?? rel.toTable;
    pushRel({
      ...rel,
      id: makeRelationId(normFrom, rel.fromColumn, normTo, rel.toColumn),
      fromTable: normFrom,
      toTable: normTo,
    });
  }

  for (const table of tables) {
    for (const col of table.columns) {
      if (!col.references) continue;
      const toTable = tableByLower.get(col.references.table.toLowerCase());
      const normTo = toTable?.name ?? col.references.table;
      const pkCount = table.columns.filter((c) => c.primaryKey).length;
      const isOneToOne = col.unique || (col.primaryKey && pkCount === 1);
      pushRel({
        id: makeRelationId(table.name, col.name, normTo, col.references.column),
        fromTable: table.name,
        fromColumn: col.name,
        toTable: normTo,
        toColumn: col.references.column,
        cardinality: isOneToOne ? "1:1" : "N:1",
      });
    }
  }

  return relations;
}

// ============================================================================
// SQL DDL Parser (PostgreSQL / MySQL / SQLite)
// ============================================================================

const SQL_CONSTRAINT_KEYWORDS = new Set([
  "PRIMARY",
  "NOT",
  "NULL",
  "UNIQUE",
  "DEFAULT",
  "REFERENCES",
  "CHECK",
  "CONSTRAINT",
  "AUTO_INCREMENT",
  "AUTOINCREMENT",
  "GENERATED",
  "COLLATE",
  "COMMENT",
  "ON",
  "AS",
]);

function extractDefaultExpr(rest: string): { value: string; remainder: string } {
  const trimmed = rest.trimStart();
  if (!trimmed) return { value: "", remainder: "" };

  let i = 0;
  let parenDepth = 0;
  let quote: string | null = null;

  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === "\\" && i + 1 < trimmed.length) {
        i += 2;
        continue;
      }
      if (ch === quote) {
        if (quote === "'" && trimmed[i + 1] === "'") {
          i += 2;
          continue;
        }
        quote = null;
      }
      i++;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      i++;
      continue;
    }
    if (ch === "(") {
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ")") {
      if (parenDepth === 0) break;
      parenDepth--;
      i++;
      continue;
    }

    if (parenDepth === 0 && /\s/.test(ch)) {
      // Peek at next word; if it is a column constraint keyword, stop here.
      const after = trimmed.slice(i).trimStart();
      const nextWordMatch = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(after);
      if (nextWordMatch && SQL_CONSTRAINT_KEYWORDS.has(nextWordMatch[1].toUpperCase())) {
        break;
      }
      // Also keep going for PostgreSQL `::type` casts or `CURRENT_TIMESTAMP`
      if (!after.startsWith("::") && !/^(?:TIME|ZONE|WITH|WITHOUT|PRECISION|VARYING)\b/i.test(after)) {
        // Stop after a single literal/call token if the following token starts something else
        if (i > 0 && !trimmed.slice(0, i).trim().endsWith("::")) {
          break;
        }
      }
    }
    i++;
  }

  return {
    value: trimmed.slice(0, i).trim(),
    remainder: trimmed.slice(i).trim(),
  };
}

function parseSqlColumnDef(clause: string): MutableColumn | null {
  const trimmed = clause.trim();
  if (!trimmed) return null;

  // Extract column name (quoted or unquoted)
  const nameMatch = /^("[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_$]*)\s+([\s\S]+)$/.exec(trimmed);
  if (!nameMatch) return null;

  const colName = stripIdentifierQuotes(nameMatch[1]);
  let rest = nameMatch[2].trim();

  // Extract data type up to the first constraint keyword at depth 0
  let typeEnd = 0;
  let parenDepth = 0;
  let i = 0;
  while (i < rest.length) {
    const ch = rest[i];
    if (ch === "(") {
      parenDepth++;
      i++;
      typeEnd = i;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      i++;
      typeEnd = i;
      continue;
    }
    if (parenDepth === 0 && /\s/.test(ch)) {
      const after = rest.slice(i).trimStart();
      const nextWord = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(after)?.[1]?.toUpperCase();
      if (nextWord && SQL_CONSTRAINT_KEYWORDS.has(nextWord)) {
        break;
      }
    }
    i++;
    typeEnd = i;
  }

  const rawType = rest.slice(0, typeEnd).trim().replace(/\s+/g, " ");
  rest = rest.slice(typeEnd).trim();

  let primaryKey = false;
  let nullable = true;
  let unique = false;
  let defaultValue: string | undefined;
  let references: ColumnReference | undefined;
  let note: string | undefined;

  // Parse inline constraints left-to-right
  let guard = 0;
  while (rest.length > 0 && guard++ < 40) {
    const pkMatch = /^(?:CONSTRAINT\s+(?:"[^"]+"|`[^`]+`|\w+)\s+)?PRIMARY\s+KEY(?:\s+AUTOINCREMENT)?\b/i.exec(rest);
    if (pkMatch) {
      primaryKey = true;
      nullable = false;
      rest = rest.slice(pkMatch[0].length).trim();
      continue;
    }

    const notNullMatch = /^NOT\s+NULL\b/i.exec(rest);
    if (notNullMatch) {
      nullable = false;
      rest = rest.slice(notNullMatch[0].length).trim();
      continue;
    }

    const nullMatch = /^NULL\b/i.exec(rest);
    if (nullMatch) {
      nullable = true;
      rest = rest.slice(nullMatch[0].length).trim();
      continue;
    }

    const uniqueMatch = /^(?:CONSTRAINT\s+(?:"[^"]+"|`[^`]+`|\w+)\s+)?UNIQUE(?:\s+KEY)?\b/i.exec(rest);
    if (uniqueMatch) {
      unique = true;
      rest = rest.slice(uniqueMatch[0].length).trim();
      continue;
    }

    const defaultMatch = /^DEFAULT\s+/i.exec(rest);
    if (defaultMatch) {
      const extracted = extractDefaultExpr(rest.slice(defaultMatch[0].length));
      if (extracted.value) defaultValue = extracted.value;
      rest = extracted.remainder;
      continue;
    }

    const refMatch =
      /^(?:CONSTRAINT\s+(?:"[^"]+"|`[^`]+`|\w+)\s+)?REFERENCES\s+((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][\w$.]*))(?:\s*\(\s*([^)]+)\s*\))?(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?(?:\s+ON\s+UPDATE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?/i.exec(
        rest,
      );
    if (refMatch) {
      const refTable = normalizeTableIdentifier(refMatch[1]);
      const refCol = refMatch[2] ? stripIdentifierQuotes(refMatch[2].split(",")[0]) : "id";
      references = {
        table: refTable,
        column: refCol,
        ...(refMatch[3] ? { onDelete: refMatch[3].toUpperCase().replace(/\s+/g, " ") } : {}),
        ...(refMatch[4] ? { onUpdate: refMatch[4].toUpperCase().replace(/\s+/g, " ") } : {}),
      };
      rest = rest.slice(refMatch[0].length).trim();
      continue;
    }

    const commentMatch = /^COMMENT\s+'((?:''|\\'|[^'])*)'/i.exec(rest);
    if (commentMatch) {
      note = commentMatch[1].replace(/''/g, "'").replace(/\\'/g, "'");
      rest = rest.slice(commentMatch[0].length).trim();
      continue;
    }

    // Skip CHECK (...), GENERATED ..., AUTO_INCREMENT, COLLATE ...
    const checkMatch = /^(?:CONSTRAINT\s+(?:"[^"]+"|`[^`]+`|\w+)\s+)?CHECK\s*\(/i.exec(rest);
    if (checkMatch) {
      const openIdx = checkMatch[0].lastIndexOf("(");
      const closeIdx = findMatchingDelimiter(rest, openIdx, "(", ")");
      rest = closeIdx >= 0 ? rest.slice(closeIdx + 1).trim() : "";
      continue;
    }

    const autoMatch = /^(?:AUTO_INCREMENT|AUTOINCREMENT|GENERATED\s+(?:ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY)\b/i.exec(
      rest,
    );
    if (autoMatch) {
      rest = rest.slice(autoMatch[0].length).trim();
      continue;
    }

    // Skip one unrecognized token so we never infinite-loop
    const nextToken = /^\S+/.exec(rest);
    if (!nextToken) break;
    rest = rest.slice(nextToken[0].length).trim();
  }

  return {
    name: colName,
    type: rawType || "text",
    primaryKey,
    nullable: primaryKey ? false : nullable,
    unique,
    ...(defaultValue !== undefined ? { defaultValue } : {}),
    ...(references ? { references } : {}),
    ...(note ? { note } : {}),
  };
}

export function parseSqlDdl(source: string): { graph: SchemaGraph; warnings: ParseWarning[] } {
  const warnings: ParseWarning[] = [];
  const cleaned = stripCommentsPreservingNewlines(source, true);
  const statements = splitTopLevel(cleaned, ";");

  const tables: MutableTable[] = [];
  const tableByLower = new Map<string, MutableTable>();
  const enums: EnumDef[] = [];
  const enumSeen = new Set<string>();

  for (const rawStmt of statements) {
    const stmt = rawStmt.trim();
    if (!stmt) continue;

    // 1. CREATE TYPE ... AS ENUM (...)
    const enumMatch =
      /^CREATE\s+TYPE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|`[^`]+`|[A-Za-z_][\w$.]*))\s+AS\s+ENUM\s*\(([\s\S]+)\)$/i.exec(
        stmt,
      );
    if (enumMatch) {
      const enumName = normalizeTableIdentifier(enumMatch[1]);
      if (!enumSeen.has(enumName.toLowerCase())) {
        enumSeen.add(enumName.toLowerCase());
        const values = splitTopLevel(enumMatch[2], ",")
          .map((v) => v.trim().replace(/^'|'$/g, "").replace(/''/g, "'"))
          .filter(Boolean);
        enums.push({ name: enumName, values });
      }
      continue;
    }

    // 2. CREATE TABLE ...
    const tableHeaderMatch =
      /^CREATE\s+(?:(?:TEMPORARY|TEMP|UNLOGGED|GLOBAL\s+TEMPORARY|LOCAL\s+TEMPORARY)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][\w$.]*))\s*\(/i.exec(
        stmt,
      );
    if (tableHeaderMatch) {
      const tableName = normalizeTableIdentifier(tableHeaderMatch[1]);
      const openParen = stmt.indexOf("(", tableHeaderMatch[0].length - 1);
      const closeParen = findMatchingDelimiter(stmt, openParen, "(", ")");
      if (closeParen < 0) {
        warnings.push({ message: `Table "${tableName}" has an unclosed "(" block.` });
        continue;
      }

      const body = stmt.slice(openParen + 1, closeParen);
      const items = splitTopLevel(body, ",");
      const table: MutableTable = { name: tableName, columns: [], indexes: [] };

      for (const rawItem of items) {
        const item = rawItem.trim();
        if (!item) continue;

        // Table-level PRIMARY KEY (...)
        const pkTableMatch = /^(?:CONSTRAINT\s+(?:"[^"]+"|`[^`]+`|\w+)\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(item);
        if (pkTableMatch) {
          const pkCols = splitTopLevel(pkTableMatch[1], ",").map((c) =>
            stripIdentifierQuotes(c.trim().split(/\s+/)[0]),
          );
          for (const pkColName of pkCols) {
            const col = table.columns.find((c) => c.name.toLowerCase() === pkColName.toLowerCase());
            if (col) {
              col.primaryKey = true;
              col.nullable = false;
            }
          }
          continue;
        }

        // Table-level FOREIGN KEY (...) REFERENCES ...
        const fkTableMatch =
          /^(?:CONSTRAINT\s+(?:"[^"]+"|`[^`]+`|\w+)\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][\w$.]*))(?:\s*\(([^)]+)\))?(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?(?:\s+ON\s+UPDATE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?/i.exec(
            item,
          );
        if (fkTableMatch) {
          const localCols = splitTopLevel(fkTableMatch[1], ",").map((c) => stripIdentifierQuotes(c));
          const targetTable = normalizeTableIdentifier(fkTableMatch[2]);
          const targetCols = fkTableMatch[3]
            ? splitTopLevel(fkTableMatch[3], ",").map((c) => stripIdentifierQuotes(c))
            : ["id"];
          localCols.forEach((localCol, idx) => {
            const col = table.columns.find((c) => c.name.toLowerCase() === localCol.toLowerCase());
            if (col) {
              col.references = {
                table: targetTable,
                column: targetCols[idx] ?? targetCols[0] ?? "id",
                ...(fkTableMatch[4] ? { onDelete: fkTableMatch[4].toUpperCase().replace(/\s+/g, " ") } : {}),
                ...(fkTableMatch[5] ? { onUpdate: fkTableMatch[5].toUpperCase().replace(/\s+/g, " ") } : {}),
              };
            }
          });
          continue;
        }

        // Table-level UNIQUE [KEY|INDEX] [name] (...)
        const uniqueTableMatch =
          /^(?:CONSTRAINT\s+(?:"[^"]+"|`[^`]+`|\w+)\s+)?UNIQUE(?:\s+(?:KEY|INDEX))?(?:\s+(?:"[^"]+"|`[^`]+`|\w+))?\s*\(([^)]+)\)/i.exec(
            item,
          );
        if (uniqueTableMatch) {
          const uCols = splitTopLevel(uniqueTableMatch[1], ",").map((c) =>
            stripIdentifierQuotes(c.trim().split(/\s+/)[0]),
          );
          if (uCols.length === 1) {
            const col = table.columns.find((c) => c.name.toLowerCase() === uCols[0].toLowerCase());
            if (col) col.unique = true;
          }
          table.indexes.push({
            name: `uq_${table.name}_${uCols.join("_")}`,
            columns: uCols,
            unique: true,
          });
          continue;
        }

        // MySQL inline KEY / INDEX idx_name (col1, col2)
        const mysqlKeyMatch =
          /^(?:FULLTEXT\s+|SPATIAL\s+)?(?:KEY|INDEX)\s+(?:(?:"[^"]+"|`[^`]+`|\w+)\s*)?\(([^)]+)\)/i.exec(item);
        if (mysqlKeyMatch) {
          const cols = splitTopLevel(mysqlKeyMatch[1], ",").map((c) =>
            stripIdentifierQuotes(
              c
                .trim()
                .replace(/\(\d+\)/g, "")
                .split(/\s+/)[0],
            ),
          );
          table.indexes.push({
            name: `idx_${table.name}_${cols.join("_")}`,
            columns: cols,
            unique: false,
          });
          continue;
        }

        // Skip table-level CHECK (...)
        if (/^(?:CONSTRAINT\s+(?:"[^"]+"|`[^`]+`|\w+)\s+)?CHECK\s*\(/i.test(item)) {
          continue;
        }

        const col = parseSqlColumnDef(item);
        if (col) {
          table.columns.push(col);
        } else {
          warnings.push({ message: `Skipped unrecognized clause in table "${tableName}": ${item.slice(0, 48)}` });
        }
      }

      const existing = tableByLower.get(tableName.toLowerCase());
      if (existing) {
        const idx = tables.indexOf(existing);
        if (idx >= 0) tables[idx] = table;
      } else {
        tables.push(table);
      }
      tableByLower.set(tableName.toLowerCase(), table);
      continue;
    }

    // 3. ALTER TABLE ... ADD [CONSTRAINT ...] FOREIGN KEY / PRIMARY KEY
    const alterFkMatch =
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][\w$.]*))\s+ADD\s+(?:CONSTRAINT\s+(?:"[^"]+"|`[^`]+`|\w+)\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][\w$.]*))(?:\s*\(([^)]+)\))?(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?/i.exec(
        stmt,
      );
    if (alterFkMatch) {
      const tableName = normalizeTableIdentifier(alterFkMatch[1]);
      const table = tableByLower.get(tableName.toLowerCase());
      if (table) {
        const localCols = splitTopLevel(alterFkMatch[2], ",").map((c) => stripIdentifierQuotes(c));
        const targetTable = normalizeTableIdentifier(alterFkMatch[3]);
        const targetCols = alterFkMatch[4]
          ? splitTopLevel(alterFkMatch[4], ",").map((c) => stripIdentifierQuotes(c))
          : ["id"];
        localCols.forEach((localCol, idx) => {
          const col = table.columns.find((c) => c.name.toLowerCase() === localCol.toLowerCase());
          if (col) {
            col.references = {
              table: targetTable,
              column: targetCols[idx] ?? targetCols[0] ?? "id",
              ...(alterFkMatch[5] ? { onDelete: alterFkMatch[5].toUpperCase().replace(/\s+/g, " ") } : {}),
            };
          }
        });
      }
      continue;
    }

    // 4. CREATE [UNIQUE] INDEX ... ON table (col1, col2)
    const indexMatch =
      /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|`[^`]+`|\w+))\s+ON\s+(?:ONLY\s+)?((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][\w$.]*))(?:\s+USING\s+\w+)?\s*\(([^)]+)\)/i.exec(
        stmt,
      );
    if (indexMatch) {
      const isUnique = Boolean(indexMatch[1]);
      const idxName = stripIdentifierQuotes(indexMatch[2]);
      const tableName = normalizeTableIdentifier(indexMatch[3]);
      const cols = splitTopLevel(indexMatch[4], ",").map((c) =>
        stripIdentifierQuotes(
          c
            .trim()
            .split(/\s+/)[0]
            .replace(/\(\d+\)/g, ""),
        ),
      );
      const table = tableByLower.get(tableName.toLowerCase());
      if (table) {
        table.indexes.push({ name: idxName, columns: cols, unique: isUnique });
        if (isUnique && cols.length === 1) {
          const col = table.columns.find((c) => c.name.toLowerCase() === cols[0].toLowerCase());
          if (col) col.unique = true;
        }
      }
      continue;
    }
  }

  const relations = finalizeRelations(tables, []);
  return {
    graph: { tables, relations, enums },
    warnings,
  };
}

// ============================================================================
// DBML Parser
// ============================================================================

function dbmlSymbolToCardinality(symbol: string): Cardinality {
  if (symbol === "-") return "1:1";
  if (symbol === "<") return "1:N";
  if (symbol === "<>") return "N:M";
  return "N:1"; // ">"
}

function parseDbmlRefExpr(
  expr: string,
  aliasMap: Map<string, string>,
): {
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  cardinality: Cardinality;
} | null {
  const m =
    /^((?:"[^"]+"|`[^`]+`|[\w.]+))\.((?:"[^"]+"|`[^`]+`|\w+))\s*(<>|>|<|-)\s*((?:"[^"]+"|`[^`]+`|[\w.]+))\.((?:"[^"]+"|`[^`]+`|\w+))$/.exec(
      expr.trim(),
    );
  if (!m) return null;
  const rawLeftTable = normalizeTableIdentifier(m[1]);
  const leftCol = stripIdentifierQuotes(m[2]);
  const symbol = m[3];
  const rawRightTable = normalizeTableIdentifier(m[4]);
  const rightCol = stripIdentifierQuotes(m[5]);

  const leftTable = aliasMap.get(rawLeftTable.toLowerCase()) ?? rawLeftTable;
  const rightTable = aliasMap.get(rawRightTable.toLowerCase()) ?? rawRightTable;

  // Normalize "<" (parent < child) so fromTable is the FK side when appropriate, while preserving exact cardinality
  if (symbol === "<") {
    return {
      fromTable: rightTable,
      fromColumn: rightCol,
      toTable: leftTable,
      toColumn: leftCol,
      cardinality: "1:N",
    };
  }

  return {
    fromTable: leftTable,
    fromColumn: leftCol,
    toTable: rightTable,
    toColumn: rightCol,
    cardinality: dbmlSymbolToCardinality(symbol),
  };
}

export function parseDbml(source: string): { graph: SchemaGraph; warnings: ParseWarning[] } {
  const warnings: ParseWarning[] = [];
  const cleaned = stripCommentsPreservingNewlines(source, false);

  const tables: MutableTable[] = [];
  const tableByLower = new Map<string, MutableTable>();
  const aliasMap = new Map<string, string>();
  const enums: EnumDef[] = [];
  const explicitRelations: RelationDef[] = [];
  const pendingRefLines: string[] = [];

  // 1. Parse Enum blocks
  const enumRegex = /\bEnum\s+((?:"[^"]+"|`[^`]+`|[\w.]+))\s*\{/gi;
  let match: RegExpExecArray | null;
  while ((match = enumRegex.exec(cleaned)) !== null) {
    const enumName = normalizeTableIdentifier(match[1]);
    const openIdx = cleaned.indexOf("{", match.index);
    const closeIdx = findMatchingDelimiter(cleaned, openIdx, "{", "}");
    if (closeIdx < 0) continue;
    const body = cleaned.slice(openIdx + 1, closeIdx);
    const values = body
      .split(/\r?\n/)
      .map((line) => line.replace(/\[[^\]]*\]/g, "").trim())
      .map((v) => stripIdentifierQuotes(v))
      .filter(Boolean);
    enums.push({ name: enumName, values });
    enumRegex.lastIndex = closeIdx + 1;
  }

  // 2. Parse Table blocks
  const tableRegex = /\bTable\s+((?:"[^"]+"|`[^`]+`|[\w.]+))(?:\s+as\s+(\w+))?(?:\s*\[[^\]]*\])?\s*\{/gi;
  while ((match = tableRegex.exec(cleaned)) !== null) {
    const tableName = normalizeTableIdentifier(match[1]);
    const alias = match[2];
    if (alias) aliasMap.set(alias.toLowerCase(), tableName);

    const openIdx = cleaned.indexOf("{", match.index);
    const closeIdx = findMatchingDelimiter(cleaned, openIdx, "{", "}");
    if (closeIdx < 0) {
      warnings.push({ message: `DBML Table "${tableName}" has an unclosed "{" block.` });
      continue;
    }

    const body = cleaned.slice(openIdx + 1, closeIdx);
    const table: MutableTable = { name: tableName, columns: [], indexes: [] };

    // Extract optional nested `indexes { ... }` block
    let colBody = body;
    const idxBlockMatch = /\bindexes\s*\{/i.exec(body);
    if (idxBlockMatch) {
      const idxOpen = body.indexOf("{", idxBlockMatch.index);
      const idxClose = findMatchingDelimiter(body, idxOpen, "{", "}");
      if (idxClose > idxOpen) {
        const idxContent = body.slice(idxOpen + 1, idxClose);
        for (const rawIdxLine of idxContent.split(/\r?\n/)) {
          const idxLine = rawIdxLine.trim();
          if (!idxLine) continue;
          const attrMatch = /\[([^\]]*)\]/.exec(idxLine);
          const attrs = attrMatch ? attrMatch[1] : "";
          const isUnique = /\bunique\b|\bpk\b/i.test(attrs);
          const nameAttr = /\bname\s*:\s*['"]([^'"]+)['"]/i.exec(attrs)?.[1];
          const expr = idxLine.replace(/\[[^\]]*\]/, "").trim();
          const cols = expr.startsWith("(")
            ? splitTopLevel(expr.replace(/^\(|\)$/g, ""), ",").map((c) => stripIdentifierQuotes(c))
            : [stripIdentifierQuotes(expr)];
          if (cols.length > 0 && cols[0]) {
            table.indexes.push({
              name: nameAttr ?? `idx_${tableName}_${cols.join("_")}`,
              columns: cols,
              unique: isUnique,
            });
          }
        }
        colBody = body.slice(0, idxBlockMatch.index) + body.slice(idxClose + 1);
      }
    }

    for (const rawLine of colBody.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;

      const noteLineMatch = /^Note\s*:\s*['"]([^'"]*)['"]/i.exec(line);
      if (noteLineMatch) {
        table.note = noteLineMatch[1];
        continue;
      }

      // Column line: name type [attr1, attr2, ...]
      const bracketStart = line.indexOf("[");
      const bracketEnd = bracketStart >= 0 ? findMatchingDelimiter(line, bracketStart, "[", "]") : -1;
      const head = (bracketStart >= 0 ? line.slice(0, bracketStart) : line).trim();
      const attrText = bracketStart >= 0 && bracketEnd > bracketStart ? line.slice(bracketStart + 1, bracketEnd) : "";

      const headMatch = /^("[^"]+"|`[^`]+`|[A-Za-z_][A-Za-z0-9_$]*)\s+([\s\S]+)$/.exec(head);
      if (!headMatch) continue;

      const colName = stripIdentifierQuotes(headMatch[1]);
      const colType = headMatch[2].trim();

      let primaryKey = false;
      let nullable = true;
      let unique = false;
      let defaultValue: string | undefined;
      let note: string | undefined;
      let references: ColumnReference | undefined;

      if (attrText) {
        for (const rawAttr of splitTopLevel(attrText, ",")) {
          const attr = rawAttr.trim();
          if (!attr) continue;
          const lower = attr.toLowerCase();
          if (lower === "pk" || lower === "primary key") {
            primaryKey = true;
            nullable = false;
          } else if (lower === "not null") {
            nullable = false;
          } else if (lower === "null") {
            nullable = true;
          } else if (lower === "unique") {
            unique = true;
          } else if (lower.startsWith("default:")) {
            defaultValue = attr.slice(attr.indexOf(":") + 1).trim();
          } else if (lower.startsWith("note:")) {
            note = stripIdentifierQuotes(attr.slice(attr.indexOf(":") + 1).trim());
          } else if (lower.startsWith("ref:")) {
            const refSpec = attr.slice(attr.indexOf(":") + 1).trim();
            const refM = /^(<>|>|<|-)\s*((?:"[^"]+"|`[^`]+`|[\w.]+))\.((?:"[^"]+"|`[^`]+`|\w+))$/.exec(refSpec);
            if (refM) {
              const sym = refM[1];
              const targetRaw = normalizeTableIdentifier(refM[2]);
              const targetCol = stripIdentifierQuotes(refM[3]);
              const card = dbmlSymbolToCardinality(sym);
              if (sym === "<") {
                pendingRefLines.push(`${targetRaw}.${targetCol} > ${tableName}.${colName}`);
              } else {
                references = { table: targetRaw, column: targetCol };
                explicitRelations.push({
                  id: makeRelationId(tableName, colName, targetRaw, targetCol),
                  fromTable: tableName,
                  fromColumn: colName,
                  toTable: targetRaw,
                  toColumn: targetCol,
                  cardinality: card,
                });
              }
            }
          }
        }
      }

      table.columns.push({
        name: colName,
        type: colType,
        primaryKey,
        nullable: primaryKey ? false : nullable,
        unique,
        ...(defaultValue !== undefined ? { defaultValue } : {}),
        ...(references ? { references } : {}),
        ...(note ? { note } : {}),
      });
    }

    tables.push(table);
    tableByLower.set(tableName.toLowerCase(), table);
    tableRegex.lastIndex = closeIdx + 1;
  }

  // Resolve aliases inside inline column references
  for (const t of tables) {
    for (const c of t.columns) {
      if (c.references) {
        const resolved = aliasMap.get(c.references.table.toLowerCase());
        if (resolved) {
          c.references = { ...c.references, table: resolved };
        }
      }
    }
  }

  // 3. Parse standalone Ref statements (`Ref: a.b > c.d` and `Ref name { a.b > c.d }`)
  const refLineRegex = /(?:^|\n)\s*Ref(?:\s+[A-Za-z_]\w*)?\s*:\s*([^\n\r]+)/gi;
  while ((match = refLineRegex.exec(cleaned)) !== null) {
    pendingRefLines.push(match[1].replace(/\[[^\]]*\]/g, "").trim());
  }

  const refBlockRegex = /(?:^|\n)\s*Ref(?:\s+[A-Za-z_]\w*)?\s*\{([\s\S]*?)\}/gi;
  while ((match = refBlockRegex.exec(cleaned)) !== null) {
    for (const line of match[1].split(/\r?\n/)) {
      const t = line.replace(/\[[^\]]*\]/g, "").trim();
      if (t) pendingRefLines.push(t);
    }
  }

  for (const refExpr of pendingRefLines) {
    const parsed = parseDbmlRefExpr(refExpr, aliasMap);
    if (!parsed) continue;
    const fromTable = tableByLower.get(parsed.fromTable.toLowerCase());
    if (fromTable) {
      const fromCol = fromTable.columns.find((c) => c.name.toLowerCase() === parsed.fromColumn.toLowerCase());
      if (fromCol && !fromCol.references) {
        fromCol.references = { table: parsed.toTable, column: parsed.toColumn };
      }
    }
    explicitRelations.push({
      id: makeRelationId(parsed.fromTable, parsed.fromColumn, parsed.toTable, parsed.toColumn),
      ...parsed,
    });
  }

  // Normalize aliases in explicitRelations
  const normalizedExplicit = explicitRelations.map((r) => {
    const fromT = aliasMap.get(r.fromTable.toLowerCase()) ?? r.fromTable;
    const toT = aliasMap.get(r.toTable.toLowerCase()) ?? r.toTable;
    return {
      ...r,
      id: makeRelationId(fromT, r.fromColumn, toT, r.toColumn),
      fromTable: fromT,
      toTable: toT,
    };
  });

  const relations = finalizeRelations(tables, normalizedExplicit);
  return {
    graph: { tables, relations, enums },
    warnings,
  };
}

// ============================================================================
// Prisma Schema Parser
// ============================================================================

const PRISMA_SCALAR_TYPE_MAP: Readonly<Record<string, string>> = {
  String: "varchar(255)",
  Int: "integer",
  BigInt: "bigint",
  Float: "double precision",
  Decimal: "numeric(12, 2)",
  Boolean: "boolean",
  DateTime: "timestamptz",
  Json: "jsonb",
  Bytes: "bytea",
};

export function parsePrisma(source: string): { graph: SchemaGraph; warnings: ParseWarning[] } {
  const warnings: ParseWarning[] = [];
  const cleaned = stripCommentsPreservingNewlines(source, false);

  const enums: EnumDef[] = [];
  const enumNames = new Set<string>();

  // 1. Parse enums
  const enumRegex = /(?:^|\n)\s*enum\s+([A-Za-z_]\w*)\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = enumRegex.exec(cleaned)) !== null) {
    const name = match[1];
    const openIdx = cleaned.indexOf("{", match.index);
    const closeIdx = findMatchingDelimiter(cleaned, openIdx, "{", "}");
    if (closeIdx < 0) continue;
    const values = cleaned
      .slice(openIdx + 1, closeIdx)
      .split(/\r?\n/)
      .map((l) => l.trim().split(/\s+/)[0])
      .filter((v) => v && !v.startsWith("@@"));
    enums.push({ name, values });
    enumNames.add(name);
    enumRegex.lastIndex = closeIdx + 1;
  }

  // First pass: discover all model names & @@map overrides
  type RawModel = { modelName: string; tableName: string; body: string };
  const rawModels: RawModel[] = [];
  const modelToTable = new Map<string, string>();
  const modelNames = new Set<string>();

  const modelRegex = /(?:^|\n)\s*model\s+([A-Za-z_]\w*)\s*\{/g;
  while ((match = modelRegex.exec(cleaned)) !== null) {
    const modelName = match[1];
    const openIdx = cleaned.indexOf("{", match.index);
    const closeIdx = findMatchingDelimiter(cleaned, openIdx, "{", "}");
    if (closeIdx < 0) {
      warnings.push({ message: `Prisma model "${modelName}" has an unclosed "{" block.` });
      continue;
    }
    const body = cleaned.slice(openIdx + 1, closeIdx);
    const mapMatch = /@@map\(\s*["']([^"']+)["']\s*\)/.exec(body);
    const tableName = mapMatch ? mapMatch[1] : modelName;
    rawModels.push({ modelName, tableName, body });
    modelNames.add(modelName);
    modelToTable.set(modelName, tableName);
    modelRegex.lastIndex = closeIdx + 1;
  }

  const tables: MutableTable[] = [];
  const explicitRelations: RelationDef[] = [];

  for (const rawModel of rawModels) {
    const table: MutableTable = { name: rawModel.tableName, columns: [], indexes: [] };
    const fieldToCol = new Map<string, string>();
    const pendingRelations: Array<{
      fields: string[];
      targetModel: string;
      references: string[];
      onDelete?: string;
    }> = [];
    const pendingModelAttrs: Array<{ kind: "id" | "unique" | "index"; fields: string[] }> = [];

    for (const rawLine of rawModel.body.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;

      // Model-level attributes
      if (line.startsWith("@@")) {
        const idMatch = /^@@id\(\s*\[([^\]]+)\]/.exec(line);
        if (idMatch) {
          pendingModelAttrs.push({ kind: "id", fields: idMatch[1].split(",").map((c) => c.trim()) });
          continue;
        }

        const uniqueMatch = /^@@unique\(\s*\[([^\]]+)\]/.exec(line);
        if (uniqueMatch) {
          pendingModelAttrs.push({ kind: "unique", fields: uniqueMatch[1].split(",").map((c) => c.trim()) });
          continue;
        }

        const indexMatch = /^@@index\(\s*\[([^\]]+)\]/.exec(line);
        if (indexMatch) {
          pendingModelAttrs.push({ kind: "index", fields: indexMatch[1].split(",").map((c) => c.trim()) });
          continue;
        }
        continue;
      }

      // Field line: fieldName Type[?|[]] @attr...
      const fieldMatch = /^([A-Za-z_]\w*)\s+([A-Za-z_]\w*)(\[\])?(\?)?(?:\s+([\s\S]+))?$/.exec(line);
      if (!fieldMatch) continue;

      const fieldName = fieldMatch[1];
      const baseType = fieldMatch[2];
      const isList = Boolean(fieldMatch[3]);
      const isOptional = Boolean(fieldMatch[4]);
      const attrs = fieldMatch[5] ?? "";

      // Relation field pointing to another Prisma model
      if (modelNames.has(baseType)) {
        const relMatch = /@relation\(([^)]+)\)/.exec(attrs);
        if (relMatch) {
          const args = relMatch[1];
          const fieldsMatch = /fields\s*:\s*\[([^\]]+)\]/.exec(args);
          const refsMatch = /references\s*:\s*\[([^\]]+)\]/.exec(args);
          const onDeleteMatch = /onDelete\s*:\s*(\w+)/.exec(args);
          if (fieldsMatch && refsMatch) {
            const rawOnDelete = onDeleteMatch?.[1];
            const normalizedOnDelete = rawOnDelete
              ? ({
                  cascade: "CASCADE",
                  setnull: "SET NULL",
                  setdefault: "SET DEFAULT",
                  restrict: "RESTRICT",
                  noaction: "NO ACTION",
                }[rawOnDelete.toLowerCase()] ?? rawOnDelete.toUpperCase())
              : undefined;
            pendingRelations.push({
              fields: fieldsMatch[1].split(",").map((s) => s.trim()),
              targetModel: baseType,
              references: refsMatch[1].split(",").map((s) => s.trim()),
              ...(normalizedOnDelete ? { onDelete: normalizedOnDelete } : {}),
            });
          }
        }
        // Virtual relation objects are not physical SQL columns
        continue;
      }

      const primaryKey = /@id\b/.test(attrs);
      const unique = /@unique\b/.test(attrs);
      const defaultMatch = /@default\(((?:[^()]|\([^()]*\))*)\)/.exec(attrs);
      let defaultValue = defaultMatch ? defaultMatch[1].trim() : undefined;

      // Normalize common Prisma defaults
      let sqlType = PRISMA_SCALAR_TYPE_MAP[baseType] ?? (enumNames.has(baseType) ? baseType : baseType.toLowerCase());
      if (defaultValue === "uuid()") {
        sqlType = "uuid";
        defaultValue = "gen_random_uuid()";
      } else if (defaultValue === "autoincrement()") {
        sqlType = baseType === "BigInt" ? "bigserial" : "serial";
        defaultValue = undefined;
      } else if (defaultValue === "now()") {
        defaultValue = "now()";
      } else if (defaultValue !== undefined) {
        const dqMatch = /^"((?:\\.|[^"\\])*)"$/.exec(defaultValue);
        if (dqMatch) {
          const unescaped = dqMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
          defaultValue = `'${unescaped.replace(/'/g, "''")}'`;
        }
      }

      // Honor @db.VarChar(N) / @db.Uuid / @db.Text hints
      const dbHintMatch = /@db\.([A-Za-z]+)(?:\(([^)]+)\))?/.exec(attrs);
      if (dbHintMatch) {
        const hintName = dbHintMatch[1].toLowerCase();
        const hintArgs = dbHintMatch[2];
        if (hintName === "uuid") sqlType = "uuid";
        else if (hintName === "text") sqlType = "text";
        else if (hintName === "varchar") sqlType = hintArgs ? `varchar(${hintArgs})` : "varchar(255)";
        else if (hintName === "jsonb") sqlType = "jsonb";
        else if (hintName === "timestamptz") sqlType = "timestamptz";
      }

      if (isList) sqlType = `${sqlType}[]`;

      const mapColMatch = /@map\(\s*["']([^"']+)["']\s*\)/.exec(attrs);
      const colName = mapColMatch ? mapColMatch[1] : fieldName;
      fieldToCol.set(fieldName, colName);

      table.columns.push({
        name: colName,
        type: sqlType,
        primaryKey,
        nullable: primaryKey ? false : isOptional,
        unique,
        ...(defaultValue !== undefined ? { defaultValue } : {}),
      });
    }

    // Apply model-level @@id / @@unique / @@index attributes using mapped column names
    for (const mAttr of pendingModelAttrs) {
      const mappedCols = mAttr.fields.map((f) => fieldToCol.get(f) ?? f);
      if (mAttr.kind === "id") {
        for (const cName of mappedCols) {
          const col = table.columns.find((c) => c.name === cName);
          if (col) {
            col.primaryKey = true;
            col.nullable = false;
          }
        }
      } else if (mAttr.kind === "unique") {
        table.indexes.push({
          name: `uq_${table.name}_${mappedCols.join("_")}`,
          columns: mappedCols,
          unique: true,
        });
      } else {
        table.indexes.push({
          name: `idx_${table.name}_${mappedCols.join("_")}`,
          columns: mappedCols,
          unique: false,
        });
      }
    }

    // Attach parsed @relation foreign keys onto scalar FK columns
    for (const rel of pendingRelations) {
      const targetTable = modelToTable.get(rel.targetModel) ?? rel.targetModel;
      rel.fields.forEach((fName, idx) => {
        const mappedField = fieldToCol.get(fName) ?? fName;
        const refCol = rel.references[idx] ?? rel.references[0] ?? "id";
        const col = table.columns.find((c) => c.name === mappedField);
        if (col) {
          col.references = {
            table: targetTable,
            column: refCol,
            ...(rel.onDelete ? { onDelete: rel.onDelete } : {}),
          };
          const pkCount = table.columns.filter((c) => c.primaryKey).length;
          const isOneToOne = col.unique || (col.primaryKey && pkCount === 1);
          explicitRelations.push({
            id: makeRelationId(table.name, col.name, targetTable, refCol),
            fromTable: table.name,
            fromColumn: col.name,
            toTable: targetTable,
            toColumn: refCol,
            cardinality: isOneToOne ? "1:1" : "N:1",
          });
        }
      });
    }

    tables.push(table);
  }

  // Align FK column types with referenced PK column types (e.g., Prisma String -> uuid when target is @default(uuid()))
  const tableMap = new Map<string, MutableTable>();
  for (const t of tables) tableMap.set(t.name.toLowerCase(), t);
  for (const t of tables) {
    for (const col of t.columns) {
      if (!col.references) continue;
      const targetTable = tableMap.get(col.references.table.toLowerCase());
      const targetCol = targetTable?.columns.find((c) => c.name.toLowerCase() === col.references!.column.toLowerCase());
      if (!targetCol) continue;
      if (targetCol.type === "uuid" && col.type === "varchar(255)") {
        col.type = "uuid";
      } else if (targetCol.type === "bigserial" && col.type === "integer") {
        col.type = "bigint";
      }
    }
  }

  const relations = finalizeRelations(tables, explicitRelations);
  return {
    graph: { tables, relations, enums },
    warnings,
  };
}

/**
 * Main parser entry point: auto-detects or uses explicit format and returns
 * `{ format, graph, warnings }`.
 */
export function parseSchema(source: string, format: ParseFormatOption = "auto"): ParseResult {
  const resolvedFormat: SchemaFormat = format === "auto" ? detectSchemaFormat(source) : format;
  if (!source.trim()) {
    return {
      format: resolvedFormat,
      graph: { tables: [], relations: [], enums: [] },
      warnings: [],
    };
  }

  if (resolvedFormat === "prisma") {
    const { graph, warnings } = parsePrisma(source);
    return { format: "prisma", graph, warnings };
  }
  if (resolvedFormat === "dbml") {
    const { graph, warnings } = parseDbml(source);
    return { format: "dbml", graph, warnings };
  }
  const { graph, warnings } = parseSqlDdl(source);
  return { format: "sql", graph, warnings };
}

/**
 * Core schema model, generator catalog, topological sorting, and validation helpers
 * for Mock Data Generator. Pure TypeScript module with no DOM or framework dependencies.
 */

export const MAX_ROW_COUNT = 100_000;
export const MIN_ROW_COUNT = 1;
export const MAX_NULL_PERCENT = 95;

export type GeneratorGroup =
  | "Identifiers"
  | "Person & Contact"
  | "Business & Location"
  | "Internet & Text"
  | "Numbers & Dates"
  | "Relational & Advanced";

export type GeneratorKind =
  | "uuid"
  | "ulid"
  | "auto_increment"
  | "full_name"
  | "first_name"
  | "last_name"
  | "email"
  | "username"
  | "phone"
  | "company"
  | "job_title"
  | "city"
  | "country"
  | "street_address"
  | "ipv4"
  | "url"
  | "slug"
  | "sentence"
  | "paragraph"
  | "integer"
  | "decimal"
  | "boolean"
  | "datetime"
  | "weighted_enum"
  | "regex"
  | "formula"
  | "foreign_key";

export type ColumnValueKind = "string" | "integer" | "decimal" | "boolean" | "datetime";

export type ForeignKeyDistribution = "uniform" | "zipf";

export interface GeneratorMeta {
  readonly id: GeneratorKind;
  readonly label: string;
  readonly group: GeneratorGroup;
  readonly valueKind: ColumnValueKind;
  readonly hasOptions: boolean;
  readonly defaultOptions: string;
  readonly optionsPlaceholder: string;
  readonly optionsHint: string;
}

export const GENERATOR_GROUPS: readonly GeneratorGroup[] = [
  "Identifiers",
  "Person & Contact",
  "Business & Location",
  "Internet & Text",
  "Numbers & Dates",
  "Relational & Advanced",
] as const;

export const GENERATOR_CATALOG: readonly GeneratorMeta[] = [
  {
    id: "uuid",
    label: "UUID (v4)",
    group: "Identifiers",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "RFC 4122 version 4 UUID.",
  },
  {
    id: "ulid",
    label: "ULID",
    group: "Identifiers",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "26-character sortable Crockford Base32 ULID.",
  },
  {
    id: "auto_increment",
    label: "Auto-Increment ID",
    group: "Identifiers",
    valueKind: "integer",
    hasOptions: true,
    defaultOptions: "1, 1",
    optionsPlaceholder: "start, step (e.g. 1, 1)",
    optionsHint: "Start value and optional step, e.g. 1000, 1.",
  },
  {
    id: "full_name",
    label: "Full Name",
    group: "Person & Contact",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "Realistic first and last name.",
  },
  {
    id: "first_name",
    label: "First Name",
    group: "Person & Contact",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "Realistic given name.",
  },
  {
    id: "last_name",
    label: "Last Name",
    group: "Person & Contact",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "Realistic family name.",
  },
  {
    id: "email",
    label: "Email",
    group: "Person & Contact",
    valueKind: "string",
    hasOptions: true,
    defaultOptions: "",
    optionsPlaceholder: "Optional domain (e.g. acme.io)",
    optionsHint: "Leave blank for realistic mixed domains or specify one domain.",
  },
  {
    id: "username",
    label: "Username",
    group: "Person & Contact",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "Lowercase alphanumeric handle.",
  },
  {
    id: "phone",
    label: "Phone",
    group: "Person & Contact",
    valueKind: "string",
    hasOptions: true,
    defaultOptions: "+1-###-###-####",
    optionsPlaceholder: "Pattern with # digits (e.g. +1-###-###-####)",
    optionsHint: "Use # placeholders for digits.",
  },
  {
    id: "company",
    label: "Company",
    group: "Business & Location",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "Realistic organization or company name.",
  },
  {
    id: "job_title",
    label: "Job Title",
    group: "Business & Location",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "Realistic role title across tech, ops, and finance.",
  },
  {
    id: "city",
    label: "City",
    group: "Business & Location",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "Major international city.",
  },
  {
    id: "country",
    label: "Country",
    group: "Business & Location",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "Country name.",
  },
  {
    id: "street_address",
    label: "Street Address",
    group: "Business & Location",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "Street number and street name.",
  },
  {
    id: "ipv4",
    label: "IPv4",
    group: "Internet & Text",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "Public or routable IPv4 address.",
  },
  {
    id: "url",
    label: "URL",
    group: "Internet & Text",
    valueKind: "string",
    hasOptions: true,
    defaultOptions: "",
    optionsPlaceholder: "Optional base host (e.g. https://app.example.com)",
    optionsHint: "Leave blank for varied HTTPS URLs or provide a base host.",
  },
  {
    id: "slug",
    label: "Slug",
    group: "Internet & Text",
    valueKind: "string",
    hasOptions: false,
    defaultOptions: "",
    optionsPlaceholder: "",
    optionsHint: "URL-safe kebab-case slug.",
  },
  {
    id: "sentence",
    label: "Sentence",
    group: "Internet & Text",
    valueKind: "string",
    hasOptions: true,
    defaultOptions: "8..14",
    optionsPlaceholder: "Word range (e.g. 8..14)",
    optionsHint: "Min..max words per sentence.",
  },
  {
    id: "paragraph",
    label: "Paragraph",
    group: "Internet & Text",
    valueKind: "string",
    hasOptions: true,
    defaultOptions: "2..4",
    optionsPlaceholder: "Sentence range (e.g. 2..4)",
    optionsHint: "Min..max sentences per paragraph.",
  },
  {
    id: "integer",
    label: "Integer Range",
    group: "Numbers & Dates",
    valueKind: "integer",
    hasOptions: true,
    defaultOptions: "1..1000",
    optionsPlaceholder: "min..max (e.g. 1..1000)",
    optionsHint: "Inclusive integer range using min..max.",
  },
  {
    id: "decimal",
    label: "Decimal / Price",
    group: "Numbers & Dates",
    valueKind: "decimal",
    hasOptions: true,
    defaultOptions: "9.99..499.99, 2",
    optionsPlaceholder: "min..max, decimals (e.g. 9.99..499.99, 2)",
    optionsHint: "Range and optional decimal places (default 2).",
  },
  {
    id: "boolean",
    label: "Boolean",
    group: "Numbers & Dates",
    valueKind: "boolean",
    hasOptions: true,
    defaultOptions: "50",
    optionsPlaceholder: "True % (0-100, e.g. 70)",
    optionsHint: "Percentage chance of returning true.",
  },
  {
    id: "datetime",
    label: "Date / ISO Timestamp",
    group: "Numbers & Dates",
    valueKind: "datetime",
    hasOptions: true,
    defaultOptions: "2024-01-01..2026-12-31",
    optionsPlaceholder: "start..end[, date] (e.g. 2024-01-01..2026-12-31)",
    optionsHint: "ISO date range; append ', date' for YYYY-MM-DD only.",
  },
  {
    id: "weighted_enum",
    label: "Weighted Enum",
    group: "Relational & Advanced",
    valueKind: "string",
    hasOptions: true,
    defaultOptions: "free:60, pro:30, enterprise:10",
    optionsPlaceholder: "value:weight, ... (e.g. free:60, pro:30, enterprise:10)",
    optionsHint: "Comma-separated values with optional :weight ratios.",
  },
  {
    id: "regex",
    label: "Regex Pattern",
    group: "Relational & Advanced",
    valueKind: "string",
    hasOptions: true,
    defaultOptions: "[A-Z]{3}-\\d{4}",
    optionsPlaceholder: "Pattern (e.g. [A-Z]{3}-\\d{4})",
    optionsHint: "Supports character classes, \\d \\w, quantifiers, groups, and | alternation.",
  },
  {
    id: "formula",
    label: "Formula / Template",
    group: "Relational & Advanced",
    valueKind: "string",
    hasOptions: true,
    defaultOptions: "{{first_name | lower}}.{{last_name | lower}}@example.com",
    optionsPlaceholder: "{{col}} template (filters: lower, upper, slug)",
    optionsHint: "Reference sibling columns with {{column_name}} and optional | lower, | upper, | slug.",
  },
  {
    id: "foreign_key",
    label: "Foreign Key",
    group: "Relational & Advanced",
    valueKind: "string",
    hasOptions: true,
    defaultOptions: "",
    optionsPlaceholder: "table.column (e.g. organizations.id)",
    optionsHint: "Picks valid values from another table's column with Uniform or Zipf weighting.",
  },
] as const;

export const GENERATOR_MAP: Readonly<Record<GeneratorKind, GeneratorMeta>> = Object.fromEntries(
  GENERATOR_CATALOG.map((meta) => [meta.id, meta]),
) as Record<GeneratorKind, GeneratorMeta>;

export function isGeneratorKind(value: unknown): value is GeneratorKind {
  return typeof value === "string" && Object.hasOwn(GENERATOR_MAP, value);
}

export interface ColumnSpec {
  readonly id: string;
  readonly name: string;
  readonly generator: GeneratorKind;
  readonly options: string;
  readonly nullPercent: number;
  readonly unique: boolean;
  readonly primaryKey?: boolean;
  readonly fkDistribution?: ForeignKeyDistribution;
}

export interface TableSpec {
  readonly id: string;
  readonly name: string;
  readonly rowCount: number;
  readonly columns: readonly ColumnSpec[];
}

export interface MockSchema {
  readonly seed: string;
  readonly tables: readonly TableSpec[];
}

export type CellValue = string | number | boolean | null;
export type GeneratedRow = Record<string, CellValue>;

export interface ColumnSummaryStat {
  readonly columnName: string;
  readonly totalCount: number;
  readonly nonNullCount: number;
  readonly nonNullPercent: number;
  readonly uniqueCount: number;
}

export interface GeneratedTable {
  readonly tableId: string;
  readonly tableName: string;
  readonly columns: readonly ColumnSpec[];
  readonly rows: readonly GeneratedRow[];
  readonly stats: readonly ColumnSummaryStat[];
}

export interface GeneratedDataset {
  readonly seed: string;
  readonly tables: readonly GeneratedTable[];
  readonly totalRows: number;
  readonly durationMs: number;
  readonly warnings: readonly string[];
}

export function clampRowCount(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(MIN_ROW_COUNT, Math.min(MAX_ROW_COUNT, Math.round(value)));
}

export function clampNullPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_NULL_PERCENT, Math.round(value)));
}

export function sanitizeIdentifier(raw: string, fallback = "item"): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
}

export function makeId(prefix: string, index: number): string {
  return `${prefix}_${index}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface ForeignKeyTarget {
  readonly table: string;
  readonly column: string;
  readonly distribution: ForeignKeyDistribution;
}

/**
 * Parses a foreign key options string like:
 *   "organizations.id"
 *   "organizations.id | zipf"
 *   "organizations.id (zipf)"
 */
export function parseFkTarget(options: string, explicitDistribution?: ForeignKeyDistribution): ForeignKeyTarget | null {
  const trimmed = options.trim();
  if (!trimmed) return null;

  let distribution: ForeignKeyDistribution = explicitDistribution ?? "uniform";
  let targetPart = trimmed;

  const pipeMatch = /^([^|]+)\|\s*(uniform|zipf)$/i.exec(trimmed);
  const parenMatch = /^([^(]+)\(\s*(uniform|zipf)\s*\)$/i.exec(trimmed);
  if (pipeMatch) {
    targetPart = pipeMatch[1].trim();
    distribution = explicitDistribution ?? (pipeMatch[2].toLowerCase() as ForeignKeyDistribution);
  } else if (parenMatch) {
    targetPart = parenMatch[1].trim();
    distribution = explicitDistribution ?? (parenMatch[2].toLowerCase() as ForeignKeyDistribution);
  }

  const dotIdx = targetPart.indexOf(".");
  if (dotIdx <= 0 || dotIdx === targetPart.length - 1) return null;
  const table = targetPart.slice(0, dotIdx).trim();
  const column = targetPart.slice(dotIdx + 1).trim();
  if (!table || !column) return null;

  return { table, column, distribution };
}

export function formatFkTarget(table: string, column: string): string {
  return `${table}.${column}`;
}

/**
 * Resolves the effective underlying value kind of a column, following foreign key
 * references so SQL/TypeScript exporters emit accurate types.
 */
export function resolveColumnValueKind(
  column: ColumnSpec,
  tables: readonly TableSpec[],
  visited = new Set<string>(),
): ColumnValueKind {
  if (column.generator !== "foreign_key") {
    if (column.generator === "weighted_enum") {
      // Check if all enum options are pure integers or decimals
      const entries = column.options
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const colonIdx = part.lastIndexOf(":");
          return colonIdx > 0 && /^\d+(\.\d+)?$/.test(part.slice(colonIdx + 1).trim())
            ? part.slice(0, colonIdx).trim()
            : part;
        });
      if (entries.length > 0 && entries.every((val) => /^-?\d+$/.test(val))) {
        return "integer";
      }
    }
    return GENERATOR_MAP[column.generator]?.valueKind ?? "string";
  }

  const target = parseFkTarget(column.options, column.fkDistribution);
  if (!target) return "string";
  const key = `${target.table}.${target.column}`;
  if (visited.has(key)) return "string";
  visited.add(key);

  const targetTable = tables.find((t) => t.name.toLowerCase() === target.table.toLowerCase());
  const targetCol = targetTable?.columns.find((c) => c.name.toLowerCase() === target.column.toLowerCase());
  if (!targetCol) return "string";
  return resolveColumnValueKind(targetCol, tables, visited);
}

/**
 * Topologically orders tables so every parent table referenced by a foreign_key
 * column is generated and created before its child tables. Cycles are broken
 * deterministically in original table order and reported as warnings.
 */
export function topologicalSortTables(tables: readonly TableSpec[]): {
  readonly ordered: readonly TableSpec[];
  readonly warnings: readonly string[];
} {
  const byName = new Map<string, TableSpec>();
  for (const table of tables) {
    byName.set(table.name.toLowerCase(), table);
  }

  const deps = new Map<string, Set<string>>();
  for (const table of tables) {
    const key = table.name.toLowerCase();
    const set = new Set<string>();
    for (const col of table.columns) {
      if (col.generator !== "foreign_key") continue;
      const target = parseFkTarget(col.options, col.fkDistribution);
      if (!target) continue;
      const targetKey = target.table.toLowerCase();
      if (targetKey !== key && byName.has(targetKey)) {
        set.add(targetKey);
      }
    }
    deps.set(key, set);
  }

  const ordered: TableSpec[] = [];
  const state = new Map<string, "visiting" | "visited">();
  const warnings: string[] = [];

  const visit = (table: TableSpec) => {
    const key = table.name.toLowerCase();
    const current = state.get(key);
    if (current === "visited") return;
    if (current === "visiting") {
      warnings.push(`Circular foreign key dependency involving table "${table.name}"; breaking cycle in schema order.`);
      return;
    }
    state.set(key, "visiting");
    const tableDeps = deps.get(key);
    if (tableDeps) {
      for (const depKey of tableDeps) {
        const depTable = byName.get(depKey);
        if (depTable) visit(depTable);
      }
    }
    state.set(key, "visited");
    ordered.push(table);
  };

  for (const table of tables) {
    visit(table);
  }

  return { ordered, warnings };
}

/** Computes non-null % and unique count stats for each column in a generated table. */
export function computeColumnStats(
  columns: readonly ColumnSpec[],
  rows: readonly GeneratedRow[],
): readonly ColumnSummaryStat[] {
  const totalCount = rows.length;
  return columns.map((col) => {
    let nonNullCount = 0;
    const seen = new Set<string>();
    for (let i = 0; i < totalCount; i++) {
      const value = rows[i][col.name];
      if (value !== null && value !== undefined) {
        nonNullCount++;
        seen.add(typeof value === "string" ? `s:${value}` : `p:${String(value)}`);
      }
    }
    const nonNullPercent = totalCount === 0 ? 100 : Math.round((nonNullCount / totalCount) * 1000) / 10;
    return {
      columnName: col.name,
      totalCount,
      nonNullCount,
      nonNullPercent,
      uniqueCount: seen.size,
    };
  });
}

/** Validates and normalizes untrusted JSON into a safe MockSchema. */
export function normalizeSchema(raw: unknown): MockSchema | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;
  if (!Array.isArray(candidate.tables) || candidate.tables.length === 0) return null;

  const seed = typeof candidate.seed === "string" && candidate.seed.trim() ? candidate.seed.trim() : "canopy-2026";
  const tables: TableSpec[] = [];

  for (let tIdx = 0; tIdx < candidate.tables.length; tIdx++) {
    const rawTable = candidate.tables[tIdx];
    if (!rawTable || typeof rawTable !== "object") continue;
    const tObj = rawTable as Record<string, unknown>;
    const name = sanitizeIdentifier(
      typeof tObj.name === "string" ? tObj.name : `table_${tIdx + 1}`,
      `table_${tIdx + 1}`,
    );
    const rowCount = clampRowCount(typeof tObj.rowCount === "number" ? tObj.rowCount : 50);
    const rawCols = Array.isArray(tObj.columns) ? tObj.columns : [];
    const columns: ColumnSpec[] = [];

    for (let cIdx = 0; cIdx < rawCols.length; cIdx++) {
      const rawCol = rawCols[cIdx];
      if (!rawCol || typeof rawCol !== "object") continue;
      const cObj = rawCol as Record<string, unknown>;
      const generator: GeneratorKind = isGeneratorKind(cObj.generator) ? cObj.generator : "full_name";
      const colName = sanitizeIdentifier(
        typeof cObj.name === "string" ? cObj.name : `col_${cIdx + 1}`,
        `col_${cIdx + 1}`,
      );
      const fkDist: ForeignKeyDistribution | undefined =
        cObj.fkDistribution === "zipf" || cObj.fkDistribution === "uniform" ? cObj.fkDistribution : undefined;
      columns.push({
        id: typeof cObj.id === "string" && cObj.id ? cObj.id : `col_${tIdx}_${cIdx}`,
        name: colName,
        generator,
        options: typeof cObj.options === "string" ? cObj.options : GENERATOR_MAP[generator].defaultOptions,
        nullPercent: clampNullPercent(typeof cObj.nullPercent === "number" ? cObj.nullPercent : 0),
        unique: Boolean(cObj.unique),
        primaryKey: Boolean(cObj.primaryKey),
        fkDistribution: fkDist,
      });
    }

    if (columns.length === 0) {
      columns.push({
        id: `col_${tIdx}_0`,
        name: "id",
        generator: "uuid",
        options: "",
        nullPercent: 0,
        unique: true,
        primaryKey: true,
      });
    }

    tables.push({
      id: typeof tObj.id === "string" && tObj.id ? tObj.id : `tbl_${tIdx}`,
      name,
      rowCount,
      columns,
    });
  }

  if (tables.length === 0) return null;
  return { seed, tables };
}

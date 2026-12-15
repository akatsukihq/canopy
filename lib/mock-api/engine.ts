/**
 * Pure domain logic for Canopy's Live Mock REST API (`/api/mock/[slug]/...`).
 * Zero Next.js or database dependencies so every rule is fast and unit-testable.
 */
import { generateDataset } from "@/tools/mock-data-generator/generator.ts";
import { importSchemaFromSource } from "@/tools/mock-data-generator/importSchema.ts";
import { cloneSchema, getPresetById } from "@/tools/mock-data-generator/presets.ts";
import {
  normalizeSchema,
  parseFkTarget,
  resolveColumnValueKind,
  type CellValue,
  type ColumnSpec,
  type GeneratedRow,
  type MockSchema,
  type TableSpec,
} from "@/tools/mock-data-generator/schema.ts";

export const MAX_API_TABLES = 20;
export const MAX_API_COLUMNS_PER_TABLE = 50;
export const MAX_API_ROWS_PER_TABLE = 1_000;
export const DEFAULT_API_LIMIT = 20;
export const MAX_API_LIMIT = 100;
export const MAX_API_DELAY_MS = 3_000;
export const MAX_API_BODY_BYTES = 64 * 1024;

export const ALLOWED_SIMULATED_STATUSES: ReadonlySet<number> = new Set([
  400, 401, 403, 404, 409, 422, 429, 500, 502, 503,
]);

const RESERVED_QUERY_PARAMS: ReadonlySet<string> = new Set([
  "page",
  "limit",
  "skip",
  "select",
  "q",
  "key",
  "value",
  "sort",
  "_sort",
  "sortby",
  "order",
  "_order",
  "delay",
  "_delay",
  "_status",
  "_envelope",
  "_format",
  "raw",
]);

const FORBIDDEN_OBJECT_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

export interface SavedMockPayloadLike {
  readonly input?: {
    readonly text?: string;
    readonly secondary?: string;
  };
  readonly settings?: Readonly<Record<string, unknown>>;
}

export interface ParsedSavedMockSchema {
  readonly schema: MockSchema;
  readonly cappedTables: readonly string[];
}

export interface ForeignKeyRelationMatch {
  readonly column: ColumnSpec;
  readonly refTable: string;
  readonly refColumn: string;
}

export type CollectionResponseFormat = "object" | "array" | "envelope";

export interface CollectionQueryResult {
  readonly items: readonly GeneratedRow[];
  readonly total: number;
  readonly skip: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
  readonly format: CollectionResponseFormat;
  readonly envelope: boolean;
  readonly selectedColumns: readonly string[] | null;
}

export interface SimulatedControlParams {
  readonly delayMs: number;
  readonly simulatedStatus: number | null;
}

export type SimulatedMutationResult =
  { readonly ok: true; readonly record: Record<string, unknown> } | { readonly ok: false; readonly error: string };

export type SimulatedDeleteResult = GeneratedRow & {
  readonly isDeleted: true;
  readonly deletedOn: string;
};

export interface ManifestTableColumn {
  readonly name: string;
  readonly generator: ColumnSpec["generator"];
  readonly primaryKey: boolean;
  readonly unique: boolean;
  readonly nullable: boolean;
}

export interface ManifestOutboundRelation {
  readonly column: string;
  readonly references: string;
}

export interface ManifestInboundRelation {
  readonly childTable: string;
  readonly foreignKey: string;
  readonly endpoint: string;
}

export interface ManifestTableEntry {
  readonly name: string;
  readonly rowCount: number;
  readonly primaryKey: string | null;
  readonly columns: readonly ManifestTableColumn[];
  readonly relations: {
    readonly references: readonly ManifestOutboundRelation[];
    readonly children: readonly ManifestInboundRelation[];
  };
  readonly endpoints: {
    readonly list: string;
    readonly item: string;
    readonly random: string;
    readonly search: string;
    readonly add: string;
    readonly nested: readonly string[];
  };
}

export interface MockApiManifest {
  readonly slug: string;
  readonly title: string;
  readonly visibility: "public" | "unlisted" | "private";
  readonly seed: string;
  readonly baseUrl: string;
  readonly openapiUrl: string;
  readonly simulatedWrites: true;
  readonly limits: {
    readonly maxTables: number;
    readonly maxColumnsPerTable: number;
    readonly maxRowsPerTable: number;
    readonly defaultLimit: number;
    readonly maxLimit: number;
    readonly maxDelayMs: number;
  };
  readonly queryParams: {
    readonly pagination: string;
    readonly projection: string;
    readonly search: string;
    readonly sorting: string;
    readonly filtering: string;
    readonly format: string;
    readonly simulation: string;
  };
  readonly cappedTables: readonly string[];
  readonly tables: readonly ManifestTableEntry[];
}

export interface OpenApiSpecDocument {
  readonly openapi: "3.0.3";
  readonly info: {
    readonly title: string;
    readonly version: string;
    readonly description: string;
  };
  readonly servers: readonly { readonly url: string; readonly description: string }[];
  readonly paths: Readonly<Record<string, Record<string, unknown>>>;
  readonly components: {
    readonly schemas: Readonly<Record<string, Record<string, unknown>>>;
    readonly parameters: Readonly<Record<string, Record<string, unknown>>>;
  };
}

function readTrimmedSeed(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sanitizeIncomingObject(body: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key) || value === undefined) continue;
    clean[key] = value;
  }
  return clean;
}

function enforceSchemaCaps(rawSchema: MockSchema): ParsedSavedMockSchema {
  const cappedTables: string[] = [];
  const limitedTables = rawSchema.tables.slice(0, MAX_API_TABLES).map((table): TableSpec => {
    const wasRowCapped = table.rowCount > MAX_API_ROWS_PER_TABLE;
    if (wasRowCapped) cappedTables.push(table.name);
    const rowCount = Math.max(1, Math.min(table.rowCount, MAX_API_ROWS_PER_TABLE));
    const columns = table.columns.slice(0, MAX_API_COLUMNS_PER_TABLE);
    if (!wasRowCapped && columns.length === table.columns.length && rowCount === table.rowCount) {
      return table;
    }
    return {
      ...table,
      rowCount,
      columns,
    };
  });

  return {
    schema: {
      seed: rawSchema.seed.trim() || "canopy-2026",
      tables: limitedTables,
    },
    cappedTables,
  };
}

/**
 * Resolves a saved Mock Data Generator payload into a capped, server-safe MockSchema.
 * When `payload.input.text` is canonical JSON MockSchema, `parsed.seed` takes precedence
 * over `payload.settings.seed` so the API matches the exact schema saved by the workspace.
 */
export function parseSavedMockSchema(payload: SavedMockPayloadLike | null | undefined): ParsedSavedMockSchema {
  const rawText = typeof payload?.input?.text === "string" ? payload.input.text.trim() : "";
  const settingsSeed = readTrimmedSeed(payload?.settings?.seed);
  const presetId = typeof payload?.settings?.preset === "string" ? payload.settings.preset : undefined;

  if (rawText) {
    if (rawText.startsWith("{")) {
      try {
        const parsed: unknown = JSON.parse(rawText);
        const normalized = normalizeSchema(parsed);
        if (normalized) {
          const jsonSeed = isPlainRecord(parsed) ? readTrimmedSeed(parsed.seed) : undefined;
          const seed = jsonSeed ?? settingsSeed ?? normalized.seed;
          return enforceSchemaCaps({ ...normalized, seed });
        }
      } catch {
        // Fall through to SQL/Prisma/JSON sample importer.
      }
    }

    const imported = importSchemaFromSource(rawText, "auto");
    if (imported.ok && imported.tables.length > 0) {
      return enforceSchemaCaps({
        seed: settingsSeed ?? "canopy-2026",
        tables: imported.tables,
      });
    }
  }

  const preset = cloneSchema(getPresetById(presetId).schema);
  return enforceSchemaCaps({
    ...preset,
    seed: settingsSeed ?? preset.seed,
  });
}

export function findTableInSchema(schema: MockSchema, tableName: string): TableSpec | undefined {
  const needle = tableName.trim().toLowerCase();
  if (!needle) return undefined;
  return schema.tables.find((table) => table.name.toLowerCase() === needle);
}

export function getPrimaryKeyColumn(table: TableSpec): ColumnSpec | undefined {
  return (
    table.columns.find((col) => col.primaryKey) ??
    table.columns.find((col) => col.name.toLowerCase() === "id") ??
    table.columns[0]
  );
}

export function findForeignKeyToParent(childTable: TableSpec, parentTableName: string): ForeignKeyRelationMatch | null {
  const needle = parentTableName.trim().toLowerCase();
  if (!needle) return null;
  for (const col of childTable.columns) {
    if (col.generator !== "foreign_key") continue;
    const target = parseFkTarget(col.options, col.fkDistribution);
    if (!target) continue;
    if (target.table.toLowerCase() === needle) {
      return {
        column: col,
        refTable: target.table,
        refColumn: target.column,
      };
    }
  }
  return null;
}

function parseNonNegativeInt(raw: string | null): number | null {
  if (raw === null || raw.trim() === "") return null;
  if (!/^\d+$/.test(raw.trim())) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parsePositiveInt(raw: string | null, fallback: number): number {
  const parsed = parseNonNegativeInt(raw);
  return parsed !== null && parsed >= 1 ? parsed : fallback;
}

function compareCellValues(a: CellValue | undefined, b: CellValue | undefined): number {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    return Number(a) - Number(b);
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/**
 * Parses DummyJSON-style `?select=id,name` or repeated `?select=id&select=name`
 * into an ordered, deduplicated list of valid column names on `table`.
 * Returns `null` when no valid columns were requested.
 */
export function parseSelectColumns(table: TableSpec, searchParams: URLSearchParams): readonly string[] | null {
  const rawValues = searchParams.getAll("select");
  if (rawValues.length === 0) return null;

  const columnMap = new Map<string, string>();
  for (const col of table.columns) {
    columnMap.set(col.name.toLowerCase(), col.name);
  }

  const selected: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawValues) {
    for (const token of raw.split(",")) {
      const actual = columnMap.get(token.trim().toLowerCase());
      if (actual && !seen.has(actual)) {
        seen.add(actual);
        selected.push(actual);
      }
    }
  }

  return selected.length > 0 ? selected : null;
}

export function projectRowFields(row: GeneratedRow, selectedColumns: readonly string[] | null): GeneratedRow {
  if (!selectedColumns) return row;
  const projected: GeneratedRow = {};
  for (const colName of selectedColumns) {
    projected[colName] = row[colName] ?? null;
  }
  return projected;
}

export function queryCollectionRows(
  rows: readonly GeneratedRow[],
  table: TableSpec,
  searchParams: URLSearchParams,
): CollectionQueryResult {
  const columnMap = new Map<string, string>();
  for (const col of table.columns) {
    columnMap.set(col.name.toLowerCase(), col.name);
  }

  // 1. Column filters: `?<col>=<val>` (comma-separated or repeated) + DummyJSON `?key=<col>&value=<val>`
  const filters = new Map<string, Set<string>>();
  const addFilterValues = (colName: string, rawValue: string) => {
    const allowed = filters.get(colName) ?? new Set<string>();
    for (const part of rawValue.split(",")) {
      const normalized = part.trim().toLowerCase();
      if (normalized.length > 0) allowed.add(normalized);
    }
    if (allowed.size > 0) {
      filters.set(colName, allowed);
    }
  };

  for (const [rawKey, rawValue] of searchParams.entries()) {
    const lowerKey = rawKey.trim().toLowerCase();
    if (!lowerKey || RESERVED_QUERY_PARAMS.has(lowerKey)) continue;
    const actualColName = columnMap.get(lowerKey);
    if (!actualColName) continue;
    addFilterValues(actualColName, rawValue);
  }

  const dummyKey = searchParams.get("key")?.trim().toLowerCase() ?? "";
  const dummyValue = searchParams.get("value");
  if (dummyKey && dummyValue !== null && dummyValue.trim() !== "") {
    const actualColName = columnMap.get(dummyKey);
    if (actualColName) {
      addFilterValues(actualColName, dummyValue);
    }
  }

  // 2. Full-text search (`?q=`)
  const searchQuery = searchParams.get("q")?.trim().toLowerCase() ?? "";

  let working: GeneratedRow[] = [];
  if (filters.size === 0 && !searchQuery) {
    working = rows.slice();
  } else {
    const colNames = table.columns.map((c) => c.name);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];

      let matched = true;
      for (const [colName, allowed] of filters) {
        const cell = row[colName];
        const cellText = cell === null || cell === undefined ? "null" : String(cell).toLowerCase();
        if (!allowed.has(cellText)) {
          matched = false;
          break;
        }
      }
      if (!matched) continue;

      if (searchQuery) {
        let hit = false;
        for (let c = 0; c < colNames.length; c++) {
          const cell = row[colNames[c]];
          if (cell !== null && cell !== undefined && String(cell).toLowerCase().includes(searchQuery)) {
            hit = true;
            break;
          }
        }
        if (!hit) continue;
      }

      working.push(row);
    }
  }

  // 3. Sorting (`?sortBy=`, `?_sort=`, `?sort=` + `?order=`, `?_order=`)
  const rawSort = (
    searchParams.get("sortBy") ??
    searchParams.get("sortby") ??
    searchParams.get("_sort") ??
    searchParams.get("sort") ??
    ""
  )
    .trim()
    .toLowerCase();
  const sortColName = rawSort ? columnMap.get(rawSort) : undefined;
  if (sortColName) {
    const rawOrder = (searchParams.get("_order") ?? searchParams.get("order") ?? "asc").trim().toLowerCase();
    const isDesc = rawOrder === "desc";
    working.sort((left, right) => {
      const cmp = compareCellValues(left[sortColName], right[sortColName]);
      return isDesc ? -cmp : cmp;
    });
  }

  // 4. Pagination: supports DummyJSON `limit` + `skip` (including `limit=0` for all rows) AND `page` + `limit`
  const total = working.length;
  const parsedLimit = parseNonNegativeInt(searchParams.get("limit"));
  const parsedSkip = parseNonNegativeInt(searchParams.get("skip"));
  const hasExplicitSkip = parsedSkip !== null;

  let skip: number;
  let limit: number;
  let page: number;
  let totalPages: number;
  let sliced: GeneratedRow[];

  if (parsedLimit === 0) {
    // DummyJSON convention: limit=0 returns all matching rows (capped by MAX_API_ROWS_PER_TABLE)
    skip = parsedSkip ?? 0;
    sliced = working.slice(skip, skip + MAX_API_ROWS_PER_TABLE);
    limit = sliced.length;
    page = 1;
    totalPages = total === 0 ? 0 : 1;
  } else {
    limit = parsedLimit === null ? DEFAULT_API_LIMIT : Math.max(1, Math.min(MAX_API_LIMIT, parsedLimit));
    if (hasExplicitSkip) {
      skip = parsedSkip;
      page = Math.floor(skip / limit) + 1;
    } else {
      page = parsePositiveInt(searchParams.get("page"), 1);
      skip = (page - 1) * limit;
    }
    totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    sliced = working.slice(skip, skip + limit);
  }

  // 5. Field projection (`?select=col1,col2` or repeated `?select=col1&select=col2`)
  const selectedColumns = parseSelectColumns(table, searchParams);
  const items = selectedColumns ? sliced.map((row) => projectRowFields(row, selectedColumns)) : sliced;

  // 6. Response format selection: DummyJSON object by default, bare array via `?_format=array`/`?raw=1`, or `?_envelope=1`
  const formatParam = searchParams.get("_format")?.trim().toLowerCase();
  const rawParam = searchParams.get("raw")?.trim().toLowerCase();
  const envelopeParam = searchParams.get("_envelope")?.trim().toLowerCase();
  const envelope = envelopeParam === "1" || envelopeParam === "true";

  let format: CollectionResponseFormat = "object";
  if (formatParam === "array" || rawParam === "1" || rawParam === "true") {
    format = "array";
  } else if (envelope) {
    format = "envelope";
  }

  return {
    items,
    total,
    skip,
    page,
    limit,
    totalPages,
    format,
    envelope,
    selectedColumns,
  };
}

export function formatCollectionPayload(
  tableName: string,
  queried: CollectionQueryResult,
  metaExtras?: Readonly<Record<string, unknown>>,
): unknown {
  if (queried.format === "array") {
    return queried.items;
  }
  if (queried.format === "envelope") {
    return {
      data: queried.items,
      meta: {
        table: tableName,
        total: queried.total,
        skip: queried.skip,
        page: queried.page,
        limit: queried.limit,
        totalPages: queried.totalPages,
        ...(metaExtras ?? {}),
      },
    };
  }
  return {
    [tableName]: queried.items,
    total: queried.total,
    skip: queried.skip,
    limit: queried.limit,
  };
}

export function parseControlParams(searchParams: URLSearchParams): SimulatedControlParams {
  const rawDelay = searchParams.get("_delay") ?? searchParams.get("delay");
  let delayMs = 0;
  if (rawDelay !== null && rawDelay.trim() !== "") {
    const parsedDelay = Number.parseInt(rawDelay.trim(), 10);
    if (Number.isFinite(parsedDelay) && parsedDelay > 0) {
      delayMs = Math.min(MAX_API_DELAY_MS, parsedDelay);
    }
  }

  const rawStatus = searchParams.get("_status");
  let simulatedStatus: number | null = null;
  if (rawStatus !== null && rawStatus.trim() !== "") {
    const parsedStatus = Number.parseInt(rawStatus.trim(), 10);
    if (Number.isFinite(parsedStatus) && ALLOWED_SIMULATED_STATUSES.has(parsedStatus)) {
      simulatedStatus = parsedStatus;
    }
  }

  return { delayMs, simulatedStatus };
}

export function findRecordById(
  rows: readonly GeneratedRow[],
  pkColName: string,
  idParam: string,
): GeneratedRow | undefined {
  for (let i = 0; i < rows.length; i++) {
    const val = rows[i][pkColName];
    if (val !== null && val !== undefined && String(val) === idParam) {
      return rows[i];
    }
  }
  return undefined;
}

export function pickRandomRecord(rows: readonly GeneratedRow[], random = Math.random): GeneratedRow | undefined {
  if (rows.length === 0) return undefined;
  const idx = Math.max(0, Math.min(rows.length - 1, Math.floor(random() * rows.length)));
  return rows[idx];
}

function nextAutoIncrementId(col: ColumnSpec, rowCount: number, existingRows?: readonly GeneratedRow[]): number {
  const parts = col.options
    .split(",")
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n));
  const start = parts[0] ?? 1;
  const step = parts[1] && parts[1] !== 0 ? parts[1] : 1;

  if (existingRows && existingRows.length > 0) {
    let maxVal = Number.NEGATIVE_INFINITY;
    for (const row of existingRows) {
      const cell = row[col.name];
      if (typeof cell === "number" && Number.isFinite(cell) && cell > maxVal) {
        maxVal = cell;
      }
    }
    if (Number.isFinite(maxVal)) {
      return maxVal + step;
    }
  }

  return start + Math.max(0, rowCount) * step;
}

export function simulateCreateRecord(
  table: TableSpec,
  body: unknown,
  seed: string,
  existingRows?: readonly GeneratedRow[],
): SimulatedMutationResult {
  if (!isPlainRecord(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const incoming = sanitizeIncomingObject(body);
  const pkCol = getPrimaryKeyColumn(table);

  // Generate a single deterministic template row for missing columns
  const templateDataset = generateDataset(
    {
      seed: `${seed}::create::${table.name}`,
      tables: [{ ...table, rowCount: 1 }],
    },
    { skipStats: true, maxRowsPerTable: 1 },
  );
  const templateRow = templateDataset.tables[0]?.rows[0] ?? {};

  const record: Record<string, unknown> = {};
  for (const col of table.columns) {
    if (Object.hasOwn(incoming, col.name)) {
      record[col.name] = incoming[col.name];
    } else if (
      pkCol &&
      col.name === pkCol.name &&
      (col.generator === "auto_increment" || col.generator === "integer")
    ) {
      record[col.name] = nextAutoIncrementId(col, table.rowCount, existingRows);
    } else {
      record[col.name] = templateRow[col.name] ?? null;
    }
  }

  // Preserve any extra user-supplied fields from the POST payload
  for (const [key, value] of Object.entries(incoming)) {
    if (!Object.hasOwn(record, key)) {
      record[key] = value;
    }
  }

  return { ok: true, record };
}

export function simulateUpdateRecord(
  table: TableSpec,
  existing: GeneratedRow,
  body: unknown,
  replace: boolean,
): SimulatedMutationResult {
  if (!isPlainRecord(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const incoming = sanitizeIncomingObject(body);
  const pkCol = getPrimaryKeyColumn(table);

  if (!replace) {
    const merged: Record<string, unknown> = { ...existing, ...incoming };
    if (pkCol) {
      merged[pkCol.name] = existing[pkCol.name];
    }
    return { ok: true, record: merged };
  }

  // Full replacement (PUT): reset omitted schema columns to null while preserving PK
  const replaced: Record<string, unknown> = {};
  for (const col of table.columns) {
    if (pkCol && col.name === pkCol.name) {
      replaced[col.name] = existing[pkCol.name];
    } else if (Object.hasOwn(incoming, col.name)) {
      replaced[col.name] = incoming[col.name];
    } else {
      replaced[col.name] = null;
    }
  }
  for (const [key, value] of Object.entries(incoming)) {
    if (!Object.hasOwn(replaced, key)) {
      replaced[key] = value;
    }
  }

  return { ok: true, record: replaced };
}

/**
 * Returns DummyJSON-style soft-delete response containing the deleted record
 * plus `isDeleted: true` and `deletedOn` ISO timestamp.
 */
export function simulateDeleteRecord(
  _table: TableSpec,
  existing: GeneratedRow,
  now: Date = new Date(),
): SimulatedDeleteResult {
  return {
    ...existing,
    isDeleted: true,
    deletedOn: now.toISOString(),
  };
}

export function buildApiManifest(params: {
  readonly slug: string;
  readonly title: string;
  readonly visibility: "public" | "unlisted" | "private";
  readonly seed: string;
  readonly baseUrl: string;
  readonly schema: MockSchema;
  readonly cappedTables: readonly string[];
}): MockApiManifest {
  const normalizedBase = params.baseUrl.replace(/\/+$/, "");
  const apiRoot = `${normalizedBase}/api/mock/${encodeURIComponent(params.slug)}`;

  const tables: ManifestTableEntry[] = params.schema.tables.map((table) => {
    const pkCol = getPrimaryKeyColumn(table);
    const references: ManifestOutboundRelation[] = [];
    for (const col of table.columns) {
      if (col.generator !== "foreign_key") continue;
      const target = parseFkTarget(col.options, col.fkDistribution);
      if (!target) continue;
      references.push({
        column: col.name,
        references: `${target.table}.${target.column}`,
      });
    }

    const children: ManifestInboundRelation[] = [];
    for (const candidate of params.schema.tables) {
      if (candidate.name.toLowerCase() === table.name.toLowerCase()) continue;
      const fk = findForeignKeyToParent(candidate, table.name);
      if (fk) {
        children.push({
          childTable: candidate.name,
          foreignKey: fk.column.name,
          endpoint: `${apiRoot}/${encodeURIComponent(table.name)}/:id/${encodeURIComponent(candidate.name)}`,
        });
      }
    }

    const tablePath = `${apiRoot}/${encodeURIComponent(table.name)}`;
    return {
      name: table.name,
      rowCount: table.rowCount,
      primaryKey: pkCol?.name ?? null,
      columns: table.columns.map((col) => ({
        name: col.name,
        generator: col.generator,
        primaryKey: Boolean(col.primaryKey),
        unique: Boolean(col.unique),
        nullable: col.nullPercent > 0,
      })),
      relations: {
        references,
        children,
      },
      endpoints: {
        list: tablePath,
        item: `${tablePath}/:id`,
        random: `${tablePath}/random`,
        search: `${tablePath}/search?q=...`,
        add: `${tablePath}/add`,
        nested: children.map((child) => child.endpoint),
      },
    };
  });

  return {
    slug: params.slug,
    title: params.title,
    visibility: params.visibility,
    seed: params.seed,
    baseUrl: apiRoot,
    openapiUrl: `${apiRoot}/openapi.json`,
    simulatedWrites: true,
    limits: {
      maxTables: MAX_API_TABLES,
      maxColumnsPerTable: MAX_API_COLUMNS_PER_TABLE,
      maxRowsPerTable: MAX_API_ROWS_PER_TABLE,
      defaultLimit: DEFAULT_API_LIMIT,
      maxLimit: MAX_API_LIMIT,
      maxDelayMs: MAX_API_DELAY_MS,
    },
    queryParams: {
      pagination: "limit (0 = all), skip, or page + limit",
      projection: "select=col1,col2 (or repeated select params)",
      search: "q",
      sorting: "sortBy / sort / _sort, order / _order (asc | desc)",
      filtering: "<column>=<value> (comma-separated) or key=<column>&value=<value>",
      format: "default paginated object; _format=array or raw=1 for bare JSON array",
      simulation: "delay / _delay=<ms> (0..3000), _status=<httpCode>",
    },
    cappedTables: params.cappedTables,
    tables,
  };
}

function toPascalSchemaName(raw: string): string {
  const parts = raw
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "Record";
  const joined = parts.map((p) => p[0]!.toUpperCase() + p.slice(1)).join("");
  return /^[0-9]/.test(joined) ? `T${joined}` : joined;
}

function columnToOpenApiProperty(col: ColumnSpec, tables: readonly TableSpec[]): Record<string, unknown> {
  const valueKind = resolveColumnValueKind(col, tables);
  const prop: Record<string, unknown> = {};

  switch (valueKind) {
    case "integer":
      prop.type = "integer";
      break;
    case "decimal":
      prop.type = "number";
      break;
    case "boolean":
      prop.type = "boolean";
      break;
    case "datetime": {
      prop.type = "string";
      const isDateOnly = /\b(date|yyyy-mm-dd)\b/i.test(col.options);
      prop.format = isDateOnly ? "date" : "date-time";
      break;
    }
    default: {
      prop.type = "string";
      if (col.generator === "uuid") prop.format = "uuid";
      else if (col.generator === "email") prop.format = "email";
      else if (col.generator === "url") prop.format = "uri";
      else if (col.generator === "ipv4") prop.format = "ipv4";
      break;
    }
  }

  if (col.nullPercent > 0 && !col.primaryKey) {
    prop.nullable = true;
  }

  return prop;
}

/**
 * Generates an OpenAPI 3.0.3 JSON specification from a saved MockSchema so
 * developers can import their live mock API into Postman, Insomnia, Swagger, or SDK generators.
 */
export function buildOpenApiSpec(params: {
  readonly slug: string;
  readonly title: string;
  readonly seed: string;
  readonly baseUrl: string;
  readonly schema: MockSchema;
}): OpenApiSpecDocument {
  const normalizedBase = params.baseUrl.replace(/\/+$/, "");
  const apiRoot = `${normalizedBase}/api/mock/${encodeURIComponent(params.slug)}`;

  const schemas: Record<string, Record<string, unknown>> = {
    ErrorResponse: {
      type: "object",
      required: ["error"],
      properties: {
        error: {
          type: "object",
          required: ["code", "message"],
          properties: {
            code: { type: "string" },
            message: { type: "string" },
          },
        },
      },
    },
  };

  const parameters: Record<string, Record<string, unknown>> = {
    LimitParam: {
      name: "limit",
      in: "query",
      description: `Rows per page (1..${MAX_API_LIMIT}, or 0 to return all rows up to ${MAX_API_ROWS_PER_TABLE}).`,
      schema: { type: "integer", minimum: 0, maximum: MAX_API_LIMIT, default: DEFAULT_API_LIMIT },
    },
    SkipParam: {
      name: "skip",
      in: "query",
      description: "Number of rows to skip (DummyJSON-style offset pagination).",
      schema: { type: "integer", minimum: 0, default: 0 },
    },
    PageParam: {
      name: "page",
      in: "query",
      description: "1-based page number (used when skip is not provided).",
      schema: { type: "integer", minimum: 1, default: 1 },
    },
    SelectParam: {
      name: "select",
      in: "query",
      description: "Comma-separated or repeated column names to include in each returned object.",
      schema: { type: "string" },
    },
    SortByParam: {
      name: "sortBy",
      in: "query",
      description: "Column name to sort results by (also accepts sort or _sort).",
      schema: { type: "string" },
    },
    OrderParam: {
      name: "order",
      in: "query",
      description: "Sort direction (asc or desc).",
      schema: { type: "string", enum: ["asc", "desc"], default: "asc" },
    },
    SearchParam: {
      name: "q",
      in: "query",
      description: "Case-insensitive full-text substring search across all columns.",
      schema: { type: "string" },
    },
    FilterKeyParam: {
      name: "key",
      in: "query",
      description: "Column name to filter by (paired with value).",
      schema: { type: "string" },
    },
    FilterValueParam: {
      name: "value",
      in: "query",
      description: "Filter value(s) matched against the column specified in key.",
      schema: { type: "string" },
    },
    DelayParam: {
      name: "delay",
      in: "query",
      description: `Simulated response latency in milliseconds (0..${MAX_API_DELAY_MS}).`,
      schema: { type: "integer", minimum: 0, maximum: MAX_API_DELAY_MS },
    },
    FormatParam: {
      name: "_format",
      in: "query",
      description: "Set to 'array' to receive a bare JSON array instead of the paginated object.",
      schema: { type: "string", enum: ["object", "array"] },
    },
    StatusParam: {
      name: "_status",
      in: "query",
      description: "Force a simulated HTTP error status code for resilience testing.",
      schema: { type: "integer", enum: [...ALLOWED_SIMULATED_STATUSES] },
    },
  };

  const collectionQueryParamRefs = [
    { $ref: "#/components/parameters/LimitParam" },
    { $ref: "#/components/parameters/SkipParam" },
    { $ref: "#/components/parameters/PageParam" },
    { $ref: "#/components/parameters/SelectParam" },
    { $ref: "#/components/parameters/SortByParam" },
    { $ref: "#/components/parameters/OrderParam" },
    { $ref: "#/components/parameters/SearchParam" },
    { $ref: "#/components/parameters/FilterKeyParam" },
    { $ref: "#/components/parameters/FilterValueParam" },
    { $ref: "#/components/parameters/DelayParam" },
    { $ref: "#/components/parameters/FormatParam" },
    { $ref: "#/components/parameters/StatusParam" },
  ];

  const singleItemQueryParamRefs = [
    { $ref: "#/components/parameters/SelectParam" },
    { $ref: "#/components/parameters/DelayParam" },
    { $ref: "#/components/parameters/StatusParam" },
  ];

  const paths: Record<string, Record<string, unknown>> = {};
  const usedSchemaNames = new Set<string>(["ErrorResponse"]);

  const schemaNameByTable = new Map<string, string>();
  for (const table of params.schema.tables) {
    let baseName = toPascalSchemaName(table.name);
    let uniqueName = baseName;
    let suffix = 2;
    while (usedSchemaNames.has(uniqueName)) {
      uniqueName = `${baseName}${suffix++}`;
    }
    usedSchemaNames.add(uniqueName);
    schemaNameByTable.set(table.name.toLowerCase(), uniqueName);

    const properties: Record<string, Record<string, unknown>> = {};
    const required: string[] = [];
    for (const col of table.columns) {
      properties[col.name] = columnToOpenApiProperty(col, params.schema.tables);
      if (col.primaryKey || col.nullPercent === 0) {
        required.push(col.name);
      }
    }

    schemas[uniqueName] = {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
    };

    schemas[`${uniqueName}Input`] = {
      type: "object",
      properties,
      additionalProperties: true,
    };

    schemas[`${uniqueName}ListResponse`] = {
      type: "object",
      required: [table.name, "total", "skip", "limit"],
      properties: {
        [table.name]: {
          type: "array",
          items: { $ref: `#/components/schemas/${uniqueName}` },
        },
        total: { type: "integer" },
        skip: { type: "integer" },
        limit: { type: "integer" },
      },
    };

    schemas[`${uniqueName}DeleteResponse`] = {
      allOf: [
        { $ref: `#/components/schemas/${uniqueName}` },
        {
          type: "object",
          required: ["isDeleted", "deletedOn"],
          properties: {
            isDeleted: { type: "boolean", example: true },
            deletedOn: { type: "string", format: "date-time" },
          },
        },
      ],
    };
  }

  for (const table of params.schema.tables) {
    const schemaName = schemaNameByTable.get(table.name.toLowerCase())!;
    const encodedTable = encodeURIComponent(table.name);
    const pkCol = getPrimaryKeyColumn(table);
    const pkName = pkCol?.name ?? "id";

    const listOperation = {
      summary: `List ${table.name}`,
      tags: [table.name],
      parameters: collectionQueryParamRefs,
      responses: {
        "200": {
          description: `Paginated ${table.name} collection`,
          headers: {
            "X-Total-Count": {
              description: "Total matching rows before pagination.",
              schema: { type: "integer" },
            },
          },
          content: {
            "application/json": {
              schema: { $ref: `#/components/schemas/${schemaName}ListResponse` },
            },
          },
        },
      },
    };

    const createOperation = {
      summary: `Simulate creating a ${table.name} record`,
      tags: [table.name],
      parameters: [{ $ref: "#/components/parameters/DelayParam" }, { $ref: "#/components/parameters/StatusParam" }],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: { $ref: `#/components/schemas/${schemaName}Input` },
          },
        },
      },
      responses: {
        "201": {
          description: "Simulated created record (non-persistent)",
          content: {
            "application/json": {
              schema: { $ref: `#/components/schemas/${schemaName}` },
            },
          },
        },
        "400": {
          description: "Invalid JSON request body",
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
          },
        },
      },
    };

    paths[`/${encodedTable}`] = {
      get: listOperation,
      post: createOperation,
    };

    paths[`/${encodedTable}/random`] = {
      get: {
        summary: `Get a random ${table.name} record`,
        tags: [table.name],
        parameters: singleItemQueryParamRefs,
        responses: {
          "200": {
            description: `Random ${table.name} record`,
            content: {
              "application/json": { schema: { $ref: `#/components/schemas/${schemaName}` } },
            },
          },
        },
      },
    };

    paths[`/${encodedTable}/search`] = {
      get: {
        ...listOperation,
        summary: `Search ${table.name}`,
      },
    };

    paths[`/${encodedTable}/add`] = {
      post: {
        ...createOperation,
        summary: `Simulate adding a ${table.name} record (DummyJSON alias)`,
      },
    };

    const idPathParam = {
      name: "id",
      in: "path",
      required: true,
      description: `Primary key (${pkName}) of the ${table.name} record.`,
      schema: { type: "string" },
    };

    paths[`/${encodedTable}/{id}`] = {
      get: {
        summary: `Get a single ${table.name} record by ${pkName}`,
        tags: [table.name],
        parameters: [idPathParam, ...singleItemQueryParamRefs],
        responses: {
          "200": {
            description: "Matching record",
            content: {
              "application/json": { schema: { $ref: `#/components/schemas/${schemaName}` } },
            },
          },
          "404": {
            description: "Record not found",
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
            },
          },
        },
      },
      put: {
        summary: `Simulate replacing a ${table.name} record`,
        tags: [table.name],
        parameters: [
          idPathParam,
          { $ref: "#/components/parameters/DelayParam" },
          { $ref: "#/components/parameters/StatusParam" },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: `#/components/schemas/${schemaName}Input` },
            },
          },
        },
        responses: {
          "200": {
            description: "Simulated replaced record (non-persistent)",
            content: {
              "application/json": { schema: { $ref: `#/components/schemas/${schemaName}` } },
            },
          },
        },
      },
      patch: {
        summary: `Simulate partially updating a ${table.name} record`,
        tags: [table.name],
        parameters: [
          idPathParam,
          { $ref: "#/components/parameters/DelayParam" },
          { $ref: "#/components/parameters/StatusParam" },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: `#/components/schemas/${schemaName}Input` },
            },
          },
        },
        responses: {
          "200": {
            description: "Simulated updated record (non-persistent)",
            content: {
              "application/json": { schema: { $ref: `#/components/schemas/${schemaName}` } },
            },
          },
        },
      },
      delete: {
        summary: `Simulate deleting a ${table.name} record`,
        tags: [table.name],
        parameters: [
          idPathParam,
          { $ref: "#/components/parameters/DelayParam" },
          { $ref: "#/components/parameters/StatusParam" },
        ],
        responses: {
          "200": {
            description: "Simulated deleted record with isDeleted and deletedOn fields",
            content: {
              "application/json": { schema: { $ref: `#/components/schemas/${schemaName}DeleteResponse` } },
            },
          },
        },
      },
    };

    // Nested relational FK endpoints: `/{parentTable}/{id}/{childTable}`
    for (const candidate of params.schema.tables) {
      if (candidate.name.toLowerCase() === table.name.toLowerCase()) continue;
      const fk = findForeignKeyToParent(candidate, table.name);
      if (!fk) continue;
      const childSchemaName = schemaNameByTable.get(candidate.name.toLowerCase())!;
      const encodedChild = encodeURIComponent(candidate.name);
      paths[`/${encodedTable}/{id}/${encodedChild}`] = {
        get: {
          summary: `List ${candidate.name} belonging to a ${table.name} record`,
          tags: [table.name, candidate.name],
          parameters: [idPathParam, ...collectionQueryParamRefs],
          responses: {
            "200": {
              description: `Related ${candidate.name} records filtered by ${fk.column.name}`,
              headers: {
                "X-Total-Count": {
                  description: "Total matching related rows before pagination.",
                  schema: { type: "integer" },
                },
              },
              content: {
                "application/json": {
                  schema: { $ref: `#/components/schemas/${childSchemaName}ListResponse` },
                },
              },
            },
            "404": {
              description: "Parent record not found",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
          },
        },
      };
    }
  }

  return {
    openapi: "3.0.3",
    info: {
      title: params.title ? `${params.title} — Canopy Mock API` : "Canopy Mock API",
      version: "1.0.0",
      description: `Deterministic live mock REST API (seed: ${params.seed}). GET endpoints return reproducible seeded data; POST/PUT/PATCH/DELETE simulate realistic responses without mutating server state.`,
    },
    servers: [
      {
        url: apiRoot,
        description: "Live Canopy Mock API endpoint",
      },
    ],
    paths,
    components: {
      schemas,
      parameters,
    },
  };
}

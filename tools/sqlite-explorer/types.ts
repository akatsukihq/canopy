/**
 * Shared types, SQL utilities, export formatters, and sample dataset for SQLite Explorer.
 * Pure module: touches no DOM, Worker, or network APIs.
 */

export const SQLITE_VERSION = "3.54.1-build1";
export const SQLITE_VENDOR_URL = `/code/vendor/sqlite/${SQLITE_VERSION}`;

export const PAGE_SIZE_OPTIONS = [25, 50, 100, 250, 500] as const;

export const EXPLORER_LIMITS = {
  defaultPageSize: 50,
  maxQueryDisplayRows: 2_000,
  maxQueryExportRows: 50_000,
  maxResultSets: 16,
  queryTimeoutMs: 10_000,
  loadTimeoutMs: 45_000,
} as const;

export type SqlCell = string | null;

export type ColumnInfo = {
  readonly cid: number;
  readonly name: string;
  readonly type: string;
  readonly notnull: boolean;
  readonly defaultValue: string | null;
  readonly pk: number;
};

export type ForeignKeyInfo = {
  readonly id: number;
  readonly seq: number;
  readonly table: string;
  readonly from: string;
  readonly to: string;
  readonly onUpdate: string;
  readonly onDelete: string;
};

export type ErRelation = {
  readonly id: string;
  readonly sourceTable: string;
  readonly sourceColumn: string;
  readonly targetTable: string;
  readonly targetColumn: string;
  readonly onUpdate: string;
  readonly onDelete: string;
  readonly inferred: boolean;
};

export type DbObjectKind = "table" | "view" | "index";

export type DbObjectInfo = {
  readonly name: string;
  readonly kind: DbObjectKind;
  readonly tableName: string;
  readonly rowCount: number | null;
  readonly sql: string | null;
  readonly columns: readonly ColumnInfo[];
  readonly foreignKeys: readonly ForeignKeyInfo[];
};

export type DatabaseSchema = {
  readonly label: string;
  readonly sizeBytes: number;
  readonly isSample: boolean;
  readonly pageSize: number;
  readonly pageCount: number;
  readonly tables: readonly DbObjectInfo[];
  readonly views: readonly DbObjectInfo[];
  readonly indexes: readonly DbObjectInfo[];
};

export type SortDirection = "asc" | "desc";

export type BrowseRequest = {
  readonly objectName: string;
  readonly page: number;
  readonly pageSize: number;
  readonly sortColumn: string | null;
  readonly sortDirection: SortDirection;
  readonly filter: string;
};

export type BrowseResult = {
  readonly objectName: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly SqlCell[])[];
  readonly totalRows: number;
  readonly filteredRows: number;
  readonly page: number;
  readonly pageSize: number;
  readonly durationMs: number;
};

export type ExportResult = {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly SqlCell[])[];
  readonly totalRows: number;
  readonly truncated: boolean;
};

export type QueryResultSet = {
  readonly line: number;
  readonly sql: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly SqlCell[])[];
  readonly totalRows: number;
  readonly truncated: boolean;
};

export type QueryOutcome = {
  readonly statements: number;
  readonly durationMs: number;
  readonly sets: readonly QueryResultSet[];
  readonly setsOmitted: number;
  readonly writes: number;
  readonly schemaChanged: boolean;
  readonly schema?: DatabaseSchema;
  readonly error?: { readonly line: number; readonly statement: number; readonly message: string };
};

export type WorkerRequest =
  | { readonly id: number; readonly type: "open-bytes"; readonly bytes: Uint8Array; readonly label: string }
  | { readonly id: number; readonly type: "open-sample" }
  | { readonly id: number; readonly type: "browse-table"; readonly params: BrowseRequest }
  | {
      readonly id: number;
      readonly type: "export-table";
      readonly params: Omit<BrowseRequest, "page" | "pageSize">;
    }
  | { readonly id: number; readonly type: "run-query"; readonly sql: string }
  | { readonly id: number; readonly type: "close" };

export type WorkerResponse =
  | { readonly id: number; readonly ok: true; readonly type: "open"; readonly schema: DatabaseSchema }
  | { readonly id: number; readonly ok: true; readonly type: "browse"; readonly data: BrowseResult }
  | { readonly id: number; readonly ok: true; readonly type: "export"; readonly data: ExportResult }
  | { readonly id: number; readonly ok: true; readonly type: "query"; readonly outcome: QueryOutcome }
  | { readonly id: number; readonly ok: true; readonly type: "close" }
  | { readonly id: number; readonly ok: false; readonly code: string; readonly message: string };

export function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

export function formatCell(value: unknown): SqlCell {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) {
    const hex = Array.from(value.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
    return `x'${hex}${value.length > 16 ? "…" : ""}'${value.length > 16 ? ` (${value.length} bytes)` : ""}`;
  }
  return String(value);
}

function escapeCsvField(cell: SqlCell): string {
  if (cell === null) return "";
  return /[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

export function rowsToCsv(columns: readonly string[], rows: readonly (readonly SqlCell[])[]): string {
  const lines: string[] = [columns.map(escapeCsvField).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvField).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function rowsToJson(columns: readonly string[], rows: readonly (readonly SqlCell[])[]): string {
  const objects = rows.map((row) => {
    const record: Record<string, SqlCell> = {};
    for (let i = 0; i < columns.length; i++) {
      const base = columns[i] || `column_${i + 1}`;
      const key = Object.hasOwn(record, base) ? `${base}_${i + 1}` : base;
      record[key] = row[i] ?? null;
    }
    return record;
  });
  return `${JSON.stringify(objects, null, 2)}\n`;
}

export type SqlStatement = {
  readonly sql: string;
  readonly line: number;
  readonly start: number;
  readonly end: number;
};

const isWordChar = (c: string) => /[A-Za-z0-9_$]/.test(c);

/** Splits a SQLite script on top-level semicolons while preserving quotes, comments, and triggers. */
export function splitStatements(source: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  let line = 1;
  let start = -1;
  let startLine = 1;
  const words: string[] = [];
  let triggerBody = false;
  let caseDepth = 0;

  const finish = (end: number) => {
    if (start >= 0) {
      let trimmedEnd = end;
      while (trimmedEnd > start && /\s/.test(source[trimmedEnd - 1])) trimmedEnd--;
      const sql = source.slice(start, trimmedEnd);
      if (sql.length > 0) statements.push({ sql, line: startLine, start, end: trimmedEnd });
    }
    start = -1;
    words.length = 0;
    triggerBody = false;
    caseDepth = 0;
  };
  const begin = (index: number) => {
    if (start < 0) {
      start = index;
      startLine = line;
    }
  };
  const isTrigger = () =>
    words[0] === "CREATE" &&
    (words[1] === "TRIGGER" || ((words[1] === "TEMP" || words[1] === "TEMPORARY") && words[2] === "TRIGGER"));

  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === "\n") {
      line++;
      i++;
    } else if (c === "-" && source[i + 1] === "-") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (c === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") line++;
        i++;
      }
      i += 2;
    } else if (c === "'" || c === '"' || c === "`" || c === "[") {
      begin(i);
      const close = c === "[" ? "]" : c;
      i++;
      while (i < source.length) {
        if (source[i] === "\n") line++;
        if (source[i] === close) {
          if (close !== "]" && source[i + 1] === close) i++;
          else break;
        }
        i++;
      }
      i++;
    } else if (c === ";") {
      if (triggerBody) i++;
      else {
        finish(i);
        i++;
      }
    } else if (isWordChar(c)) {
      begin(i);
      let end = i;
      while (end < source.length && isWordChar(source[end])) end++;
      const word = source.slice(i, end).toUpperCase();
      if (words.length < 4) words.push(word);
      if (isTrigger()) {
        if (word === "BEGIN") triggerBody = true;
        else if (triggerBody && word === "CASE") caseDepth++;
        else if (triggerBody && word === "END") {
          if (caseDepth > 0) caseDepth--;
          else triggerBody = false;
        }
      }
      i = end;
    } else {
      if (!/\s/.test(c)) begin(i);
      i++;
    }
  }
  finish(source.length);
  return statements;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const SQLITE_HEADER_MAGIC = "SQLite format 3\0";

export function isSqliteHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 100) return false;
  for (let i = 0; i < SQLITE_HEADER_MAGIC.length; i++) {
    if (bytes[i] !== SQLITE_HEADER_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Checks raw bytes before deserialization and returns a clear user-facing error
 * if the file is not an openable UTF-8 SQLite 3 database.
 */
export function diagnoseSqliteBytes(bytes: Uint8Array, label = ""): { code: string; message: string } | null {
  if (bytes.byteLength === 0) {
    return {
      code: "empty-database",
      message: "This file is empty (0 bytes) and contains no tables.",
    };
  }

  const lowerName = label.toLowerCase();
  const isWalMagic =
    bytes.byteLength >= 4 &&
    bytes[0] === 0x37 &&
    bytes[1] === 0x7f &&
    bytes[2] === 0x06 &&
    (bytes[3] === 0x82 || bytes[3] === 0x83);
  if (isWalMagic || lowerName.endsWith("-wal") || lowerName.endsWith("-shm") || lowerName.endsWith("-journal")) {
    return {
      code: "sidecar-file",
      message: "This is a SQLite journal or WAL sidecar file. Open the main .db or .sqlite database file instead.",
    };
  }

  if (!isSqliteHeader(bytes)) {
    const sampleLen = Math.min(bytes.byteLength, 256);
    let printable = 0;
    for (let i = 0; i < sampleLen; i++) {
      const b = bytes[i];
      if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126)) printable++;
    }
    if (sampleLen > 0 && printable / sampleLen > 0.9) {
      const textStart = new TextDecoder().decode(bytes.subarray(0, sampleLen)).trimStart();
      if (
        lowerName.endsWith(".sql") ||
        /^(?:--|\/\*|PRAGMA\b|BEGIN\b|CREATE\b|INSERT\b|DROP\b|SELECT\b|COMMIT\b)/i.test(textStart)
      ) {
        return {
          code: "sql-text-file",
          message:
            "This file is a plain-text SQL script rather than a binary SQLite database. Paste it into the SQL Query tab or open it in SQL Compiler.",
        };
      }
    }
    if (bytes.byteLength < 100) {
      return {
        code: "invalid-database",
        message: "This file is too small to be a valid SQLite 3 database.",
      };
    }
    return {
      code: "invalid-database",
      message:
        "This file does not start with a SQLite 3 header. It may be encrypted (such as SQLCipher) or not a SQLite database.",
    };
  }

  // Bytes 56..59 store text encoding as big-endian uint32: 1=UTF-8, 2=UTF-16le, 3=UTF-16be.
  const encoding = ((bytes[56] << 24) | (bytes[57] << 16) | (bytes[58] << 8) | bytes[59]) >>> 0;
  if (encoding === 2 || encoding === 3) {
    return {
      code: "unsupported-encoding",
      message:
        "This SQLite database uses UTF-16 text encoding, which is not supported in the browser engine. Convert it to UTF-8 and try again.",
    };
  }

  return null;
}

/**
 * Normalizes WAL-mode header flags (bytes 18 & 19) to rollback journal mode on a
 * copy so in-memory deserialization opens WAL databases without requiring a -wal file.
 */
export function prepareBytesForDeserialize(raw: Uint8Array): Uint8Array {
  if (raw.byteLength >= 20 && (raw[18] === 2 || raw[19] === 2)) {
    const copy = new Uint8Array(raw);
    if (copy[18] === 2) copy[18] = 1;
    if (copy[19] === 2) copy[19] = 1;
    return copy;
  }
  return raw;
}

function primaryKeyColumnOf(table: DbObjectInfo | undefined): string {
  if (!table) return "id";
  const pkCol = table.columns.find((col) => col.pk > 0);
  return pkCol?.name ?? table.columns[0]?.name ?? "id";
}

/** Converts declared PRAGMA foreign_key_list metadata on tables into normalized ER edges. */
export function extractDeclaredRelations(tables: readonly DbObjectInfo[]): ErRelation[] {
  const byLowerName = new Map<string, DbObjectInfo>();
  for (const table of tables) {
    byLowerName.set(table.name.toLowerCase(), table);
  }
  const relations: ErRelation[] = [];
  const seen = new Set<string>();
  for (const table of tables) {
    for (const fk of table.foreignKeys) {
      const target = byLowerName.get(fk.table.toLowerCase());
      if (!target) continue;
      const targetColumn = fk.to || primaryKeyColumnOf(target);
      const dedupeKey = `${table.name.toLowerCase()}.${fk.from.toLowerCase()}->${target.name.toLowerCase()}.${targetColumn.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      relations.push({
        id: `fk:${table.name}.${fk.from}->${target.name}.${targetColumn}:${fk.id}:${fk.seq}`,
        sourceTable: table.name,
        sourceColumn: fk.from,
        targetTable: target.name,
        targetColumn,
        onUpdate: fk.onUpdate,
        onDelete: fk.onDelete,
        inferred: false,
      });
    }
  }
  return relations;
}

function tableNameCandidates(stem: string): string[] {
  const lower = stem.toLowerCase();
  const candidates = new Set<string>([lower, `${lower}s`, `${lower}es`]);
  if (lower.endsWith("y") && lower.length > 1) {
    candidates.add(`${lower.slice(0, -1)}ies`);
  }
  if (lower.endsWith("s") && lower.length > 1) {
    candidates.add(lower.slice(0, -1));
  }
  if (lower === "person") candidates.add("people");
  if (lower === "child") candidates.add("children");
  return Array.from(candidates);
}

/**
 * Infers likely foreign-key relations from column names like `customer_id`,
 * `CustomerId`, or `categoryID` when a database lacks explicit FK constraints.
 */
export function inferForeignKeyRelations(
  tables: readonly DbObjectInfo[],
  declared: readonly ErRelation[],
): ErRelation[] {
  const byLowerName = new Map<string, DbObjectInfo>();
  const byNormalized = new Map<string, DbObjectInfo>();
  for (const table of tables) {
    const lower = table.name.toLowerCase();
    byLowerName.set(lower, table);
    byNormalized.set(lower.replaceAll("_", ""), table);
  }

  const declaredKeys = new Set(
    declared.map(
      (rel) => `${rel.sourceTable.toLowerCase()}.${rel.sourceColumn.toLowerCase()}->${rel.targetTable.toLowerCase()}`,
    ),
  );

  const inferred: ErRelation[] = [];
  const seen = new Set<string>();

  for (const table of tables) {
    for (const col of table.columns) {
      const colName = col.name;
      // Match snake_case (`customer_id`) or camelCase/PascalCase (`CustomerId`, `ProductID`)
      let stem: string | null = null;
      const snakeMatch = /^(.+?)_id$/i.exec(colName);
      if (snakeMatch) {
        stem = snakeMatch[1];
      } else {
        const camelMatch = /^([A-Za-z][A-Za-z0-9]*?)(?:Id|ID)$/.exec(colName);
        if (camelMatch) stem = camelMatch[1];
      }
      if (!stem || stem.length < 2) continue;

      let target: DbObjectInfo | undefined;
      for (const candidate of tableNameCandidates(stem)) {
        target = byLowerName.get(candidate) ?? byNormalized.get(candidate.replaceAll("_", ""));
        if (target) break;
      }
      if (!target) continue;
      if (target.name === table.name && col.pk > 0) continue;

      const targetColumn = primaryKeyColumnOf(target);
      const declKey = `${table.name.toLowerCase()}.${colName.toLowerCase()}->${target.name.toLowerCase()}`;
      if (declaredKeys.has(declKey) || seen.has(declKey)) continue;
      seen.add(declKey);

      inferred.push({
        id: `inferred:${table.name}.${colName}->${target.name}.${targetColumn}`,
        sourceTable: table.name,
        sourceColumn: colName,
        targetTable: target.name,
        targetColumn,
        onUpdate: "",
        onDelete: "",
        inferred: true,
      });
    }
  }

  return inferred;
}

export const SAMPLE_DATABASE_NAME = "storefront-sample.sqlite";

export const SAMPLE_DATABASE_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'starter',
  country TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  status TEXT NOT NULL,
  subtotal_cents INTEGER NOT NULL,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL,
  ordered_at TEXT NOT NULL
);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL
);

CREATE INDEX idx_customers_country ON customers(country);
CREATE INDEX idx_products_category ON products(category);
CREATE INDEX idx_orders_customer_status ON orders(customer_id, status);
CREATE INDEX idx_order_items_order ON order_items(order_id);

CREATE VIEW customer_revenue AS
SELECT
  c.id AS customer_id,
  c.full_name,
  c.plan,
  c.country,
  COUNT(o.id) AS order_count,
  COALESCE(SUM(o.total_cents), 0) AS lifetime_cents
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id AND o.status != 'cancelled'
GROUP BY c.id
ORDER BY lifetime_cents DESC;

INSERT INTO customers (full_name, email, plan, country, created_at) VALUES
  ('Maya Lin', 'maya.lin@northwind.example', 'enterprise', 'US', '2025-01-12'),
  ('Devon Patel', 'devon.patel@brightlab.example', 'pro', 'GB', '2025-01-19'),
  ('Sofia Alvarez', 'sofia@solaris.example', 'pro', 'ES', '2025-02-03'),
  ('Kenji Sato', 'kenji.sato@kumo.example', 'enterprise', 'JP', '2025-02-14'),
  ('Hannah Brooks', 'hannah@meadow.example', 'starter', 'CA', '2025-02-22'),
  ('Liam O''Connor', 'liam@harbor.example', 'pro', 'IE', '2025-03-01'),
  ('Priya Nair', 'priya.nair@verve.example', 'enterprise', 'IN', '2025-03-10'),
  ('Lucas Weber', 'lucas.weber@alpen.example', 'starter', 'DE', '2025-03-18'),
  ('Amara Okafor', 'amara@savanna.example', 'pro', 'NG', '2025-03-27'),
  ('Chloe Moreau', 'chloe.moreau@atelier.example', 'starter', 'FR', '2025-04-04'),
  ('Noah Lindqvist', 'noah@fjord.example', 'pro', 'SE', '2025-04-11'),
  ('Elena Rossi', 'elena.rossi@studio.example', 'enterprise', 'IT', '2025-04-19');

INSERT INTO products (sku, name, category, price_cents, stock, active) VALUES
  ('HW-KEY-01', 'Tactile Mechanical Keyboard', 'Hardware', 14900, 42, 1),
  ('HW-MOU-02', 'Precision Wireless Mouse', 'Hardware', 8900, 75, 1),
  ('HW-DOC-03', 'USB-C Studio Dock', 'Hardware', 19900, 18, 1),
  ('HW-MON-04', '27" Color-Calibrated Display', 'Hardware', 54900, 9, 1),
  ('AC-STN-05', 'Anodized Laptop Stand', 'Accessories', 5900, 110, 1),
  ('AC-MAT-06', 'Wool Felt Desk Mat', 'Accessories', 3900, 96, 1),
  ('AC-CAB-07', 'Braided Thunderbolt Cable', 'Accessories', 2900, 210, 1),
  ('AU-MIC-08', 'Broadcast Condenser Mic', 'Audio', 17900, 28, 1),
  ('AU-HDP-09', 'Open-Back Studio Headphones', 'Audio', 24900, 16, 1),
  ('LT-BAR-10', 'Asymmetric Monitor Light Bar', 'Lighting', 6900, 64, 1);

INSERT INTO orders (customer_id, status, subtotal_cents, discount_cents, total_cents, ordered_at) VALUES
  (1, 'delivered', 74800, 5000, 69800, '2025-02-02 09:14:00'),
  (2, 'delivered', 23800, 0, 23800, '2025-02-05 14:32:00'),
  (3, 'delivered', 17900, 1000, 16900, '2025-02-11 11:05:00'),
  (4, 'delivered', 79800, 4000, 75800, '2025-02-19 17:48:00'),
  (5, 'delivered', 9800, 0, 9800, '2025-02-26 08:21:00'),
  (1, 'delivered', 24900, 0, 24900, '2025-03-04 16:09:00'),
  (6, 'shipped', 20800, 0, 20800, '2025-03-11 13:40:00'),
  (7, 'delivered', 54900, 2500, 52400, '2025-03-15 10:12:00'),
  (8, 'cancelled', 14900, 0, 14900, '2025-03-20 19:55:00'),
  (9, 'delivered', 26800, 1500, 25300, '2025-03-29 12:18:00'),
  (10, 'processing', 10800, 0, 10800, '2025-04-06 15:27:00'),
  (11, 'shipped', 34800, 2000, 32800, '2025-04-12 09:50:00'),
  (12, 'delivered', 42800, 3000, 39800, '2025-04-21 18:05:00'),
  (4, 'processing', 19900, 0, 19900, '2025-04-24 07:33:00'),
  (2, 'delivered', 12800, 0, 12800, '2025-04-28 20:11:00'),
  (7, 'shipped', 24900, 0, 24900, '2025-05-01 11:45:00');

INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents) VALUES
  (1, 4, 1, 54900),
  (1, 3, 1, 19900),
  (2, 1, 1, 14900),
  (2, 2, 1, 8900),
  (3, 8, 1, 17900),
  (4, 4, 1, 54900),
  (4, 9, 1, 24900),
  (5, 5, 1, 5900),
  (5, 6, 1, 3900),
  (6, 9, 1, 24900),
  (7, 1, 1, 14900),
  (7, 5, 1, 5900),
  (8, 4, 1, 54900),
  (9, 1, 1, 14900),
  (10, 3, 1, 19900),
  (10, 10, 1, 6900),
  (11, 6, 1, 3900),
  (11, 10, 1, 6900),
  (12, 1, 1, 14900),
  (12, 3, 1, 19900),
  (13, 8, 1, 17900),
  (13, 9, 1, 24900),
  (14, 3, 1, 19900),
  (15, 5, 1, 5900),
  (15, 10, 1, 6900),
  (16, 9, 1, 24900);
`;

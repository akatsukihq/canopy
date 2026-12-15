/**
 * Canonical Schema IR, linter, deterministic ERD layout, topological sorter,
 * and starter templates for the Database Schema & ERD Studio.
 *
 * Pure TypeScript — no React or DOM dependencies.
 */

export type SchemaFormat = "sql" | "dbml" | "prisma";
export type Cardinality = "1:1" | "1:N" | "N:1" | "N:M";

export interface ColumnReference {
  readonly table: string;
  readonly column: string;
  readonly onDelete?: string;
  readonly onUpdate?: string;
}

export interface ColumnDef {
  readonly name: string;
  readonly type: string;
  readonly primaryKey: boolean;
  readonly nullable: boolean;
  readonly unique: boolean;
  readonly defaultValue?: string;
  readonly references?: ColumnReference;
  readonly note?: string;
}

export interface IndexDef {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
}

export interface TableDef {
  readonly name: string;
  readonly columns: readonly ColumnDef[];
  readonly indexes: readonly IndexDef[];
  readonly note?: string;
}

export interface RelationDef {
  readonly id: string;
  readonly fromTable: string;
  readonly fromColumn: string;
  readonly toTable: string;
  readonly toColumn: string;
  readonly cardinality: Cardinality;
}

export interface EnumDef {
  readonly name: string;
  readonly values: readonly string[];
}

export interface SchemaGraph {
  readonly tables: readonly TableDef[];
  readonly relations: readonly RelationDef[];
  readonly enums: readonly EnumDef[];
}

export type LintSeverity = "error" | "warning" | "info";
export type LintCode = "missing-primary-key" | "unindexed-foreign-key" | "broken-reference" | "duplicate-column";

export interface LintIssue {
  readonly id: string;
  readonly code: LintCode;
  readonly severity: LintSeverity;
  readonly table: string;
  readonly column?: string;
  readonly message: string;
  readonly suggestion: string;
}

export interface NodePosition {
  readonly x: number;
  readonly y: number;
}

export interface StarterTemplate {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly format: SchemaFormat;
  readonly source: string;
  readonly sampleQuery: string;
}

export const ERD_LAYOUT = {
  nodeWidth: 276,
  headerHeight: 40,
  rowHeight: 28,
  cardPaddingBottom: 8,
  colGapX: 96,
  rowGapY: 40,
} as const;

export function makeRelationId(fromTable: string, fromColumn: string, toTable: string, toColumn: string): string {
  return `${fromTable}.${fromColumn}->${toTable}.${toColumn}`;
}

export function estimateTableCardHeight(table: TableDef): number {
  const rows = Math.max(1, table.columns.length);
  return ERD_LAYOUT.headerHeight + rows * ERD_LAYOUT.rowHeight + ERD_LAYOUT.cardPaddingBottom;
}

/**
 * Lints a canonical SchemaGraph for common relational modeling defects:
 * - Duplicate column names in a table
 * - Tables missing a primary key
 * - Broken foreign-key references to missing tables or columns
 * - Foreign-key columns without a supporting index
 */
export function lintSchema(graph: SchemaGraph): LintIssue[] {
  const issues: LintIssue[] = [];
  const tableByLower = new Map<string, TableDef>();

  for (const table of graph.tables) {
    tableByLower.set(table.name.toLowerCase(), table);
  }

  for (const table of graph.tables) {
    // 1. Duplicate column names
    const seenCols = new Set<string>();
    const reportedDupes = new Set<string>();
    for (const col of table.columns) {
      const lower = col.name.toLowerCase();
      if (seenCols.has(lower)) {
        if (!reportedDupes.has(lower)) {
          reportedDupes.add(lower);
          issues.push({
            id: `dup:${table.name}:${lower}`,
            code: "duplicate-column",
            severity: "error",
            table: table.name,
            column: col.name,
            message: `Table "${table.name}" defines column "${col.name}" more than once.`,
            suggestion: `Rename or remove the duplicate "${col.name}" column in "${table.name}".`,
          });
        }
      } else {
        seenCols.add(lower);
      }
    }

    // 2. Missing primary key
    const hasPk = table.columns.some((col) => col.primaryKey);
    if (!hasPk) {
      issues.push({
        id: `nopk:${table.name}`,
        code: "missing-primary-key",
        severity: "warning",
        table: table.name,
        message: `Table "${table.name}" has no primary key.`,
        suggestion: `Add an "id" primary key column or mark an existing unique identifier column as PRIMARY KEY so rows can be reliably referenced and updated.`,
      });
    }

    // Collect leading indexed columns + PK columns + unique columns
    const indexedLeading = new Set<string>();
    const pkCols = table.columns.filter((c) => c.primaryKey);
    if (pkCols.length === 1) {
      indexedLeading.add(pkCols[0].name.toLowerCase());
    } else if (pkCols.length > 1) {
      indexedLeading.add(pkCols[0].name.toLowerCase());
    }
    for (const col of table.columns) {
      if (col.unique) indexedLeading.add(col.name.toLowerCase());
    }
    for (const idx of table.indexes) {
      if (idx.columns.length > 0) {
        indexedLeading.add(idx.columns[0].toLowerCase());
      }
    }

    // Check column-level FK references for broken targets & missing indexes
    const fkColsOnTable = new Set<string>();
    for (const col of table.columns) {
      if (!col.references) continue;
      fkColsOnTable.add(col.name.toLowerCase());
      const targetTable = tableByLower.get(col.references.table.toLowerCase());
      if (!targetTable) {
        issues.push({
          id: `broken:${table.name}.${col.name}->${col.references.table}`,
          code: "broken-reference",
          severity: "error",
          table: table.name,
          column: col.name,
          message: `Column "${table.name}.${col.name}" references missing table "${col.references.table}".`,
          suggestion: `Create table "${col.references.table}" or update the foreign key on "${table.name}.${col.name}".`,
        });
      } else {
        const targetColExists = targetTable.columns.some(
          (c) => c.name.toLowerCase() === col.references!.column.toLowerCase(),
        );
        if (!targetColExists) {
          issues.push({
            id: `broken:${table.name}.${col.name}->${col.references.table}.${col.references.column}`,
            code: "broken-reference",
            severity: "error",
            table: table.name,
            column: col.name,
            message: `Column "${table.name}.${col.name}" references missing column "${col.references.table}.${col.references.column}".`,
            suggestion: `Add column "${col.references.column}" to "${targetTable.name}" or point the foreign key to an existing key column.`,
          });
        }
      }
    }

    // Include relation-only FKs targeting this table as source
    for (const rel of graph.relations) {
      if (rel.fromTable.toLowerCase() === table.name.toLowerCase()) {
        fkColsOnTable.add(rel.fromColumn.toLowerCase());
      }
    }

    // 3. Unindexed FK columns
    for (const fkLower of fkColsOnTable) {
      const col = table.columns.find((c) => c.name.toLowerCase() === fkLower);
      if (!col) continue;
      if (!indexedLeading.has(fkLower)) {
        issues.push({
          id: `unindexed-fk:${table.name}.${fkLower}`,
          code: "unindexed-foreign-key",
          severity: "warning",
          table: table.name,
          column: col.name,
          message: `Foreign-key column "${table.name}.${col.name}" has no supporting index.`,
          suggestion: `Add an index on "${table.name}(${col.name})" to speed up joins and parent delete/update checks.`,
        });
      }
    }
  }

  // 4. Verify standalone graph.relations against table/column existence
  const reportedBroken = new Set(issues.filter((i) => i.code === "broken-reference").map((i) => i.id));
  for (const rel of graph.relations) {
    const fromTable = tableByLower.get(rel.fromTable.toLowerCase());
    const toTable = tableByLower.get(rel.toTable.toLowerCase());

    if (!fromTable) {
      const id = `broken-rel-from:${rel.fromTable}.${rel.fromColumn}`;
      if (!reportedBroken.has(id)) {
        reportedBroken.add(id);
        issues.push({
          id,
          code: "broken-reference",
          severity: "error",
          table: rel.fromTable,
          column: rel.fromColumn,
          message: `Relationship "${rel.fromTable}.${rel.fromColumn} → ${rel.toTable}.${rel.toColumn}" references missing source table "${rel.fromTable}".`,
          suggestion: `Define table "${rel.fromTable}" or remove the dangling relationship.`,
        });
      }
    } else if (!fromTable.columns.some((c) => c.name.toLowerCase() === rel.fromColumn.toLowerCase())) {
      const id = `broken-rel-fromcol:${rel.fromTable}.${rel.fromColumn}`;
      if (!reportedBroken.has(id)) {
        reportedBroken.add(id);
        issues.push({
          id,
          code: "broken-reference",
          severity: "error",
          table: fromTable.name,
          column: rel.fromColumn,
          message: `Relationship references missing source column "${fromTable.name}.${rel.fromColumn}".`,
          suggestion: `Add column "${rel.fromColumn}" to "${fromTable.name}" or fix the relationship definition.`,
        });
      }
    }

    if (!toTable) {
      const id = `broken:${rel.fromTable}.${rel.fromColumn}->${rel.toTable}`;
      if (!reportedBroken.has(id)) {
        reportedBroken.add(id);
        issues.push({
          id,
          code: "broken-reference",
          severity: "error",
          table: rel.fromTable,
          column: rel.fromColumn,
          message: `Column "${rel.fromTable}.${rel.fromColumn}" references missing table "${rel.toTable}".`,
          suggestion: `Create table "${rel.toTable}" or update the foreign-key target.`,
        });
      }
    } else if (!toTable.columns.some((c) => c.name.toLowerCase() === rel.toColumn.toLowerCase())) {
      const id = `broken:${rel.fromTable}.${rel.fromColumn}->${rel.toTable}.${rel.toColumn}`;
      if (!reportedBroken.has(id)) {
        reportedBroken.add(id);
        issues.push({
          id,
          code: "broken-reference",
          severity: "error",
          table: rel.fromTable,
          column: rel.fromColumn,
          message: `Column "${rel.fromTable}.${rel.fromColumn}" references missing column "${toTable.name}.${rel.toColumn}".`,
          suggestion: `Add "${rel.toColumn}" to "${toTable.name}" or reference its primary key column.`,
        });
      }
    }
  }

  return issues;
}

/**
 * Topologically orders tables so referenced ("parent") tables appear before
 * referencing ("child") tables. Used for FK-safe DDL emission and INSERT seeding.
 */
export function topologicalSortTables(graph: SchemaGraph): TableDef[] {
  const byLower = new Map<string, TableDef>();
  const orderIndex = new Map<string, number>();
  graph.tables.forEach((t, idx) => {
    byLower.set(t.name.toLowerCase(), t);
    orderIndex.set(t.name.toLowerCase(), idx);
  });

  // Dependency graph: parent -> children (parent must come before child)
  const parentsOf = new Map<string, Set<string>>();
  const childrenOf = new Map<string, Set<string>>();
  for (const t of graph.tables) {
    const key = t.name.toLowerCase();
    parentsOf.set(key, new Set());
    childrenOf.set(key, new Set());
  }

  for (const t of graph.tables) {
    const childKey = t.name.toLowerCase();
    for (const col of t.columns) {
      if (!col.references) continue;
      const parentKey = col.references.table.toLowerCase();
      if (parentKey !== childKey && byLower.has(parentKey)) {
        parentsOf.get(childKey)!.add(parentKey);
        childrenOf.get(parentKey)!.add(childKey);
      }
    }
  }

  for (const rel of graph.relations) {
    const childKey = rel.fromTable.toLowerCase();
    const parentKey = rel.toTable.toLowerCase();
    if (parentKey !== childKey && byLower.has(childKey) && byLower.has(parentKey)) {
      parentsOf.get(childKey)!.add(parentKey);
      childrenOf.get(parentKey)!.add(childKey);
    }
  }

  const inDegree = new Map<string, number>();
  const ready: string[] = [];
  for (const t of graph.tables) {
    const key = t.name.toLowerCase();
    const deg = parentsOf.get(key)!.size;
    inDegree.set(key, deg);
    if (deg === 0) ready.push(key);
  }

  ready.sort((a, b) => (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0));

  const sorted: TableDef[] = [];
  const visited = new Set<string>();

  while (ready.length > 0) {
    const current = ready.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    const table = byLower.get(current);
    if (table) sorted.push(table);

    const children = [...(childrenOf.get(current) ?? [])].sort(
      (a, b) => (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0),
    );
    for (const child of children) {
      const nextDeg = (inDegree.get(child) ?? 1) - 1;
      inDegree.set(child, nextDeg);
      if (nextDeg === 0 && !visited.has(child)) {
        ready.push(child);
      }
    }
  }

  // Append any remaining tables involved in a cycle in their original order
  for (const t of graph.tables) {
    if (!visited.has(t.name.toLowerCase())) {
      sorted.push(t);
    }
  }

  return sorted;
}

/**
 * Deterministic layered grid auto-layout for ReactFlow ERD nodes.
 * - Referenced ("parent") tables sit to the left, referencing ("child") tables to the right.
 * - Standalone tables sit in a clean grid row below the connected graph.
 */
export function computeGridLayout(graph: SchemaGraph): Record<string, NodePosition> {
  const positions: Record<string, NodePosition> = {};
  if (graph.tables.length === 0) return positions;

  const { nodeWidth, colGapX, rowGapY } = ERD_LAYOUT;
  const tableByLower = new Map<string, TableDef>();
  for (const t of graph.tables) {
    tableByLower.set(t.name.toLowerCase(), t);
  }

  const connectedKeys = new Set<string>();
  const parentsOf = new Map<string, Set<string>>();
  const childrenOf = new Map<string, Set<string>>();
  for (const t of graph.tables) {
    const key = t.name.toLowerCase();
    parentsOf.set(key, new Set());
    childrenOf.set(key, new Set());
  }

  for (const rel of graph.relations) {
    const fromKey = rel.fromTable.toLowerCase();
    const toKey = rel.toTable.toLowerCase();
    if (!tableByLower.has(fromKey) || !tableByLower.has(toKey)) continue;
    connectedKeys.add(fromKey);
    connectedKeys.add(toKey);
    if (fromKey !== toKey) {
      parentsOf.get(fromKey)!.add(toKey);
      childrenOf.get(toKey)!.add(fromKey);
    }
  }

  const connectedTables = graph.tables.filter((t) => connectedKeys.has(t.name.toLowerCase()));
  const standaloneTables = graph.tables.filter((t) => !connectedKeys.has(t.name.toLowerCase()));

  let maxConnectedBottom = 0;

  if (connectedTables.length > 0) {
    const layerOf = new Map<string, number>();
    const inDegree = new Map<string, number>();
    for (const t of connectedTables) {
      const key = t.name.toLowerCase();
      inDegree.set(key, parentsOf.get(key)?.size ?? 0);
    }

    const queue: string[] = [];
    for (const t of connectedTables) {
      const key = t.name.toLowerCase();
      if ((inDegree.get(key) ?? 0) === 0) {
        layerOf.set(key, 0);
        queue.push(key);
      }
    }

    // Handle purely cyclic connected components by seeding the first table
    if (queue.length === 0) {
      const firstKey = connectedTables[0].name.toLowerCase();
      layerOf.set(firstKey, 0);
      queue.push(firstKey);
    }

    while (queue.length > 0) {
      const curr = queue.shift()!;
      const currLayer = layerOf.get(curr) ?? 0;
      for (const child of childrenOf.get(curr) ?? []) {
        const nextLayer = Math.max(layerOf.get(child) ?? 0, currLayer + 1);
        layerOf.set(child, nextLayer);
        const remaining = (inDegree.get(child) ?? 1) - 1;
        inDegree.set(child, remaining);
        if (remaining <= 0) {
          queue.push(child);
        }
      }
    }

    // Fallback for any disconnected cyclic nodes
    for (const t of connectedTables) {
      const key = t.name.toLowerCase();
      if (!layerOf.has(key)) layerOf.set(key, 0);
    }

    const layers = new Map<number, TableDef[]>();
    for (const t of connectedTables) {
      const layer = layerOf.get(t.name.toLowerCase()) ?? 0;
      const list = layers.get(layer) ?? [];
      list.push(t);
      layers.set(layer, list);
    }

    const sortedLayerNums = [...layers.keys()].sort((a, b) => a - b);
    for (const layerNum of sortedLayerNums) {
      const bucket = layers.get(layerNum) ?? [];
      const x = 40 + layerNum * (nodeWidth + colGapX);
      let y = 40;
      for (const table of bucket) {
        positions[table.name] = { x, y };
        y += estimateTableCardHeight(table) + rowGapY;
      }
      if (y > maxConnectedBottom) maxConnectedBottom = y;
    }
  }

  if (standaloneTables.length > 0) {
    const startY = maxConnectedBottom > 0 ? maxConnectedBottom + 24 : 40;
    const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(standaloneTables.length))));
    const colYs = Array.from({ length: cols }, () => startY);
    for (let i = 0; i < standaloneTables.length; i++) {
      const table = standaloneTables[i];
      const colIdx = i % cols;
      const x = 40 + colIdx * (nodeWidth + colGapX);
      const y = colYs[colIdx];
      positions[table.name] = { x, y };
      colYs[colIdx] = y + estimateTableCardHeight(table) + rowGapY;
    }
  }

  return positions;
}

export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: "saas-multi-tenant",
    name: "SaaS Multi-Tenant",
    description: "Organizations, users, projects, subscriptions, and audit events in PostgreSQL DDL.",
    format: "sql",
    source: `-- SaaS Multi-Tenant Workspace Schema (PostgreSQL DDL)
CREATE TYPE plan_tier AS ENUM ('free', 'pro', 'enterprise');
CREATE TYPE member_role AS ENUM ('owner', 'admin', 'member');

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  slug varchar(80) NOT NULL UNIQUE,
  plan plan_tier NOT NULL DEFAULT 'free',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(255) NOT NULL UNIQUE,
  full_name varchar(120) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role member_role NOT NULL DEFAULT 'member',
  joined_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id),
  name varchar(140) NOT NULL,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label varchar(80) NOT NULL,
  key_prefix varchar(16) NOT NULL UNIQUE,
  last_used_at timestamptz
);

CREATE INDEX idx_memberships_org ON memberships (organization_id);
CREATE INDEX idx_memberships_user ON memberships (user_id);
CREATE INDEX idx_projects_org ON projects (organization_id);
CREATE INDEX idx_projects_owner ON projects (owner_id);
CREATE INDEX idx_api_keys_project ON api_keys (project_id);`,
    sampleQuery: `SELECT
  o.name AS organization,
  o.plan,
  u.full_name AS owner,
  p.name AS project_name
FROM projects p
JOIN organizations o ON o.id = p.organization_id
JOIN users u ON u.id = p.owner_id
ORDER BY o.name, p.name
LIMIT 20;`,
  },
  {
    id: "ecommerce-orders",
    name: "E-Commerce Orders",
    description: "Customers, products, orders, order items, and payments modeled in DBML.",
    format: "dbml",
    source: `// E-Commerce Storefront Schema (DBML)
Enum order_status {
  pending
  paid
  shipped
  cancelled
}

Table customers {
  id uuid [pk]
  email varchar(255) [not null, unique]
  full_name varchar(120) [not null]
  country_code varchar(2) [not null, default: 'US']
  created_at timestamptz [not null]
}

Table products {
  id uuid [pk]
  sku varchar(48) [not null, unique]
  title varchar(180) [not null]
  price_cents integer [not null]
  in_stock boolean [not null, default: true]
}

Table orders {
  id uuid [pk]
  customer_id uuid [not null, ref: > customers.id]
  status order_status [not null, default: 'pending']
  total_cents integer [not null]
  created_at timestamptz [not null]

  indexes {
    customer_id
  }
}

Table order_items {
  id uuid [pk]
  order_id uuid [not null, ref: > orders.id]
  product_id uuid [not null, ref: > products.id]
  quantity integer [not null, default: 1]
  unit_price_cents integer [not null]

  indexes {
    order_id
    product_id
  }
}

Table payments {
  id uuid [pk]
  order_id uuid [not null, unique, ref: - orders.id]
  provider varchar(40) [not null]
  amount_cents integer [not null]
  paid_at timestamptz
}`,
    sampleQuery: `SELECT
  c.full_name AS customer,
  o.status,
  p.title AS product,
  oi.quantity,
  oi.unit_price_cents
FROM order_items oi
JOIN orders o ON o.id = oi.order_id
JOIN customers c ON c.id = o.customer_id
JOIN products p ON p.id = oi.product_id
ORDER BY c.full_name
LIMIT 20;`,
  },
  {
    id: "auth-rbac",
    name: "Auth & RBAC",
    description: "Accounts, sessions, roles, permissions, and role assignments in Prisma schema.",
    format: "prisma",
    source: `// Authentication & Role-Based Access Control (Prisma)
enum AuthProvider {
  EMAIL
  GOOGLE
  GITHUB
}

model Account {
  id           String       @id @default(uuid())
  email        String       @unique
  displayName  String       @map("display_name")
  provider     AuthProvider @default(EMAIL)
  createdAt    DateTime     @default(now()) @map("created_at")
  sessions     Session[]
  accountRoles AccountRole[]

  @@map("accounts")
}

model Session {
  id         String   @id @default(uuid())
  accountId  String   @map("account_id")
  tokenHash  String   @unique @map("token_hash")
  expiresAt  DateTime @map("expires_at")
  account    Account  @relation(fields: [account_id], references: [id], onDelete: Cascade)

  @@index([account_id])
  @@map("sessions")
}

model Role {
  id              String           @id @default(uuid())
  name            String           @unique
  description     String?
  accountRoles    AccountRole[]
  rolePermissions RolePermission[]

  @@map("roles")
}

model Permission {
  id              String           @id @default(uuid())
  scope           String           @unique
  label           String
  rolePermissions RolePermission[]

  @@map("permissions")
}

model AccountRole {
  id        String   @id @default(uuid())
  accountId String   @map("account_id")
  roleId    String   @map("role_id")
  grantedAt DateTime @default(now()) @map("granted_at")
  account   Account  @relation(fields: [account_id], references: [id], onDelete: Cascade)
  role      Role     @relation(fields: [role_id], references: [id], onDelete: Cascade)

  @@index([account_id])
  @@index([role_id])
  @@map("account_roles")
}

model RolePermission {
  id           String     @id @default(uuid())
  roleId       String     @map("role_id")
  permissionId String     @map("permission_id")
  role         Role       @relation(fields: [role_id], references: [id], onDelete: Cascade)
  permission   Permission @relation(fields: [permission_id], references: [id], onDelete: Cascade)

  @@index([role_id])
  @@index([permission_id])
  @@map("role_permissions")
}`,
    sampleQuery: `SELECT
  a.email,
  r.name AS role_name,
  p.scope AS permission_scope
FROM account_roles ar
JOIN accounts a ON a.id = ar.account_id
JOIN roles r ON r.id = ar.role_id
JOIN role_permissions rp ON rp.role_id = r.id
JOIN permissions p ON p.id = rp.permission_id
LIMIT 20;`,
  },
];

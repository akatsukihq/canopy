"use client";

import {
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getSmoothStepPath,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { KeyRound, Link2, Sparkles, Table2 } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
  type Ref,
} from "react";

import {
  CanvasBottomHud,
  CanvasHudButton,
  CanvasTopBar,
  LIGHT_CANVAS_DOT_GRID,
  LIGHT_CANVAS_STYLE,
  LIGHT_MINIMAP_PROPS,
} from "@/components/CanvasHud";
import { Caption, Muted } from "@/components/ui/index.tsx";

export interface ErColumnInfo {
  readonly name: string;
  readonly type: string;
  readonly notnull: boolean;
  readonly pk: number;
}

export interface ErForeignKeyInfo {
  readonly id?: number;
  readonly seq?: number;
  readonly table: string;
  readonly from: string;
  readonly to: string;
  readonly onUpdate?: string;
  readonly onDelete?: string;
}

export interface ErTableInfo {
  readonly name: string;
  readonly rowCount: number | null;
  readonly columns: readonly ErColumnInfo[];
  readonly foreignKeys: readonly ErForeignKeyInfo[];
}

export interface ErSchema {
  readonly label: string;
  readonly tables: readonly ErTableInfo[];
}

export interface ErRelation {
  readonly id: string;
  readonly sourceTable: string;
  readonly sourceColumn: string;
  readonly targetTable: string;
  readonly targetColumn: string;
  readonly onUpdate: string;
  readonly onDelete: string;
  readonly inferred: boolean;
}

export interface ErDiagramExportHandle {
  renderSvg(): string;
  renderPngBlob(): Promise<Blob>;
}

function primaryKeyColumnOf(table: ErTableInfo | undefined): string {
  if (!table) return "id";
  const pkCol = table.columns.find((col) => col.pk > 0);
  return pkCol?.name ?? table.columns[0]?.name ?? "id";
}

/** Converts declared foreign-key metadata on tables into normalized ER edges. */
export function extractDeclaredRelations(tables: readonly ErTableInfo[]): ErRelation[] {
  const byLowerName = new Map<string, ErTableInfo>();
  for (const table of tables) {
    byLowerName.set(table.name.toLowerCase(), table);
  }
  const relations: ErRelation[] = [];
  const seen = new Set<string>();
  for (const table of tables) {
    for (let idx = 0; idx < table.foreignKeys.length; idx++) {
      const fk = table.foreignKeys[idx];
      const target = byLowerName.get(fk.table.toLowerCase());
      if (!target) continue;
      const targetColumn = fk.to || primaryKeyColumnOf(target);
      const dedupeKey = `${table.name.toLowerCase()}.${fk.from.toLowerCase()}->${target.name.toLowerCase()}.${targetColumn.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      relations.push({
        id: `fk:${table.name}.${fk.from}->${target.name}.${targetColumn}:${fk.id ?? idx}:${fk.seq ?? 0}`,
        sourceTable: table.name,
        sourceColumn: fk.from,
        targetTable: target.name,
        targetColumn,
        onUpdate: fk.onUpdate ?? "",
        onDelete: fk.onDelete ?? "",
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
 * `CustomerId`, or `categoryID` when a schema lacks explicit FK constraints.
 */
export function inferForeignKeyRelations(
  tables: readonly ErTableInfo[],
  declared: readonly ErRelation[],
): ErRelation[] {
  const byLowerName = new Map<string, ErTableInfo>();
  const byNormalized = new Map<string, ErTableInfo>();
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

      let target: ErTableInfo | undefined;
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

const NODE_WIDTH = 268;
const HEADER_HEIGHT = 40;
const ROW_HEIGHT = 28;
const CARD_PADDING_BOTTOM = 6;
const COL_GAP_X = 96;
const ROW_GAP_Y = 36;

type ErTableNodeData = {
  readonly table: ErTableInfo;
  readonly fkColumns: readonly string[];
  readonly isSelected: boolean;
  readonly isNeighbor: boolean;
  readonly isDimmed: boolean;
};

type ErTableNodeType = Node<ErTableNodeData, "erTable">;

type ErEdgeData = {
  readonly relation: ErRelation;
  readonly isHighlighted: boolean;
  readonly isDimmed: boolean;
};

type ErRelationEdgeType = Edge<ErEdgeData, "erRelation">;

type ErInteractionContextValue = {
  readonly openTable: (tableName: string) => void;
};

const ErInteractionContext = createContext<ErInteractionContextValue>({
  openTable: () => {},
});

function nodeHeightOf(table: ErTableInfo): number {
  const rows = Math.max(1, table.columns.length);
  return HEADER_HEIGHT + rows * ROW_HEIGHT + CARD_PADDING_BOTTOM;
}

/**
 * Deterministic layered layout:
 * - Referenced ("parent") tables sit to the left, referencing ("child") tables to the right.
 * - Tables without relations are placed neatly in a clean grid below the connected graph.
 */
export function computeErLayout(
  tables: readonly ErTableInfo[],
  relations: readonly ErRelation[],
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  if (tables.length === 0) return positions;

  const connectedNames = new Set<string>();
  const parentsOf = new Map<string, Set<string>>();
  const childrenOf = new Map<string, Set<string>>();

  for (const t of tables) {
    parentsOf.set(t.name, new Set());
    childrenOf.set(t.name, new Set());
  }

  for (const rel of relations) {
    if (rel.sourceTable === rel.targetTable) {
      connectedNames.add(rel.sourceTable);
      continue;
    }
    connectedNames.add(rel.sourceTable);
    connectedNames.add(rel.targetTable);
    parentsOf.get(rel.sourceTable)?.add(rel.targetTable);
    childrenOf.get(rel.targetTable)?.add(rel.sourceTable);
  }

  const connectedTables = tables.filter((t) => connectedNames.has(t.name));
  const standaloneTables = tables.filter((t) => !connectedNames.has(t.name));

  let maxConnectedBottom = 0;

  if (connectedTables.length > 0) {
    // Assign column layers via Kahn-style BFS starting from root (referenced) tables.
    const layerOf = new Map<string, number>();
    const inDegree = new Map<string, number>();
    for (const t of connectedTables) {
      inDegree.set(t.name, parentsOf.get(t.name)?.size ?? 0);
    }

    const queue: string[] = [];
    for (const t of connectedTables) {
      if ((inDegree.get(t.name) ?? 0) === 0) {
        layerOf.set(t.name, 0);
        queue.push(t.name);
      }
    }

    // Cycle fallback: pick table with highest out-degree (most referenced) as layer 0.
    if (queue.length === 0) {
      const sorted = [...connectedTables].sort(
        (a, b) => (childrenOf.get(b.name)?.size ?? 0) - (childrenOf.get(a.name)?.size ?? 0),
      );
      layerOf.set(sorted[0].name, 0);
      queue.push(sorted[0].name);
    }

    const visited = new Set<string>();
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      const currentLayer = layerOf.get(current) ?? 0;
      for (const child of childrenOf.get(current) ?? []) {
        const nextLayer = Math.max(layerOf.get(child) ?? 0, currentLayer + 1);
        layerOf.set(child, nextLayer);
        const remaining = (inDegree.get(child) ?? 1) - 1;
        inDegree.set(child, remaining);
        if (remaining <= 0 && !visited.has(child)) {
          queue.push(child);
        }
      }
    }

    // Any remaining tables in cycles get placed based on their parents or layer 1.
    for (const t of connectedTables) {
      if (!layerOf.has(t.name)) {
        let maxParent = -1;
        for (const p of parentsOf.get(t.name) ?? []) {
          const pl = layerOf.get(p);
          if (pl !== undefined && pl > maxParent) maxParent = pl;
        }
        layerOf.set(t.name, maxParent + 1);
      }
    }

    const columns = new Map<number, ErTableInfo[]>();
    for (const t of connectedTables) {
      const col = layerOf.get(t.name) ?? 0;
      const list = columns.get(col) ?? [];
      list.push(t);
      columns.set(col, list);
    }

    const sortedLayers = Array.from(columns.keys()).sort((a, b) => a - b);
    for (const layerIdx of sortedLayers) {
      const list = columns.get(layerIdx) ?? [];
      list.sort((a, b) => a.name.localeCompare(b.name));
      let y = 0;
      const x = layerIdx * (NODE_WIDTH + COL_GAP_X);
      for (const t of list) {
        positions.set(t.name, { x, y });
        y += nodeHeightOf(t) + ROW_GAP_Y;
      }
      if (y > maxConnectedBottom) maxConnectedBottom = y;
    }
  }

  if (standaloneTables.length > 0) {
    const startY = connectedTables.length > 0 ? maxConnectedBottom + 48 : 0;
    const gridCols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(standaloneTables.length))));
    const sortedStandalone = [...standaloneTables].sort((a, b) => a.name.localeCompare(b.name));
    const colHeights = new Array<number>(gridCols).fill(startY);

    for (const table of sortedStandalone) {
      // Place each card in the shortest column for a balanced masonry grid.
      let bestCol = 0;
      for (let c = 1; c < gridCols; c++) {
        if (colHeights[c] < colHeights[bestCol]) bestCol = c;
      }
      const x = bestCol * (NODE_WIDTH + COL_GAP_X);
      const y = colHeights[bestCol];
      positions.set(table.name, { x, y });
      colHeights[bestCol] += nodeHeightOf(table) + ROW_GAP_Y;
    }
  }

  return positions;
}

function ErTableNode({ data }: NodeProps<ErTableNodeType>) {
  const { openTable } = useContext(ErInteractionContext);
  const { table, fkColumns, isSelected, isNeighbor, isDimmed } = data;
  const fkSet = useMemo(() => new Set(fkColumns.map((c) => c.toLowerCase())), [fkColumns]);

  const cardBorder = isSelected
    ? "border-primary ring-2 ring-primary/25 shadow-md"
    : isNeighbor
      ? "border-primary/60 shadow-sm"
      : "border-slate-300 shadow-sm hover:border-primary/50";

  return (
    <div
      className={`rounded-xl border bg-card text-foreground transition-all duration-150 ${cardBorder} ${
        isDimmed ? "opacity-40" : "opacity-100"
      }`}
      onDoubleClick={(event) => {
        event.stopPropagation();
        openTable(table.name);
      }}
      style={{ width: NODE_WIDTH }}
    >
      {/* Table Header */}
      <div
        className={`flex items-center justify-between gap-2 rounded-t-[11px] border-b px-3 ${
          isSelected ? "border-primary/25 bg-accent" : "border-slate-200 bg-slate-100/90"
        }`}
        style={{ height: HEADER_HEIGHT }}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Table2 aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
          <span className="truncate font-mono text-xs font-semibold text-foreground">{table.name}</span>
        </span>
        {table.rowCount !== null ? (
          <span className="shrink-0 rounded-full border border-border/70 bg-card px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
            {table.rowCount.toLocaleString()}
          </span>
        ) : null}
      </div>

      {/* Column Rows */}
      <div className="divide-y divide-border/45 pb-1.5">
        {table.columns.length === 0 ? (
          <div
            className="flex items-center px-3 text-[11px] italic text-muted-foreground"
            style={{ height: ROW_HEIGHT }}
          >
            No columns
          </div>
        ) : (
          table.columns.map((col) => {
            const isPk = col.pk > 0;
            const isFk = fkSet.has(col.name.toLowerCase());
            return (
              <div
                className={`relative flex items-center justify-between gap-2 px-3 text-[11px] last:rounded-b-[11px] ${
                  isPk || isFk ? "bg-muted/20" : ""
                }`}
                key={col.name}
                style={{ height: ROW_HEIGHT }}
              >
                <Handle
                  className="!size-2 !border !border-primary/60 !bg-card !opacity-0"
                  id={`in-left:${col.name}`}
                  position={Position.Left}
                  style={{ top: "50%" }}
                  type="target"
                />
                <Handle
                  className="!size-2 !border !border-primary/60 !bg-card !opacity-0"
                  id={`out-left:${col.name}`}
                  position={Position.Left}
                  style={{ top: "50%" }}
                  type="source"
                />
                <Handle
                  className="!size-2 !border !border-primary/60 !bg-card !opacity-0"
                  id={`in-right:${col.name}`}
                  position={Position.Right}
                  style={{ top: "50%" }}
                  type="target"
                />
                <Handle
                  className="!size-2 !border !border-primary/60 !bg-card !opacity-0"
                  id={`out-right:${col.name}`}
                  position={Position.Right}
                  style={{ top: "50%" }}
                  type="source"
                />

                <span className="flex min-w-0 items-center gap-1.5">
                  {isPk ? <KeyRound aria-hidden="true" className="size-3 shrink-0 text-primary" /> : null}
                  {isFk ? <Link2 aria-hidden="true" className="size-3 shrink-0 text-success" /> : null}
                  <span
                    className={`truncate font-mono ${
                      isPk || isFk ? "font-medium text-foreground" : "text-foreground/90"
                    }`}
                  >
                    {col.name}
                  </span>
                </span>

                <span className="flex shrink-0 items-center gap-1">
                  {col.notnull ? (
                    <span className="rounded bg-muted px-1 py-0.5 font-mono text-[9px] text-muted-foreground">NN</span>
                  ) : null}
                  <span className="max-w-[78px] truncate font-mono text-[10px] text-muted-foreground">
                    {col.type || "ANY"}
                  </span>
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function ErRelationEdge(props: EdgeProps<ErRelationEdgeType>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data } = props;
  const [hovered, setHovered] = useState(false);

  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 10,
    offset: 24,
  });

  const relation = data?.relation;
  const isHighlighted = Boolean(data?.isHighlighted || hovered);
  const isDimmed = Boolean(data?.isDimmed && !hovered);
  const strokeColor = isHighlighted ? "var(--primary)" : "var(--muted-foreground)";
  const markerIdMany = isHighlighted ? "url(#er-crow-active)" : "url(#er-crow-muted)";
  const markerIdOne = isHighlighted ? "url(#er-one-active)" : "url(#er-one-muted)";

  return (
    <g
      className="transition-opacity duration-150"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{ opacity: isDimmed ? 0.18 : isHighlighted ? 1 : 0.72 }}
    >
      {/* Invisible wide hit-area for effortless hover */}
      <path d={edgePath} fill="none" stroke="transparent" strokeWidth={14} />
      <BaseEdge
        id={id}
        markerEnd={markerIdOne}
        markerStart={markerIdMany}
        path={edgePath}
        style={{
          stroke: strokeColor,
          strokeWidth: isHighlighted ? 2 : 1.5,
          strokeDasharray: relation?.inferred ? "5 4" : undefined,
        }}
      />
      {relation && isHighlighted ? (
        <EdgeLabelRenderer>
          <div
            className="pointer-events-none nodrag nopan rounded-md border border-primary/40 bg-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground shadow-sm"
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            <span>{`${relation.sourceColumn} → ${relation.targetTable}.${relation.targetColumn}`}</span>
            {relation.inferred ? <span className="ml-1 text-muted-foreground">(inferred)</span> : null}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </g>
  );
}

const NODE_TYPES = { erTable: ErTableNode } as const;
const EDGE_TYPES = { erRelation: ErRelationEdge } as const;

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function truncateText(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

/**
 * Pure vector SVG serializer for the ER diagram so exports are crisp at any scale
 * without relying on fragile DOM-to-canvas screenshot hacks.
 */
export function buildErDiagramSvg(
  nodes: readonly ErTableNodeType[],
  relations: readonly ErRelation[],
  schemaLabel: string,
): string {
  if (nodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200" viewBox="0 0 600 200"><rect width="600" height="200" fill="#ffffff"/><text x="300" y="104" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="14" fill="#64748b">No tables in ${escapeXml(schemaLabel)}</text></svg>`;
  }

  const padding = 48;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const nodeMap = new Map<string, { x: number; y: number; height: number; table: ErTableInfo; fkCols: Set<string> }>();

  for (const node of nodes) {
    const height = nodeHeightOf(node.data.table);
    const x = node.position.x;
    const y = node.position.y;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + NODE_WIDTH);
    maxY = Math.max(maxY, y + height);
    nodeMap.set(node.data.table.name, {
      x,
      y,
      height,
      table: node.data.table,
      fkCols: new Set(node.data.fkColumns.map((c) => c.toLowerCase())),
    });
  }

  const width = Math.max(400, Math.ceil(maxX - minX + padding * 2));
  const height = Math.max(300, Math.ceil(maxY - minY + padding * 2));
  const offsetX = padding - minX;
  const offsetY = padding - minY;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  );
  parts.push(`<defs>
    <pattern id="er-dots" width="20" height="20" patternUnits="userSpaceOnUse">
      <circle cx="1.5" cy="1.5" r="1" fill="#cbd5e1" opacity="0.65"/>
    </pattern>
    <marker id="svg-crow" viewBox="0 0 12 12" refX="1" refY="6" markerWidth="10" markerHeight="10" orient="auto-start-reverse">
      <path d="M 11 1 L 2 6 L 11 11 M 2 6 L 11 6" fill="none" stroke="#64748b" stroke-width="1.4" stroke-linecap="round"/>
    </marker>
    <marker id="svg-one" viewBox="0 0 10 12" refX="8" refY="6" markerWidth="9" markerHeight="10" orient="auto">
      <path d="M 6 1.5 L 6 10.5" fill="none" stroke="#64748b" stroke-width="1.6" stroke-linecap="round"/>
    </marker>
  </defs>`);
  parts.push(`<rect width="${width}" height="${height}" fill="#f8fafc"/>`);
  parts.push(`<rect width="${width}" height="${height}" fill="url(#er-dots)"/>`);

  // Render edges underneath cards
  parts.push(`<g fill="none">`);
  for (const rel of relations) {
    const src = nodeMap.get(rel.sourceTable);
    const dst = nodeMap.get(rel.targetTable);
    if (!src || !dst) continue;

    const srcColIdx = Math.max(
      0,
      src.table.columns.findIndex((c) => c.name.toLowerCase() === rel.sourceColumn.toLowerCase()),
    );
    const dstColIdx = Math.max(
      0,
      dst.table.columns.findIndex((c) => c.name.toLowerCase() === rel.targetColumn.toLowerCase()),
    );

    const srcY = src.y + offsetY + HEADER_HEIGHT + srcColIdx * ROW_HEIGHT + ROW_HEIGHT / 2;
    const dstY = dst.y + offsetY + HEADER_HEIGHT + dstColIdx * ROW_HEIGHT + ROW_HEIGHT / 2;

    const srcCenterX = src.x + NODE_WIDTH / 2;
    const dstCenterX = dst.x + NODE_WIDTH / 2;
    const goRight = dstCenterX >= srcCenterX;

    const sx = (goRight ? src.x + NODE_WIDTH : src.x) + offsetX;
    const tx = (goRight ? dst.x : dst.x + NODE_WIDTH) + offsetX;
    const midX = rel.sourceTable === rel.targetTable ? sx + 36 : (sx + tx) / 2;
    const pathD = `M ${sx} ${srcY} L ${midX} ${srcY} L ${midX} ${dstY} L ${tx} ${dstY}`;
    const dash = rel.inferred ? ` stroke-dasharray="5 4"` : "";

    parts.push(
      `<path d="${pathD}" stroke="#64748b" stroke-width="1.5"${dash} marker-start="url(#svg-crow)" marker-end="url(#svg-one)"/>`,
    );
  }
  parts.push(`</g>`);

  // Render table cards
  for (const node of nodes) {
    const info = nodeMap.get(node.data.table.name);
    if (!info) continue;
    const x = info.x + offsetX;
    const y = info.y + offsetY;
    const h = info.height;
    const { table, fkCols } = info;
    const clipId = `clip-${escapeXml(table.name).replace(/[^a-zA-Z0-9_-]/g, "_")}`;

    parts.push(`<g transform="translate(${x}, ${y})">`);
    parts.push(
      `<defs><clipPath id="${clipId}"><rect width="${NODE_WIDTH}" height="${h}" rx="12" ry="12"/></clipPath></defs>`,
    );
    parts.push(
      `<rect width="${NODE_WIDTH}" height="${h}" rx="12" ry="12" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.25"/>`,
    );
    parts.push(`<g clip-path="url(#${clipId})">`);
    parts.push(`<rect width="${NODE_WIDTH}" height="${HEADER_HEIGHT}" fill="#f1f5f9"/>`);
    parts.push(
      `<line x1="0" y1="${HEADER_HEIGHT}" x2="${NODE_WIDTH}" y2="${HEADER_HEIGHT}" stroke="#e2e8f0" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="14" y="24" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12" font-weight="600" fill="#0f172a">${escapeXml(truncateText(table.name, 26))}</text>`,
    );
    if (table.rowCount !== null) {
      const badge = table.rowCount.toLocaleString();
      const bw = Math.max(24, badge.length * 7 + 12);
      parts.push(
        `<rect x="${NODE_WIDTH - bw - 10}" y="11" width="${bw}" height="18" rx="9" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`,
      );
      parts.push(
        `<text x="${NODE_WIDTH - bw / 2 - 10}" y="23" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10" fill="#64748b">${escapeXml(badge)}</text>`,
      );
    }

    table.columns.forEach((col, idx) => {
      const rowY = HEADER_HEIGHT + idx * ROW_HEIGHT;
      const isPk = col.pk > 0;
      const isFk = fkCols.has(col.name.toLowerCase());
      if (idx > 0) {
        parts.push(`<line x1="0" y1="${rowY}" x2="${NODE_WIDTH}" y2="${rowY}" stroke="#f1f5f9" stroke-width="1"/>`);
      }
      if (isPk || isFk) {
        parts.push(`<rect x="0" y="${rowY}" width="${NODE_WIDTH}" height="${ROW_HEIGHT}" fill="#f8fafc"/>`);
      }

      let nameX = 14;
      if (isPk) {
        parts.push(
          `<text x="${nameX}" y="${rowY + 18}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9" font-weight="700" fill="#2563eb">PK</text>`,
        );
        nameX += 20;
      }
      if (isFk) {
        parts.push(
          `<text x="${nameX}" y="${rowY + 18}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9" font-weight="700" fill="#059669">FK</text>`,
        );
        nameX += 20;
      }

      parts.push(
        `<text x="${nameX}" y="${rowY + 18}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" font-weight="${isPk || isFk ? "600" : "400"}" fill="#0f172a">${escapeXml(truncateText(col.name, 20))}</text>`,
      );

      const typeLabel = escapeXml(truncateText(col.type || "ANY", 12));
      parts.push(
        `<text x="${NODE_WIDTH - 12}" y="${rowY + 18}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10" fill="#64748b">${typeLabel}</text>`,
      );
    });

    parts.push(`</g>`);
    parts.push(`</g>`);
  }

  parts.push(`</svg>`);
  return parts.join("\n");
}

function buildEdgesFromPositions(
  relations: readonly ErRelation[],
  posMap: Map<string, { x: number; y: number }>,
  selectedTable: string | null,
): ErRelationEdgeType[] {
  return relations.map((rel) => {
    const srcPos = posMap.get(rel.sourceTable);
    const dstPos = posMap.get(rel.targetTable);
    const goRight = !srcPos || !dstPos || dstPos.x >= srcPos.x;

    const sourceHandle = `${goRight ? "out-right" : "out-left"}:${rel.sourceColumn}`;
    const targetHandle = `${goRight ? "in-left" : "in-right"}:${rel.targetColumn}`;

    const isHighlighted =
      selectedTable !== null && (rel.sourceTable === selectedTable || rel.targetTable === selectedTable);
    const isDimmed = selectedTable !== null && !isHighlighted;

    return {
      id: rel.id,
      type: "erRelation",
      source: rel.sourceTable,
      target: rel.targetTable,
      sourceHandle,
      targetHandle,
      zIndex: isHighlighted ? 10 : 1,
      data: {
        relation: rel,
        isHighlighted,
        isDimmed,
      },
    };
  });
}

function ErDiagramInner({
  schema,
  onOpenTable,
  exportRef,
}: {
  schema: ErSchema;
  onOpenTable: (tableName: string) => void;
  exportRef?: Ref<ErDiagramExportHandle>;
}) {
  const reactFlow = useReactFlow();
  const { zoom } = useViewport();

  const declaredRelations = useMemo(() => extractDeclaredRelations(schema.tables), [schema.tables]);
  const inferredCandidates = useMemo(
    () => inferForeignKeyRelations(schema.tables, declaredRelations),
    [schema.tables, declaredRelations],
  );

  const [showInferred, setShowInferred] = useState(true);
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);

  // Reset focus and inferred toggle when switching schemas.
  useEffect(() => {
    setSelectedTable(null);
    setShowInferred(true);
  }, [schema.label, schema.tables.length]);

  const activeRelations = useMemo(
    () => (showInferred ? [...declaredRelations, ...inferredCandidates] : declaredRelations),
    [declaredRelations, inferredCandidates, showInferred],
  );

  const fkColsByTable = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const rel of activeRelations) {
      const list = map.get(rel.sourceTable) ?? [];
      if (!list.includes(rel.sourceColumn)) list.push(rel.sourceColumn);
      map.set(rel.sourceTable, list);
    }
    return map;
  }, [activeRelations]);

  const neighborTables = useMemo(() => {
    const set = new Set<string>();
    if (!selectedTable) return set;
    for (const rel of activeRelations) {
      if (rel.sourceTable === selectedTable) set.add(rel.targetTable);
      if (rel.targetTable === selectedTable) set.add(rel.sourceTable);
    }
    return set;
  }, [activeRelations, selectedTable]);

  const initialPositions = useMemo(
    () => computeErLayout(schema.tables, activeRelations),
    [schema.tables, activeRelations],
  );

  const [nodes, setNodes, onNodesChange] = useNodesState<ErTableNodeType>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<ErRelationEdgeType>([]);

  // Re-layout when schema or active relations change.
  useEffect(() => {
    const nextNodes: ErTableNodeType[] = schema.tables.map((table) => {
      const pos = initialPositions.get(table.name) ?? { x: 0, y: 0 };
      return {
        id: table.name,
        type: "erTable",
        position: pos,
        data: {
          table,
          fkColumns: fkColsByTable.get(table.name) ?? [],
          isSelected: false,
          isNeighbor: false,
          isDimmed: false,
        },
      };
    });
    setNodes(nextNodes);
    setEdges(buildEdgesFromPositions(activeRelations, initialPositions, null));
    window.requestAnimationFrame(() => {
      void reactFlow.fitView({ padding: 0.16, duration: 200 });
    });
  }, [schema, activeRelations, initialPositions, fkColsByTable, setNodes, setEdges, reactFlow]);

  // Update highlight / dim styling on selection or drag without resetting node positions.
  useEffect(() => {
    setNodes((current) =>
      current.map((node) => {
        const isSelected = selectedTable === node.id;
        const isNeighbor = neighborTables.has(node.id);
        const isDimmed = selectedTable !== null && !isSelected && !isNeighbor;
        return {
          ...node,
          data: {
            ...node.data,
            fkColumns: fkColsByTable.get(node.id) ?? [],
            isSelected,
            isNeighbor,
            isDimmed,
          },
        };
      }),
    );
    setEdges((currentEdges) => {
      const posMap = new Map<string, { x: number; y: number }>();
      for (const n of reactFlow.getNodes()) {
        posMap.set(n.id, n.position);
      }
      if (posMap.size === 0) return currentEdges;
      return buildEdgesFromPositions(activeRelations, posMap, selectedTable);
    });
  }, [selectedTable, neighborTables, fkColsByTable, activeRelations, setNodes, setEdges, reactFlow]);

  const handleAutoLayout = useCallback(() => {
    const computed = computeErLayout(schema.tables, activeRelations);
    setNodes((current) =>
      current.map((node) => ({
        ...node,
        position: computed.get(node.id) ?? node.position,
      })),
    );
    setEdges(buildEdgesFromPositions(activeRelations, computed, selectedTable));
    window.requestAnimationFrame(() => {
      void reactFlow.fitView({ padding: 0.16, duration: 240 });
    });
  }, [schema.tables, activeRelations, selectedTable, setNodes, setEdges, reactFlow]);

  const handleNodeDragStop = useCallback(() => {
    const posMap = new Map<string, { x: number; y: number }>();
    for (const n of reactFlow.getNodes()) {
      posMap.set(n.id, n.position);
    }
    setEdges(buildEdgesFromPositions(activeRelations, posMap, selectedTable));
  }, [reactFlow, activeRelations, selectedTable, setEdges]);

  useImperativeHandle(
    exportRef,
    () => ({
      renderSvg: () => {
        const currentNodes = reactFlow.getNodes() as ErTableNodeType[];
        return buildErDiagramSvg(currentNodes, activeRelations, schema.label);
      },
      renderPngBlob: async () => {
        const currentNodes = reactFlow.getNodes() as ErTableNodeType[];
        const svgMarkup = buildErDiagramSvg(currentNodes, activeRelations, schema.label);
        const widthMatch = /\bwidth="(\d+)"/.exec(svgMarkup);
        const heightMatch = /\bheight="(\d+)"/.exec(svgMarkup);
        const svgWidth = Number(widthMatch?.[1] ?? 1200);
        const svgHeight = Number(heightMatch?.[1] ?? 800);
        const scale = 2;

        const svgBlob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
        const url = URL.createObjectURL(svgBlob);
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error("Could not rasterize ER diagram."));
            image.src = url;
          });
          const canvas = document.createElement("canvas");
          canvas.width = Math.min(svgWidth * scale, 12_000);
          canvas.height = Math.min(svgHeight * scale, 12_000);
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Canvas context unavailable.");
          ctx.scale(canvas.width / svgWidth, canvas.height / svgHeight);
          ctx.drawImage(img, 0, 0, svgWidth, svgHeight);
          return await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((blob) => {
              if (blob) resolve(blob);
              else reject(new Error("Could not encode PNG image."));
            }, "image/png");
          });
        } finally {
          URL.revokeObjectURL(url);
        }
      },
    }),
    [reactFlow, activeRelations, schema.label],
  );

  const interactionValue = useMemo(() => ({ openTable: onOpenTable }), [onOpenTable]);

  if (schema.tables.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <Table2 aria-hidden="true" className="size-8 text-muted-foreground/60" />
        <Muted>No tables to visualize in an ER diagram.</Muted>
      </div>
    );
  }

  return (
    <ErInteractionContext.Provider value={interactionValue}>
      <div
        className={
          fullscreen
            ? "light fixed inset-0 z-50 flex flex-col bg-[#fcfcfd]"
            : "light relative h-full min-h-0 w-full bg-[#fcfcfd]"
        }
        data-theme="light"
        style={{ colorScheme: "light" }}
      >
        {/* Global SVG marker definitions for crow's-foot & one-side ticks */}
        <svg aria-hidden="true" className="pointer-events-none absolute size-0">
          <defs>
            <marker
              id="er-crow-muted"
              markerHeight="10"
              markerWidth="10"
              orient="auto-start-reverse"
              refX="1"
              refY="6"
              viewBox="0 0 12 12"
            >
              <path
                d="M 11 1 L 2 6 L 11 11 M 2 6 L 11 6"
                fill="none"
                stroke="var(--muted-foreground)"
                strokeLinecap="round"
                strokeWidth="1.4"
              />
            </marker>
            <marker
              id="er-crow-active"
              markerHeight="10"
              markerWidth="10"
              orient="auto-start-reverse"
              refX="1"
              refY="6"
              viewBox="0 0 12 12"
            >
              <path
                d="M 11 1 L 2 6 L 11 11 M 2 6 L 11 6"
                fill="none"
                stroke="var(--primary)"
                strokeLinecap="round"
                strokeWidth="1.6"
              />
            </marker>
            <marker
              id="er-one-muted"
              markerHeight="10"
              markerWidth="9"
              orient="auto"
              refX="8"
              refY="6"
              viewBox="0 0 10 12"
            >
              <path
                d="M 6 1.5 L 6 10.5"
                fill="none"
                stroke="var(--muted-foreground)"
                strokeLinecap="round"
                strokeWidth="1.6"
              />
            </marker>
            <marker
              id="er-one-active"
              markerHeight="10"
              markerWidth="9"
              orient="auto"
              refX="8"
              refY="6"
              viewBox="0 0 10 12"
            >
              <path d="M 6 1.5 L 6 10.5" fill="none" stroke="var(--primary)" strokeLinecap="round" strokeWidth="1.8" />
            </marker>
          </defs>
        </svg>

        <ReactFlow
          className="light bg-[#fcfcfd]"
          edges={edges}
          edgeTypes={EDGE_TYPES}
          fitView
          fitViewOptions={{ padding: 0.16 }}
          maxZoom={2}
          minZoom={0.2}
          nodes={nodes}
          nodeTypes={NODE_TYPES}
          onEdgesChange={onEdgesChange}
          onNodeClick={(_event, node) => {
            setSelectedTable((current) => (current === node.id ? null : node.id));
          }}
          onNodeDragStop={handleNodeDragStop}
          onNodesChange={onNodesChange}
          onPaneClick={() => setSelectedTable(null)}
          proOptions={{ hideAttribution: true }}
          style={LIGHT_CANVAS_STYLE}
        >
          <Background
            bgColor={LIGHT_CANVAS_DOT_GRID.bgColor}
            color={LIGHT_CANVAS_DOT_GRID.color}
            gap={LIGHT_CANVAS_DOT_GRID.gap}
            size={LIGHT_CANVAS_DOT_GRID.size}
            variant={BackgroundVariant.Dots}
          />
          {showMiniMap ? (
            <MiniMap
              {...LIGHT_MINIMAP_PROPS}
              nodeColor={(n) => (n.id === selectedTable ? "#2563eb" : "#94a3b8")}
              pannable
              zoomable
            />
          ) : null}
        </ReactFlow>

        {/* Top toolbar: summary chip (left) + fullscreen expand (right) */}
        <CanvasTopBar
          fullscreen={fullscreen}
          onFullscreenChange={setFullscreen}
          summary={
            <>
              <span className="font-medium text-foreground tabular-nums">
                {`${schema.tables.length} ${schema.tables.length === 1 ? "table" : "tables"}`}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {activeRelations.length === 0
                  ? "0 declared FKs"
                  : `${activeRelations.length} ${activeRelations.length === 1 ? "relation" : "relations"}`}
              </span>
              <span aria-hidden="true" className="hidden sm:inline">
                ·
              </span>
              <Caption className="hidden text-muted-foreground sm:inline">
                Click to focus · Double-click to open
              </Caption>
            </>
          }
        />

        {/* Floating Bottom HUD Toolbar */}
        <CanvasBottomHud
          extraActions={
            inferredCandidates.length > 0 ? (
              <CanvasHudButton
                active={showInferred}
                onClick={() => setShowInferred((current) => !current)}
                tooltip={
                  showInferred ? "Hide inferred *_id dashed relations" : "Show inferred *_id relations as dashed edges"
                }
              >
                <Sparkles aria-hidden="true" className="size-3" />
                {`Infer *_id (${inferredCandidates.length})`}
              </CanvasHudButton>
            ) : undefined
          }
          fitViewTooltip="Fit all tables into view"
          minimap={{
            active: showMiniMap,
            onToggle: () => setShowMiniMap((current) => !current),
          }}
          onAutoLayout={handleAutoLayout}
          onFitView={() => void reactFlow.fitView({ padding: 0.16, duration: 200 })}
          onZoomIn={() => void reactFlow.zoomIn({ duration: 150 })}
          onZoomOut={() => void reactFlow.zoomOut({ duration: 150 })}
          zoom={zoom}
        />
      </div>
    </ErInteractionContext.Provider>
  );
}

export function ErDiagramView({
  schema,
  onOpenTable,
  exportRef,
}: {
  schema: ErSchema;
  onOpenTable: (tableName: string) => void;
  exportRef?: Ref<ErDiagramExportHandle>;
}) {
  return (
    <ReactFlowProvider>
      <ErDiagramInner exportRef={exportRef} onOpenTable={onOpenTable} schema={schema} />
    </ReactFlowProvider>
  );
}

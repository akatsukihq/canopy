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
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Database,
  Download,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  Link2,
  Play,
  Plus,
  Sparkles,
  Table2,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent } from "react";

import {
  CanvasBottomHud,
  CanvasTopBar,
  LIGHT_CANVAS_DOT_GRID,
  LIGHT_CANVAS_STYLE,
  LIGHT_MINIMAP_PROPS,
} from "@/components/CanvasHud";
import { CodeEditor } from "@/components/content/CodeEditor";
import { downloadResultContent } from "@/components/ResultView";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  Input,
  Muted,
  Popover,
  Select,
  Strong,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import {
  EXPORT_TARGETS,
  generateCode,
  generateDbml,
  generateErdSvg,
  generatePostgresDdl,
  generatePrismaSchema,
  type ExportTarget,
} from "./generators";
import { parseSchema, type ParseFormatOption } from "./parsers";
import {
  generateDefaultSampleQuery,
  SchemaSandboxSession,
  splitSqlStatements,
  type SandboxBootResult,
  type SandboxQueryResult,
  type SandboxSeedResult,
} from "./sandbox";
import {
  computeGridLayout,
  ERD_LAYOUT,
  lintSchema,
  makeRelationId,
  STARTER_TEMPLATES,
  type ColumnDef,
  type LintIssue,
  type NodePosition,
  type RelationDef,
  type SchemaFormat,
  type SchemaGraph,
  type TableDef,
} from "./schemaModel";

type ViewMode = "split" | "canvas" | "export" | "sandbox";

type ErdNodeData = {
  readonly table: TableDef;
  readonly fkColumns: readonly string[];
  readonly isSelected: boolean;
  readonly isNeighbor: boolean;
  readonly isDimmed: boolean;
};

type ErdTableNodeType = Node<ErdNodeData, "erdTable">;

type ErdEdgeData = {
  readonly relation: RelationDef;
  readonly isHighlighted: boolean;
  readonly isDimmed: boolean;
};

type ErdRelationEdgeType = Edge<ErdEdgeData, "erdRelation">;

type CanvasInteractionContextValue = {
  readonly selectTable: (tableName: string, columnName?: string) => void;
  readonly openAddColumn: (tableName: string) => void;
  readonly removeRelation: (relationId: string) => void;
};

const CanvasInteractionContext = createContext<CanvasInteractionContextValue>({
  selectTable: () => {},
  openAddColumn: () => {},
  removeRelation: () => {},
});

function parseColumnHandle(handleId: string | null | undefined): string | null {
  if (!handleId) return null;
  const idx = handleId.indexOf(":");
  return idx >= 0 ? handleId.slice(idx + 1) : handleId;
}

function schemaFormatToEditorLanguage(format: SchemaFormat): string {
  if (format === "sql") return "sql";
  if (format === "prisma") return "prisma";
  if (format === "dbml") return "dbml";
  return "typescript";
}

function renderSvgToPngBlob(svgMarkup: string, scale = 2): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const widthMatch = /\bwidth="(\d+(?:\.\d+)?)"/.exec(svgMarkup);
    const heightMatch = /\bheight="(\d+(?:\.\d+)?)"/.exec(svgMarkup);
    const width = Math.max(480, Math.ceil(Number(widthMatch?.[1] ?? 960)));
    const height = Math.max(240, Math.ceil(Number(heightMatch?.[1] ?? 600)));

    const svgBlob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new window.Image();

    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = Math.min(4800, Math.round(width * scale));
        canvas.height = Math.min(4800, Math.round(height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error("Canvas rendering context is unavailable."));
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Could not encode PNG image."));
        }, "image/png");
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to rasterize ERD diagram to PNG."));
    };

    img.src = url;
  });
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 150);
}

function ErdTableNode(props: NodeProps<ErdTableNodeType>) {
  const { table, fkColumns, isSelected, isNeighbor, isDimmed } = props.data;
  const { selectTable, openAddColumn } = useContext(CanvasInteractionContext);
  const fkSet = new Set(fkColumns.map((c) => c.toLowerCase()));

  const cardBorder = isSelected
    ? "border-primary ring-2 ring-primary/25 shadow-md"
    : isNeighbor
      ? "border-primary/60 shadow-sm"
      : "border-slate-300 shadow-sm hover:border-primary/50";

  return (
    <div
      className={`group/node rounded-xl border bg-card text-foreground transition-[border-color,box-shadow,opacity] duration-150 ${cardBorder} ${
        isDimmed ? "opacity-40" : "opacity-100"
      }`}
      onClick={(event) => {
        event.stopPropagation();
        selectTable(table.name);
      }}
      style={{ width: ERD_LAYOUT.nodeWidth }}
    >
      <div
        className={`flex items-center justify-between gap-2 rounded-t-[11px] border-b px-3 ${
          isSelected ? "border-primary/25 bg-accent" : "border-slate-200 bg-slate-100/90"
        }`}
        style={{ height: ERD_LAYOUT.headerHeight }}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Table2 aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
          <span className="truncate font-mono text-xs font-semibold text-foreground">{table.name}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1">
          <span className="rounded-full border border-border/70 bg-card px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
            {table.columns.length}
          </span>
          <button
            aria-label={`Add column to ${table.name}`}
            className="nodrag inline-flex size-5 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-background hover:text-foreground group-hover/node:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            onClick={(event) => {
              event.stopPropagation();
              openAddColumn(table.name);
            }}
            type="button"
          >
            <Plus className="size-3" />
          </button>
        </span>
      </div>

      <div className="divide-y divide-border/45 pb-1.5">
        {table.columns.length === 0 ? (
          <div
            className="flex items-center px-3 text-[11px] italic text-muted-foreground"
            style={{ height: ERD_LAYOUT.rowHeight }}
          >
            No columns yet
          </div>
        ) : (
          table.columns.map((col) => {
            const isPk = col.primaryKey;
            const isFk = fkSet.has(col.name.toLowerCase());
            return (
              <div
                className={`group/row relative flex cursor-pointer items-center justify-between gap-2 px-3 text-[11px] last:rounded-b-[11px] hover:bg-accent/45 ${
                  isPk || isFk ? "bg-muted/20" : ""
                }`}
                key={col.name}
                onClick={(event) => {
                  event.stopPropagation();
                  selectTable(table.name, col.name);
                }}
                style={{ height: ERD_LAYOUT.rowHeight }}
              >
                <Handle
                  className="!size-2.5 !border !border-primary/70 !bg-card !opacity-0 transition-opacity group-hover/node:!opacity-90 group-hover/row:!opacity-100"
                  id={`in-left:${col.name}`}
                  position={Position.Left}
                  style={{ top: "50%" }}
                  type="target"
                />
                <Handle
                  className="!size-2.5 !border !border-primary/70 !bg-primary/15 !opacity-0 transition-opacity group-hover/node:!opacity-90 group-hover/row:!opacity-100"
                  id={`out-left:${col.name}`}
                  position={Position.Left}
                  style={{ top: "50%" }}
                  type="source"
                />
                <Handle
                  className="!size-2.5 !border !border-primary/70 !bg-card !opacity-0 transition-opacity group-hover/node:!opacity-90 group-hover/row:!opacity-100"
                  id={`in-right:${col.name}`}
                  position={Position.Right}
                  style={{ top: "50%" }}
                  type="target"
                />
                <Handle
                  className="!size-2.5 !border !border-primary/70 !bg-primary/15 !opacity-0 transition-opacity group-hover/node:!opacity-90 group-hover/row:!opacity-100"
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
                  {col.unique && !isPk ? (
                    <span className="rounded bg-primary/10 px-1 py-0.5 font-mono text-[9px] font-semibold text-primary">
                      UQ
                    </span>
                  ) : null}
                  {!col.nullable ? (
                    <span className="rounded bg-muted px-1 py-0.5 font-mono text-[9px] text-muted-foreground">NN</span>
                  ) : null}
                  <span className="max-w-[78px] truncate font-mono text-[10px] text-muted-foreground">{col.type}</span>
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function ErdRelationEdge(props: EdgeProps<ErdRelationEdgeType>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data } = props;
  const { removeRelation } = useContext(CanvasInteractionContext);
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

  const startIsOne = relation?.cardinality === "1:1" || relation?.cardinality === "1:N";
  const endIsOne = relation?.cardinality === "1:1" || relation?.cardinality === "N:1";
  const markerStart = startIsOne
    ? isHighlighted
      ? "url(#erd-one-active)"
      : "url(#erd-one-muted)"
    : isHighlighted
      ? "url(#erd-crow-active)"
      : "url(#erd-crow-muted)";
  const markerEnd = endIsOne
    ? isHighlighted
      ? "url(#erd-one-active)"
      : "url(#erd-one-muted)"
    : isHighlighted
      ? "url(#erd-crow-active)"
      : "url(#erd-crow-muted)";

  return (
    <g
      className="transition-opacity duration-150"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{ opacity: isDimmed ? 0.18 : isHighlighted ? 1 : 0.74 }}
    >
      <path d={edgePath} fill="none" stroke="transparent" strokeWidth={16} />
      <BaseEdge
        id={id}
        markerEnd={markerEnd}
        markerStart={markerStart}
        path={edgePath}
        style={{
          stroke: strokeColor,
          strokeWidth: isHighlighted ? 2 : 1.5,
        }}
      />
      {relation && isHighlighted ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan flex items-center gap-1.5 rounded-md border border-primary/40 bg-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground shadow-sm"
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: "all",
            }}
          >
            <span className="rounded bg-primary/10 px-1 text-[9px] font-semibold text-primary">
              {relation.cardinality}
            </span>
            <span>{`${relation.fromColumn} → ${relation.toTable}.${relation.toColumn}`}</span>
            <button
              aria-label={`Remove relationship ${relation.fromTable}.${relation.fromColumn} to ${relation.toTable}.${relation.toColumn}`}
              className="ml-0.5 inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              onClick={(event) => {
                event.stopPropagation();
                removeRelation(relation.id);
              }}
              type="button"
            >
              <X className="size-2.5" />
            </button>
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </g>
  );
}

const NODE_TYPES = { erdTable: ErdTableNode };
const EDGE_TYPES = { erdRelation: ErdRelationEdge };

function buildEdgesForPositions(
  relations: readonly RelationDef[],
  positions: Readonly<Record<string, NodePosition>>,
  selectedTable: string | null,
): ErdRelationEdgeType[] {
  return relations.map((rel) => {
    const srcPos = positions[rel.fromTable];
    const dstPos = positions[rel.toTable];
    const goRight = !srcPos || !dstPos || dstPos.x >= srcPos.x;

    const isHighlighted = selectedTable !== null && (rel.fromTable === selectedTable || rel.toTable === selectedTable);
    const isDimmed = selectedTable !== null && !isHighlighted;

    return {
      id: rel.id,
      type: "erdRelation",
      source: rel.fromTable,
      target: rel.toTable,
      sourceHandle: `${goRight ? "out-right" : "out-left"}:${rel.fromColumn}`,
      targetHandle: `${goRight ? "in-left" : "in-right"}:${rel.toColumn}`,
      zIndex: isHighlighted ? 10 : 1,
      data: {
        relation: rel,
        isHighlighted,
        isDimmed,
      },
    };
  });
}

interface ErdCanvasProps {
  readonly graph: SchemaGraph;
  readonly positions: Readonly<Record<string, NodePosition>>;
  readonly selectedTable: string | null;
  readonly onSelectTable: (tableName: string | null, columnName?: string) => void;
  readonly onPositionsChange: (next: Record<string, NodePosition>) => void;
  readonly onAutoLayout: () => void;
  readonly onConnectColumns: (fromTable: string, fromCol: string, toTable: string, toCol: string) => void;
  readonly onRemoveRelation: (relationId: string) => void;
  readonly onOpenAddColumn: (tableName: string) => void;
  readonly layoutVersion: number;
}

function ErdCanvasInner({
  graph,
  positions,
  selectedTable,
  onSelectTable,
  onPositionsChange,
  onAutoLayout,
  onConnectColumns,
  onRemoveRelation,
  onOpenAddColumn,
  layoutVersion,
}: ErdCanvasProps) {
  const reactFlow = useReactFlow();
  const { zoom } = useViewport();
  const [showMiniMap, setShowMiniMap] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(max-width: 767.98px)").matches) {
      setShowMiniMap(false);
    }
  }, []);
  const [nodes, setNodes, onNodesChange] = useNodesState<ErdTableNodeType>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<ErdRelationEdgeType>([]);

  const neighbors = new Set<string>();
  if (selectedTable) {
    neighbors.add(selectedTable);
    for (const rel of graph.relations) {
      if (rel.fromTable === selectedTable) neighbors.add(rel.toTable);
      if (rel.toTable === selectedTable) neighbors.add(rel.fromTable);
    }
  }

  // Sync nodes & edges when graph, positions, or selection change
  useEffect(() => {
    const fkMap = new Map<string, Set<string>>();
    for (const table of graph.tables) {
      const set = new Set<string>();
      for (const col of table.columns) {
        if (col.references) set.add(col.name.toLowerCase());
      }
      fkMap.set(table.name.toLowerCase(), set);
    }
    for (const rel of graph.relations) {
      const set = fkMap.get(rel.fromTable.toLowerCase());
      if (set) set.add(rel.fromColumn.toLowerCase());
    }

    const nextNodes: ErdTableNodeType[] = graph.tables.map((table) => {
      const pos = positions[table.name] ?? { x: 40, y: 40 };
      const isSelected = selectedTable === table.name;
      const isNeighbor = selectedTable !== null && !isSelected && neighbors.has(table.name);
      const isDimmed = selectedTable !== null && !neighbors.has(table.name);
      return {
        id: table.name,
        type: "erdTable",
        position: pos,
        data: {
          table,
          fkColumns: [...(fkMap.get(table.name.toLowerCase()) ?? [])],
          isSelected,
          isNeighbor,
          isDimmed,
        },
      };
    });

    setNodes(nextNodes);
    setEdges(buildEdgesForPositions(graph.relations, positions, selectedTable));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, positions, selectedTable]);

  // Fit view when layout version changes (template change or explicit Auto-Layout)
  useEffect(() => {
    if (graph.tables.length === 0) return;
    const timer = window.setTimeout(() => {
      void reactFlow.fitView({ padding: 0.16, duration: 240 });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [layoutVersion, reactFlow, graph.tables.length]);

  function handleNodeDragStop(_event: unknown, draggedNode: ErdTableNodeType) {
    onPositionsChange({
      ...positions,
      [draggedNode.id]: { x: Math.round(draggedNode.position.x), y: Math.round(draggedNode.position.y) },
    });
  }

  function handleConnect(connection: Connection) {
    if (!connection.source || !connection.target) return;
    const fromCol = parseColumnHandle(connection.sourceHandle);
    const toCol = parseColumnHandle(connection.targetHandle);
    if (!fromCol || !toCol) return;
    if (connection.source === connection.target && fromCol === toCol) return;
    onConnectColumns(connection.source, fromCol, connection.target, toCol);
  }

  return (
    <CanvasInteractionContext.Provider
      value={{
        selectTable: (tableName, colName) => onSelectTable(tableName, colName),
        openAddColumn: onOpenAddColumn,
        removeRelation: onRemoveRelation,
      }}
    >
      <div
        className={
          fullscreen
            ? "fixed inset-0 z-50 h-full w-full min-w-0 bg-[#fcfcfd]"
            : "relative h-full min-h-[420px] w-full min-w-0 bg-[#fcfcfd] md:min-h-0"
        }
      >
        {graph.tables.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <Database aria-hidden="true" className="size-8 text-muted-foreground/60" />
            <Strong className="text-sm">No tables in diagram yet</Strong>
            <Muted className="max-w-sm text-xs">
              Paste SQL DDL, DBML, or Prisma schema in the editor, pick a starter template, or click + Table to create
              your first entity.
            </Muted>
          </div>
        ) : (
          <ReactFlow
            className="light bg-[#fcfcfd]"
            edges={edges}
            edgeTypes={EDGE_TYPES}
            fitView
            fitViewOptions={{ padding: 0.16 }}
            maxZoom={2}
            minZoom={0.25}
            nodes={nodes}
            nodeTypes={NODE_TYPES}
            onConnect={handleConnect}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={handleNodeDragStop}
            onNodesChange={onNodesChange}
            onPaneClick={() => onSelectTable(null)}
            proOptions={{ hideAttribution: true }}
            style={LIGHT_CANVAS_STYLE}
          >
            {/* Crow's foot & one-bar SVG markers */}
            <svg aria-hidden="true" className="pointer-events-none absolute size-0">
              <defs>
                <marker
                  id="erd-crow-muted"
                  markerHeight="10"
                  markerWidth="10"
                  orient="auto-start-reverse"
                  refX="10"
                  refY="6"
                  viewBox="0 0 12 12"
                >
                  <path
                    d="M 1 2 L 10 6 L 1 10 M 10 2 L 10 10"
                    fill="none"
                    stroke="var(--muted-foreground)"
                    strokeLinecap="round"
                    strokeWidth="1.4"
                  />
                </marker>
                <marker
                  id="erd-crow-active"
                  markerHeight="10"
                  markerWidth="10"
                  orient="auto-start-reverse"
                  refX="10"
                  refY="6"
                  viewBox="0 0 12 12"
                >
                  <path
                    d="M 1 2 L 10 6 L 1 10 M 10 2 L 10 10"
                    fill="none"
                    stroke="var(--primary)"
                    strokeLinecap="round"
                    strokeWidth="1.6"
                  />
                </marker>
                <marker
                  id="erd-one-muted"
                  markerHeight="10"
                  markerWidth="10"
                  orient="auto-start-reverse"
                  refX="10"
                  refY="6"
                  viewBox="0 0 12 12"
                >
                  <path
                    d="M 7 2 L 7 10 M 10 2 L 10 10"
                    fill="none"
                    stroke="var(--muted-foreground)"
                    strokeLinecap="round"
                    strokeWidth="1.4"
                  />
                </marker>
                <marker
                  id="erd-one-active"
                  markerHeight="10"
                  markerWidth="10"
                  orient="auto-start-reverse"
                  refX="10"
                  refY="6"
                  viewBox="0 0 12 12"
                >
                  <path
                    d="M 7 2 L 7 10 M 10 2 L 10 10"
                    fill="none"
                    stroke="var(--primary)"
                    strokeLinecap="round"
                    strokeWidth="1.6"
                  />
                </marker>
              </defs>
            </svg>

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
                nodeColor={(node) => (node.id === selectedTable ? "#2563eb" : "#94a3b8")}
                pannable
                position="bottom-right"
                zoomable
              />
            ) : null}
          </ReactFlow>
        )}

        <CanvasTopBar
          fullscreen={fullscreen}
          onFullscreenChange={setFullscreen}
          summary={
            <>
              <span className="font-medium text-foreground tabular-nums">
                {`${graph.tables.length} ${graph.tables.length === 1 ? "table" : "tables"}`}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {graph.relations.length === 0
                  ? "0 relations"
                  : `${graph.relations.length} ${graph.relations.length === 1 ? "relation" : "relations"}`}
              </span>
              <span aria-hidden="true" className="hidden sm:inline">
                ·
              </span>
              <Caption className="hidden text-muted-foreground sm:inline">
                Click to focus · Drag handles to link
              </Caption>
            </>
          }
        />

        <CanvasBottomHud
          fitViewTooltip="Fit all tables into view"
          minimap={{ active: showMiniMap, onToggle: () => setShowMiniMap((current) => !current) }}
          onAutoLayout={onAutoLayout}
          onFitView={() => void reactFlow.fitView({ padding: 0.16, duration: 200 })}
          onZoomIn={() => void reactFlow.zoomIn({ duration: 150 })}
          onZoomOut={() => void reactFlow.zoomOut({ duration: 150 })}
          zoom={zoom}
        />
      </div>
    </CanvasInteractionContext.Provider>
  );
}

interface DraftColumnRow {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly primaryKey: boolean;
  readonly notNull: boolean;
  readonly unique: boolean;
  readonly defaultValue: string;
  readonly references: string;
}

const COLUMN_TYPE_OPTIONS = [
  "uuid",
  "serial",
  "bigserial",
  "integer",
  "bigint",
  "varchar(120)",
  "text",
  "boolean",
  "numeric(10,2)",
  "timestamptz",
  "date",
  "jsonb",
] as const;

let draftColSeq = 1;

function createDraftColumn(partial?: Partial<DraftColumnRow>): DraftColumnRow {
  draftColSeq += 1;
  return {
    id: `draft_col_${draftColSeq}`,
    name: "",
    type: "varchar(120)",
    primaryKey: false,
    notNull: true,
    unique: false,
    defaultValue: "",
    references: "",
    ...partial,
  };
}

function createInitialDraftColumns(): DraftColumnRow[] {
  return [
    createDraftColumn({ name: "id", type: "uuid", primaryKey: true, notNull: true }),
    createDraftColumn({ name: "name", type: "varchar(120)", primaryKey: false, notNull: true }),
  ];
}

export default function ErdStudioWorkspace(props: WorkspaceProps) {
  const defaultTemplate = STARTER_TEMPLATES[0];
  const hasSeededRef = useRef(false);

  // Seed default SaaS Multi-Tenant schema on first open when input is empty
  useEffect(() => {
    if (hasSeededRef.current) return;
    hasSeededRef.current = true;
    if (!props.input.text.trim() && !props.hasSavedSnapshot) {
      const seeded = { ...props.input, text: defaultTemplate.source };
      if (props.onSeedBaseline) props.onSeedBaseline(seeded);
      else props.onInputChange(seeded);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeSource = props.input.text.trim() ? props.input.text : defaultTemplate.source;

  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(defaultTemplate.id);
  const [formatOption, setFormatOption] = useState<ParseFormatOption>("auto");
  const [exportTarget, setExportTarget] = useState<ExportTarget>("postgresql");
  const [showSvgPreview, setShowSvgPreview] = useState<boolean>(true);
  const [copiedExport, setCopiedExport] = useState<boolean>(false);
  const [exportingPng, setExportingPng] = useState<boolean>(false);

  const [selectedTableName, setSelectedTableName] = useState<string | null>(null);
  const [showLintDrawer, setShowLintDrawer] = useState<boolean>(false);
  const [showAddTableDialog, setShowAddTableDialog] = useState<boolean>(false);
  const [newTableName, setNewTableName] = useState<string>("");
  const [newTableColumns, setNewTableColumns] = useState<DraftColumnRow[]>(() => createInitialDraftColumns());

  // Quick Add Column fields in inspector
  const [addColName, setAddColName] = useState<string>("");
  const [addColType, setAddColType] = useState<string>("varchar(120)");
  const [addColNotNull, setAddColNotNull] = useState<boolean>(true);
  const [addColUnique, setAddColUnique] = useState<boolean>(false);
  const [addColPk, setAddColPk] = useState<boolean>(false);

  // Canvas node positions + layout trigger counter
  const [nodePositions, setNodePositions] = useState<Record<string, NodePosition>>({});
  const [layoutVersion, setLayoutVersion] = useState<number>(0);

  // Live in-browser PostgreSQL sandbox state
  const sandboxRef = useRef<SchemaSandboxSession | null>(null);
  const [sandboxBusy, setSandboxBusy] = useState<"boot" | "seed" | "query" | null>(null);
  const [bootResult, setBootResult] = useState<SandboxBootResult | null>(null);
  const [seedResult, setSeedResult] = useState<SandboxSeedResult | null>(null);
  const [sandboxQuery, setSandboxQuery] = useState<string>(defaultTemplate.sampleQuery);
  const sandboxQueryRef = useRef<string>(defaultTemplate.sampleQuery);
  const [queryResult, setQueryResult] = useState<SandboxQueryResult | null>(null);

  function updateSandboxQuery(next: string) {
    sandboxQueryRef.current = next;
    setSandboxQuery(next);
  }

  useEffect(() => {
    return () => {
      void sandboxRef.current?.close();
    };
  }, []);

  const parsed = parseSchema(activeSource, formatOption);
  const graph = parsed.graph;
  const lintIssues: LintIssue[] = lintSchema(graph);
  const lintErrorCount = lintIssues.filter((i) => i.severity === "error").length;

  // Ensure every table has a deterministic position (preserving user-dragged positions)
  const autoLayout = computeGridLayout(graph);
  const effectivePositions: Record<string, NodePosition> = {};
  for (const table of graph.tables) {
    effectivePositions[table.name] = nodePositions[table.name] ?? autoLayout[table.name] ?? { x: 40, y: 40 };
  }

  const selectedTableObj = selectedTableName ? (graph.tables.find((t) => t.name === selectedTableName) ?? null) : null;

  function applyGraphEdit(nextGraph: SchemaGraph, notice: string) {
    const syncedDbml = generateDbml(nextGraph);
    setFormatOption("auto");
    props.onInputChange({ ...props.input, text: syncedDbml });
    toast.success(notice);
  }

  function handleFormatChange(next: ParseFormatOption) {
    setFormatOption(next);
    if (next !== "auto" && next !== parsed.format && graph.tables.length > 0) {
      const converted =
        next === "prisma"
          ? generatePrismaSchema(graph)
          : next === "dbml"
            ? generateDbml(graph)
            : generatePostgresDdl(graph);
      props.onInputChange({ ...props.input, text: converted });
    }
  }

  function handleSelectTemplate(templateId: string) {
    const tpl = STARTER_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    setSelectedTemplateId(tpl.id);
    setFormatOption("auto");
    setSelectedTableName(null);
    setNodePositions({});
    setLayoutVersion((v) => v + 1);
    setBootResult(null);
    setSeedResult(null);
    setQueryResult(null);
    updateSandboxQuery(tpl.sampleQuery);
    props.onInputChange({ ...props.input, text: tpl.source });
  }

  function handleAutoLayout() {
    setNodePositions(computeGridLayout(graph));
    setLayoutVersion((v) => v + 1);
  }

  function updateDraftColumn(id: string, patch: Partial<DraftColumnRow>) {
    setNewTableColumns((prev) =>
      prev.map((col) => {
        if (col.id !== id) return col;
        const next = { ...col, ...patch };
        if (next.primaryKey) next.notNull = true;
        return next;
      }),
    );
  }

  function removeDraftColumn(id: string) {
    setNewTableColumns((prev) => (prev.length <= 1 ? prev : prev.filter((col) => col.id !== id)));
  }

  function addDraftTimestamps() {
    setNewTableColumns((prev) => {
      const existing = new Set(prev.map((c) => c.name.trim().toLowerCase()));
      const additions: DraftColumnRow[] = [];
      if (!existing.has("created_at")) {
        additions.push(
          createDraftColumn({ name: "created_at", type: "timestamptz", notNull: true, defaultValue: "now()" }),
        );
      }
      if (!existing.has("updated_at")) {
        additions.push(
          createDraftColumn({ name: "updated_at", type: "timestamptz", notNull: true, defaultValue: "now()" }),
        );
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  }

  const fkReferenceOptions: { readonly value: string; readonly label: string; readonly type: string }[] = [];
  for (const tbl of graph.tables) {
    const sortedCols = [...tbl.columns].sort((a, b) => Number(b.primaryKey) - Number(a.primaryKey));
    for (const col of sortedCols) {
      if (col.primaryKey || col.unique) {
        fkReferenceOptions.push({
          value: `${tbl.name}.${col.name}`,
          label: `${tbl.name}.${col.name}`,
          type: col.type,
        });
      }
    }
  }

  function handleCreateTable() {
    const cleanName = newTableName.trim().replace(/[^a-zA-Z0-9_]/g, "_");
    if (!cleanName) {
      toast.error("Enter a table name first.");
      return;
    }
    if (graph.tables.some((t) => t.name.toLowerCase() === cleanName.toLowerCase())) {
      toast.error(`Table "${cleanName}" already exists.`);
      return;
    }

    const columns: ColumnDef[] = [];
    const newRelations: RelationDef[] = [];
    const seenCols = new Set<string>();

    for (const row of newTableColumns) {
      const cleanCol = row.name.trim().replace(/[^a-zA-Z0-9_]/g, "_");
      if (!cleanCol) continue;
      const lower = cleanCol.toLowerCase();
      if (seenCols.has(lower)) {
        toast.error(`Duplicate column name "${cleanCol}" in "${cleanName}".`);
        return;
      }
      seenCols.add(lower);

      let refTarget: { readonly table: string; readonly column: string } | undefined;
      if (row.references) {
        const dotIdx = row.references.indexOf(".");
        if (dotIdx > 0 && dotIdx < row.references.length - 1) {
          refTarget = {
            table: row.references.slice(0, dotIdx),
            column: row.references.slice(dotIdx + 1),
          };
        }
      }

      columns.push({
        name: cleanCol,
        type: row.type.trim() || "text",
        primaryKey: row.primaryKey,
        nullable: row.primaryKey ? false : !row.notNull,
        unique: row.unique,
        ...(row.defaultValue.trim() ? { defaultValue: row.defaultValue.trim() } : {}),
        ...(refTarget ? { references: refTarget } : {}),
      });

      if (refTarget) {
        const relId = makeRelationId(cleanName, cleanCol, refTarget.table, refTarget.column);
        newRelations.push({
          id: relId,
          fromTable: cleanName,
          fromColumn: cleanCol,
          toTable: refTarget.table,
          toColumn: refTarget.column,
          cardinality: row.primaryKey || row.unique ? "1:1" : "N:1",
        });
      }
    }

    if (columns.length === 0) {
      toast.error("Add at least one column with a name.");
      return;
    }

    const nextGraph: SchemaGraph = {
      ...graph,
      tables: [...graph.tables, { name: cleanName, columns, indexes: [] }],
      relations: [...graph.relations, ...newRelations],
    };

    setShowAddTableDialog(false);
    setNewTableName("");
    setNewTableColumns(createInitialDraftColumns());
    setSelectedTableName(cleanName);
    setNodePositions(computeGridLayout(nextGraph));
    setLayoutVersion((v) => v + 1);
    applyGraphEdit(
      nextGraph,
      `Added table "${cleanName}" (${columns.length} ${columns.length === 1 ? "column" : "columns"}) and synced DBML source.`,
    );
  }

  function handleAddColumnToTable(tableName: string) {
    const cleanCol = addColName.trim().replace(/[^a-zA-Z0-9_]/g, "_");
    if (!cleanCol) {
      toast.error("Enter a column name.");
      return;
    }
    const target = graph.tables.find((t) => t.name === tableName);
    if (!target) return;
    if (target.columns.some((c) => c.name.toLowerCase() === cleanCol.toLowerCase())) {
      toast.error(`Column "${cleanCol}" already exists on "${tableName}".`);
      return;
    }

    const nextCol: ColumnDef = {
      name: cleanCol,
      type: addColType.trim() || "text",
      primaryKey: addColPk,
      nullable: addColPk ? false : !addColNotNull,
      unique: addColUnique,
    };

    const nextGraph: SchemaGraph = {
      ...graph,
      tables: graph.tables.map((t) => (t.name === tableName ? { ...t, columns: [...t.columns, nextCol] } : t)),
    };
    setAddColName("");
    setAddColPk(false);
    setAddColUnique(false);
    applyGraphEdit(nextGraph, `Added column "${tableName}.${cleanCol}".`);
  }

  function handleToggleColumnFlag(tableName: string, colName: string, flag: "primaryKey" | "nullable" | "unique") {
    const nextGraph: SchemaGraph = {
      ...graph,
      tables: graph.tables.map((t) => {
        if (t.name !== tableName) return t;
        return {
          ...t,
          columns: t.columns.map((c) => {
            if (c.name !== colName) return c;
            if (flag === "primaryKey") {
              const nextPk = !c.primaryKey;
              return { ...c, primaryKey: nextPk, nullable: nextPk ? false : c.nullable };
            }
            if (flag === "nullable") {
              return { ...c, nullable: c.primaryKey ? false : !c.nullable };
            }
            return { ...c, unique: !c.unique };
          }),
        };
      }),
    };
    applyGraphEdit(nextGraph, `Updated "${tableName}.${colName}".`);
  }

  function handleRemoveColumn(tableName: string, colName: string) {
    const nextGraph: SchemaGraph = {
      ...graph,
      tables: graph.tables.map((t) =>
        t.name === tableName ? { ...t, columns: t.columns.filter((c) => c.name !== colName) } : t,
      ),
      relations: graph.relations.filter(
        (r) =>
          !(r.fromTable === tableName && r.fromColumn === colName) &&
          !(r.toTable === tableName && r.toColumn === colName),
      ),
    };
    applyGraphEdit(nextGraph, `Removed column "${tableName}.${colName}".`);
  }

  function handleDeleteTable(tableName: string) {
    const nextGraph: SchemaGraph = {
      ...graph,
      tables: graph.tables.filter((t) => t.name !== tableName),
      relations: graph.relations.filter((r) => r.fromTable !== tableName && r.toTable !== tableName),
    };
    setSelectedTableName(null);
    applyGraphEdit(nextGraph, `Deleted table "${tableName}".`);
  }

  function handleConnectColumns(fromTable: string, fromCol: string, toTable: string, toCol: string) {
    const relId = makeRelationId(fromTable, fromCol, toTable, toCol);
    if (graph.relations.some((r) => r.id === relId)) {
      toast.info(`Relationship ${fromTable}.${fromCol} → ${toTable}.${toCol} already exists.`);
      return;
    }

    const fromTableDef = graph.tables.find((t) => t.name === fromTable);
    const fromColDef = fromTableDef?.columns.find((c) => c.name === fromCol);
    const isOneToOne = Boolean(fromColDef?.unique || fromColDef?.primaryKey);

    const nextGraph: SchemaGraph = {
      ...graph,
      tables: graph.tables.map((t) =>
        t.name !== fromTable
          ? t
          : {
              ...t,
              columns: t.columns.map((c) =>
                c.name === fromCol ? { ...c, references: { table: toTable, column: toCol } } : c,
              ),
            },
      ),
      relations: [
        ...graph.relations,
        {
          id: relId,
          fromTable,
          fromColumn: fromCol,
          toTable,
          toColumn: toCol,
          cardinality: isOneToOne ? "1:1" : "N:1",
        },
      ],
    };

    applyGraphEdit(nextGraph, `Linked ${fromTable}.${fromCol} → ${toTable}.${toCol}.`);
  }

  function handleRemoveRelation(relationId: string) {
    const targetRel = graph.relations.find((r) => r.id === relationId);
    if (!targetRel) return;
    const nextGraph: SchemaGraph = {
      ...graph,
      tables: graph.tables.map((t) =>
        t.name !== targetRel.fromTable
          ? t
          : {
              ...t,
              columns: t.columns.map((c) => (c.name === targetRel.fromColumn ? { ...c, references: undefined } : c)),
            },
      ),
      relations: graph.relations.filter((r) => r.id !== relationId),
    };
    applyGraphEdit(nextGraph, `Removed relationship ${targetRel.fromTable}.${targetRel.fromColumn}.`);
  }

  function handleDownloadSvg() {
    const svg = generateErdSvg(graph, effectivePositions);
    downloadResultContent(svg, "image/svg+xml;charset=utf-8", "erd-diagram.svg");
    toast.success("Downloaded SVG diagram.");
  }

  async function handleDownloadPng() {
    if (exportingPng) return;
    setExportingPng(true);
    try {
      const svg = generateErdSvg(graph, effectivePositions);
      const blob = await renderSvgToPngBlob(svg, 2);
      downloadBlob(blob, "erd-diagram.png");
      toast.success("Downloaded high-resolution PNG diagram.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export PNG.");
    } finally {
      setExportingPng(false);
    }
  }

  const activeExportMeta = EXPORT_TARGETS.find((t) => t.id === exportTarget) ?? EXPORT_TARGETS[0];
  const exportedCode = generateCode(graph, exportTarget, effectivePositions);

  async function handleCopyExport() {
    try {
      await navigator.clipboard.writeText(exportedCode);
      setCopiedExport(true);
      toast.success(`Copied ${activeExportMeta.label} output.`);
      window.setTimeout(() => setCopiedExport(false), 1800);
    } catch {
      toast.error("Could not access the clipboard.");
    }
  }

  function handleDownloadExport() {
    downloadResultContent(exportedCode, activeExportMeta.mimeType, activeExportMeta.fileName);
    toast.success(`Downloaded ${activeExportMeta.fileName}.`);
  }

  async function handleBootSandbox() {
    setSandboxBusy("boot");
    setSeedResult(null);
    setQueryResult(null);
    try {
      sandboxRef.current ??= new SchemaSandboxSession();
      const res = await sandboxRef.current.bootSchema(graph);
      setBootResult(res);
      if (res.ok) {
        toast.success(res.summary);
        if (!sandboxQueryRef.current.trim()) {
          updateSandboxQuery(generateDefaultSampleQuery(graph));
        }
      } else {
        toast.error(res.summary);
      }
    } finally {
      setSandboxBusy(null);
    }
  }

  async function handleSeedSandbox() {
    setSandboxBusy("seed");
    try {
      sandboxRef.current ??= new SchemaSandboxSession();
      if (!sandboxRef.current.isBootedFor(graph)) {
        const booted = await sandboxRef.current.bootSchema(graph);
        setBootResult(booted);
        if (!booted.ok) {
          toast.error(booted.summary);
          return;
        }
      }
      const res = await sandboxRef.current.seedSampleData(graph, 3);
      setSeedResult(res);
      if (res.ok) {
        toast.success(`Inserted ${res.rowsInserted} sample rows across ${res.statementsRun} tables.`);
        let queryToRun = sandboxQueryRef.current.trim();
        if (!queryToRun) {
          queryToRun = generateDefaultSampleQuery(graph);
          updateSandboxQuery(queryToRun);
        }
        let qRes = await sandboxRef.current.runQuery(queryToRun);
        if (!qRes.ok && /relation .* does not exist/i.test(qRes.error?.message ?? "")) {
          const fallbackQuery = generateDefaultSampleQuery(graph);
          updateSandboxQuery(fallbackQuery);
          qRes = await sandboxRef.current.runQuery(fallbackQuery);
        }
        setQueryResult(qRes);
      } else if (res.error) {
        toast.error(`Seed error at line ${res.error.line}: ${res.error.message}`);
      }
    } finally {
      setSandboxBusy(null);
    }
  }

  async function handleRunSandboxQuery(sqlOverride?: string) {
    if (sandboxBusy !== null) return;
    const queryText = (sqlOverride ?? sandboxQueryRef.current).trim();
    if (!queryText) return;
    setSandboxBusy("query");
    try {
      sandboxRef.current ??= new SchemaSandboxSession();
      if (!sandboxRef.current.isBootedFor(graph)) {
        const booted = await sandboxRef.current.bootSchema(graph);
        setBootResult(booted);
        if (!booted.ok) {
          toast.error(booted.summary);
          return;
        }
      }
      const res = await sandboxRef.current.runQuery(queryText);
      setQueryResult(res);
      if (!res.ok && res.error) {
        toast.error(`Query error at line ${res.error.line}: ${res.error.message}`);
      }
    } finally {
      setSandboxBusy(null);
    }
  }

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex h-full min-h-[540px] w-full min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
        {/* Compact Top Toolbar (uniform h-8 controls, single row at 1280×720) */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border bg-muted/30 px-3 py-1.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 md:flex-initial">
            <div className="min-w-0 flex-1 md:w-[172px] md:flex-none md:shrink-0">
              <Select
                aria-label="Starter schema template"
                onChange={(event) => handleSelectTemplate(event.target.value)}
                size="sm"
                value={selectedTemplateId}
              >
                {STARTER_TEMPLATES.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} ({tpl.format.toUpperCase()})
                  </option>
                ))}
              </Select>
            </div>

            <div className="max-w-full overflow-x-auto">
              <Tabs onValueChange={(val) => setViewMode(val as ViewMode)} value={viewMode}>
                <TabsList className="h-8" variant="segmented">
                  <TabsTrigger className="h-6 px-2 text-xs md:px-2.5" value="split">
                    Split
                  </TabsTrigger>
                  <TabsTrigger className="h-6 px-2 text-xs md:px-2.5" value="canvas">
                    Canvas
                  </TabsTrigger>
                  <TabsTrigger className="h-6 px-2 text-xs md:px-2.5" value="export">
                    Export
                  </TabsTrigger>
                  <TabsTrigger className="h-6 px-2 text-xs md:px-2.5" value="sandbox">
                    Live SQL Sandbox
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Popover.Root onOpenChange={setShowAddTableDialog} open={showAddTableDialog}>
              <Popover.Trigger asChild>
                <Button size="sm" type="button" variant="outline">
                  <Plus className="size-3.5" />
                  <span>Table</span>
                </Button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  className="z-50 w-[520px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card shadow-[0_8px_24px_rgba(0,0,0,0.08)] outline-none"
                  sideOffset={8}
                >
                  {/* Header */}
                  <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Table2 aria-hidden="true" className="size-4 text-muted-foreground" />
                      <Strong className="text-sm font-medium text-foreground">New table</Strong>
                    </div>
                    <Button
                      aria-label="Close new table popover"
                      onClick={() => setShowAddTableDialog(false)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <X aria-hidden="true" className="size-4" />
                    </Button>
                  </div>

                  {/* Body */}
                  <div className="space-y-4 p-4">
                    <div>
                      <Caption className="mb-1.5 block text-xs font-medium text-muted-foreground">Table name</Caption>
                      <Input
                        autoFocus
                        code
                        onChange={(e) => setNewTableName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleCreateTable();
                        }}
                        placeholder="invoices"
                        size="sm"
                        value={newTableName}
                      />
                    </div>

                    <div>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Caption className="text-xs font-medium text-muted-foreground">Columns</Caption>
                          <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            {newTableColumns.length}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button onClick={addDraftTimestamps} size="xs" type="button" variant="ghost">
                            <Plus aria-hidden="true" className="size-3.5" />
                            <span>Timestamps</span>
                          </Button>
                          <Button
                            onClick={() => setNewTableColumns((prev) => [...prev, createDraftColumn()])}
                            size="xs"
                            type="button"
                            variant="outline"
                          >
                            <Plus aria-hidden="true" className="size-3.5" />
                            <span>Add column</span>
                          </Button>
                        </div>
                      </div>

                      {/* Hairline-divided column list (no nested card boxes) */}
                      <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-card">
                        {newTableColumns.map((col, idx) => (
                          <div className="space-y-2 px-3 py-2.5 transition-colors hover:bg-muted/20" key={col.id}>
                            <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
                              <div className="min-w-0 flex-1">
                                <Input
                                  aria-label={`Column ${idx + 1} name`}
                                  code
                                  onChange={(e) => updateDraftColumn(col.id, { name: e.target.value })}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") handleCreateTable();
                                  }}
                                  placeholder={`column_${idx + 1}`}
                                  size="xs"
                                  value={col.name}
                                />
                              </div>

                              <div className="w-32 shrink-0">
                                <Select
                                  aria-label={`Column ${idx + 1} type`}
                                  onChange={(e) => updateDraftColumn(col.id, { type: e.target.value })}
                                  size="xs"
                                  value={col.type}
                                >
                                  {!COLUMN_TYPE_OPTIONS.includes(col.type as (typeof COLUMN_TYPE_OPTIONS)[number]) ? (
                                    <option value={col.type}>{col.type}</option>
                                  ) : null}
                                  {COLUMN_TYPE_OPTIONS.map((typeOpt) => (
                                    <option key={typeOpt} value={typeOpt}>
                                      {typeOpt}
                                    </option>
                                  ))}
                                </Select>
                              </div>

                              {/* Quiet segmented constraint strip (keeps solid cobalt reserved for primary CTA) */}
                              <div
                                aria-label={`Column ${idx + 1} constraints`}
                                className="flex h-7 shrink-0 items-center rounded-md bg-muted/70 p-0.5"
                                role="group"
                              >
                                <button
                                  aria-label={`Toggle primary key for column ${idx + 1}`}
                                  aria-pressed={col.primaryKey}
                                  className={`h-6 rounded-[4px] px-1.5 font-mono text-[11px] font-medium transition-colors ${
                                    col.primaryKey
                                      ? "bg-card text-primary shadow-2xs ring-1 ring-border"
                                      : "text-muted-foreground hover:text-foreground"
                                  }`}
                                  onClick={() => updateDraftColumn(col.id, { primaryKey: !col.primaryKey })}
                                  type="button"
                                >
                                  PK
                                </button>
                                <button
                                  aria-label={`Toggle not null for column ${idx + 1}`}
                                  aria-pressed={col.notNull || col.primaryKey}
                                  className={`h-6 rounded-[4px] px-1.5 font-mono text-[11px] font-medium transition-colors ${
                                    col.notNull || col.primaryKey
                                      ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
                                      : "text-muted-foreground hover:text-foreground"
                                  }`}
                                  disabled={col.primaryKey}
                                  onClick={() => updateDraftColumn(col.id, { notNull: !col.notNull })}
                                  type="button"
                                >
                                  NN
                                </button>
                                <button
                                  aria-label={`Toggle unique for column ${idx + 1}`}
                                  aria-pressed={col.unique}
                                  className={`h-6 rounded-[4px] px-1.5 font-mono text-[11px] font-medium transition-colors ${
                                    col.unique
                                      ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
                                      : "text-muted-foreground hover:text-foreground"
                                  }`}
                                  onClick={() => updateDraftColumn(col.id, { unique: !col.unique })}
                                  type="button"
                                >
                                  UQ
                                </button>
                              </div>

                              <Button
                                aria-label={`Remove column ${idx + 1}`}
                                disabled={newTableColumns.length <= 1}
                                onClick={() => removeDraftColumn(col.id)}
                                size="icon-xs"
                                type="button"
                                variant="ghost"
                              >
                                <Trash2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                              </Button>
                            </div>

                            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                              <Input
                                aria-label={`Column ${idx + 1} default value`}
                                code
                                onChange={(e) => updateDraftColumn(col.id, { defaultValue: e.target.value })}
                                placeholder="Default value"
                                size="xs"
                                value={col.defaultValue}
                              />
                              <Select
                                aria-label={`Column ${idx + 1} foreign key reference`}
                                disabled={fkReferenceOptions.length === 0}
                                onChange={(e) => {
                                  const nextRef = e.target.value;
                                  const matched = fkReferenceOptions.find((opt) => opt.value === nextRef);
                                  updateDraftColumn(col.id, {
                                    references: nextRef,
                                    ...(matched ? { type: matched.type } : {}),
                                  });
                                }}
                                size="xs"
                                value={col.references}
                              >
                                <option value="">
                                  {fkReferenceOptions.length === 0 ? "No foreign key targets" : "No foreign key"}
                                </option>
                                {fkReferenceOptions.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {`Ref: ${opt.label}`}
                                  </option>
                                ))}
                              </Select>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/20 px-4 py-3">
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      {`${newTableColumns.filter((c) => c.name.trim()).length} columns · ${newTableColumns.filter((c) => c.references).length} FK`}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button onClick={() => setShowAddTableDialog(false)} size="sm" type="button" variant="ghost">
                        Cancel
                      </Button>
                      <Button onClick={handleCreateTable} size="sm" type="button">
                        Create table
                      </Button>
                    </div>
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button onClick={handleAutoLayout} size="sm" type="button" variant="outline">
                  <LayoutGrid className="size-3.5" />
                  <span className="hidden xl:inline">Auto-Layout</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Recompute clean layered ERD layout</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button onClick={handleDownloadSvg} size="sm" type="button" variant="outline">
                  <Download className="size-3.5" />
                  <span>SVG</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Download vector SVG diagram</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  disabled={exportingPng}
                  onClick={() => void handleDownloadPng()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <ImageIcon className="size-3.5" />
                  <span>PNG</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Download 2x crisp PNG diagram</TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* Main Body Surface */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {/* SPLIT / CANVAS MODE */}
          {viewMode === "split" || viewMode === "canvas" ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
              {/* Left Source Editor Pane (visible in Split mode) */}
              {viewMode === "split" ? (
                <div className="flex h-[280px] min-h-[240px] w-full shrink-0 flex-col border-b border-border bg-card md:h-auto md:min-h-0 md:w-[37%] md:min-w-[300px] md:max-w-[520px] md:border-r md:border-b-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-2.5 py-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <div className="w-[126px] shrink-0">
                        <Select
                          aria-label="Schema input format"
                          onChange={(event) => handleFormatChange(event.target.value as ParseFormatOption)}
                          size="xs"
                          value={formatOption}
                        >
                          <option value="auto">{`Auto (${parsed.format.toUpperCase()})`}</option>
                          <option value="sql">SQL DDL</option>
                          <option value="dbml">DBML</option>
                          <option value="prisma">Prisma</option>
                        </Select>
                      </div>
                      {parsed.warnings.length > 0 ? (
                        <span className="truncate font-mono text-[10px] font-medium text-warning">
                          {`${parsed.warnings.length} ${parsed.warnings.length === 1 ? "warn" : "warns"}`}
                        </span>
                      ) : null}
                    </div>

                    <button
                      aria-expanded={showLintDrawer}
                      className={`inline-flex h-6 items-center gap-1 rounded-full border px-2 font-caption text-[11px] font-semibold transition-colors ${
                        lintIssues.length === 0
                          ? "border-success/30 bg-success/10 text-success"
                          : lintErrorCount > 0
                            ? "border-destructive/30 bg-destructive/10 text-destructive"
                            : "border-warning/40 bg-warning/15 text-foreground"
                      }`}
                      onClick={() => setShowLintDrawer((prev) => !prev)}
                      type="button"
                    >
                      {lintIssues.length === 0 ? (
                        <CheckCircle2 className="size-3" />
                      ) : (
                        <AlertTriangle className="size-3" />
                      )}
                      <span>
                        {lintIssues.length === 0
                          ? "0 lint issues"
                          : `${lintIssues.length} lint ${lintIssues.length === 1 ? "issue" : "issues"}`}
                      </span>
                    </button>
                  </div>

                  {/* Collapsible Schema Lint Panel */}
                  {showLintDrawer ? (
                    <div className="max-h-[180px] overflow-y-auto border-b border-border bg-muted/25 px-3 py-2">
                      {lintIssues.length === 0 ? (
                        <Muted className="text-xs">
                          All {graph.tables.length} tables have primary keys, valid foreign keys, and supporting FK
                          indexes.
                        </Muted>
                      ) : (
                        <ul className="space-y-1.5">
                          {lintIssues.map((issue) => (
                            <li
                              className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs"
                              key={issue.id}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-medium text-foreground">{issue.message}</span>
                                <button
                                  className="shrink-0 font-mono text-[10px] font-semibold text-primary hover:underline"
                                  onClick={() => setSelectedTableName(issue.table)}
                                  type="button"
                                >
                                  Focus
                                </button>
                              </div>
                              <Muted className="mt-0.5 block text-[11px]">{issue.suggestion}</Muted>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : null}

                  <div className="min-h-0 flex-1 overflow-hidden">
                    <CodeEditor
                      aria-label="Schema source editor"
                      language={schemaFormatToEditorLanguage(parsed.format)}
                      onChange={(nextText) => props.onInputChange({ ...props.input, text: nextText })}
                      placeholder="Paste PostgreSQL / MySQL / SQLite DDL, DBML, or Prisma schema…"
                      showLineNumbers
                      value={props.input.text || defaultTemplate.source}
                    />
                  </div>
                </div>
              ) : null}

              {/* Right Interactive ERD Canvas */}
              <div className="relative flex min-h-[420px] min-w-0 flex-1 overflow-hidden md:min-h-0">
                <ReactFlowProvider>
                  <ErdCanvasInner
                    graph={graph}
                    layoutVersion={layoutVersion}
                    onAutoLayout={handleAutoLayout}
                    onConnectColumns={handleConnectColumns}
                    onOpenAddColumn={(tableName) => setSelectedTableName(tableName)}
                    onPositionsChange={(next) => setNodePositions(next)}
                    onRemoveRelation={handleRemoveRelation}
                    onSelectTable={(tableName) => setSelectedTableName(tableName)}
                    positions={effectivePositions}
                    selectedTable={selectedTableName}
                  />
                </ReactFlowProvider>

                {/* Table Inspector Drawer (slides over right side of canvas when a table is selected) */}
                {selectedTableObj ? (
                  <>
                    <button
                      aria-label="Close table inspector"
                      className="absolute inset-0 z-20 bg-foreground/20 backdrop-blur-[1px] md:hidden"
                      onClick={() => setSelectedTableName(null)}
                      type="button"
                    />
                    <div className="absolute inset-y-0 right-0 z-30 flex h-full w-[min(320px,calc(100%-1rem))] shrink-0 flex-col border-l border-border bg-card shadow-lg md:static md:z-auto md:w-[280px] md:shadow-sm">
                      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/35 px-3 py-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Table2 aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                          <span className="truncate font-mono text-xs font-semibold">{selectedTableObj.name}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                aria-label={`Delete table ${selectedTableObj.name}`}
                                onClick={() => handleDeleteTable(selectedTableObj.name)}
                                size="icon-xs"
                                type="button"
                                variant="ghost"
                              >
                                <Trash2 className="size-3.5 text-destructive" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Delete table</TooltipContent>
                          </Tooltip>
                          <Button
                            aria-label="Close table inspector"
                            onClick={() => setSelectedTableName(null)}
                            size="icon-xs"
                            type="button"
                            variant="ghost"
                          >
                            <X className="size-3.5" />
                          </Button>
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                        <div>
                          <Caption className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                            Columns ({selectedTableObj.columns.length})
                          </Caption>
                          <ul className="space-y-1.5">
                            {selectedTableObj.columns.map((col) => (
                              <li className="rounded-lg border border-border bg-muted/20 px-2.5 py-1.5" key={col.name}>
                                <div className="flex items-center justify-between gap-1">
                                  <span className="truncate font-mono text-xs font-medium">{col.name}</span>
                                  <span className="font-mono text-[10px] text-muted-foreground">{col.type}</span>
                                </div>
                                <div className="mt-1.5 flex items-center justify-between gap-1">
                                  <div className="flex items-center gap-1">
                                    <button
                                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                        col.primaryKey
                                          ? "bg-primary text-primary-foreground"
                                          : "bg-muted text-muted-foreground hover:text-foreground"
                                      }`}
                                      onClick={() =>
                                        handleToggleColumnFlag(selectedTableObj.name, col.name, "primaryKey")
                                      }
                                      type="button"
                                    >
                                      PK
                                    </button>
                                    <button
                                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                        !col.nullable
                                          ? "bg-foreground text-background"
                                          : "bg-muted text-muted-foreground hover:text-foreground"
                                      }`}
                                      onClick={() =>
                                        handleToggleColumnFlag(selectedTableObj.name, col.name, "nullable")
                                      }
                                      type="button"
                                    >
                                      NN
                                    </button>
                                    <button
                                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                        col.unique
                                          ? "bg-primary/15 text-primary"
                                          : "bg-muted text-muted-foreground hover:text-foreground"
                                      }`}
                                      onClick={() => handleToggleColumnFlag(selectedTableObj.name, col.name, "unique")}
                                      type="button"
                                    >
                                      UQ
                                    </button>
                                  </div>
                                  <button
                                    aria-label={`Remove column ${col.name}`}
                                    className="rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                    onClick={() => handleRemoveColumn(selectedTableObj.name, col.name)}
                                    type="button"
                                  >
                                    <Trash2 className="size-3" />
                                  </button>
                                </div>
                                {col.references ? (
                                  <div className="mt-1 flex items-center gap-1 font-mono text-[10px] text-success">
                                    <Link2 className="size-2.5" />
                                    <span>
                                      → {col.references.table}.{col.references.column}
                                    </span>
                                  </div>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        </div>

                        {/* Quick Add Column Form */}
                        <div className="rounded-lg border border-border bg-muted/15 p-2.5">
                          <Caption className="mb-1.5 block text-[11px] font-semibold text-foreground">
                            Add Column
                          </Caption>
                          <div className="space-y-2">
                            <Input
                              code
                              onChange={(e) => setAddColName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") handleAddColumnToTable(selectedTableObj.name);
                              }}
                              placeholder="column_name"
                              size="xs"
                              value={addColName}
                            />
                            <Select onChange={(e) => setAddColType(e.target.value)} size="xs" value={addColType}>
                              <option value="varchar(120)">varchar(120)</option>
                              <option value="text">text</option>
                              <option value="uuid">uuid</option>
                              <option value="integer">integer</option>
                              <option value="bigint">bigint</option>
                              <option value="boolean">boolean</option>
                              <option value="timestamptz">timestamptz</option>
                              <option value="numeric(12, 2)">numeric(12, 2)</option>
                              <option value="jsonb">jsonb</option>
                            </Select>
                            <div className="flex items-center gap-2 text-[11px]">
                              <label className="flex cursor-pointer items-center gap-1">
                                <input
                                  checked={addColPk}
                                  onChange={(e) => setAddColPk(e.target.checked)}
                                  type="checkbox"
                                />
                                <span>PK</span>
                              </label>
                              <label className="flex cursor-pointer items-center gap-1">
                                <input
                                  checked={addColNotNull}
                                  onChange={(e) => setAddColNotNull(e.target.checked)}
                                  type="checkbox"
                                />
                                <span>Not Null</span>
                              </label>
                              <label className="flex cursor-pointer items-center gap-1">
                                <input
                                  checked={addColUnique}
                                  onChange={(e) => setAddColUnique(e.target.checked)}
                                  type="checkbox"
                                />
                                <span>Unique</span>
                              </label>
                            </div>
                            <Button
                              className="w-full"
                              onClick={() => handleAddColumnToTable(selectedTableObj.name)}
                              size="xs"
                              type="button"
                            >
                              <Plus className="size-3" />
                              <span>Add Column</span>
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* EXPORT MODE */}
          {viewMode === "export" ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  {EXPORT_TARGETS.map((target) => (
                    <Button
                      key={target.id}
                      onClick={() => setExportTarget(target.id)}
                      size="xs"
                      type="button"
                      variant={exportTarget === target.id ? "default" : "outline"}
                    >
                      {target.label}
                    </Button>
                  ))}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {exportTarget === "svg" ? (
                    <Button
                      onClick={() => setShowSvgPreview((prev) => !prev)}
                      size="xs"
                      type="button"
                      variant="outline"
                    >
                      <Code2 className="size-3" />
                      <span>{showSvgPreview ? "View SVG Code" : "Preview Diagram"}</span>
                    </Button>
                  ) : null}
                  <Button onClick={() => void handleCopyExport()} size="xs" type="button" variant="outline">
                    {copiedExport ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
                    <span>{copiedExport ? "Copied" : "Copy"}</span>
                  </Button>
                  <Button onClick={handleDownloadExport} size="xs" type="button">
                    <Download className="size-3" />
                    <span>Download {activeExportMeta.extension.toUpperCase()}</span>
                  </Button>
                </div>
              </div>

              {exportTarget === "svg" && showSvgPreview ? (
                <div className="min-h-0 flex-1 overflow-auto p-3">
                  <div className="flex min-h-full items-center justify-center rounded-xl border border-border bg-muted/20 p-4">
                    <img
                      alt="Generated ERD SVG diagram"
                      className="max-h-[540px] max-w-full rounded-lg border border-border bg-white shadow-xs"
                      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(exportedCode)}`}
                    />
                  </div>
                </div>
              ) : (
                <div className="min-h-0 flex-1 overflow-hidden">
                  <CodeEditor
                    aria-label={`${activeExportMeta.label} generated output`}
                    language={activeExportMeta.highlightLanguage}
                    readOnly
                    showLineNumbers
                    value={exportedCode}
                  />
                </div>
              )}
            </div>
          ) : null}

          {/* LIVE SQL SANDBOX MODE */}
          {viewMode === "sandbox" ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {/* Compact Sandbox Action & Status Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/25 px-3 py-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    disabled={sandboxBusy !== null || graph.tables.length === 0}
                    loading={sandboxBusy === "boot"}
                    onClick={() => void handleBootSandbox()}
                    size="xs"
                    type="button"
                  >
                    <Database className="size-3" />
                    <span>Boot Schema in PostgreSQL</span>
                  </Button>

                  <Button
                    disabled={sandboxBusy !== null || graph.tables.length === 0}
                    loading={sandboxBusy === "seed"}
                    onClick={() => void handleSeedSandbox()}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    <Sparkles className="size-3" />
                    <span>Seed Sample Rows</span>
                  </Button>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        disabled={sandboxBusy !== null || !sandboxQuery.trim()}
                        loading={sandboxBusy === "query"}
                        onClick={() => void handleRunSandboxQuery()}
                        size="xs"
                        type="button"
                        variant="secondary"
                      >
                        <Play className="size-3" />
                        <span>Run Query</span>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Run all statements (⌘/Ctrl + Enter)</TooltipContent>
                  </Tooltip>
                </div>

                <div className="flex min-w-0 items-center gap-2">
                  {bootResult?.ok ? (
                    <span className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                      <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0 text-success" />
                      <span className="truncate text-foreground">
                        {`${bootResult.version} · ${bootResult.tablesCreated} ${bootResult.tablesCreated === 1 ? "table" : "tables"}`}
                      </span>
                      {seedResult?.ok ? (
                        <span className="hidden sm:inline">{`· ${seedResult.rowsInserted} rows seeded`}</span>
                      ) : null}
                    </span>
                  ) : bootResult ? (
                    <Badge variant="destructive">DDL Error</Badge>
                  ) : (
                    <Badge variant="outline">PostgreSQL 18</Badge>
                  )}
                </div>
              </div>

              {/* Conditional Error Strip (only shown on DDL boot or seed failure) */}
              {(bootResult && !bootResult.ok) || (seedResult && !seedResult.ok) ? (
                <div className="flex items-center gap-2 border-b border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
                  <AlertTriangle className="size-3.5 shrink-0" />
                  <span className="min-w-0 truncate font-medium">
                    {bootResult && !bootResult.ok
                      ? bootResult.summary
                      : `Seed failed on line ${seedResult?.error?.line ?? 1}: ${seedResult?.error?.message ?? ""}`}
                  </span>
                </div>
              ) : null}

              {/* Split Query Box + Tabular Result Pane */}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
                {/* Query Editor */}
                <div
                  className="flex h-[200px] min-h-[180px] shrink-0 flex-col border-b border-border md:h-auto md:shrink lg:w-[44%] lg:min-w-[300px] lg:border-r lg:border-b-0"
                  onKeyDownCapture={(event: KeyboardEvent<HTMLDivElement>) => {
                    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    void handleRunSandboxQuery();
                  }}
                >
                  <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/20 px-2.5 py-1">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <Terminal aria-hidden="true" className="size-3.5 text-primary" />
                      <span>SQL Query</span>
                      <span className="hidden font-mono text-[10px] font-normal text-muted-foreground sm:inline">
                        ⌘/Ctrl+Enter
                      </span>
                    </span>
                    <button
                      className="text-[11px] font-medium text-primary hover:underline"
                      onClick={() => updateSandboxQuery(generateDefaultSampleQuery(graph))}
                      type="button"
                    >
                      Generate JOIN query
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-hidden">
                    <CodeEditor
                      aria-label="Sandbox SQL query editor"
                      errorLine={queryResult?.error?.line ?? null}
                      ide
                      language="sql"
                      onChange={updateSandboxQuery}
                      placeholder="SELECT * FROM organizations LIMIT 20;"
                      runActions={{
                        find: (source) =>
                          splitSqlStatements(source).map(({ start, end }) => ({ from: start, to: end })),
                        onRun: ({ from, to }) => {
                          const statementSql = sandboxQueryRef.current.slice(from, to).trim();
                          if (statementSql) void handleRunSandboxQuery(statementSql);
                        },
                        onRunAll: () => {
                          void handleRunSandboxQuery();
                        },
                        onExplain: ({ from, to }) => {
                          const statementSql = sandboxQueryRef.current.slice(from, to).trim();
                          if (statementSql) void handleRunSandboxQuery(`EXPLAIN ${statementSql}`);
                        },
                        labels: {
                          run: "Run statement",
                          runStatement: "Run statement",
                          runSelection: "Run selection",
                          runAll: "Run all",
                          explainPlan: "Explain query plan",
                          cut: "Cut",
                          copy: "Copy",
                          paste: "Paste",
                          selectAll: "Select all",
                        },
                      }}
                      showLineNumbers
                      value={sandboxQuery}
                    />
                  </div>
                </div>

                {/* Query Results Table */}
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card">
                  <div className="flex items-center justify-between border-b border-border bg-muted/20 px-2.5 py-1 text-xs">
                    <Strong className="text-xs">Query Results</Strong>
                    {queryResult && queryResult.ok ? (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {queryResult.rowCount} {queryResult.rowCount === 1 ? "row" : "rows"} · {queryResult.durationMs}{" "}
                        ms
                      </span>
                    ) : null}
                  </div>

                  <div className="min-h-0 flex-1 overflow-auto p-3">
                    {queryResult?.error ? (
                      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs">
                        <Strong className="block text-destructive">SQL Error on line {queryResult.error.line}</Strong>
                        <p className="mt-1 font-mono text-[11px] text-foreground">{queryResult.error.message}</p>
                        <Muted className="mt-1.5 block text-[11px]">
                          Check table and column names against the generated PostgreSQL DDL, then click Run Query again.
                        </Muted>
                      </div>
                    ) : queryResult && queryResult.ok ? (
                      queryResult.columns.length > 0 ? (
                        <div className="overflow-x-auto rounded-lg border border-border">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                {queryResult.columns.map((col, idx) => (
                                  <TableHead className="font-mono text-xs whitespace-nowrap" key={`${col}-${idx}`}>
                                    {col}
                                  </TableHead>
                                ))}
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {queryResult.rows.length === 0 ? (
                                <TableRow>
                                  <TableCell
                                    className="py-6 text-center text-xs text-muted-foreground"
                                    colSpan={queryResult.columns.length}
                                  >
                                    Query returned 0 rows. Click &ldquo;Seed Sample Rows&rdquo; to populate test data.
                                  </TableCell>
                                </TableRow>
                              ) : (
                                queryResult.rows.map((row, rowIdx) => (
                                  <TableRow key={rowIdx}>
                                    {row.map((cell, cellIdx) => (
                                      <TableCell
                                        className="max-w-[260px] truncate font-mono text-xs whitespace-nowrap"
                                        key={cellIdx}
                                      >
                                        {cell === null ? (
                                          <span className="rounded bg-muted px-1 py-0.5 text-[10px] italic text-muted-foreground">
                                            NULL
                                          </span>
                                        ) : (
                                          cell
                                        )}
                                      </TableCell>
                                    ))}
                                  </TableRow>
                                ))
                              )}
                            </TableBody>
                          </Table>
                        </div>
                      ) : (
                        <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs text-foreground">
                          Statement completed successfully ({queryResult.affectedRows} rows affected in{" "}
                          {queryResult.durationMs} ms).
                        </div>
                      )
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-1.5 text-center">
                        <Database aria-hidden="true" className="size-6 text-muted-foreground/60" />
                        <Muted className="max-w-xs text-xs">
                          Boot your schema, seed sample rows, and run any PostgreSQL query to verify joins, constraints,
                          and indexes live.
                        </Muted>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </TooltipProvider>
  );
}

"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { useLocale } from "next-intl";
import { AlertCircle, ArrowUpRight, Check, ChevronDown, ChevronUp, Copy, Download, Workflow } from "lucide-react";
import { toast } from "@/components/ui/index.tsx";
import { LIGHT_CANVAS_DOT_GRID } from "@/components/CanvasHud";
import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { defaultLocale, isLocale, localizeHref, type Locale } from "@/lib/i18n/config";
import {
  WORKFLOW_NODE_HEIGHT,
  WORKFLOW_NODE_WIDTH,
  WorkflowNodeCard,
  buildWorkflowNodeSubtitle,
  workflowPortTopPercent,
} from "@/tools/data-pipeline/WorkflowNodeCard";
import {
  parseWorkflowJson,
  topologicalSort,
  type NodeFamily,
  type PortDefinition,
  type WorkflowGraph,
  type WorkflowNodeDefinition,
  type WorkflowNodeRecord,
} from "@/tools/data-pipeline/workflowTypes";
import {
  buildWorkflowStudioHref,
  formatWorkflowNodeTypeLabel,
  getWorkflowNodeDisplayLabel,
  summarizeWorkflowGraph,
} from "@/tools/data-pipeline/workflowShare";

type NodeCatalogModule = {
  readonly getNodeDefinition: (typeId: string) => WorkflowNodeDefinition | undefined;
  readonly summarizeNode: (node: WorkflowNodeRecord) => string;
};

let cachedNodeCatalog: NodeCatalogModule | null = null;

export interface WorkflowRecipeCardProps {
  workflowJson: string;
  title?: string | null;
  description?: string | null;
  templateId?: string | null;
  filename?: string | null;
  preview?: boolean;
  headerActions?: ReactNode;
}

const NODE_W = WORKFLOW_NODE_WIDTH;
const NODE_H = WORKFLOW_NODE_HEIGHT;
const COL_GAP = 56;
const ROW_GAP = 24;
const PAD_X = 28;
const PAD_Y = 24;

const INPUT_TYPES = new Set(["input.files", "input.text"]);
const OUTPUT_TYPES = new Set(["output.preview", "output.zip"]);

function useSafeLocale(): Locale {
  try {
    const value = useLocale();
    return isLocale(value) ? value : defaultLocale;
  } catch {
    return defaultLocale;
  }
}

function useLazyNodeCatalog(): NodeCatalogModule | null {
  const [catalog, setCatalog] = useState<NodeCatalogModule | null>(() => cachedNodeCatalog);
  useEffect(() => {
    if (catalog) return;
    let active = true;
    void import("@/tools/data-pipeline/nodeCatalog")
      .then((mod) => {
        const resolved: NodeCatalogModule = {
          getNodeDefinition: mod.getNodeDefinition,
          summarizeNode: mod.summarizeNode,
        };
        cachedNodeCatalog = resolved;
        if (active) setCatalog(resolved);
      })
      .catch(() => {
        // Fallback labels and icons stay visible if the optional catalog chunk fails to load.
      });
    return () => {
      active = false;
    };
  }, [catalog]);
  return catalog;
}

function formatPrettyJson(source: string): string {
  const trimmed = source.trim();
  if (!trimmed) return "";
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return trimmed;
  }
}

function resolveDownloadFilename(filename?: string | null): string {
  const cleaned = filename?.trim();
  if (!cleaned) return "canopy-workflow.json";
  return cleaned.toLowerCase().endsWith(".json") ? cleaned : `${cleaned}.json`;
}

function inferFallbackFamily(typeId: string): NodeFamily {
  if (INPUT_TYPES.has(typeId) || typeId.startsWith("input.")) return "input";
  if (OUTPUT_TYPES.has(typeId) || typeId.startsWith("output.")) return "output";
  const prefix = typeId.split(".")[0]?.toLowerCase() ?? "";
  if (prefix === "image") return "image";
  if (prefix === "pdf") return "pdf";
  if (prefix === "video" || prefix === "audio") return "video-audio";
  return "data";
}

function inferFallbackIconName(typeId: string): string {
  if (typeId === "output.zip") return "filearchive";
  if (typeId === "output.preview") return "eye";
  if (typeId === "input.files") return "upload";
  if (typeId === "input.text") return "type";
  const family = inferFallbackFamily(typeId);
  if (family === "image") return "image";
  if (family === "pdf") return "filetext";
  if (family === "video-audio") return "video";
  return "layers";
}

function getFallbackSubtitle(node: WorkflowNodeRecord): string {
  if (node.typeId === "output.preview") return "Preview & download";
  if (node.typeId === "output.zip") return "ZIP archive";
  const typeLabel = formatWorkflowNodeTypeLabel(node.typeId);
  const displayLabel = getWorkflowNodeDisplayLabel(node);
  if (displayLabel.toLowerCase() !== typeLabel.toLowerCase()) return typeLabel;
  const family = inferFallbackFamily(node.typeId);
  if (family === "pdf") return "PDF";
  if (family === "image") return "Image";
  if (family === "video-audio") return "Video & Audio";
  return "Transform";
}

function buildSmoothStepPath(x1: number, y1: number, x2: number, y2: number): string {
  if (Math.abs(y2 - y1) < 1) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const midX = x2 - x1 > COL_GAP + 24 ? x2 - Math.round(COL_GAP / 2) : (x1 + x2) / 2;
  const dy = y2 - y1;
  const sign = dy > 0 ? 1 : -1;
  const r = Math.min(8, Math.abs(midX - x1), Math.abs(x2 - midX), Math.abs(dy) / 2);
  return [
    `M ${x1} ${y1}`,
    `L ${midX - r} ${y1}`,
    `Q ${midX} ${y1} ${midX} ${y1 + sign * r}`,
    `L ${midX} ${y2 - sign * r}`,
    `Q ${midX} ${y2} ${midX + r} ${y2}`,
    `L ${x2} ${y2}`,
  ].join(" ");
}

type LayoutNode = {
  readonly node: WorkflowNodeRecord;
  readonly definition?: WorkflowNodeDefinition;
  readonly title: string;
  readonly subtitle: string;
  readonly fallbackFamily: NodeFamily;
  readonly fallbackIconName: string;
  readonly inputs: readonly Pick<PortDefinition, "id" | "label">[];
  readonly outputs: readonly Pick<PortDefinition, "id" | "label">[];
  readonly x: number;
  readonly y: number;
};

type LayoutEdge = {
  readonly id: string;
  readonly path: string;
  readonly dashed: boolean;
};

function layoutWorkflowCanvas(
  graph: WorkflowGraph,
  catalog: NodeCatalogModule | null,
): {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly LayoutNode[];
  readonly edges: readonly LayoutEdge[];
} {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const sorted = topologicalSort(graph.nodes, graph.edges);
  const order = sorted.ok ? sorted.order : graph.nodes.map((node) => node.id);

  const incomingByTarget = new Map<string, string[]>();
  const outgoingBySource = new Map<string, string[]>();
  for (const node of graph.nodes) {
    incomingByTarget.set(node.id, []);
    outgoingBySource.set(node.id, []);
  }
  for (const edge of graph.edges) {
    if (nodeById.has(edge.source) && nodeById.has(edge.target)) {
      incomingByTarget.get(edge.target)!.push(edge.source);
      outgoingBySource.get(edge.source)!.push(edge.target);
    }
  }

  // Assign each node to its earliest DAG layer (longest path from roots).
  const layerById = new Map<string, number>();
  for (const id of order) {
    const parents = incomingByTarget.get(id) ?? [];
    const layer = parents.length ? Math.max(...parents.map((parent) => (layerById.get(parent) ?? 0) + 1)) : 0;
    layerById.set(id, layer);
  }

  const columns = new Map<number, WorkflowNodeRecord[]>();
  let maxLayer = 0;
  for (const id of order) {
    const node = nodeById.get(id);
    if (!node) continue;
    const layer = layerById.get(id) ?? 0;
    maxLayer = Math.max(maxLayer, layer);
    const list = columns.get(layer) ?? [];
    list.push(node);
    columns.set(layer, list);
  }

  let maxRows = 1;
  for (const list of columns.values()) {
    list.sort((a, b) => a.position.y - b.position.y);
    maxRows = Math.max(maxRows, list.length);
  }

  const totalColumns = maxLayer + 1;
  const contentHeight = maxRows * NODE_H + (maxRows - 1) * ROW_GAP;
  const width = PAD_X * 2 + totalColumns * NODE_W + Math.max(0, totalColumns - 1) * COL_GAP;
  const height = PAD_Y * 2 + contentHeight;

  const positionedById = new Map<string, LayoutNode>();
  const layoutNodes: LayoutNode[] = [];

  for (let col = 0; col <= maxLayer; col += 1) {
    const list = columns.get(col) ?? [];
    const colHeight = list.length * NODE_H + Math.max(0, list.length - 1) * ROW_GAP;
    const startY = PAD_Y + Math.round((contentHeight - colHeight) / 2);
    const x = PAD_X + col * (NODE_W + COL_GAP);

    for (let row = 0; row < list.length; row += 1) {
      const node = list[row];
      const definition = catalog?.getNodeDefinition(node.typeId);
      const summary = catalog ? catalog.summarizeNode(node) : getFallbackSubtitle(node);
      const title =
        node.label?.trim() || definition?.shortName || definition?.name || getWorkflowNodeDisplayLabel(node);
      const subtitle = buildWorkflowNodeSubtitle({ node, definition, summary });
      const hasIn = (incomingByTarget.get(node.id)?.length ?? 0) > 0;
      const hasOut = (outgoingBySource.get(node.id)?.length ?? 0) > 0;
      const inputs: readonly Pick<PortDefinition, "id" | "label">[] = definition
        ? definition.inputs
        : hasIn
          ? [{ id: "in", label: "In" }]
          : [];
      const outputs: readonly Pick<PortDefinition, "id" | "label">[] = definition
        ? definition.outputs
        : hasOut
          ? [{ id: "out", label: "Out" }]
          : [];

      const item: LayoutNode = {
        node,
        definition,
        title,
        subtitle,
        fallbackFamily: inferFallbackFamily(node.typeId),
        fallbackIconName: inferFallbackIconName(node.typeId),
        inputs,
        outputs,
        x,
        y: startY + row * (NODE_H + ROW_GAP),
      };
      positionedById.set(node.id, item);
      layoutNodes.push(item);
    }
  }

  const layoutEdges: LayoutEdge[] = [];
  for (const edge of graph.edges) {
    const src = positionedById.get(edge.source);
    const dst = positionedById.get(edge.target);
    if (!src || !dst) continue;
    const srcPortIdx = Math.max(
      0,
      src.outputs.findIndex((port) => port.id === edge.sourceHandle),
    );
    const dstPortIdx = Math.max(
      0,
      dst.inputs.findIndex((port) => port.id === edge.targetHandle),
    );
    const srcTopPct = workflowPortTopPercent(srcPortIdx, src.outputs.length);
    const dstTopPct = workflowPortTopPercent(dstPortIdx, dst.inputs.length);
    const x1 = src.x + NODE_W;
    const y1 = src.y + (srcTopPct / 100) * NODE_H;
    const x2 = dst.x;
    const y2 = dst.y + (dstTopPct / 100) * NODE_H;
    layoutEdges.push({
      id: edge.id,
      path: buildSmoothStepPath(x1, y1, x2, y2),
      dashed: Boolean(src.node.disabled || dst.node.disabled),
    });
  }

  return { width, height, nodes: layoutNodes, edges: layoutEdges };
}

export function WorkflowRecipeCard({
  workflowJson,
  title,
  description,
  templateId,
  filename,
  preview = false,
  headerActions,
}: WorkflowRecipeCardProps) {
  const locale = useSafeLocale();
  const catalog = useLazyNodeCatalog();
  const jsonPanelId = useId();
  const [jsonOpen, setJsonOpen] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<{ source: string; status: "copied" | "failed" } | null>(null);

  const parsed = parseWorkflowJson(workflowJson);
  const displayTitle = title?.trim() || "Workflow Studio recipe";
  const displayDescription = description?.trim() || null;

  if (!parsed.ok || parsed.graph.nodes.length === 0) {
    const errorMessage = !parsed.ok
      ? parsed.error
      : "Workflow recipe contains no nodes. Check the workflow JSON below.";
    return (
      <section
        aria-label={displayTitle}
        data-workflow-recipe-card="error"
        contentEditable={false}
        className="my-4 overflow-hidden rounded-lg border border-border bg-card p-3.5 text-card-foreground"
      >
        <div className="flex items-start justify-between gap-2">
          <div role="alert" className="flex items-start gap-2 text-xs text-destructive">
            <AlertCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <p className="my-0!">{errorMessage}</p>
          </div>
          {headerActions && <div className="flex shrink-0 items-center gap-1">{headerActions}</div>}
        </div>
        {workflowJson.trim() && (
          <pre className="mt-2.5 mb-0! max-h-[240px] overflow-auto rounded-md border border-border bg-muted p-2.5 font-mono text-xs leading-relaxed text-foreground">
            <code>{workflowJson}</code>
          </pre>
        )}
      </section>
    );
  }

  const summary = summarizeWorkflowGraph(parsed.graph);
  const canvas = layoutWorkflowCanvas(parsed.graph, catalog);
  const prettyJson = formatPrettyJson(workflowJson);
  const lineCount = prettyJson ? prettyJson.replace(/\r\n?/g, "\n").split("\n").length : 0;
  const studioHref = localizeHref(
    buildWorkflowStudioHref({
      graph: parsed.graph,
      templateId: templateId?.trim() || null,
    }),
    locale,
  );
  const copyStatus = copyFeedback?.source === prettyJson ? copyFeedback.status : null;

  async function copyJson() {
    setCopyFeedback(null);
    try {
      await navigator.clipboard.writeText(prettyJson);
      setCopyFeedback({ source: prettyJson, status: "copied" });
    } catch {
      setCopyFeedback({ source: prettyJson, status: "failed" });
      toast.error("Couldn’t copy the workflow JSON. Expand the JSON view to copy it manually, or try again.");
    }
  }

  function downloadJson() {
    try {
      const blob = new Blob([`${prettyJson}\n`], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = resolveDownloadFilename(filename);
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error("Couldn’t download the workflow file. Try copying the JSON instead.");
    }
  }

  return (
    <section
      aria-label={displayTitle}
      data-workflow-recipe-card="ready"
      contentEditable={false}
      className="my-5 overflow-hidden rounded-xl border border-border bg-card text-card-foreground"
    >
      {/* Minimalistic top bar */}
      <div className="border-b border-border/70 px-3.5 py-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="inline-flex min-w-0 items-center gap-1.5 leading-none">
              <Workflow aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <span className="truncate text-[13px] font-semibold leading-none tracking-tight text-foreground">
                {displayTitle}
              </span>
            </span>
            <span className="shrink-0 text-xs leading-none text-muted-foreground">
              {summary.nodeCount} {summary.nodeCount === 1 ? "node" : "nodes"} · {summary.inputCount}{" "}
              {summary.inputCount === 1 ? "input" : "inputs"}
              <span className="max-sm:hidden"> · Runs locally</span>
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <a
              href={studioHref}
              target={preview ? "_blank" : undefined}
              rel={preview ? "noopener noreferrer" : undefined}
              aria-label="Open in Workflow Studio"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary! no-underline! transition-colors hover:underline! focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
            >
              <span>
                Open<span className="max-sm:hidden"> in Workflow Studio</span>
              </span>
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </a>
            {headerActions && (
              <span className="inline-flex items-center gap-0.5 border-s border-border ps-1.5">{headerActions}</span>
            )}
          </div>
        </div>
        {displayDescription && (
          <p className="mt-0.5 mb-0! text-xs leading-relaxed text-muted-foreground">{displayDescription}</p>
        )}
      </div>

      {/* Exact Workflow Studio canvas surface + shared WorkflowNodeCard nodes */}
      <div
        className="overflow-x-auto"
        style={{
          colorScheme: "light",
          backgroundColor: LIGHT_CANVAS_DOT_GRID.bgColor,
          backgroundImage: `radial-gradient(${LIGHT_CANVAS_DOT_GRID.color} ${LIGHT_CANVAS_DOT_GRID.size}px, transparent ${LIGHT_CANVAS_DOT_GRID.size}px)`,
          backgroundSize: `${LIGHT_CANVAS_DOT_GRID.gap}px ${LIGHT_CANVAS_DOT_GRID.gap}px`,
        }}
      >
        <div className="relative mx-auto" style={{ width: canvas.width, height: canvas.height }}>
          <svg
            aria-hidden="true"
            width={canvas.width}
            height={canvas.height}
            viewBox={`0 0 ${canvas.width} ${canvas.height}`}
            className="pointer-events-none absolute inset-0"
          >
            {canvas.edges.map((edge) => (
              <path
                key={edge.id}
                d={edge.path}
                fill="none"
                stroke="#94a3b8"
                strokeOpacity={edge.dashed ? 0.55 : 0.9}
                strokeWidth={1.5}
                strokeDasharray={edge.dashed ? "4 3" : undefined}
              />
            ))}
          </svg>

          <ol aria-label="Workflow steps" className="m-0! list-none! p-0!">
            {canvas.nodes.map((item) => (
              <li
                key={item.node.id}
                className="m-0! p-0!"
                style={{
                  position: "absolute",
                  left: item.x,
                  top: item.y,
                  width: NODE_W,
                }}
              >
                <WorkflowNodeCard
                  definition={item.definition}
                  fallbackFamily={item.fallbackFamily}
                  fallbackIconName={item.fallbackIconName}
                  isDisabled={Boolean(item.node.disabled)}
                  staticInputs={item.inputs}
                  staticOutputs={item.outputs}
                  subtitle={item.subtitle}
                  title={item.title}
                />
              </li>
            ))}
          </ol>
        </div>
      </div>

      {/* Minimalistic bottom bar */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-border/70 px-3.5 py-1.5 text-xs text-muted-foreground">
        <button
          type="button"
          onClick={downloadJson}
          aria-label="Download workflow JSON"
          className="inline-flex items-center gap-1 transition-colors hover:text-foreground focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
        >
          <Download aria-hidden="true" className="size-3" />
          <span>
            Download<span className="max-sm:hidden"> .json</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => void copyJson()}
          aria-label="Copy workflow JSON"
          className="inline-flex items-center gap-1 transition-colors hover:text-foreground focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
        >
          {copyStatus === "copied" ? (
            <Check aria-hidden="true" className="size-3 text-success" />
          ) : (
            <Copy aria-hidden="true" className="size-3" />
          )}
          <span>
            {copyStatus === "copied" ? (
              "Copied"
            ) : (
              <>
                Copy<span className="max-sm:hidden"> JSON</span>
              </>
            )}
          </span>
        </button>
        <button
          type="button"
          aria-expanded={jsonOpen}
          aria-controls={jsonPanelId}
          onClick={() => setJsonOpen((open) => !open)}
          className="ms-auto inline-flex items-center gap-1 transition-colors hover:text-foreground focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
        >
          {jsonOpen ? (
            <ChevronUp aria-hidden="true" className="size-3" />
          ) : (
            <ChevronDown aria-hidden="true" className="size-3" />
          )}
          <span>
            {jsonOpen ? (
              <>
                Hide<span className="max-sm:hidden"> JSON</span>
              </>
            ) : (
              <>
                View<span className="max-sm:hidden"> JSON</span> ({lineCount} {lineCount === 1 ? "line" : "lines"})
              </>
            )}
          </span>
        </button>
        <span role="status" className="sr-only">
          {copyStatus === "copied" ? "Workflow JSON copied to clipboard." : ""}
        </span>
      </div>

      {jsonOpen && (
        <div id={jsonPanelId} className="border-t border-border bg-muted/30 p-3">
          <pre className="m-0! max-h-[280px] overflow-auto rounded-md border border-border bg-background! p-2.5 font-mono text-xs leading-relaxed text-foreground">
            <code>
              <SyntaxHighlight code={prettyJson} language="json" />
            </code>
          </pre>
        </div>
      )}
    </section>
  );
}

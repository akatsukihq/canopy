"use client";

import { useId, useState, type ReactNode } from "react";
import { useLocale } from "next-intl";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  FileArchive,
  FileText,
  Image as ImageIcon,
  Layers,
  Upload,
  Video,
  Workflow,
} from "lucide-react";
import { toast } from "@/components/ui/index.tsx";
import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { defaultLocale, isLocale, localizeHref, type Locale } from "@/lib/i18n/config";
import {
  parseWorkflowJson,
  topologicalSort,
  type WorkflowGraph,
  type WorkflowNodeRecord,
} from "@/tools/data-pipeline/workflowTypes";
import {
  buildWorkflowStudioHref,
  formatWorkflowNodeTypeLabel,
  getWorkflowNodeDisplayLabel,
  summarizeWorkflowGraph,
} from "@/tools/data-pipeline/workflowShare";

export interface WorkflowRecipeCardProps {
  workflowJson: string;
  title?: string | null;
  description?: string | null;
  templateId?: string | null;
  filename?: string | null;
  preview?: boolean;
  headerActions?: ReactNode;
}

const NODE_W = 152;
const NODE_H = 44;
const COL_GAP = 40;
const ROW_GAP = 16;
const PAD_X = 20;
const PAD_Y = 18;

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

function getNodeCategory(typeId: string): "input" | "output" | "image" | "pdf" | "video" | "data" {
  if (INPUT_TYPES.has(typeId)) return "input";
  if (OUTPUT_TYPES.has(typeId)) return "output";
  const prefix = typeId.split(".")[0]?.toLowerCase() ?? "";
  if (prefix === "image") return "image";
  if (prefix === "pdf") return "pdf";
  if (prefix === "video" || prefix === "audio") return "video";
  return "data";
}

function getNodeSubtitle(node: WorkflowNodeRecord): string {
  if (node.disabled) return "Bypassed";
  if (node.typeId === "input.files") {
    const acceptKind = typeof node.settings?.acceptKind === "string" ? node.settings.acceptKind : "";
    return acceptKind ? `${acceptKind.toUpperCase()} input` : "File input";
  }
  if (node.typeId === "input.text") return "Text input";
  if (node.typeId === "output.preview") return "Output";
  if (node.typeId === "output.zip") return "ZIP archive";
  const typeLabel = formatWorkflowNodeTypeLabel(node.typeId);
  const displayLabel = getWorkflowNodeDisplayLabel(node);
  if (displayLabel.toLowerCase() !== typeLabel.toLowerCase()) return typeLabel;
  const family = node.typeId.split(".")[0]?.toLowerCase();
  if (family === "pdf") return "PDF";
  if (family === "image") return "Image";
  if (family === "video") return "Video";
  if (family === "audio") return "Audio";
  return "Transform";
}

function NodeGlyph({ typeId, disabled }: { typeId: string; disabled: boolean }) {
  const category = getNodeCategory(typeId);
  const base = disabled
    ? "text-muted-foreground"
    : category === "input" || category === "output"
      ? "text-primary"
      : "text-foreground/75";
  if (typeId === "output.zip") return <FileArchive aria-hidden="true" className={`size-3.5 shrink-0 ${base}`} />;
  if (category === "input") return <Upload aria-hidden="true" className={`size-3.5 shrink-0 ${base}`} />;
  if (category === "output") return <Eye aria-hidden="true" className={`size-3.5 shrink-0 ${base}`} />;
  if (category === "image") return <ImageIcon aria-hidden="true" className={`size-3.5 shrink-0 ${base}`} />;
  if (category === "pdf") return <FileText aria-hidden="true" className={`size-3.5 shrink-0 ${base}`} />;
  if (category === "video") return <Video aria-hidden="true" className={`size-3.5 shrink-0 ${base}`} />;
  return <Layers aria-hidden="true" className={`size-3.5 shrink-0 ${base}`} />;
}

type LayoutNode = {
  readonly node: WorkflowNodeRecord;
  readonly label: string;
  readonly subtitle: string;
  readonly category: ReturnType<typeof getNodeCategory>;
  readonly x: number;
  readonly y: number;
  readonly hasIn: boolean;
  readonly hasOut: boolean;
};

type LayoutEdge = {
  readonly id: string;
  readonly path: string;
  readonly dashed: boolean;
  readonly highlighted: boolean;
};

function layoutWorkflowCanvas(graph: WorkflowGraph): {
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
      const item: LayoutNode = {
        node,
        label: getWorkflowNodeDisplayLabel(node),
        subtitle: getNodeSubtitle(node),
        category: getNodeCategory(node.typeId),
        x,
        y: startY + row * (NODE_H + ROW_GAP),
        hasIn: (incomingByTarget.get(node.id)?.length ?? 0) > 0,
        hasOut: (outgoingBySource.get(node.id)?.length ?? 0) > 0,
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
    const x1 = src.x + NODE_W;
    const y1 = src.y + NODE_H / 2;
    const x2 = dst.x;
    const y2 = dst.y + NODE_H / 2;
    const dx = Math.max(24, Math.abs(x2 - x1) * 0.5);
    const path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
    layoutEdges.push({
      id: edge.id,
      path,
      dashed: Boolean(src.node.disabled || dst.node.disabled),
      highlighted: dst.category === "output",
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
  const canvas = layoutWorkflowCanvas(parsed.graph);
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
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="inline-flex min-w-0 items-center gap-1.5 leading-none">
              <Workflow aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <span className="truncate text-[13px] font-semibold leading-none tracking-tight text-foreground">
                {displayTitle}
              </span>
            </span>
            <span className="text-xs leading-none text-muted-foreground">
              {summary.nodeCount} {summary.nodeCount === 1 ? "node" : "nodes"} · {summary.inputCount}{" "}
              {summary.inputCount === 1 ? "input" : "inputs"} · Runs locally
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <a
              href={studioHref}
              target={preview ? "_blank" : undefined}
              rel={preview ? "noopener noreferrer" : undefined}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary! no-underline! transition-colors hover:underline! focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
            >
              <span>Open in Workflow Studio</span>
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

      {/* Real visual node graph canvas */}
      <div
        className="overflow-x-auto bg-muted/25"
        style={{
          backgroundImage: "radial-gradient(color-mix(in srgb, var(--border) 85%, transparent) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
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
                stroke={edge.highlighted ? "var(--primary)" : "var(--muted-foreground)"}
                strokeOpacity={edge.dashed ? 0.35 : edge.highlighted ? 0.75 : 0.45}
                strokeWidth={1.5}
                strokeDasharray={edge.dashed ? "4 3" : undefined}
              />
            ))}
          </svg>

          <ol aria-label="Workflow steps" className="m-0! list-none! p-0!">
            {canvas.nodes.map((item) => {
              const isInput = item.category === "input";
              const isOutput = item.category === "output";
              const isDisabled = Boolean(item.node.disabled);
              return (
                <li
                  key={item.node.id}
                  className="m-0! p-0!"
                  style={{
                    position: "absolute",
                    left: item.x,
                    top: item.y,
                    width: NODE_W,
                    height: NODE_H,
                  }}
                >
                  <div
                    className={`relative flex h-full w-full items-center gap-2 rounded-lg border bg-card px-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ${
                      isDisabled
                        ? "border-dashed border-border/90 bg-card/80 opacity-75"
                        : isOutput
                          ? "border-primary/45"
                          : isInput
                            ? "border-primary/30"
                            : "border-border"
                    }`}
                  >
                    {item.hasIn && (
                      <span
                        aria-hidden="true"
                        className="absolute -left-[4px] top-1/2 size-2 -translate-y-1/2 rounded-full border border-muted-foreground/60 bg-card"
                      />
                    )}
                    <span
                      aria-hidden="true"
                      className={`flex size-6 shrink-0 items-center justify-center rounded-md ${
                        isDisabled ? "bg-muted" : isInput || isOutput ? "bg-accent" : "bg-muted/70"
                      }`}
                    >
                      <NodeGlyph typeId={item.node.typeId} disabled={isDisabled} />
                    </span>
                    <div className="min-w-0 flex-1 leading-tight">
                      <p className="my-0! truncate text-[11.5px] font-medium text-foreground">{item.label}</p>
                      <p className="my-0! truncate text-[10px] text-muted-foreground">
                        {isDisabled ? "(bypassed)" : item.subtitle}
                      </p>
                    </div>
                    {item.hasOut && (
                      <span
                        aria-hidden="true"
                        className="absolute -right-[4px] top-1/2 size-2 -translate-y-1/2 rounded-full border border-muted-foreground/60 bg-card"
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      {/* Minimalistic bottom bar */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-border/70 px-3.5 py-1.5 text-xs text-muted-foreground">
        <button
          type="button"
          onClick={downloadJson}
          className="inline-flex items-center gap-1 transition-colors hover:text-foreground focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
        >
          <Download aria-hidden="true" className="size-3" />
          <span>Download .json</span>
        </button>
        <button
          type="button"
          onClick={() => void copyJson()}
          className="inline-flex items-center gap-1 transition-colors hover:text-foreground focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
        >
          {copyStatus === "copied" ? (
            <Check aria-hidden="true" className="size-3 text-success" />
          ) : (
            <Copy aria-hidden="true" className="size-3" />
          )}
          <span>{copyStatus === "copied" ? "Copied" : "Copy JSON"}</span>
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
          <span>{jsonOpen ? "Hide JSON" : `View JSON (${lineCount} ${lineCount === 1 ? "line" : "lines"})`}</span>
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

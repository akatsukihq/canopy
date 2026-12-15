"use client";

import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Image as ImageIcon,
  Minimize2,
  Minus,
  Plus,
  Search,
  UnfoldHorizontal,
  WandSparkles,
  X,
} from "lucide-react";
import { type MouseEvent, type WheelEvent, useEffect, useRef, useState } from "react";

import { CanvasBottomHud, CanvasTopBar, LIGHT_CANVAS_DOT_GRID } from "@/components/CanvasHud";
import { CodeEditor, type CodeEditorHandle } from "@/components/content/CodeEditor";
import { downloadResultContent } from "@/components/ResultView";
import { SplitStack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Muted,
  Strong,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  ToolActionButton,
  toast,
} from "@/components/ui/index.tsx";
import { readTextFileForEditor } from "@/lib/tool-framework/textFileInput";
import {
  bezierEdgePath,
  buildJsonGraph,
  collectCollapsibleIds,
  nodeMatchesQuery,
  parseJsonWithLocation,
  renderGraphToSvgString,
  STARTER_JSON,
  type GraphLayout,
  type GraphNode,
  type ValueType,
} from "./graph";

const MIN_SCALE = 0.2;
const MAX_SCALE = 2.5;
const CARD_HEADER_HEIGHT = 34;
const CARD_ROW_HEIGHT = 24;
const CARD_PADDING_Y = 8;

type Camera = {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
};

function valueClassName(type: ValueType): string {
  switch (type) {
    case "string":
      return "fill-success";
    case "number":
      return "fill-primary";
    case "boolean":
      return "fill-warning";
    case "null":
      return "fill-muted-foreground italic";
    default:
      return "fill-foreground";
  }
}

export default function JsonVisualizerWorkspace(props: WorkspaceProps) {
  const { input, onInputChange, onSeedBaseline, onToolbarActionsChange } = props;
  const starter = props.spec.content.examples?.[0]?.text ?? STARTER_JSON;
  const maxBytes = props.spec.input.kind === "text" ? (props.spec.input.maxLength ?? 524_288) : 524_288;

  const seededRef = useRef(false);
  const latestInput = useRef(input);
  latestInput.current = input;
  const editorRef = useRef<CodeEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const didInitialFitRef = useRef(false);

  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchCursor, setMatchCursor] = useState(0);
  const [camera, setCamera] = useState<Camera>({ x: 24, y: 24, scale: 1 });
  const [panning, setPanning] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const panOriginRef = useRef<{ startX: number; startY: number; camX: number; camY: number } | null>(null);
  const didDragRef = useRef(false);

  // Seed starter example on first open if workspace is empty.
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    if (!latestInput.current.text && latestInput.current.files.length === 0) {
      const next = { ...latestInput.current, text: starter };
      onInputChange(next);
      onSeedBaseline?.(next);
    }
  }, [onInputChange, onSeedBaseline, starter]);

  const trimmed = input.text.trim();
  const parsed = trimmed ? parseJsonWithLocation(trimmed) : null;
  const layout: GraphLayout | null = parsed && parsed.ok ? buildJsonGraph(parsed.value, collapsedIds) : null;
  const parseError = parsed && !parsed.ok ? parsed : null;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matchedNodes: readonly GraphNode[] =
    layout && normalizedQuery ? layout.nodes.filter((node) => nodeMatchesQuery(node, normalizedQuery)) : [];
  const matchedIdSet = new Set(matchedNodes.map((n) => n.id));
  const activeMatchNode = matchedNodes.length > 0 ? matchedNodes[matchCursor % matchedNodes.length] : null;

  const selectedNode = layout?.nodes.find((n) => n.id === selectedNodeId) ?? null;

  function fitToScreen(targetLayout: GraphLayout | null = layout) {
    const el = viewportRef.current;
    if (!el || !targetLayout) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pad = 32;
    const scaleX = (rect.width - pad * 2) / targetLayout.width;
    const scaleY = (rect.height - pad * 2) / targetLayout.height;
    const nextScale = Math.max(MIN_SCALE, Math.min(1, Math.min(scaleX, scaleY)));
    const nextX = (rect.width - targetLayout.width * nextScale) / 2;
    const nextY = (rect.height - targetLayout.height * nextScale) / 2;
    setCamera({ x: nextX, y: nextY, scale: nextScale });
  }

  function centerOnNode(node: GraphNode) {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const targetScale = Math.max(camera.scale, 0.85);
    const centerX = node.x + node.width / 2;
    const centerY = node.y + node.height / 2;
    setCamera({
      scale: targetScale,
      x: rect.width / 2 - centerX * targetScale,
      y: rect.height / 2 - centerY * targetScale,
    });
  }

  // Fit graph into view the first time a valid layout mounts.
  useEffect(() => {
    if (!layout) {
      didInitialFitRef.current = false;
      return;
    }
    if (didInitialFitRef.current) return;
    didInitialFitRef.current = true;
    const raf = window.requestAnimationFrame(() => fitToScreen(layout));
    return () => window.cancelAnimationFrame(raf);
  }, [Boolean(layout)]);

  // When search query changes, reset cursor and center on first match.
  useEffect(() => {
    setMatchCursor(0);
    if (matchedNodes.length > 0) {
      centerOnNode(matchedNodes[0]);
    }
  }, [normalizedQuery]);

  // Register top toolbar actions.
  useEffect(() => {
    onToolbarActionsChange?.({
      primaryActionInWorkspace: true,
      status: layout
        ? `${layout.totalNodes} ${layout.totalNodes === 1 ? "node" : "nodes"} · depth ${layout.maxDepth} · ${layout.totalKeys} ${layout.totalKeys === 1 ? "key" : "keys"}`
        : parseError
          ? `Syntax error on line ${parseError.line}, column ${parseError.column}`
          : undefined,
    });
    return () => onToolbarActionsChange?.(null);
  }, [
    layout?.totalNodes,
    layout?.maxDepth,
    layout?.totalKeys,
    onToolbarActionsChange,
    parseError?.line,
    parseError?.column,
  ]);

  function zoomBy(factor: number) {
    const el = viewportRef.current;
    if (!el) {
      setCamera((c) => ({ ...c, scale: Math.max(MIN_SCALE, Math.min(MAX_SCALE, c.scale * factor)) }));
      return;
    }
    const rect = el.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    setCamera((prev) => {
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  }

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    event.preventDefault();
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pointerX = event.clientX - rect.left;
    const pointerY = event.clientY - rect.top;
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    setCamera((prev) => {
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: pointerX - (pointerX - prev.x) * ratio,
        y: pointerY - (pointerY - prev.y) * ratio,
      };
    });
  }

  function handleMouseDown(event: MouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    didDragRef.current = false;
    setPanning(true);
    panOriginRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      camX: camera.x,
      camY: camera.y,
    };
  }

  function handleMouseMove(event: MouseEvent<HTMLDivElement>) {
    const origin = panOriginRef.current;
    if (!origin) return;
    const dx = event.clientX - origin.startX;
    const dy = event.clientY - origin.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      didDragRef.current = true;
    }
    setCamera((prev) => ({
      ...prev,
      x: origin.camX + dx,
      y: origin.camY + dy,
    }));
  }

  function handleMouseUp() {
    panOriginRef.current = null;
    setPanning(false);
  }

  function toggleCollapse(nodeId: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  function collapseAll() {
    if (!parsed || !parsed.ok) return;
    const all = collectCollapsibleIds(parsed.value);
    all.delete("$"); // Keep root expanded so top-level branches stay visible.
    setCollapsedIds(all);
  }

  function expandAll() {
    setCollapsedIds(new Set());
  }

  function stepMatch(delta: number) {
    if (matchedNodes.length === 0) return;
    const nextIndex = (matchCursor + delta + matchedNodes.length) % matchedNodes.length;
    setMatchCursor(nextIndex);
    const target = matchedNodes[nextIndex];
    setSelectedNodeId(target.id);
    centerOnNode(target);
  }

  function formatJson(pretty: boolean) {
    if (!parsed || !parsed.ok) {
      toast.error("Fix JSON syntax errors before formatting.");
      return;
    }
    const formatted = pretty ? JSON.stringify(parsed.value, null, 2) : JSON.stringify(parsed.value);
    onInputChange({ ...latestInput.current, files: [], text: formatted });
    toast.success(pretty ? "Formatted JSON" : "Minified JSON");
  }

  async function uploadJsonFile(file: File) {
    try {
      const loaded = await readTextFileForEditor(file, {
        maxEditableBytes: maxBytes,
        maxLength: maxBytes,
      });
      onInputChange({ ...latestInput.current, files: [file], text: loaded.text });
      setCollapsedIds(new Set());
      setSelectedNodeId(null);
      didInitialFitRef.current = false;
      toast.success(`Loaded ${file.name}`);
    } catch {
      toast.error(`Could not read ${file.name}.`);
    }
  }

  function exportSvg() {
    if (!layout) return;
    const svg = renderGraphToSvgString(layout);
    downloadResultContent(svg, "image/svg+xml;charset=utf-8", "json-graph.svg");
    toast.success("Exported json-graph.svg");
  }

  function exportPng() {
    if (!layout) return;
    const svg = renderGraphToSvgString(layout);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new window.Image();
    img.onload = () => {
      try {
        const dpr = Math.min(2, Math.max(1, Math.floor(4096 / Math.max(layout.width, layout.height, 1))));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(layout.width * dpr);
        canvas.height = Math.round(layout.height * dpr);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");
        ctx.scale(dpr, dpr);
        ctx.fillStyle = "#F8FAFC";
        ctx.fillRect(0, 0, layout.width, layout.height);
        ctx.drawImage(img, 0, 0, layout.width, layout.height);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) {
            toast.error("Could not generate PNG image.");
            return;
          }
          const pngUrl = URL.createObjectURL(pngBlob);
          const link = document.createElement("a");
          link.href = pngUrl;
          link.download = "json-graph.png";
          document.body.append(link);
          link.click();
          link.remove();
          window.setTimeout(() => URL.revokeObjectURL(pngUrl), 1_000);
          toast.success("Exported json-graph.png");
        }, "image/png");
      } catch {
        toast.error("Could not export PNG.");
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      toast.error("Could not render graph to PNG.");
    };
    img.src = url;
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied ${label}`);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <input
        accept=".json,application/json,text/plain"
        className="sr-only"
        onChange={(event) => {
          const picked = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (picked) void uploadJsonFile(picked);
        }}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />

      <SplitStack className="min-h-0 flex-1" defaultSize={34} maxSize={60} minSize={22} presentation>
        {/* Left Pane: JSON Editor */}
        <WorkspaceSurface
          actions={
            <TooltipProvider>
              <div className="flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Format JSON"
                      disabled={!parsed || !parsed.ok}
                      onClick={() => formatJson(true)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <WandSparkles aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Pretty-print JSON</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Minify JSON"
                      disabled={!parsed || !parsed.ok}
                      onClick={() => formatJson(false)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <Minimize2 aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Minify JSON</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <ToolActionButton
                      action="paste"
                      iconOnly
                      onClick={async () => {
                        try {
                          const text = await navigator.clipboard.readText();
                          onInputChange({ ...input, files: [], text });
                        } catch {
                          toast.error("Could not read from the clipboard.");
                        }
                      }}
                      type="button"
                    >
                      Paste JSON
                    </ToolActionButton>
                  </TooltipTrigger>
                  <TooltipContent>Paste JSON</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <ToolActionButton
                      action="upload"
                      iconOnly
                      onClick={() => fileInputRef.current?.click()}
                      type="button"
                    >
                      Upload JSON
                    </ToolActionButton>
                  </TooltipTrigger>
                  <TooltipContent>Upload .json file</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <ToolActionButton
                      action="download"
                      disabled={!input.text.trim()}
                      iconOnly
                      onClick={() => downloadResultContent(input.text, "application/json;charset=utf-8", "data.json")}
                      type="button"
                    >
                      Download JSON
                    </ToolActionButton>
                  </TooltipTrigger>
                  <TooltipContent>Download .json</TooltipContent>
                </Tooltip>
              </div>
            </TooltipProvider>
          }
          className="h-full"
          purpose="editor"
          title="JSON Input"
        >
          <div className="flex min-h-0 flex-1 flex-col">
            {parseError ? (
              <div
                className="flex items-start justify-between gap-2 border-b border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
                role="alert"
              >
                <div className="min-w-0">
                  <Strong className="block text-xs text-destructive">
                    {`Syntax error at line ${parseError.line}, column ${parseError.column}`}
                  </Strong>
                  <span className="block truncate font-mono text-[11px]">{parseError.message}</span>
                </div>
                <Button
                  className="h-6 shrink-0 px-2 text-[11px]"
                  onClick={() => editorRef.current?.scrollToLine(parseError.line, parseError.column)}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  Jump
                </Button>
              </div>
            ) : null}

            <div className="min-h-0 flex-1">
              <CodeEditor
                aria-label="JSON input"
                className="h-full"
                editorRef={editorRef}
                errorLine={parseError ? parseError.line : null}
                language="json"
                maxLength={maxBytes}
                onChange={(text) => onInputChange({ ...latestInput.current, files: [], text })}
                showLineNumbers
                value={input.text}
              />
            </div>
          </div>
        </WorkspaceSurface>

        {/* Right Pane: Interactive Node-Graph Viewport */}
        <WorkspaceSurface
          actions={
            <TooltipProvider>
              <div className="flex flex-wrap items-center gap-1.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Expand all nodes"
                      disabled={!layout || collapsedIds.size === 0}
                      onClick={expandAll}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      <UnfoldHorizontal aria-hidden="true" className="size-3.5" />
                      Expand
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Expand all collapsed subtrees</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Collapse subtrees"
                      disabled={!layout}
                      onClick={collapseAll}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      <Minus aria-hidden="true" className="size-3.5" />
                      Collapse
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Collapse nested branches</TooltipContent>
                </Tooltip>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button disabled={!layout} size="xs" type="button">
                      <Download aria-hidden="true" className="size-3.5" />
                      Export
                      <ChevronDown aria-hidden="true" className="size-3 opacity-80" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={exportSvg}>
                      <Download aria-hidden="true" />
                      Download SVG (Vector)
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={exportPng}>
                      <ImageIcon aria-hidden="true" />
                      Download PNG
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </TooltipProvider>
          }
          className="h-full"
          purpose="preview"
          title="Graph View"
        >
          <div
            className={
              fullscreen
                ? "fixed inset-0 z-50 flex min-h-0 flex-1 flex-col bg-[#fcfcfd]"
                : "flex min-h-0 flex-1 flex-col"
            }
          >
            {layout?.truncated ? (
              <div className="border-b border-border bg-muted/40 px-3 py-1 text-xs text-muted-foreground">
                Showing the first {layout.totalNodes} nodes for smooth performance. Collapse branches to inspect deeper
                subtrees.
              </div>
            ) : null}

            {/* Interactive SVG Canvas */}
            <div className="relative min-h-0 flex-1 overflow-hidden bg-[#fcfcfd]">
              <div
                className={`h-full w-full select-none ${panning ? "cursor-grabbing" : "cursor-grab"}`}
                onMouseDown={handleMouseDown}
                onMouseLeave={handleMouseUp}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onWheel={handleWheel}
                ref={viewportRef}
              >
                {!trimmed ? (
                  <div className="flex h-full items-center justify-center p-6 text-center">
                    <Muted>Paste or upload JSON on the left to visualize its interactive node graph.</Muted>
                  </div>
                ) : parseError ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                    <Strong className="text-destructive">
                      {`Invalid JSON (line ${parseError.line}, column ${parseError.column})`}
                    </Strong>
                    <Muted className="max-w-md font-mono text-xs">{parseError.message}</Muted>
                  </div>
                ) : layout ? (
                  <svg aria-label="Interactive JSON node graph" className="h-full w-full" role="img">
                    <defs>
                      <filter height="130%" id="json-node-shadow" width="130%" x="-15%" y="-10%">
                        <feDropShadow dx="0" dy="1.5" floodColor="#0f172a" floodOpacity="0.07" stdDeviation="2.5" />
                      </filter>
                      <pattern
                        height={LIGHT_CANVAS_DOT_GRID.gap * camera.scale}
                        id="json-visualizer-grid"
                        patternUnits="userSpaceOnUse"
                        width={LIGHT_CANVAS_DOT_GRID.gap * camera.scale}
                        x={camera.x % (LIGHT_CANVAS_DOT_GRID.gap * camera.scale)}
                        y={camera.y % (LIGHT_CANVAS_DOT_GRID.gap * camera.scale)}
                      >
                        <circle
                          cx={(LIGHT_CANVAS_DOT_GRID.gap * camera.scale) / 2}
                          cy={(LIGHT_CANVAS_DOT_GRID.gap * camera.scale) / 2}
                          fill={LIGHT_CANVAS_DOT_GRID.color}
                          r={Math.max(0.55, (LIGHT_CANVAS_DOT_GRID.size / 2) * camera.scale)}
                        />
                      </pattern>
                    </defs>
                    <rect fill="url(#json-visualizer-grid)" height="100%" width="100%" />

                    <g transform={`translate(${camera.x}, ${camera.y}) scale(${camera.scale})`}>
                      {/* Smooth Bézier connectors */}
                      {layout.edges.map((edge) => {
                        const midX = (edge.x1 + edge.x2) / 2;
                        const midY = (edge.y1 + edge.y2) / 2;
                        const highlighted = selectedNodeId === edge.fromId || selectedNodeId === edge.toId;
                        const pillWidth = Math.max(28, Math.min(120, edge.label.length * 7 + 14));
                        const clipped = edge.label.length > 15 ? `${edge.label.slice(0, 14)}…` : edge.label;
                        return (
                          <g key={edge.id}>
                            <path
                              className={highlighted ? "stroke-primary" : "stroke-slate-400/75"}
                              d={bezierEdgePath(edge)}
                              fill="none"
                              strokeWidth={highlighted ? 2.2 : 1.75}
                            />
                            <rect
                              className={highlighted ? "fill-accent stroke-primary" : "fill-card stroke-slate-300"}
                              height={20}
                              rx={10}
                              strokeWidth={1}
                              width={pillWidth}
                              x={midX - pillWidth / 2}
                              y={midY - 10}
                            />
                            <text
                              className={
                                highlighted
                                  ? "fill-primary font-mono text-[10px] font-medium"
                                  : "fill-slate-600 font-mono text-[10px] font-medium"
                              }
                              textAnchor="middle"
                              x={midX}
                              y={midY + 3.5}
                            >
                              {clipped}
                            </text>
                          </g>
                        );
                      })}

                      {/* Node cards */}
                      {layout.nodes.map((node) => {
                        const isSelected = selectedNodeId === node.id;
                        const isActiveMatch = activeMatchNode?.id === node.id;
                        const isMatched = matchedIdSet.has(node.id);
                        const titleClip = node.label.length > 24 ? `${node.label.slice(0, 23)}…` : node.label;
                        const hasChildren = node.totalChildEdges > 0;

                        return (
                          <g
                            className="cursor-pointer"
                            key={node.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (didDragRef.current) return;
                              setSelectedNodeId(node.id);
                            }}
                            transform={`translate(${node.x}, ${node.y})`}
                          >
                            <rect
                              className={
                                isSelected || isActiveMatch
                                  ? "fill-card stroke-primary"
                                  : isMatched
                                    ? "fill-card stroke-warning"
                                    : "fill-card stroke-slate-300"
                              }
                              filter="url(#json-node-shadow)"
                              height={node.height}
                              rx={10}
                              strokeWidth={isSelected || isActiveMatch ? 2.2 : isMatched ? 1.8 : 1.3}
                              width={node.width}
                            />
                            <path
                              className={
                                isSelected || isActiveMatch
                                  ? "fill-accent"
                                  : isMatched
                                    ? "fill-warning-soft"
                                    : "fill-slate-100/90"
                              }
                              d={`M 10 0 H ${node.width - 10} Q ${node.width} 0 ${node.width} 10 V ${CARD_HEADER_HEIGHT} H 0 V 10 Q 0 0 10 0 Z`}
                            />
                            {node.entries.length > 0 ? (
                              <line
                                className="stroke-slate-200"
                                x1={0}
                                x2={node.width}
                                y1={CARD_HEADER_HEIGHT}
                                y2={CARD_HEADER_HEIGHT}
                              />
                            ) : null}

                            <text className="fill-foreground font-mono text-[12px] font-semibold" x={12} y={21}>
                              {titleClip}
                            </text>

                            <text
                              className="fill-primary font-mono text-[11px] font-medium"
                              textAnchor="end"
                              x={hasChildren ? node.width - 30 : node.width - 12}
                              y={21}
                            >
                              {node.badge}
                            </text>

                            {hasChildren ? (
                              <g
                                className="cursor-pointer"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  toggleCollapse(node.id);
                                }}
                                transform={`translate(${node.width - 24}, 8)`}
                              >
                                <rect
                                  className={
                                    node.collapsed ? "fill-primary stroke-primary" : "fill-card stroke-slate-300"
                                  }
                                  height={18}
                                  rx={5}
                                  width={18}
                                />
                                <text
                                  className={
                                    node.collapsed
                                      ? "fill-primary-foreground font-mono text-[12px] font-bold"
                                      : "fill-foreground font-mono text-[12px] font-bold"
                                  }
                                  textAnchor="middle"
                                  x={9}
                                  y={13}
                                >
                                  {node.collapsed ? "+" : "−"}
                                </text>
                              </g>
                            ) : null}

                            {node.entries.map((entry, idx) => {
                              const rowY = CARD_HEADER_HEIGHT + CARD_PADDING_Y + idx * CARD_ROW_HEIGHT + 16;
                              const keyClip = entry.key.length > 18 ? `${entry.key.slice(0, 17)}…` : entry.key;
                              const valClip =
                                entry.valueText.length > 26 ? `${entry.valueText.slice(0, 25)}…` : entry.valueText;
                              const entryMatched =
                                normalizedQuery.length > 0 &&
                                (entry.key.toLowerCase().includes(normalizedQuery) ||
                                  entry.valueText.toLowerCase().includes(normalizedQuery));
                              return (
                                <g key={`${entry.key}-${idx}`}>
                                  {entryMatched ? (
                                    <rect
                                      className="fill-warning-soft"
                                      height={CARD_ROW_HEIGHT - 2}
                                      rx={4}
                                      width={node.width - 12}
                                      x={6}
                                      y={rowY - 14}
                                    />
                                  ) : null}
                                  <text className="fill-muted-foreground font-mono text-[11px]" x={12} y={rowY}>
                                    {`${keyClip}:`}
                                  </text>
                                  <text
                                    className={`font-mono text-[11px] ${valueClassName(entry.valueType)}`}
                                    textAnchor="end"
                                    x={node.width - 12}
                                    y={rowY}
                                  >
                                    {valClip}
                                  </text>
                                </g>
                              );
                            })}
                          </g>
                        );
                      })}
                    </g>
                  </svg>
                ) : null}
              </div>

              {layout ? (
                <>
                  <CanvasTopBar
                    fullscreen={fullscreen}
                    fullscreenLabel="Fullscreen graph"
                    leftSlot={
                      <div className="pointer-events-auto flex min-w-0 items-center gap-1.5">
                        <div className="relative w-44 sm:w-52">
                          <Input
                            aria-label="Search keys and values in graph"
                            className={
                              searchQuery ? "h-8 bg-card/95 pr-7 text-xs shadow-xs" : "h-8 bg-card/95 text-xs shadow-xs"
                            }
                            data-suffix={searchQuery ? "true" : undefined}
                            leadingIcon={<Search className="size-3.5" />}
                            onChange={(event) => setSearchQuery(event.currentTarget.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                stepMatch(event.shiftKey ? -1 : 1);
                              }
                            }}
                            placeholder="Search keys or values…"
                            value={searchQuery}
                          />
                          {searchQuery ? (
                            <button
                              aria-label="Clear graph search"
                              className="absolute top-1/2 right-2 z-10 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                              onClick={() => setSearchQuery("")}
                              type="button"
                            >
                              <X aria-hidden="true" className="size-3.5" />
                            </button>
                          ) : null}
                        </div>

                        {normalizedQuery ? (
                          <div className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-card/95 px-2 whitespace-nowrap shadow-xs backdrop-blur-xs">
                            <Caption className="font-mono whitespace-nowrap text-muted-foreground tabular-nums">
                              {matchedNodes.length > 0
                                ? `${(matchCursor % matchedNodes.length) + 1} / ${matchedNodes.length}`
                                : "0 matches"}
                            </Caption>
                            <Button
                              aria-label="Previous match"
                              disabled={matchedNodes.length === 0}
                              onClick={() => stepMatch(-1)}
                              size="icon-xs"
                              type="button"
                              variant="ghost"
                            >
                              <ChevronUp aria-hidden="true" className="size-3.5" />
                            </Button>
                            <Button
                              aria-label="Next match"
                              disabled={matchedNodes.length === 0}
                              onClick={() => stepMatch(1)}
                              size="icon-xs"
                              type="button"
                              variant="ghost"
                            >
                              <ChevronDown aria-hidden="true" className="size-3.5" />
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    }
                    onFullscreenChange={setFullscreen}
                    summary={
                      !normalizedQuery ? (
                        <>
                          <span className="font-medium text-foreground tabular-nums">
                            {`${layout.totalNodes} ${layout.totalNodes === 1 ? "node" : "nodes"}`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{`depth ${layout.maxDepth}`}</span>
                        </>
                      ) : undefined
                    }
                  />

                  <CanvasBottomHud
                    fitViewTooltip="Fit entire graph to viewport"
                    onFitView={() => fitToScreen()}
                    onZoomIn={() => zoomBy(1.2)}
                    onZoomOut={() => zoomBy(1 / 1.2)}
                    zoom={camera.scale}
                  />
                </>
              ) : null}
            </div>

            {/* Selected Node Path & Value Inspector */}
            {selectedNode ? (
              <div className="border-t border-border bg-card px-4 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Badge className="font-mono text-[10px]" variant="secondary">
                      {selectedNode.kind}
                    </Badge>
                    <code className="truncate font-mono text-xs font-medium text-foreground">{selectedNode.path}</code>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      onClick={() => void copyText(selectedNode.path, "JSONPath")}
                      size="xs"
                      type="button"
                      variant="outline"
                    >
                      <Copy aria-hidden="true" className="size-3" />
                      Copy path
                    </Button>
                    <Button
                      onClick={() => void copyText(JSON.stringify(selectedNode.rawValue, null, 2), "node value")}
                      size="xs"
                      type="button"
                      variant="outline"
                    >
                      <Copy aria-hidden="true" className="size-3" />
                      Copy value
                    </Button>
                    {selectedNode.totalChildEdges > 0 ? (
                      <Button onClick={() => toggleCollapse(selectedNode.id)} size="xs" type="button" variant="ghost">
                        {selectedNode.collapsed ? (
                          <Plus aria-hidden="true" className="size-3" />
                        ) : (
                          <ChevronRight aria-hidden="true" className="size-3" />
                        )}
                        {selectedNode.collapsed ? "Expand branch" : "Collapse branch"}
                      </Button>
                    ) : null}
                    <Button
                      aria-label="Close node inspector"
                      onClick={() => setSelectedNodeId(null)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <X aria-hidden="true" className="size-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </WorkspaceSurface>
      </SplitStack>
    </div>
  );
}

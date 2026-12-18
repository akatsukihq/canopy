"use client";

import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  type Connection,
  type Edge,
  type EdgeTypes,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ChevronDown, Download, LayoutGrid, Link2, Play, Plus, Square, Upload, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { type ChangeEvent, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  CanvasBottomHud,
  CanvasTopBar,
  LIGHT_CANVAS_DOT_GRID,
  LIGHT_CANVAS_STYLE,
  LIGHT_MINIMAP_PROPS,
} from "@/components/CanvasHud";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import { useMobileWorkbench } from "@/components/ui/components/mobile-workbench-dock";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { createWorkflowNode, getNodeDefinition, summarizeNode } from "./nodeCatalog.ts";
import { FileDropInput, NodeInspector, resolveFileInputAccept } from "./NodeInspector.tsx";
import { NodePickerContent, NodePickerPopover } from "./NodePickerPopover.tsx";
import { WORKFLOW_TEMPLATES, type WorkflowTemplate } from "./templates.ts";
import { cleanupWorkflowArtifacts, createIdleSnapshot, runWorkflow, type WorkflowCache } from "./workflowEngine.ts";
import { findMissingWorkflowInputs, type MissingWorkflowInput } from "./workflowInputs.ts";
import { WorkflowEdge, type WorkflowCanvasEdge } from "./WorkflowEdge.tsx";
import { getIconBadgeTone, WorkflowNode, WorkflowNodeIcon, type WorkflowCanvasNode } from "./WorkflowNode.tsx";
import {
  buildWorkflowStudioHref,
  decodeWorkflowHash,
  extractWorkflowHashToken,
  WORKFLOW_TEMPLATE_PARAM,
} from "./workflowShare.ts";
import {
  arePortsCompatible,
  autoLayoutWorkflow,
  parseWorkflowJson,
  serializeWorkflow,
  wouldCreateCycle,
  type PortKind,
  type WorkflowEdgeRecord,
  type WorkflowGraph,
  type WorkflowNodePosition,
  type WorkflowNodeRecord,
  type WorkflowRunSnapshot,
} from "./workflowTypes.ts";

const NODE_TYPES: NodeTypes = {
  workflowNode: WorkflowNode,
};

const EDGE_TYPES: EdgeTypes = {
  workflowEdge: WorkflowEdge,
};

type QuickAddState = {
  readonly sourceNodeId: string;
  readonly sourceHandle: string;
  readonly sourceKind: PortKind;
  readonly anchorRect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
};

function hasFileInputNodes(graph: WorkflowGraph): boolean {
  return graph.nodes.some((node) => {
    const def = getNodeDefinition(node.typeId);
    return def?.binding.kind === "input-files" || node.typeId === "input.files";
  });
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable='true']"));
}

function computeBranchPosition(graph: WorkflowGraph, sourceNode: WorkflowNodeRecord): WorkflowNodePosition {
  const existingChildren = graph.edges
    .filter((edge) => edge.source === sourceNode.id)
    .map((edge) => graph.nodes.find((node) => node.id === edge.target))
    .filter((node): node is WorkflowNodeRecord => Boolean(node));

  const x = Math.round(sourceNode.position.x + 300);
  if (existingChildren.length === 0) {
    return { x, y: Math.round(sourceNode.position.y) };
  }
  const maxY = Math.max(...existingChildren.map((child) => child.position.y));
  return { x, y: Math.round(maxY + 124) };
}

function computeNewNodePosition(graph: WorkflowGraph, selectedNodeId: string | null): WorkflowNodePosition {
  if (selectedNodeId) {
    const selected = graph.nodes.find((node) => node.id === selectedNodeId);
    if (selected) {
      return computeBranchPosition(graph, selected);
    }
  }
  if (graph.nodes.length === 0) {
    return { x: 80, y: 180 };
  }
  const maxX = Math.max(...graph.nodes.map((node) => node.position.x));
  const avgY = graph.nodes.reduce((sum, node) => sum + node.position.y, 0) / graph.nodes.length;
  return { x: Math.round(maxX + 300), y: Math.round(avgY) };
}

function makeEdgeId(source: string, sourceHandle: string, target: string, targetHandle: string): string {
  return `e-${source}-${sourceHandle}-${target}-${targetHandle}-${Date.now().toString(36)}`;
}

function triggerJsonDownload(content: string, fileName: string) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 120);
}

interface WorkflowCanvasInnerProps {
  readonly graph: WorkflowGraph;
  readonly snapshot: WorkflowRunSnapshot;
  readonly selectedNodeId: string | null;
  readonly selectedEdgeId: string | null;
  readonly inputFilesByNode: Readonly<Record<string, readonly File[]>>;
  readonly missingInputs: readonly MissingWorkflowInput[];
  readonly layoutVersion: number;
  readonly focusRequest: { readonly nodeId: string; readonly nonce: number } | null;
  readonly revealRequest: { readonly nodeId: string; readonly nonce: number } | null;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly onSelectEdge: (edgeId: string | null) => void;
  readonly onNodePositionCommit: (nodeId: string, position: WorkflowNodePosition) => void;
  readonly onConnectEdge: (connection: Connection) => void;
  readonly onDeleteEdge: (edgeId: string) => void;
  readonly onReconnectEdge: (oldEdgeId: string, connection: Connection) => void;
  readonly onRunNode: (nodeId: string) => void;
  readonly onToggleNodeDisabled: (nodeId: string) => void;
  readonly onDuplicateNode: (nodeId: string) => void;
  readonly onDeleteNode: (nodeId: string) => void;
  readonly onAutoLayout: () => void;
  readonly onQuickAddFromNode: (
    nodeId: string,
    sourceHandle: string,
    sourceKind: PortKind,
    anchorElement: HTMLElement,
  ) => void;
  readonly onDropFilesOnNode: (nodeId: string, files: readonly File[]) => void;
  readonly onMissingInputClick: () => void;
  readonly onOpenAddPicker: () => void;
  readonly isRunning?: boolean;
}

function WorkflowCanvasInner({
  graph,
  snapshot,
  selectedNodeId,
  selectedEdgeId,
  inputFilesByNode,
  missingInputs,
  layoutVersion,
  focusRequest,
  revealRequest,
  onSelectNode,
  onSelectEdge,
  onNodePositionCommit,
  onConnectEdge,
  onDeleteEdge,
  onReconnectEdge,
  onRunNode,
  onToggleNodeDisabled,
  onDuplicateNode,
  onDeleteNode,
  onAutoLayout,
  onQuickAddFromNode,
  onDropFilesOnNode,
  onMissingInputClick,
  onOpenAddPicker,
  isRunning = false,
}: WorkflowCanvasInnerProps) {
  const reactFlow = useReactFlow();
  const { zoom } = useViewport();
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [nodes, setNodes, onNodesChange] = useNodesState<WorkflowCanvasNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<WorkflowCanvasEdge>([]);
  const canvasWrapperRef = useRef<HTMLDivElement>(null);
  const hadNodesRef = useRef(graph.nodes.length > 0);
  const edgeReconnectSuccessfulRef = useRef(true);
  const reconnectingEdgeIdRef = useRef<string | null>(null);

  const quickAddRef = useRef(onQuickAddFromNode);
  quickAddRef.current = onQuickAddFromNode;
  const dropFilesRef = useRef(onDropFilesOnNode);
  dropFilesRef.current = onDropFilesOnNode;
  const deleteEdgeRef = useRef(onDeleteEdge);
  deleteEdgeRef.current = onDeleteEdge;
  const runNodeRef = useRef(onRunNode);
  runNodeRef.current = onRunNode;
  const toggleDisableRef = useRef(onToggleNodeDisabled);
  toggleDisableRef.current = onToggleNodeDisabled;
  const duplicateNodeRef = useRef(onDuplicateNode);
  duplicateNodeRef.current = onDuplicateNode;
  const deleteNodeRef = useRef(onDeleteNode);
  deleteNodeRef.current = onDeleteNode;

  const missingNodeIds = new Set(missingInputs.map((item) => item.nodeId));
  const missingInputCount = missingInputs.length;

  // Keep ReactFlow nodes & edges cleanly synchronized with WorkflowGraph + run snapshot
  useEffect(() => {
    const nextNodes: WorkflowCanvasNode[] = graph.nodes.map((node) => {
      const def = getNodeDefinition(node.typeId);
      const files = inputFilesByNode[node.id] ?? [];
      const attachedFilesBytes = files.reduce((sum, file) => sum + file.size, 0);
      return {
        id: node.id,
        type: "workflowNode",
        className: "[&.selected]:!z-[1002] hover:!z-[1003] focus-within:!z-[1003]",
        position: { x: node.position.x, y: node.position.y },
        selected: node.id === selectedNodeId,
        data: {
          node,
          definition: def,
          summary: summarizeNode(node),
          runResult: snapshot.results[node.id],
          needsInput: missingNodeIds.has(node.id),
          attachedFilesCount: files.length,
          attachedFilesBytes,
          isWorkflowRunning: isRunning,
          onQuickAdd: (nId, handle, kind, el) => quickAddRef.current(nId, handle, kind, el),
          onDropFiles:
            def?.binding.kind === "input-files" && !isRunning
              ? (nId, dropped) => dropFilesRef.current(nId, dropped)
              : undefined,
          onRunNode: (nId) => runNodeRef.current(nId),
          onToggleDisable: (nId) => toggleDisableRef.current(nId),
          onDuplicateNode: (nId) => duplicateNodeRef.current(nId),
          onDeleteNode: (nId) => deleteNodeRef.current(nId),
        },
      };
    });

    const nextEdges: WorkflowCanvasEdge[] = graph.edges.map((edge) => {
      const sourceResult = snapshot.results[edge.source];
      const isSelected = edge.id === selectedEdgeId;
      const isConnectedToSelected =
        selectedNodeId !== null && (edge.source === selectedNodeId || edge.target === selectedNodeId);
      const isEdgeRunning = sourceResult?.status === "running";
      const isError = sourceResult?.status === "error";
      const isDone = sourceResult?.status === "done" || sourceResult?.status === "cached";

      const stroke = isSelected
        ? "#2563eb"
        : isError
          ? "#ef4444"
          : isEdgeRunning || isConnectedToSelected
            ? "#2563eb"
            : isDone
              ? "#64748b"
              : "#94a3b8";

      return {
        id: edge.id,
        source: edge.source,
        sourceHandle: edge.sourceHandle,
        target: edge.target,
        targetHandle: edge.targetHandle,
        type: "workflowEdge",
        animated: isEdgeRunning,
        selected: isSelected,
        data: {
          isRunning,
          onDeleteEdge: (eId) => deleteEdgeRef.current(eId),
        },
        style: {
          stroke,
          strokeWidth: isSelected || isConnectedToSelected || isEdgeRunning ? 2 : 1.5,
        },
      };
    });

    setNodes(nextNodes);
    setEdges(nextEdges);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, snapshot, selectedNodeId, selectedEdgeId, inputFilesByNode, missingInputs, isRunning]);

  // Fit view only on explicit whole-graph changes (template load, import, Auto-layout) or first node on an empty canvas
  useEffect(() => {
    if (graph.nodes.length === 0) return;
    const timer = window.setTimeout(() => {
      void reactFlow.fitView({ padding: 0.22, maxZoom: 1, duration: 220 });
    }, 40);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutVersion, reactFlow]);

  useEffect(() => {
    const hasNodes = graph.nodes.length > 0;
    const transitionedFromEmpty = !hadNodesRef.current && hasNodes;
    hadNodesRef.current = hasNodes;
    if (!transitionedFromEmpty) return;
    const timer = window.setTimeout(() => {
      void reactFlow.fitView({ padding: 0.22, maxZoom: 1, duration: 220 });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [graph.nodes.length, reactFlow]);

  // Gently pan (preserving current zoom) only if a newly added or duplicated node falls outside the viewport
  useEffect(() => {
    if (!revealRequest) return;
    const target = graph.nodes.find((node) => node.id === revealRequest.nodeId);
    const wrapper = canvasWrapperRef.current;
    if (!target || !wrapper) return;

    const timer = window.setTimeout(() => {
      const rect = wrapper.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const viewport = reactFlow.getViewport();
      const nodeW = 250;
      const nodeH = 84;
      const left = target.position.x * viewport.zoom + viewport.x;
      const right = (target.position.x + nodeW) * viewport.zoom + viewport.x;
      const top = target.position.y * viewport.zoom + viewport.y;
      const bottom = (target.position.y + nodeH) * viewport.zoom + viewport.y;

      const padX = 56;
      const padTop = 64;
      const padBottom = 88;
      let dx = 0;
      let dy = 0;

      if (right > rect.width - padX) {
        dx = rect.width - padX - right;
      } else if (left < padX) {
        dx = padX - left;
      }

      if (bottom > rect.height - padBottom) {
        dy = rect.height - padBottom - bottom;
      } else if (top < padTop) {
        dy = padTop - top;
      }

      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
      void reactFlow.setViewport({ x: viewport.x + dx, y: viewport.y + dy, zoom: viewport.zoom }, { duration: 200 });
    }, 30);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealRequest?.nonce]);

  // Smoothly center a node when clicked from the Inspector execution trace without zooming out
  useEffect(() => {
    if (!focusRequest) return;
    const target = graph.nodes.find((node) => node.id === focusRequest.nodeId);
    if (!target) return;
    const timer = window.setTimeout(() => {
      const currentZoom = reactFlow.getViewport().zoom;
      void reactFlow.setCenter(target.position.x + 125, target.position.y + 40, {
        zoom: Math.max(currentZoom, 0.9),
        duration: 220,
      });
    }, 20);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.nonce]);

  function handleIsValidConnection(candidate: Connection | Edge): boolean {
    if (!candidate.source || !candidate.target) return false;
    if (candidate.source === candidate.target) return false;

    const sourceNode = graph.nodes.find((node) => node.id === candidate.source);
    const targetNode = graph.nodes.find((node) => node.id === candidate.target);
    if (!sourceNode || !targetNode) return false;

    const sourceDef = getNodeDefinition(sourceNode.typeId);
    const targetDef = getNodeDefinition(targetNode.typeId);
    if (!sourceDef || !targetDef) return false;

    const sourcePort = sourceDef.outputs.find((port) => port.id === candidate.sourceHandle) ?? sourceDef.outputs[0];
    const targetPort = targetDef.inputs.find((port) => port.id === candidate.targetHandle) ?? targetDef.inputs[0];
    if (!sourcePort || !targetPort) return false;

    if (!arePortsCompatible(sourcePort.kind, targetPort.kind)) return false;

    const edgesToCheck = reconnectingEdgeIdRef.current
      ? graph.edges.filter((edge) => edge.id !== reconnectingEdgeIdRef.current)
      : graph.edges;

    const duplicate = edgesToCheck.some(
      (edge) =>
        edge.source === candidate.source &&
        edge.sourceHandle === sourcePort.id &&
        edge.target === candidate.target &&
        edge.targetHandle === targetPort.id,
    );
    if (duplicate) return false;

    if (wouldCreateCycle(graph.nodes, edgesToCheck, candidate.source, candidate.target)) {
      return false;
    }

    return true;
  }

  function handleNodeDragStop(_event: unknown, dragged: WorkflowCanvasNode) {
    onNodePositionCommit(dragged.id, {
      x: Math.round(dragged.position.x),
      y: Math.round(dragged.position.y),
    });
  }

  const summaryText = `${graph.nodes.length} ${graph.nodes.length === 1 ? "node" : "nodes"} · ${graph.edges.length} ${
    graph.edges.length === 1 ? "link" : "links"
  }`;

  return (
    <div
      ref={canvasWrapperRef}
      className={
        fullscreen
          ? "fixed inset-0 z-50 h-full w-full min-w-0 bg-[#fcfcfd]"
          : "relative h-full w-full min-w-0 bg-[#fcfcfd]"
      }
    >
      {graph.nodes.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="text-sm font-medium text-slate-900">Start a visual workflow</div>
          <p className="max-w-xs text-xs leading-relaxed text-slate-500">
            Add a node to chain local data, image, PDF, or video transforms, or pick a starter from Examples.
          </p>
          <div className="mt-1 flex items-center justify-center">
            <Button onClick={onOpenAddPicker} size="sm" variant="outline">
              <Plus aria-hidden="true" />
              Add node
            </Button>
          </div>
        </div>
      ) : (
        <ReactFlow
          className="light bg-[#fcfcfd]"
          deleteKeyCode={null}
          edges={edges}
          edgesReconnectable={!isRunning}
          edgeTypes={EDGE_TYPES}
          fitView
          fitViewOptions={{ padding: 0.22, maxZoom: 1 }}
          isValidConnection={handleIsValidConnection}
          maxZoom={1.75}
          minZoom={0.25}
          nodes={nodes}
          nodeTypes={NODE_TYPES}
          onConnect={onConnectEdge}
          onEdgeClick={(_event, edge) => {
            onSelectEdge(edge.id);
            onSelectNode(null);
          }}
          onEdgesChange={onEdgesChange}
          onNodeClick={(_event, node) => {
            onSelectEdge(null);
            onSelectNode(node.id);
          }}
          onNodeDragStop={handleNodeDragStop}
          onNodesChange={onNodesChange}
          onPaneClick={() => {
            onSelectNode(null);
            onSelectEdge(null);
          }}
          onReconnect={(oldEdge, newConnection) => {
            edgeReconnectSuccessfulRef.current = true;
            reconnectingEdgeIdRef.current = null;
            onReconnectEdge(oldEdge.id, newConnection);
          }}
          onReconnectEnd={(_event, edge) => {
            reconnectingEdgeIdRef.current = null;
            if (!edgeReconnectSuccessfulRef.current) {
              onDeleteEdge(edge.id);
            }
            edgeReconnectSuccessfulRef.current = true;
          }}
          onReconnectStart={(_event, edge) => {
            edgeReconnectSuccessfulRef.current = false;
            reconnectingEdgeIdRef.current = edge.id;
          }}
          proOptions={{ hideAttribution: true }}
          style={LIGHT_CANVAS_STYLE}
        >
          <Background variant={BackgroundVariant.Dots} {...LIGHT_CANVAS_DOT_GRID} />
          {showMiniMap ? (
            <MiniMap
              {...LIGHT_MINIMAP_PROPS}
              nodeColor={(node) => {
                const status = snapshot.results[node.id]?.status;
                if (status === "error") return "#ef4444";
                if (status === "running") return "#2563eb";
                if (missingNodeIds.has(node.id)) return "#f59e0b";
                if (status === "done") return "#10b981";
                return "#cbd5e1";
              }}
            />
          ) : null}
        </ReactFlow>
      )}

      <CanvasTopBar
        fullscreen={fullscreen}
        fullscreenLabel="Fullscreen canvas"
        leftSlot={
          <Button
            className="pointer-events-auto h-7 rounded-md border-border bg-card/95 shadow-xs backdrop-blur-xs md:hidden"
            disabled={isRunning}
            onClick={onOpenAddPicker}
            size="xs"
            type="button"
            variant="outline"
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add node
          </Button>
        }
        onFullscreenChange={setFullscreen}
        summary={
          <span className="inline-flex items-center gap-2 tabular-nums">
            <span className={missingInputCount > 0 ? "hidden sm:inline" : undefined}>{summaryText}</span>
            {snapshot.status === "running" ? (
              <span className="inline-flex items-center gap-1 font-medium text-primary">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-primary animate-pulse" />
                Running
              </span>
            ) : (
              <>
                {snapshot.status === "error" ? <span className="font-medium text-red-600">Error</span> : null}
                {missingInputCount > 0 ? (
                  <button
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning transition-colors hover:bg-amber-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={onMissingInputClick}
                    type="button"
                  >
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-amber-500" />
                    <span>{`Waiting for input (${missingInputCount})`}</span>
                  </button>
                ) : null}
              </>
            )}
          </span>
        }
      />

      <CanvasBottomHud
        disabled={graph.nodes.length === 0}
        minimap={{
          active: showMiniMap,
          onToggle: () => setShowMiniMap((prev) => !prev),
        }}
        onAutoLayout={onAutoLayout}
        onFitView={() => void reactFlow.fitView({ padding: 0.22, maxZoom: 1, duration: 220 })}
        onZoomIn={() => void reactFlow.zoomIn({ duration: 150 })}
        onZoomOut={() => void reactFlow.zoomOut({ duration: 150 })}
        zoom={zoom}
      />
    </div>
  );
}

export default function DataPipelineWorkspace(props: WorkspaceProps) {
  const [graph, setGraph] = useState<WorkflowGraph>(() => {
    const raw = props.settings.recipeJson ?? props.settings.workflowJson;
    if (typeof raw === "string" && raw.trim() && raw.trim() !== "[]") {
      const parsed = parseWorkflowJson(raw, props.input.text);
      if (parsed.ok && parsed.graph.nodes.length > 0) {
        return parsed.graph;
      }
    }
    return { version: 2, nodes: [], edges: [] };
  });

  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(() => {
    const raw = props.settings.recipeJson ?? props.settings.workflowJson;
    if (typeof raw === "string" && raw.trim() && raw.trim() !== "[]") {
      const matched = WORKFLOW_TEMPLATES.find((tpl) => serializeWorkflow(tpl.graph) === raw.trim());
      return matched?.id ?? null;
    }
    return null;
  });

  const [snapshot, setSnapshot] = useState<WorkflowRunSnapshot>(() => createIdleSnapshot(graph));
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [inputFilesByNode, setInputFilesByNode] = useState<Record<string, readonly File[]>>({});
  const [inputDialogNodeIds, setInputDialogNodeIds] = useState<readonly string[] | null>(null);
  const [toolbarPickerOpen, setToolbarPickerOpen] = useState(false);
  const [mobilePickerOpen, setMobilePickerOpen] = useState(false);
  const [quickAdd, setQuickAdd] = useState<QuickAddState | null>(null);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [focusRequest, setFocusRequest] = useState<{ readonly nodeId: string; readonly nonce: number } | null>(null);
  const [revealRequest, setRevealRequest] = useState<{ readonly nodeId: string; readonly nonce: number } | null>(null);
  const [isDesktop, setIsDesktop] = useState(true);
  const mobileDock = useMobileWorkbench();
  const isMobileDock = Boolean(mobileDock?.isMobile);
  const inspectorSheetId = useId();
  const wasRunningRef = useRef(false);

  const cacheRef = useRef<WorkflowCache>(new Map());
  const abortRef = useRef<AbortController | null>(null);
  const snapshotRef = useRef<WorkflowRunSnapshot>(snapshot);
  snapshotRef.current = snapshot;
  const graphRef = useRef<WorkflowGraph>(graph);
  graphRef.current = graph;
  const activeTemplateIdRef = useRef<string | null>(activeTemplateId);
  activeTemplateIdRef.current = activeTemplateId;
  const didHandleMountHashRef = useRef(false);
  const didLoadValidHashRef = useRef(false);
  const didLoadTemplateParamRef = useRef(false);
  const inputFilesRef = useRef<Record<string, readonly File[]>>(inputFilesByNode);
  inputFilesRef.current = inputFilesByNode;
  const inputDialogNodeIdsRef = useRef<readonly string[] | null>(inputDialogNodeIds);
  inputDialogNodeIdsRef.current = inputDialogNodeIds;
  const lastSyncedJsonRef = useRef<string | null>(null);
  const prevExternalRecipeRef = useRef<unknown>(props.settings.recipeJson ?? props.settings.workflowJson);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const isRunning = snapshot.status === "running";

  // Responsive panel orientation (horizontal >= 64rem, stacked below)
  useEffect(() => {
    const media = window.matchMedia("(min-width: 64rem)");
    const update = () => setIsDesktop(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // Toolbar handlers kept in a ref so the top WorkbenchShell bar stays in sync without effect churn
  const toolbarHandlersRef = useRef({
    loadTemplate: (_tpl: WorkflowTemplate) => {},
    addNode: (_typeId: string) => {},
    autoLayout: () => {},
    exportJson: () => {},
    copyShareLink: () => {},
    clearCanvas: () => {},
    runWorkflow: () => {},
    cancelRun: () => {},
  });

  function commitGraph(nextGraph: WorkflowGraph, options?: { readonly clearTemplate?: boolean }) {
    setGraph(nextGraph);
    graphRef.current = nextGraph;
    if (options?.clearTemplate !== false) {
      setActiveTemplateId(null);
      activeTemplateIdRef.current = null;
    }
    const serialized = serializeWorkflow(nextGraph);
    lastSyncedJsonRef.current = serialized;
    props.onSettingChange("recipeJson", serialized);
  }

  async function executeGraph(targetGraph: WorkflowGraph, startFromNodeId?: string) {
    if (targetGraph.nodes.length === 0) {
      toast.error("Add at least one node before running the workflow.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const result = await runWorkflow({
      graph: targetGraph,
      fileInputs: inputFilesRef.current,
      fallbackText: props.input.text,
      cache: cacheRef.current,
      startFromNodeId,
      signal: controller.signal,
      onSnapshot: (nextSnapshot) => {
        if (abortRef.current === controller) {
          setSnapshot(nextSnapshot);
        }
      },
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
      setSnapshot(result);
    }
  }

  function handleCancelRun() {
    abortRef.current?.abort();
  }

  function loadWorkflowFromHash(hash: string): boolean {
    const token = extractWorkflowHashToken(hash);
    if (!token) return false;
    const parsed = decodeWorkflowHash(token);
    if (!parsed.ok) {
      toast.error(parsed.error);
      return false;
    }

    const previousGraph = graphRef.current;
    const previousTemplateId = activeTemplateIdRef.current;
    const canRestore =
      previousGraph.nodes.length > 0 && serializeWorkflow(previousGraph) !== serializeWorkflow(parsed.graph);

    abortRef.current?.abort();
    void cleanupWorkflowArtifacts(snapshotRef.current, cacheRef.current);
    cacheRef.current.clear();
    inputFilesRef.current = {};
    setInputFilesByNode({});
    setInputDialogNodeIds(null);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setSnapshot(createIdleSnapshot(parsed.graph));
    commitGraph(parsed.graph);
    setLayoutVersion((v) => v + 1);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);

    const nodeCount = parsed.graph.nodes.length;
    toast.success(`Loaded shared workflow (${nodeCount} ${nodeCount === 1 ? "node" : "nodes"}).`, {
      ...(canRestore
        ? {
            action: {
              label: "Restore previous",
              onClick: () => {
                abortRef.current?.abort();
                void cleanupWorkflowArtifacts(snapshotRef.current, cacheRef.current);
                cacheRef.current.clear();
                inputFilesRef.current = {};
                setInputFilesByNode({});
                setInputDialogNodeIds(null);
                setSelectedNodeId(null);
                setSelectedEdgeId(null);
                setActiveTemplateId(previousTemplateId);
                activeTemplateIdRef.current = previousTemplateId;
                setSnapshot(createIdleSnapshot(previousGraph));
                commitGraph(previousGraph, { clearTemplate: false });
                setLayoutVersion((v) => v + 1);
              },
            },
          }
        : {}),
    });
    return true;
  }

  const loadWorkflowFromHashRef = useRef(loadWorkflowFromHash);
  loadWorkflowFromHashRef.current = loadWorkflowFromHash;

  // Initial mount: load `#workflow=` or `?template=` if present, else auto-run hydrated pure-data workflow
  useEffect(() => {
    const hashToken = extractWorkflowHashToken(window.location.hash);
    if (hashToken !== null) {
      if (!didHandleMountHashRef.current) {
        didHandleMountHashRef.current = true;
        if (loadWorkflowFromHashRef.current(window.location.hash)) {
          didLoadValidHashRef.current = true;
        }
      }
      return;
    }

    if (!didLoadTemplateParamRef.current) {
      const templateId = new URLSearchParams(window.location.search).get(WORKFLOW_TEMPLATE_PARAM)?.trim();
      if (templateId) {
        didLoadTemplateParamRef.current = true;
        const matched = WORKFLOW_TEMPLATES.find((tpl) => tpl.id === templateId);
        if (matched) {
          handleLoadTemplate(matched);
          toast.success(`Loaded template "${matched.name}".`);
          return;
        }
        toast.error("Unknown workflow template.");
      }
    }

    if (!didLoadValidHashRef.current && graphRef.current.nodes.length > 0 && !hasFileInputNodes(graphRef.current)) {
      void executeGraph(graphRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen for `#workflow=` hash changes after mount
  useEffect(() => {
    function handleHashChange() {
      if (extractWorkflowHashToken(window.location.hash) !== null) {
        loadWorkflowFromHashRef.current(window.location.hash);
      }
    }
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  // Sync external changes to props.settings.recipeJson (e.g. Canopy Reset / Undo / Saved snapshot)
  useEffect(() => {
    const raw = props.settings.recipeJson ?? props.settings.workflowJson;
    if (raw === prevExternalRecipeRef.current) return;
    prevExternalRecipeRef.current = raw;
    if (typeof raw !== "string") return;
    if (raw === lastSyncedJsonRef.current) return;

    const trimmed = raw.trim();
    if (!trimmed || trimmed === "[]") {
      abortRef.current?.abort();
      void cleanupWorkflowArtifacts(snapshotRef.current, cacheRef.current);
      cacheRef.current.clear();
      const empty: WorkflowGraph = { version: 2, nodes: [], edges: [] };
      lastSyncedJsonRef.current = trimmed || "[]";
      inputFilesRef.current = {};
      setInputFilesByNode({});
      setInputDialogNodeIds(null);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setActiveTemplateId(null);
      setGraph(empty);
      graphRef.current = empty;
      setSnapshot(createIdleSnapshot(empty));
      setLayoutVersion((v) => v + 1);
      return;
    }

    const parsed = parseWorkflowJson(trimmed, props.input.text);
    if (!parsed.ok) return;
    lastSyncedJsonRef.current = trimmed;
    abortRef.current?.abort();
    void cleanupWorkflowArtifacts(snapshotRef.current, cacheRef.current);
    cacheRef.current.clear();
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setInputDialogNodeIds(null);
    setActiveTemplateId(null);
    setGraph(parsed.graph);
    graphRef.current = parsed.graph;
    setSnapshot(createIdleSnapshot(parsed.graph));
    setLayoutVersion((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.settings.recipeJson, props.settings.workflowJson]);

  // Cleanup OPFS artifacts & abort in-flight runs on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      void cleanupWorkflowArtifacts(snapshotRef.current, cacheRef.current);
      cacheRef.current.clear();
    };
  }, []);

  // Keyboard Delete / Backspace to delete selected node or edge
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableElement(event.target)) return;
      if (inputDialogNodeIdsRef.current !== null) return;
      if (snapshotRef.current.status === "running") return;

      if (selectedEdgeId) {
        event.preventDefault();
        handleDeleteEdge(selectedEdgeId);
        return;
      }

      if (selectedNodeId) {
        event.preventDefault();
        handleDeleteNode(selectedNodeId);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNodeId, selectedEdgeId]);

  function handleLoadTemplate(template: WorkflowTemplate) {
    abortRef.current?.abort();
    void cleanupWorkflowArtifacts(snapshotRef.current, cacheRef.current);
    cacheRef.current.clear();
    inputFilesRef.current = {};
    setInputFilesByNode({});
    setInputDialogNodeIds(null);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setActiveTemplateId(template.id);
    activeTemplateIdRef.current = template.id;
    setSnapshot(createIdleSnapshot(template.graph));
    commitGraph(template.graph, { clearTemplate: false });
    setLayoutVersion((v) => v + 1);
    if (!hasFileInputNodes(template.graph)) {
      void executeGraph(template.graph);
    }
  }

  function handleAddNodeFromToolbar(typeId: string) {
    const position = computeNewNodePosition(graph, selectedNodeId);
    const newNode = createWorkflowNode(typeId, position);
    const newDef = getNodeDefinition(typeId);
    const nextEdges: WorkflowEdgeRecord[] = [...graph.edges];

    // Auto-wire from currently selected node when ports are compatible
    if (selectedNodeId && newDef && newDef.inputs.length > 0) {
      const sourceNode = graph.nodes.find((node) => node.id === selectedNodeId);
      const sourceDef = sourceNode ? getNodeDefinition(sourceNode.typeId) : undefined;
      const sourcePort = sourceDef?.outputs[0];
      if (sourceNode && sourcePort) {
        const compatibleTarget = newDef.inputs.find((port) => arePortsCompatible(sourcePort.kind, port.kind));
        if (compatibleTarget) {
          nextEdges.push({
            id: makeEdgeId(sourceNode.id, sourcePort.id, newNode.id, compatibleTarget.id),
            source: sourceNode.id,
            sourceHandle: sourcePort.id,
            target: newNode.id,
            targetHandle: compatibleTarget.id,
          });
        }
      }
    }

    const nextGraph: WorkflowGraph = {
      version: 2,
      nodes: [...graph.nodes, newNode],
      edges: nextEdges,
    };
    commitGraph(nextGraph);
    setSelectedEdgeId(null);
    setSelectedNodeId(newNode.id);
    setRevealRequest((prev) => ({ nodeId: newNode.id, nonce: (prev?.nonce ?? 0) + 1 }));
  }

  function handleQuickAddSelect(typeId: string) {
    if (!quickAdd) return;
    const sourceNode = graph.nodes.find((node) => node.id === quickAdd.sourceNodeId);
    const position = sourceNode ? computeBranchPosition(graph, sourceNode) : computeNewNodePosition(graph, null);
    const newNode = createWorkflowNode(typeId, position);
    const newDef = getNodeDefinition(typeId);
    const nextEdges: WorkflowEdgeRecord[] = [...graph.edges];

    if (sourceNode && newDef) {
      const compatibleTarget = newDef.inputs.find((port) => arePortsCompatible(quickAdd.sourceKind, port.kind));
      if (compatibleTarget) {
        nextEdges.push({
          id: makeEdgeId(sourceNode.id, quickAdd.sourceHandle, newNode.id, compatibleTarget.id),
          source: sourceNode.id,
          sourceHandle: quickAdd.sourceHandle,
          target: newNode.id,
          targetHandle: compatibleTarget.id,
        });
      }
    }

    const nextGraph: WorkflowGraph = {
      version: 2,
      nodes: [...graph.nodes, newNode],
      edges: nextEdges,
    };
    setQuickAdd(null);
    commitGraph(nextGraph);
    setSelectedEdgeId(null);
    setSelectedNodeId(newNode.id);
    setRevealRequest((prev) => ({ nodeId: newNode.id, nonce: (prev?.nonce ?? 0) + 1 }));
  }

  function handleDeleteEdge(edgeId: string) {
    if (snapshotRef.current.status === "running") return;
    const current = graphRef.current;
    if (!current.edges.some((edge) => edge.id === edgeId)) return;
    commitGraph({
      version: 2,
      nodes: current.nodes,
      edges: current.edges.filter((edge) => edge.id !== edgeId),
    });
    setSelectedEdgeId((prev) => (prev === edgeId ? null : prev));
  }

  function handleReconnectEdge(oldEdgeId: string, connection: Connection) {
    if (snapshotRef.current.status === "running") return;
    if (!connection.source || !connection.target) return;
    const current = graphRef.current;
    const remainingEdges = current.edges.filter((edge) => edge.id !== oldEdgeId);
    const sourceNode = current.nodes.find((node) => node.id === connection.source);
    const targetNode = current.nodes.find((node) => node.id === connection.target);
    if (!sourceNode || !targetNode) return;

    const sourceDef = getNodeDefinition(sourceNode.typeId);
    const targetDef = getNodeDefinition(targetNode.typeId);
    const sourcePort = sourceDef?.outputs.find((port) => port.id === connection.sourceHandle) ?? sourceDef?.outputs[0];
    const targetPort = targetDef?.inputs.find((port) => port.id === connection.targetHandle) ?? targetDef?.inputs[0];
    if (!sourcePort || !targetPort) return;

    if (!arePortsCompatible(sourcePort.kind, targetPort.kind)) {
      toast.error("Those ports carry incompatible data types.");
      return;
    }
    if (wouldCreateCycle(current.nodes, remainingEdges, sourceNode.id, targetNode.id)) {
      toast.error("Circular connections aren't allowed — data flows left to right.");
      return;
    }

    const duplicate = remainingEdges.some(
      (edge) =>
        edge.source === sourceNode.id &&
        edge.sourceHandle === sourcePort.id &&
        edge.target === targetNode.id &&
        edge.targetHandle === targetPort.id,
    );
    if (duplicate) {
      commitGraph({ version: 2, nodes: current.nodes, edges: remainingEdges });
      setSelectedEdgeId((prev) => (prev === oldEdgeId ? null : prev));
      return;
    }

    const filteredEdges = targetPort.multiple
      ? remainingEdges
      : remainingEdges.filter((edge) => !(edge.target === targetNode.id && edge.targetHandle === targetPort.id));

    const nextEdge: WorkflowEdgeRecord = {
      id: makeEdgeId(sourceNode.id, sourcePort.id, targetNode.id, targetPort.id),
      source: sourceNode.id,
      sourceHandle: sourcePort.id,
      target: targetNode.id,
      targetHandle: targetPort.id,
    };

    commitGraph({
      version: 2,
      nodes: current.nodes,
      edges: [...filteredEdges, nextEdge],
    });
    setSelectedEdgeId((prev) => (prev === oldEdgeId ? nextEdge.id : prev));
  }

  function handleConnectEdge(connection: Connection) {
    if (!connection.source || !connection.target) return;
    const sourceNode = graph.nodes.find((node) => node.id === connection.source);
    const targetNode = graph.nodes.find((node) => node.id === connection.target);
    if (!sourceNode || !targetNode) return;

    const sourceDef = getNodeDefinition(sourceNode.typeId);
    const targetDef = getNodeDefinition(targetNode.typeId);
    const sourcePort = sourceDef?.outputs.find((port) => port.id === connection.sourceHandle) ?? sourceDef?.outputs[0];
    const targetPort = targetDef?.inputs.find((port) => port.id === connection.targetHandle) ?? targetDef?.inputs[0];
    if (!sourcePort || !targetPort) return;

    if (!arePortsCompatible(sourcePort.kind, targetPort.kind)) {
      toast.error("Those ports carry incompatible data types.");
      return;
    }
    if (wouldCreateCycle(graph.nodes, graph.edges, sourceNode.id, targetNode.id)) {
      toast.error("Circular connections aren't allowed — data flows left to right.");
      return;
    }

    const duplicate = graph.edges.some(
      (edge) =>
        edge.source === sourceNode.id &&
        edge.sourceHandle === sourcePort.id &&
        edge.target === targetNode.id &&
        edge.targetHandle === targetPort.id,
    );
    if (duplicate) return;

    // For single-input ports (multiple !== true), replace an existing edge on the same target port cleanly
    const filteredEdges = targetPort.multiple
      ? graph.edges
      : graph.edges.filter((edge) => !(edge.target === targetNode.id && edge.targetHandle === targetPort.id));

    const newEdge: WorkflowEdgeRecord = {
      id: makeEdgeId(sourceNode.id, sourcePort.id, targetNode.id, targetPort.id),
      source: sourceNode.id,
      sourceHandle: sourcePort.id,
      target: targetNode.id,
      targetHandle: targetPort.id,
    };

    commitGraph({
      version: 2,
      nodes: graph.nodes,
      edges: [...filteredEdges, newEdge],
    });
  }

  function handleNodePositionCommit(nodeId: string, position: WorkflowNodePosition) {
    const nextGraph: WorkflowGraph = {
      version: 2,
      nodes: graph.nodes.map((node) => (node.id === nodeId ? { ...node, position } : node)),
      edges: graph.edges,
    };
    commitGraph(nextGraph, { clearTemplate: false });
  }

  function handleUpdateNodeSetting(nodeId: string, key: string, value: unknown) {
    const nextGraph: WorkflowGraph = {
      version: 2,
      nodes: graph.nodes.map((node) =>
        node.id === nodeId ? { ...node, settings: { ...node.settings, [key]: value } } : node,
      ),
      edges: graph.edges,
    };
    commitGraph(nextGraph);
  }

  function handleUpdateNodeFiles(nodeId: string, files: readonly File[]) {
    setInputFilesByNode((prev) => {
      const next = { ...prev, [nodeId]: files };
      inputFilesRef.current = next;
      return next;
    });
  }

  function handleDropFilesOnNode(nodeId: string, droppedFiles: readonly File[]) {
    if (snapshotRef.current.status === "running" || droppedFiles.length === 0) return;
    const node = graphRef.current.nodes.find((entry) => entry.id === nodeId);
    const def = node ? getNodeDefinition(node.typeId) : undefined;
    if (!node || def?.binding.kind !== "input-files") return;

    const existing = inputFilesRef.current[nodeId] ?? [];
    const nextFiles = [...existing, ...droppedFiles];
    handleUpdateNodeFiles(nodeId, nextFiles);

    const nodeLabel = node.label?.trim() || def.name;
    const fileDesc = droppedFiles.length === 1 ? droppedFiles[0].name : `${droppedFiles.length} files`;
    toast.success(`Added ${fileDesc} to ${nodeLabel}.`);
  }

  function handleOpenMissingInputs(
    missing: readonly MissingWorkflowInput[] = findMissingWorkflowInputs(
      graphRef.current,
      inputFilesRef.current,
      props.input.text,
    ),
  ): boolean {
    const promptable = missing.filter((item) => item.kind === "files" || item.kind === "text");
    if (promptable.length > 0) {
      setInputDialogNodeIds(promptable.map((item) => item.nodeId));
      return true;
    }

    const firstUnconnected = missing.find((item) => item.kind === "unconnected");
    if (firstUnconnected) {
      setSelectedEdgeId(null);
      setSelectedNodeId(firstUnconnected.nodeId);
      setFocusRequest((prev) => ({ nodeId: firstUnconnected.nodeId, nonce: (prev?.nonce ?? 0) + 1 }));
      if (isMobileDock) {
        mobileDock?.openSheet("sidebar");
      }
      toast.error(`Connect an input to "${firstUnconnected.label}" before running.`);
      return true;
    }

    return false;
  }

  function handleRequestRunWorkflow() {
    if (graphRef.current.nodes.length === 0) {
      toast.error("Add at least one node before running the workflow.");
      return;
    }
    if (handleOpenMissingInputs()) {
      return;
    }
    void executeGraph(graphRef.current);
  }

  function handleConfirmInputDialogRun() {
    setInputDialogNodeIds(null);
    const remainingMissing = findMissingWorkflowInputs(graphRef.current, inputFilesRef.current, props.input.text);
    const firstUnconnected = remainingMissing.find((item) => item.kind === "unconnected");
    if (firstUnconnected) {
      setSelectedEdgeId(null);
      setSelectedNodeId(firstUnconnected.nodeId);
      setFocusRequest((prev) => ({ nodeId: firstUnconnected.nodeId, nonce: (prev?.nonce ?? 0) + 1 }));
      if (isMobileDock) {
        mobileDock?.openSheet("sidebar");
      }
      toast.error(`Connect an input to "${firstUnconnected.label}" before running.`);
      return;
    }
    void executeGraph(graphRef.current);
  }

  function handleToggleNodeDisabled(nodeId: string) {
    if (snapshotRef.current.status === "running") return;
    const current = graphRef.current;
    const nextGraph: WorkflowGraph = {
      version: 2,
      nodes: current.nodes.map((node) =>
        node.id === nodeId ? { ...node, disabled: node.disabled ? undefined : true } : node,
      ),
      edges: current.edges,
    };
    commitGraph(nextGraph);
  }

  function handleDuplicateNode(nodeId: string) {
    if (snapshotRef.current.status === "running") return;
    const current = graphRef.current;
    const source = current.nodes.find((node) => node.id === nodeId);
    if (!source) return;
    const base = createWorkflowNode(source.typeId, {
      x: Math.round(source.position.x + 36),
      y: Math.round(source.position.y + 100),
    });
    const duplicated: WorkflowNodeRecord = {
      ...base,
      label: source.label,
      settings: { ...source.settings },
      ...(source.disabled ? { disabled: true } : {}),
    };
    const existingFiles = inputFilesRef.current[nodeId];
    if (existingFiles && existingFiles.length > 0) {
      handleUpdateNodeFiles(duplicated.id, [...existingFiles]);
    }
    commitGraph({
      version: 2,
      nodes: [...current.nodes, duplicated],
      edges: current.edges,
    });
    setSelectedEdgeId(null);
    setSelectedNodeId(duplicated.id);
    setRevealRequest((prev) => ({ nodeId: duplicated.id, nonce: (prev?.nonce ?? 0) + 1 }));
  }

  function handleRunFromNode(nodeId: string) {
    if (snapshotRef.current.status === "running") return;
    void executeGraph(graphRef.current, nodeId);
  }

  function handleDeleteNode(nodeId: string) {
    if (snapshotRef.current.status === "running") return;
    const current = graphRef.current;
    const nextGraph: WorkflowGraph = {
      version: 2,
      nodes: current.nodes.filter((node) => node.id !== nodeId),
      edges: current.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
    };
    cacheRef.current.delete(nodeId);
    setInputFilesByNode((prev) => {
      if (!(nodeId in prev)) return prev;
      const next = { ...prev };
      delete next[nodeId];
      inputFilesRef.current = next;
      return next;
    });
    setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
    commitGraph(nextGraph);
  }

  function handleAutoLayout() {
    if (graph.nodes.length === 0) return;
    const laidOut = autoLayoutWorkflow(graph);
    commitGraph(laidOut, { clearTemplate: false });
    setLayoutVersion((v) => v + 1);
  }

  function handleExportJson() {
    const formatted = JSON.stringify(JSON.parse(serializeWorkflow(graph)), null, 2);
    triggerJsonDownload(formatted, "canopy-workflow.json");
  }

  async function handleCopyShareLink() {
    const currentGraph = graphRef.current;
    if (currentGraph.nodes.length === 0) {
      toast.error("Add at least one node before sharing a workflow link.");
      return;
    }
    try {
      const currentTemplateId = activeTemplateIdRef.current;
      const matchedTemplate = currentTemplateId
        ? WORKFLOW_TEMPLATES.find((tpl) => tpl.id === currentTemplateId)
        : undefined;
      const isUnmodifiedTemplate =
        Boolean(matchedTemplate) && serializeWorkflow(matchedTemplate!.graph) === serializeWorkflow(currentGraph);
      const href = isUnmodifiedTemplate
        ? buildWorkflowStudioHref({ templateId: currentTemplateId, basePath: window.location.pathname })
        : buildWorkflowStudioHref({ graph: currentGraph, basePath: window.location.pathname });
      const shareUrl = new URL(href, window.location.origin).href;
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Share link copied — workflow stays 100% local in the URL.");
    } catch {
      toast.error("Could not copy share link to clipboard.");
    }
  }

  async function handleImportJson(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseWorkflowJson(text, props.input.text);
      if (!parsed.ok) {
        toast.error(parsed.error);
        return;
      }
      abortRef.current?.abort();
      void cleanupWorkflowArtifacts(snapshotRef.current, cacheRef.current);
      cacheRef.current.clear();
      inputFilesRef.current = {};
      setInputFilesByNode({});
      setInputDialogNodeIds(null);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setSnapshot(createIdleSnapshot(parsed.graph));
      commitGraph(parsed.graph);
      setLayoutVersion((v) => v + 1);
      toast.success(`Imported workflow (${parsed.graph.nodes.length} nodes).`);
    } catch {
      toast.error("Could not read workflow JSON file.");
    }
  }

  function handleClearCanvas() {
    abortRef.current?.abort();
    void cleanupWorkflowArtifacts(snapshotRef.current, cacheRef.current);
    cacheRef.current.clear();
    const empty: WorkflowGraph = { version: 2, nodes: [], edges: [] };
    inputFilesRef.current = {};
    setInputFilesByNode({});
    setInputDialogNodeIds(null);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setActiveTemplateId(null);
    setGraph(empty);
    graphRef.current = empty;
    setSnapshot(createIdleSnapshot(empty));
    lastSyncedJsonRef.current = "[]";
    props.onSettingChange("recipeJson", "[]");
    props.onSeedBaseline?.({ files: [], text: "" }, { recipeJson: "[]" });
  }

  const activeTemplateName = WORKFLOW_TEMPLATES.find((tpl) => tpl.id === activeTemplateId)?.name ?? "Examples";
  const hasNodes = graph.nodes.length > 0;
  const missingInputs = findMissingWorkflowInputs(graph, inputFilesByNode, props.input.text);
  const onToolbarActionsChange = props.onToolbarActionsChange;
  const selectedNodeRecord = selectedNodeId ? graph.nodes.find((node) => node.id === selectedNodeId) : undefined;
  const selectedNodeTitle = selectedNodeRecord
    ? selectedNodeRecord.label?.trim() ||
      getNodeDefinition(selectedNodeRecord.typeId)?.name ||
      selectedNodeRecord.typeId
    : null;
  const inspectorSheetLabel = selectedNodeTitle ? `Inspector · ${selectedNodeTitle}` : "Node Inspector";

  toolbarHandlersRef.current = {
    loadTemplate: handleLoadTemplate,
    addNode: handleAddNodeFromToolbar,
    autoLayout: handleAutoLayout,
    exportJson: handleExportJson,
    copyShareLink: () => {
      void handleCopyShareLink();
    },
    clearCanvas: handleClearCanvas,
    runWorkflow: handleRequestRunWorkflow,
    cancelRun: handleCancelRun,
  };

  // Register Node Inspector as the mobile bottom sheet sidebar panel on < md
  const registerSheetPanel = mobileDock?.registerSheetPanel;
  useEffect(() => {
    if (!isMobileDock || !registerSheetPanel) return;
    return registerSheetPanel({
      id: inspectorSheetId,
      kind: "sidebar",
      label: inspectorSheetLabel,
    });
  }, [inspectorSheetId, inspectorSheetLabel, isMobileDock, registerSheetPanel]);

  // Sync workflow execution status dot on mobile dock
  const setMobileOutputStatus = mobileDock?.setOutputStatus;
  useEffect(() => {
    if (!isMobileDock || !setMobileOutputStatus) return;
    const nextStatus =
      snapshot.status === "running"
        ? "running"
        : snapshot.status === "error"
          ? "error"
          : snapshot.status === "done"
            ? "ready"
            : "idle";
    setMobileOutputStatus(nextStatus);
    return () => setMobileOutputStatus("idle");
  }, [isMobileDock, setMobileOutputStatus, snapshot.status]);

  // Wire Run / Cancel Workflow into the mobile dock FAB on < md
  const setMobileFabAction = mobileDock?.setFabAction;
  useEffect(() => {
    if (!isMobileDock || !setMobileFabAction) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (isRunning) {
        setMobileFabAction({
          kind: "cancel",
          label: "Cancel workflow",
          onAction: () => toolbarHandlersRef.current.cancelRun(),
        });
        return;
      }
      setMobileFabAction({
        kind: "run",
        label: "Run workflow",
        disabled: !hasNodes || Boolean(props.disabled),
        onAction: () => toolbarHandlersRef.current.runWorkflow(),
      });
    });
    return () => {
      cancelled = true;
      setMobileFabAction(null);
    };
  }, [hasNodes, isMobileDock, isRunning, props.disabled, props.lifecycle, setMobileFabAction]);

  // Auto-open the Inspector sheet on mobile when a run completes or fails
  const openMobileSheet = mobileDock?.openSheet;
  useEffect(() => {
    if (!isMobileDock || !openMobileSheet) {
      wasRunningRef.current = isRunning;
      return;
    }
    if (wasRunningRef.current && !isRunning && (snapshot.status === "done" || snapshot.status === "error")) {
      openMobileSheet("sidebar");
    }
    wasRunningRef.current = isRunning;
  }, [isMobileDock, isRunning, openMobileSheet, snapshot.status]);

  const closeMobileSheet = mobileDock?.closeSheet;
  function handleOpenAddPicker() {
    if (isMobileDock) {
      closeMobileSheet?.();
      setMobilePickerOpen(true);
    } else {
      setToolbarPickerOpen(true);
    }
  }

  useEffect(() => {
    onToolbarActionsChange?.({
      primaryActionInWorkspace: true,
      onReset: () => toolbarHandlersRef.current.clearCanvas(),
      before: (
        <TooltipProvider>
          <div className="flex items-center gap-1.5">
            <NodePickerPopover
              align="start"
              onOpenChange={(open) => {
                if (open && isMobileDock) {
                  closeMobileSheet?.();
                  setMobilePickerOpen(true);
                  return;
                }
                setToolbarPickerOpen(open);
              }}
              onSelect={(typeId) => toolbarHandlersRef.current.addNode(typeId)}
              open={toolbarPickerOpen}
            >
              <Button disabled={isRunning} size="xs" type="button" variant="outline">
                <Plus aria-hidden="true" />
                <span className="max-[420px]:sr-only">Add</span>
                <span className="hidden sm:inline"> node</span>
              </Button>
            </NodePickerPopover>

            <Tooltip>
              <TooltipTrigger asChild>
                <span className="hidden md:inline-flex">
                  <Button
                    aria-label="Auto-layout workflow"
                    disabled={isRunning || !hasNodes}
                    onClick={() => toolbarHandlersRef.current.autoLayout()}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <LayoutGrid aria-hidden="true" className="text-muted-foreground" />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>Auto-layout</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <span className="hidden md:inline-flex">
                  <Button
                    aria-label="Import workflow JSON"
                    disabled={isRunning}
                    onClick={() => importInputRef.current?.click()}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <Upload aria-hidden="true" className="text-muted-foreground" />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>Import JSON</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <span className="hidden md:inline-flex">
                  <Button
                    aria-label="Export workflow JSON"
                    disabled={!hasNodes}
                    onClick={() => toolbarHandlersRef.current.exportJson()}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <Download aria-hidden="true" className="text-muted-foreground" />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>Export JSON</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <span className="hidden md:inline-flex">
                  <Button
                    aria-label="Copy share link"
                    disabled={!hasNodes}
                    onClick={() => toolbarHandlersRef.current.copyShareLink()}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <Link2 aria-hidden="true" className="text-muted-foreground" />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>Copy share link</TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>
      ),
      mobileOverflowActions: [
        {
          id: "auto-layout",
          label: "Auto-layout",
          icon: <LayoutGrid aria-hidden="true" className="size-3.5" />,
          disabled: isRunning || !hasNodes,
          onSelect: () => toolbarHandlersRef.current.autoLayout(),
        },
        {
          id: "import-json",
          label: "Import JSON",
          icon: <Upload aria-hidden="true" className="size-3.5" />,
          disabled: isRunning,
          onSelect: () => importInputRef.current?.click(),
        },
        {
          id: "export-json",
          label: "Export JSON",
          icon: <Download aria-hidden="true" className="size-3.5" />,
          disabled: !hasNodes,
          onSelect: () => toolbarHandlersRef.current.exportJson(),
        },
        {
          id: "copy-share-link",
          label: "Copy share link",
          icon: <Link2 aria-hidden="true" className="size-3.5" />,
          disabled: !hasNodes,
          onSelect: () => toolbarHandlersRef.current.copyShareLink(),
        },
      ],
      exampleControl: (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              className="max-w-[104px] sm:max-w-[220px]"
              disabled={isRunning}
              size="xs"
              type="button"
              variant="outline"
            >
              <span className="truncate">{activeTemplateName}</span>
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[290px] max-w-[calc(100vw-24px)]" size="sm">
            {WORKFLOW_TEMPLATES.map((tpl) => (
              <DropdownMenuItem
                className="flex flex-col items-start gap-0.5 py-2"
                key={tpl.id}
                onSelect={() => toolbarHandlersRef.current.loadTemplate(tpl)}
              >
                <span className="text-xs font-medium text-foreground">{tpl.name}</span>
                <span className="line-clamp-1 text-[11px] text-muted-foreground">{tpl.description}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
      afterExample: isRunning ? (
        <Button onClick={() => toolbarHandlersRef.current.cancelRun()} size="xs" type="button" variant="default">
          <Square aria-hidden="true" className="size-3 fill-current" />
          Cancel
        </Button>
      ) : (
        <Button
          disabled={!hasNodes || props.disabled}
          onClick={() => toolbarHandlersRef.current.runWorkflow()}
          size="xs"
          type="button"
          variant="default"
        >
          <Play aria-hidden="true" className="size-3 fill-current" />
          Run<span className="hidden sm:inline"> workflow</span>
        </Button>
      ),
    });
    return () => {
      onToolbarActionsChange?.(null);
    };
  }, [
    activeTemplateName,
    closeMobileSheet,
    hasNodes,
    isMobileDock,
    isRunning,
    onToolbarActionsChange,
    props.disabled,
    toolbarPickerOpen,
  ]);

  const canvasElement = (
    <ReactFlowProvider>
      <WorkflowCanvasInner
        focusRequest={focusRequest}
        graph={graph}
        inputFilesByNode={inputFilesByNode}
        isRunning={isRunning}
        layoutVersion={layoutVersion}
        missingInputs={missingInputs}
        onAutoLayout={handleAutoLayout}
        onConnectEdge={handleConnectEdge}
        onDeleteEdge={handleDeleteEdge}
        onDeleteNode={handleDeleteNode}
        onDropFilesOnNode={handleDropFilesOnNode}
        onDuplicateNode={handleDuplicateNode}
        onMissingInputClick={() => void handleOpenMissingInputs(missingInputs)}
        onNodePositionCommit={handleNodePositionCommit}
        onOpenAddPicker={handleOpenAddPicker}
        onQuickAddFromNode={(nodeId, sourceHandle, sourceKind, anchorEl) => {
          const rect = anchorEl.getBoundingClientRect();
          setQuickAdd({
            sourceNodeId: nodeId,
            sourceHandle,
            sourceKind,
            anchorRect: {
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            },
          });
        }}
        onReconnectEdge={handleReconnectEdge}
        onRunNode={handleRunFromNode}
        onSelectEdge={setSelectedEdgeId}
        onSelectNode={(nodeId) => {
          setSelectedNodeId(nodeId);
          if (isMobileDock && nodeId) {
            mobileDock?.openSheet("sidebar");
          }
        }}
        onToggleNodeDisabled={handleToggleNodeDisabled}
        revealRequest={revealRequest}
        selectedEdgeId={selectedEdgeId}
        selectedNodeId={selectedNodeId}
        snapshot={snapshot}
      />
    </ReactFlowProvider>
  );

  const inspectorElement = (
    <NodeInspector
      fallbackText={props.input.text}
      graph={graph}
      inputFilesByNode={inputFilesByNode}
      onDeleteNode={handleDeleteNode}
      onRunFromNode={(nodeId) => void executeGraph(graph, nodeId)}
      onRunWorkflow={handleRequestRunWorkflow}
      onSelectNode={(nodeId) => {
        setSelectedEdgeId(null);
        setSelectedNodeId(nodeId);
        if (nodeId) {
          setFocusRequest((prev) => ({ nodeId, nonce: (prev?.nonce ?? 0) + 1 }));
        }
      }}
      onToggleNodeDisabled={handleToggleNodeDisabled}
      onUpdateNodeFiles={handleUpdateNodeFiles}
      onUpdateNodeSetting={handleUpdateNodeSetting}
      running={isRunning}
      selectedNodeId={selectedNodeId}
      snapshot={snapshot}
    />
  );

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-0 min-w-0 flex-col bg-card">
        <input
          accept=".json,application/json"
          className="hidden"
          onChange={(event) => void handleImportJson(event)}
          ref={importInputRef}
          type="file"
        />

        {/* Main Split Workspace: Full-width canvas + bottom sheet inspector on < md; Resizable split on >= md */}
        {isMobileDock ? (
          <>
            <div className="min-h-[460px] w-full min-w-0 flex-1">{canvasElement}</div>
            {mobileDock?.sidebarPortalHost
              ? createPortal(
                  <div className="flex h-full min-h-0 min-w-0 flex-col bg-white">{inspectorElement}</div>,
                  mobileDock.sidebarPortalHost,
                )
              : null}
          </>
        ) : (
          <div className="min-h-[460px] min-w-0 flex-1 md:min-h-0">
            <ResizablePanelGroup
              className="h-full w-full min-w-0"
              id="workflow-studio-panes"
              orientation={isDesktop ? "horizontal" : "vertical"}
            >
              <ResizablePanel
                className="min-h-0 min-w-0"
                defaultSize={isDesktop ? "68%" : "56%"}
                id="workflow-canvas"
                minSize={isDesktop ? "45%" : "36%"}
              >
                {canvasElement}
              </ResizablePanel>

              <ResizableHandle aria-label="Resize canvas and inspector" className="z-20" withHandle />

              <ResizablePanel
                className="min-h-0 min-w-0 overflow-hidden bg-white"
                defaultSize={isDesktop ? "32%" : "44%"}
                id="workflow-inspector"
                minSize={isDesktop ? "24%" : "30%"}
              >
                {inspectorElement}
              </ResizablePanel>
            </ResizablePanelGroup>
          </div>
        )}

        {/* Mobile Add Node overlay drawer (< md) */}
        {isMobileDock ? (
          <Dialog.Root
            onOpenChange={(open) => {
              if (!open) {
                setMobilePickerOpen(false);
                setQuickAdd(null);
              }
            }}
            open={mobilePickerOpen || quickAdd !== null}
          >
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/35" />
              <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 flex max-h-[82dvh] flex-col overflow-hidden rounded-t-[24px] border-t border-border bg-white shadow-xl outline-none">
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
                  <Dialog.Title className="text-sm font-semibold text-slate-900">
                    {quickAdd ? "Connect next node" : "Add workflow node"}
                  </Dialog.Title>
                  <Dialog.Close asChild>
                    <Button aria-label="Close node picker" size="icon-xs" type="button" variant="ghost">
                      <X aria-hidden="true" className="size-4" />
                    </Button>
                  </Dialog.Close>
                </div>
                {mobilePickerOpen || quickAdd !== null ? (
                  <NodePickerContent
                    className="min-h-0 max-h-none w-full max-w-none flex-1"
                    contextSourceKind={quickAdd?.sourceKind ?? null}
                    onClose={() => {
                      setMobilePickerOpen(false);
                      setQuickAdd(null);
                    }}
                    onSelect={(typeId) => {
                      if (quickAdd) {
                        handleQuickAddSelect(typeId);
                      } else {
                        handleAddNodeFromToolbar(typeId);
                      }
                    }}
                  />
                ) : null}
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        ) : (
          /* Context-filtered quick-add popover triggered from a node's output '+' button (desktop) */
          <NodePickerPopover
            align="start"
            anchorRect={quickAdd?.anchorRect ?? null}
            contextSourceKind={quickAdd?.sourceKind ?? null}
            onOpenChange={(open) => {
              if (!open) setQuickAdd(null);
            }}
            onSelect={handleQuickAddSelect}
            open={quickAdd !== null}
            side="right"
          />
        )}

        {/* Option 1: "Inputs needed to run" modal when Run workflow is triggered with missing file/text inputs */}
        {(() => {
          const dialogEntries = (inputDialogNodeIds ?? [])
            .map((nodeId) => {
              const node = graph.nodes.find((entry) => entry.id === nodeId);
              const def = node ? getNodeDefinition(node.typeId) : undefined;
              if (!node || !def) return null;
              if (def.binding.kind !== "input-files" && def.binding.kind !== "input-text") return null;
              const isSatisfied =
                def.binding.kind === "input-files"
                  ? (inputFilesByNode[node.id]?.length ?? 0) > 0
                  : (typeof node.settings.text === "string" && node.settings.text.trim().length > 0) ||
                    props.input.text.trim().length > 0;
              return { node, def, isSatisfied };
            })
            .filter(
              (
                entry,
              ): entry is {
                readonly node: WorkflowNodeRecord;
                readonly def: NonNullable<ReturnType<typeof getNodeDefinition>>;
                readonly isSatisfied: boolean;
              } => entry !== null,
            );

          const dialogOpen = inputDialogNodeIds !== null && dialogEntries.length > 0;
          const allDialogInputsProvided = dialogEntries.length > 0 && dialogEntries.every((entry) => entry.isSatisfied);

          return (
            <Dialog.Root
              onOpenChange={(open) => {
                if (!open) setInputDialogNodeIds(null);
              }}
              open={dialogOpen}
            >
              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 data-[state=open]:animate-[canopy-fade-in_var(--duration-overlay)_var(--ease-out)] data-[state=closed]:animate-[canopy-fade-out_var(--duration-overlay-exit)_var(--ease-out)]" />
                <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[min(85dvh,680px)] w-[min(calc(100vw-2rem),32rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-lg outline-none data-[state=open]:animate-[canopy-dialog-in_var(--duration-overlay)_var(--ease-out)] data-[state=closed]:animate-[canopy-dialog-out_var(--duration-overlay-exit)_var(--ease-out)]">
                  <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
                    <div className="min-w-0">
                      <Dialog.Title className="text-base font-semibold text-foreground">
                        Inputs needed to run
                      </Dialog.Title>
                      <Dialog.Description className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Provide the missing inputs below, then run the workflow.
                      </Dialog.Description>
                    </div>
                    <Dialog.Close asChild>
                      <Button aria-label="Close" size="icon-xs" type="button" variant="ghost">
                        <X aria-hidden="true" className="size-4" />
                      </Button>
                    </Dialog.Close>
                  </div>

                  <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
                    {dialogEntries.map(({ node, def, isSatisfied }) => {
                      const nodeLabel = node.label?.trim() || def.name;
                      return (
                        <div className="space-y-2.5" key={node.id}>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <div
                                className={cn(
                                  "flex size-6 shrink-0 items-center justify-center rounded-md",
                                  getIconBadgeTone(def.family, false, def),
                                )}
                              >
                                <WorkflowNodeIcon definition={def} iconName={def.iconName} size="sm" />
                              </div>
                              <span className="truncate text-xs font-semibold text-foreground">{nodeLabel}</span>
                            </div>
                            <span
                              className={cn(
                                "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                                isSatisfied ? "bg-emerald-50 text-emerald-700" : "bg-warning-soft text-warning",
                              )}
                            >
                              <span
                                aria-hidden="true"
                                className={cn("size-1.5 rounded-full", isSatisfied ? "bg-emerald-500" : "bg-amber-500")}
                              />
                              {isSatisfied ? "Provided" : "Required"}
                            </span>
                          </div>

                          {def.binding.kind === "input-files" ? (
                            <FileDropInput
                              accept={resolveFileInputAccept(node, def.binding.accept)}
                              compact
                              disabled={isRunning}
                              files={inputFilesByNode[node.id] ?? []}
                              label={`Drop files for ${nodeLabel}`}
                              onFilesChange={(next) => handleUpdateNodeFiles(node.id, next)}
                            />
                          ) : (
                            <div className="space-y-1.5">
                              <Textarea
                                aria-label={`Text input for ${nodeLabel}`}
                                className="min-h-[120px] resize-y font-mono text-xs leading-relaxed"
                                disabled={isRunning}
                                onChange={(event) =>
                                  handleUpdateNodeSetting(node.id, "text", event.currentTarget.value)
                                }
                                onKeyDown={(event) => {
                                  if (
                                    (event.metaKey || event.ctrlKey) &&
                                    event.key === "Enter" &&
                                    allDialogInputsProvided &&
                                    !isRunning
                                  ) {
                                    event.preventDefault();
                                    handleConfirmInputDialogRun();
                                  }
                                }}
                                placeholder="Paste CSV, JSON, YAML, text, or encoded payloads…"
                                value={typeof node.settings.text === "string" ? node.settings.text : ""}
                              />
                              <p className="text-[11px] text-muted-foreground">
                                Press Cmd/Ctrl+Enter to run once all inputs are provided.
                              </p>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-muted/30 px-5 py-3.5">
                    <Button onClick={() => setInputDialogNodeIds(null)} size="sm" type="button" variant="outline">
                      Cancel
                    </Button>
                    <Button
                      disabled={!allDialogInputsProvided || isRunning}
                      onClick={handleConfirmInputDialogRun}
                      size="sm"
                      type="button"
                      variant="default"
                    >
                      <Play aria-hidden="true" className="size-3.5 fill-current" />
                      Run workflow
                    </Button>
                  </div>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          );
        })()}
      </div>
    </TooltipProvider>
  );
}

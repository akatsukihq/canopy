"use client";

import "@xyflow/react/dist/style.css";

import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useReactFlow,
  useViewport,
  type Connection,
  type EdgeChangeset,
  type NodeChangeset,
} from "@xyflow/react";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  ArrowDown,
  ArrowRight,
  Ban,
  BringToFront,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileJson,
  Grid2x2,
  Image as ImageIcon,
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Redo2,
  RotateCcw,
  Scan,
  Search,
  SendToBack,
  Shapes,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type DragEvent,
  type ReactNode,
} from "react";

import { DesignRange } from "@/app/devtools/components/color-design/DesignWorkspace";
import { downloadResultContent } from "@/components/ResultView";
import { SettingsStack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Button,
  Caption,
  ColorSwatch,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FieldRoot as Field,
  FieldLabel,
  Input,
  Select,
  Switch,
  Textarea,
  ToolActionButton,
  ToolOptionsPanel,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import {
  COLOR_ORDER,
  DEFAULT_DIAGRAM,
  DEFAULT_NODE_DIMENSIONS,
  DIAGRAM_COLORS,
  autoLayoutDiagram,
  defaultZIndexForKind,
  exportDiagramSvg,
  isContainerKind,
  parseDiagramText,
  rasterizeDiagramPng,
  resolveNodeDimensions,
  stringifyDiagram,
  type DiagramArrowStyle,
  type DiagramBackgroundKind,
  type DiagramBorderStyle,
  type DiagramColorKey,
  type DiagramDocument,
  type DiagramEdgeData,
  type DiagramEdgeRouting,
  type DiagramEdgeStrokeStyle,
  type DiagramNodeData,
  type DiagramNodeKind,
  type FlowchartEdge,
  type FlowchartNode,
} from "./model";
import {
  DIAGRAM_ICONS,
  DIAGRAM_ICON_KEYS,
  DiagramInlineEditContext,
  FLOWCHART_EDGE_TYPES,
  FLOWCHART_NODE_TYPES,
} from "./nodes";
import { PALETTE_SECTIONS, SHAPE_OPTIONS, ShapePreviewBadge, type PaletteItem, type PaletteSectionId } from "./palette";

const DRAG_MIME = "application/x-flowchart-palette-item";
const MAX_HISTORY = 50;

const LIGHT_FLOW_STYLE = {
  colorScheme: "light",
  backgroundColor: "#ffffff",
  "--xy-background-color": "#ffffff",
} as CSSProperties;

const MULTILINE_TITLE_KINDS = new Set<DiagramNodeKind>(["note", "callout", "decision", "circle", "triangle"]);

const SUBTITLE_KINDS = new Set<DiagramNodeKind>([
  "process",
  "rectangle",
  "parallelogram",
  "delay",
  "manualInput",
  "trapezoid",
  "document",
  "multiDocument",
  "display",
  "hexagon",
  "subroutine",
  "card",
  "database",
  "cloud",
  "mobile",
]);

function TooltipIconButton({
  label,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "children"> & {
  label: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button aria-label={label} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 100);
}

function snapshotDocument(nodes: readonly FlowchartNode[], edges: readonly FlowchartEdge[]): DiagramDocument {
  return {
    version: 1,
    nodes: nodes.map((node) => {
      const { width, height } = resolveNodeDimensions(node);
      return {
        id: node.id,
        type: "diagramNode",
        position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
        width: Math.round(width),
        height: Math.round(height),
        style: { width: Math.round(width), height: Math.round(height) },
        zIndex: typeof node.zIndex === "number" ? node.zIndex : defaultZIndexForKind(node.data.kind),
        data: { ...node.data },
      };
    }),
    edges: edges.map((edge) => ({
      id: edge.id,
      type: "diagramEdge",
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle ?? "right",
      targetHandle: edge.targetHandle ?? "left",
      animated: Boolean(edge.data?.animated ?? edge.animated),
      data: {
        label: edge.data?.label,
        routing: edge.data?.routing ?? "smoothstep",
        strokeStyle: edge.data?.strokeStyle ?? "solid",
        arrow: edge.data?.arrow ?? "end",
        color: edge.data?.color ?? "slate",
        animated: Boolean(edge.data?.animated ?? edge.animated),
      },
    })),
  };
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function createNodeFromPalette(item: PaletteItem, x: number, y: number): FlowchartNode {
  const dims = DEFAULT_NODE_DIMENSIONS[item.kind];
  return {
    id: createId(item.kind),
    type: "diagramNode",
    position: { x: Math.round(x), y: Math.round(y) },
    width: dims.width,
    height: dims.height,
    style: { width: dims.width, height: dims.height },
    zIndex: defaultZIndexForKind(item.kind),
    selected: true,
    data: {
      label: item.nodeLabel,
      subtitle: item.subtitle,
      kind: item.kind,
      color: item.color,
      icon: item.icon,
      borderStyle: item.borderStyle ?? (item.kind === "group" ? "dashed" : "solid"),
      fontSize: 13,
    },
  };
}

function readBackgroundSetting(value: unknown): DiagramBackgroundKind {
  if (value === "grid" || value === "blank") return value;
  return "dots";
}

function readExportBackgroundSetting(value: unknown): "white" | "dots" | "transparent" {
  if (value === "dots" || value === "transparent") return value;
  return "white";
}

function readRoutingSetting(value: unknown): DiagramEdgeRouting {
  if (value === "bezier" || value === "straight") return value;
  return "smoothstep";
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

function matchesQuery(item: PaletteItem, query: string): boolean {
  if (!query) return true;
  const hay =
    `${item.label} ${item.kind} ${item.nodeLabel} ${item.subtitle ?? ""} ${item.searchTerms ?? ""}`.toLowerCase();
  return hay.includes(query);
}

function initialOpenSections(): Record<PaletteSectionId, boolean> {
  const state = {} as Record<PaletteSectionId, boolean>;
  for (const section of PALETTE_SECTIONS) {
    state[section.id] = section.defaultOpen;
  }
  return state;
}

type AlignAction = "left" | "centerH" | "right" | "top" | "middleV" | "bottom";

function FlowchartStudioInner(props: WorkspaceProps) {
  const reactFlow = useReactFlow<FlowchartNode, FlowchartEdge>();
  const viewport = useViewport();

  const initialParsed = parseDiagramText(props.input.text);
  const initialDoc = initialParsed.ok ? initialParsed.doc : DEFAULT_DIAGRAM;

  const [nodes, setNodes] = useState<FlowchartNode[]>(() => initialDoc.nodes);
  const [edges, setEdges] = useState<FlowchartEdge[]>(() => initialDoc.edges);
  const [showMinimap, setShowMinimap] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [openSections, setOpenSections] = useState<Record<PaletteSectionId, boolean>>(initialOpenSections);
  const [history, setHistory] = useState<{ past: DiagramDocument[]; future: DiagramDocument[] }>({
    past: [],
    future: [],
  });
  const [exportingScale, setExportingScale] = useState<number | null>(null);

  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const lastSyncedTextRef = useRef<string>(props.input.text.trim() ? props.input.text : stringifyDiagram(initialDoc));
  const clickStaggerRef = useRef(0);
  const lastTextEditRef = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const seededRef = useRef(false);

  const backgroundKind = readBackgroundSetting(props.settings.background);
  const exportBackground = readExportBackgroundSetting(props.settings.exportBackground);
  const snapGrid = props.settings.snapGrid !== false;
  const defaultRouting = readRoutingSetting(props.settings.defaultRouting);

  const selectedNodes = nodes.filter((node) => node.selected);
  const selectedNode = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const selectedEdge = selectedNodes.length > 0 ? null : (edges.find((edge) => edge.selected) ?? null);
  const trimmedQuery = paletteQuery.trim().toLowerCase();

  // Seed default diagram into workbench input on first mount when starting fresh.
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    if (!props.input.text.trim()) {
      const serialized = stringifyDiagram(DEFAULT_DIAGRAM);
      const seededInput = { ...props.input, files: [], text: serialized };
      lastSyncedTextRef.current = serialized;
      if (!props.hasSavedSnapshot) {
        props.onSeedBaseline?.(seededInput);
      }
      props.onInputChange(seededInput);
    }
  }, [props]);

  // Sync external input changes (Example templates, /s/ shared links, saved snapshots).
  useEffect(() => {
    const incoming = props.input.text;
    if (!incoming.trim() || incoming === lastSyncedTextRef.current) return;
    const parsed = parseDiagramText(incoming);
    if (!parsed.ok) return;
    lastSyncedTextRef.current = incoming;
    setNodes(parsed.doc.nodes);
    setEdges(parsed.doc.edges);
    setHistory({ past: [], future: [] });
    window.requestAnimationFrame(() => {
      void reactFlow.fitView({ padding: 0.16, duration: 220, maxZoom: 1.25 });
    });
  }, [props.input.text, reactFlow]);

  // Debounced sync from canvas state back to workbench input for Save, Share, dirty tracking, and run.ts stats.
  useEffect(() => {
    const serialized = stringifyDiagram(snapshotDocument(nodes, edges));
    if (serialized === lastSyncedTextRef.current) return;
    const timer = window.setTimeout(() => {
      lastSyncedTextRef.current = serialized;
      props.onInputChange({ ...props.input, files: [], text: serialized });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [nodes, edges, props]);

  // Escape exits fullscreen unless focus is inside an editable field (e.g., inline node label edit).
  useEffect(() => {
    if (!fullscreen) return;
    function onEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || isEditableElement(event.target)) return;
      setFullscreen(false);
    }
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [fullscreen]);

  // Re-frame diagram cleanly after toggling fullscreen.
  const firstFullscreenRenderRef = useRef(true);
  useEffect(() => {
    if (firstFullscreenRenderRef.current) {
      firstFullscreenRenderRef.current = false;
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      void reactFlow.fitView({ padding: 0.16, duration: 180, maxZoom: 1.3 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fullscreen, reactFlow]);

  function pushHistory(coalesceKey?: string) {
    if (coalesceKey) {
      const now = Date.now();
      if (lastTextEditRef.current.key === coalesceKey && now - lastTextEditRef.current.at < 650) {
        lastTextEditRef.current = { key: coalesceKey, at: now };
        return;
      }
      lastTextEditRef.current = { key: coalesceKey, at: now };
    } else {
      lastTextEditRef.current = { key: "", at: 0 };
    }
    const snap = snapshotDocument(nodes, edges);
    setHistory((current) => ({
      past: [...current.past.slice(-(MAX_HISTORY - 1)), snap],
      future: [],
    }));
  }

  function handleUndo() {
    if (history.past.length === 0) return;
    const previous = history.past[history.past.length - 1];
    const currentSnap = snapshotDocument(nodes, edges);
    setHistory({
      past: history.past.slice(0, -1),
      future: [currentSnap, ...history.future].slice(0, MAX_HISTORY),
    });
    setNodes(previous.nodes);
    setEdges(previous.edges);
  }

  function handleRedo() {
    if (history.future.length === 0) return;
    const next = history.future[0];
    const currentSnap = snapshotDocument(nodes, edges);
    setHistory({
      past: [...history.past, currentSnap].slice(-MAX_HISTORY),
      future: history.future.slice(1),
    });
    setNodes(next.nodes);
    setEdges(next.edges);
  }

  function handleNodesChange(changes: NodeChangeset<FlowchartNode>) {
    if (changes.getByType("remove").length > 0) {
      pushHistory();
    }
    setNodes((current) => changes.applyTo(current));
  }

  function handleEdgesChange(changes: EdgeChangeset<FlowchartEdge>) {
    if (changes.getByType("remove").length > 0) {
      pushHistory();
    }
    setEdges((current) => changes.applyTo(current));
  }

  function handleConnect(connection: Connection) {
    if (!connection.source || !connection.target) return;
    pushHistory();
    const newEdge: FlowchartEdge = {
      id: createId("edge"),
      type: "diagramEdge",
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceHandle ?? "right",
      targetHandle: connection.targetHandle ?? "left",
      animated: false,
      data: {
        routing: defaultRouting,
        strokeStyle: "solid",
        arrow: "end",
        color: "slate",
        animated: false,
      },
    };
    setEdges((current) => addEdge(newEdge, current));
  }

  function addPaletteItemAtCenter(item: PaletteItem) {
    pushHistory();
    const bounds = canvasContainerRef.current?.getBoundingClientRect();
    const offset = (clickStaggerRef.current % 6) * 24;
    clickStaggerRef.current += 1;
    const center = bounds
      ? reactFlow.screenToFlowPosition({
          x: bounds.left + bounds.width / 2 + offset - 40,
          y: bounds.top + bounds.height / 2 + offset - 40,
        })
      : { x: 220 + offset, y: 140 + offset };

    const dims = DEFAULT_NODE_DIMENSIONS[item.kind];
    let x = center.x - dims.width / 2;
    let y = center.y - dims.height / 2;
    if (snapGrid) {
      x = Math.round(x / 16) * 16;
      y = Math.round(y / 16) * 16;
    }

    const created = createNodeFromPalette(item, x, y);
    setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), created]);
    setEdges((current) => current.map((edge) => ({ ...edge, selected: false })));
  }

  function handlePaletteDragStart(event: DragEvent<HTMLButtonElement>, item: PaletteItem) {
    event.dataTransfer.setData(DRAG_MIME, JSON.stringify(item));
    event.dataTransfer.effectAllowed = "copy";
  }

  function handleCanvasDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(DRAG_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleCanvasDrop(event: DragEvent<HTMLDivElement>) {
    const raw = event.dataTransfer.getData(DRAG_MIME);
    if (!raw) return;
    event.preventDefault();
    let item: PaletteItem;
    try {
      item = JSON.parse(raw) as PaletteItem;
    } catch {
      return;
    }
    pushHistory();
    const flowPos = reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const dims = DEFAULT_NODE_DIMENSIONS[item.kind];
    let x = flowPos.x - dims.width / 2;
    let y = flowPos.y - dims.height / 2;
    if (snapGrid) {
      x = Math.round(x / 16) * 16;
      y = Math.round(y / 16) * 16;
    }
    const created = createNodeFromPalette(item, x, y);
    setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), created]);
    setEdges((current) => current.map((edge) => ({ ...edge, selected: false })));
  }

  function updateNodeData(id: string, patch: Partial<DiagramNodeData>, coalesceKey?: string) {
    pushHistory(coalesceKey);
    setNodes((current) =>
      current.map((node) => {
        if (node.id !== id) return node;
        const nextKind = patch.kind ?? node.data.kind;
        const kindChanged = patch.kind !== undefined && patch.kind !== node.data.kind;
        const nextData: DiagramNodeData = {
          ...node.data,
          ...patch,
          borderStyle: patch.borderStyle ?? (kindChanged && nextKind === "group" ? "dashed" : node.data.borderStyle),
        };
        if (kindChanged) {
          const nextDims = DEFAULT_NODE_DIMENSIONS[nextKind];
          return {
            ...node,
            width: nextDims.width,
            height: nextDims.height,
            style: { ...node.style, width: nextDims.width, height: nextDims.height },
            zIndex: defaultZIndexForKind(nextKind),
            data: nextData,
          };
        }
        return { ...node, data: nextData };
      }),
    );
  }

  function updateSelectedNodesColor(color: DiagramColorKey) {
    if (selectedNodes.length === 0) return;
    pushHistory();
    const ids = new Set(selectedNodes.map((node) => node.id));
    setNodes((current) =>
      current.map((node) =>
        ids.has(node.id)
          ? { ...node, data: { ...node.data, color, customFill: undefined, customBorder: undefined } }
          : node,
      ),
    );
  }

  function reorderNodeLayer(id: string, direction: "front" | "back") {
    pushHistory();
    setNodes((current) => {
      const zValues = current.map((node) => node.zIndex ?? defaultZIndexForKind(node.data.kind));
      const maxZ = zValues.length > 0 ? Math.max(...zValues) : 1;
      const minZ = zValues.length > 0 ? Math.min(...zValues) : -10;
      return current.map((node) => {
        if (node.id !== id) return node;
        return {
          ...node,
          zIndex: direction === "front" ? maxZ + 1 : minZ - 1,
        };
      });
    });
  }

  function alignSelectedNodes(mode: AlignAction) {
    if (selectedNodes.length < 2) return;
    pushHistory();
    const boxes = selectedNodes.map((node) => {
      const { width, height } = resolveNodeDimensions(node);
      return { id: node.id, x: node.position.x, y: node.position.y, width, height };
    });
    const minX = Math.min(...boxes.map((b) => b.x));
    const maxX = Math.max(...boxes.map((b) => b.x + b.width));
    const centerX = (minX + maxX) / 2;
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxY = Math.max(...boxes.map((b) => b.y + b.height));
    const middleY = (minY + maxY) / 2;

    const nextPos = new Map<string, { x: number; y: number }>();
    for (const box of boxes) {
      let x = box.x;
      let y = box.y;
      if (mode === "left") x = minX;
      else if (mode === "centerH") x = centerX - box.width / 2;
      else if (mode === "right") x = maxX - box.width;
      else if (mode === "top") y = minY;
      else if (mode === "middleV") y = middleY - box.height / 2;
      else if (mode === "bottom") y = maxY - box.height;
      nextPos.set(box.id, { x: Math.round(x), y: Math.round(y) });
    }

    setNodes((current) =>
      current.map((node) => {
        const pos = nextPos.get(node.id);
        return pos ? { ...node, position: pos } : node;
      }),
    );
  }

  function distributeSelectedNodes(axis: "horizontal" | "vertical") {
    if (selectedNodes.length < 3) return;
    pushHistory();
    const boxes = selectedNodes.map((node) => {
      const { width, height } = resolveNodeDimensions(node);
      return { id: node.id, x: node.position.x, y: node.position.y, width, height };
    });

    const nextPos = new Map<string, { x: number; y: number }>();
    if (axis === "horizontal") {
      boxes.sort((a, b) => a.x - b.x);
      const first = boxes[0];
      const last = boxes[boxes.length - 1];
      const totalWidth = boxes.reduce((sum, b) => sum + b.width, 0);
      const span = last.x + last.width - first.x;
      const gap = (span - totalWidth) / (boxes.length - 1);
      let cursor = first.x;
      for (const box of boxes) {
        nextPos.set(box.id, { x: Math.round(cursor), y: box.y });
        cursor += box.width + gap;
      }
    } else {
      boxes.sort((a, b) => a.y - b.y);
      const first = boxes[0];
      const last = boxes[boxes.length - 1];
      const totalHeight = boxes.reduce((sum, b) => sum + b.height, 0);
      const span = last.y + last.height - first.y;
      const gap = (span - totalHeight) / (boxes.length - 1);
      let cursor = first.y;
      for (const box of boxes) {
        nextPos.set(box.id, { x: box.x, y: Math.round(cursor) });
        cursor += box.height + gap;
      }
    }

    setNodes((current) =>
      current.map((node) => {
        const pos = nextPos.get(node.id);
        return pos ? { ...node, position: pos } : node;
      }),
    );
  }

  function updateEdgeData(id: string, patch: Partial<DiagramEdgeData>, coalesceKey?: string) {
    pushHistory(coalesceKey);
    setEdges((current) =>
      current.map((edge) => {
        if (edge.id !== id) return edge;
        const nextData: DiagramEdgeData = { ...edge.data, ...patch };
        return {
          ...edge,
          animated: Boolean(nextData.animated),
          data: nextData,
        };
      }),
    );
  }

  function duplicateSelectedNodes() {
    if (selectedNodes.length === 0) return;
    pushHistory();
    const copies: FlowchartNode[] = selectedNodes.map((node) => {
      const { width, height } = resolveNodeDimensions(node);
      return {
        ...node,
        id: createId(node.data.kind),
        position: {
          x: Math.round(node.position.x + 32),
          y: Math.round(node.position.y + 32),
        },
        width,
        height,
        style: { width, height },
        selected: true,
        data: { ...node.data },
      };
    });
    setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), ...copies]);
  }

  function deleteSelectedNodes() {
    if (selectedNodes.length === 0) return;
    pushHistory();
    const targetIds = new Set(selectedNodes.map((node) => node.id));
    setNodes((current) => current.filter((node) => !targetIds.has(node.id)));
    setEdges((current) => current.filter((edge) => !targetIds.has(edge.source) && !targetIds.has(edge.target)));
  }

  function deleteSelectedEdge() {
    if (!selectedEdge) return;
    pushHistory();
    const targetId = selectedEdge.id;
    setEdges((current) => current.filter((edge) => edge.id !== targetId));
  }

  function handleAutoLayout(direction: "LR" | "TB") {
    pushHistory();
    const laidOut = autoLayoutDiagram(nodes, edges, direction);
    setNodes(laidOut);
    window.requestAnimationFrame(() => {
      void reactFlow.fitView({ padding: 0.16, duration: 240, maxZoom: 1.25 });
    });
    toast.success(`Arranged diagram ${direction === "LR" ? "left to right" : "top to bottom"}.`);
  }

  function handleResetStarter() {
    pushHistory();
    setNodes(DEFAULT_DIAGRAM.nodes);
    setEdges(DEFAULT_DIAGRAM.edges);
    window.requestAnimationFrame(() => {
      void reactFlow.fitView({ padding: 0.16, duration: 220, maxZoom: 1.25 });
    });
    toast.info("Reset canvas to the starter architecture diagram.");
  }

  async function handleImportJson(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Diagram JSON file must be 2 MB or smaller.");
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseDiagramText(text);
      if (!parsed.ok) {
        toast.error(parsed.error);
        return;
      }
      pushHistory();
      setNodes(parsed.doc.nodes);
      setEdges(parsed.doc.edges);
      window.requestAnimationFrame(() => {
        void reactFlow.fitView({ padding: 0.16, duration: 220, maxZoom: 1.25 });
      });
      toast.success(`Imported ${parsed.doc.nodes.length} nodes from ${file.name}.`);
    } catch {
      toast.error(`Could not read ${file.name}.`);
    }
  }

  function handleDownloadSvg() {
    const rendered = exportDiagramSvg(snapshotDocument(nodes, edges), { background: exportBackground });
    downloadResultContent(rendered.svg, "image/svg+xml;charset=utf-8", "diagram.svg");
    toast.success("Downloaded vector SVG.");
  }

  async function handleDownloadPng(scale: 2 | 3) {
    if (exportingScale !== null) return;
    setExportingScale(scale);
    try {
      const rendered = exportDiagramSvg(snapshotDocument(nodes, edges), { background: exportBackground });
      const blob = await rasterizeDiagramPng(rendered.svg, rendered.width, rendered.height, scale);
      downloadBlob(blob, `diagram-${scale}x.png`);
      toast.success(`Downloaded ${scale}x PNG.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export PNG.");
    } finally {
      setExportingScale(null);
    }
  }

  function handleDownloadJson() {
    const serialized = stringifyDiagram(snapshotDocument(nodes, edges));
    downloadResultContent(serialized, "application/json;charset=utf-8", "diagram.json");
    toast.success("Downloaded diagram JSON.");
  }

  // Global keyboard shortcuts: Undo (⌘Z), Redo (⌘⇧Z / Ctrl+Y), Duplicate (⌘D).
  const shortcutHandlersRef = useRef({
    undo: handleUndo,
    redo: handleRedo,
    duplicate: duplicateSelectedNodes,
  });
  shortcutHandlersRef.current = {
    undo: handleUndo,
    redo: handleRedo,
    duplicate: duplicateSelectedNodes,
  };

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (isEditableElement(event.target)) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        shortcutHandlersRef.current.undo();
      } else if ((key === "z" && event.shiftKey) || (key === "y" && event.ctrlKey)) {
        event.preventDefault();
        shortcutHandlersRef.current.redo();
      } else if (key === "d") {
        event.preventDefault();
        shortcutHandlersRef.current.duplicate();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!mobilePaletteOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMobilePaletteOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobilePaletteOpen]);

  const filteredSections = PALETTE_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => matchesQuery(item, trimmedQuery)),
  })).filter((section) => section.items.length > 0);

  const inspectorTitle =
    selectedNodes.length >= 2
      ? `Selection (${selectedNodes.length} nodes)`
      : selectedNode
        ? "Node Properties"
        : selectedEdge
          ? "Connector Properties"
          : "Canvas Settings";

  const inspectorStickyAction =
    selectedNodes.length >= 1 ? (
      <div className="grid grid-cols-2 gap-2">
        <Button disabled={props.disabled} onClick={duplicateSelectedNodes} size="xs" variant="outline">
          <Copy aria-hidden="true" />
          Duplicate
        </Button>
        <Button disabled={props.disabled} onClick={deleteSelectedNodes} size="xs" variant="danger-subtle">
          <Trash2 aria-hidden="true" />
          Delete
        </Button>
      </div>
    ) : selectedEdge ? (
      <Button
        className="w-full"
        disabled={props.disabled}
        onClick={deleteSelectedEdge}
        size="xs"
        variant="danger-subtle"
      >
        <Trash2 aria-hidden="true" />
        Delete Edge
      </Button>
    ) : (
      <Button className="w-full" disabled={props.disabled} onClick={handleResetStarter} size="xs" variant="outline">
        <RotateCcw aria-hidden="true" />
        Reset to Starter
      </Button>
    );

  const selectedNodeTheme = selectedNode ? (DIAGRAM_COLORS[selectedNode.data.color] ?? DIAGRAM_COLORS.cobalt) : null;
  const zoomPercent = Math.round(viewport.zoom * 100);

  return (
    <TooltipProvider delayDuration={240}>
      <SettingsStack className="h-full" collapsible defaultSize={78} minSize={66}>
        <div className="relative flex h-full min-h-0 min-w-0 overflow-hidden">
          {mobilePaletteOpen ? (
            <button
              aria-label="Close shape library"
              className="absolute inset-0 z-20 bg-foreground/20 backdrop-blur-[1px] md:hidden"
              onClick={() => setMobilePaletteOpen(false)}
              type="button"
            />
          ) : null}

          {/* Left Searchable 6-Category 2-Column Shape & Architecture Library */}
          <aside
            aria-label="Diagram shapes and blocks"
            className={
              mobilePaletteOpen
                ? "absolute inset-y-0 left-0 z-30 flex w-[min(280px,calc(100%-2.5rem))] shrink-0 flex-col border-r border-border bg-card shadow-lg md:static md:z-auto md:w-56 md:bg-muted/20 md:shadow-none"
                : "hidden shrink-0 flex-col border-r border-border bg-muted/20 md:flex md:w-56"
            }
          >
            <div className="flex h-[51px] shrink-0 items-center gap-1.5 border-b border-border bg-card/60 px-2.5">
              <div className="relative min-w-0 flex-1">
                <Input
                  aria-label="Search shapes and architecture blocks"
                  className={paletteQuery ? "pr-7" : undefined}
                  disabled={props.disabled}
                  leadingIcon={<Search aria-hidden="true" className="size-3.5" />}
                  onChange={(event) => setPaletteQuery(event.target.value)}
                  placeholder="Search 70 shapes…"
                  size="xs"
                  value={paletteQuery}
                />
                {paletteQuery ? (
                  <button
                    aria-label="Clear shape search"
                    className="absolute inset-y-0 right-1.5 flex items-center text-muted-foreground hover:text-foreground"
                    onClick={() => setPaletteQuery("")}
                    type="button"
                  >
                    <X aria-hidden="true" className="size-3" />
                  </button>
                ) : null}
              </div>
              <Button
                aria-label="Close shape library"
                className="shrink-0 md:hidden"
                onClick={() => setMobilePaletteOpen(false)}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <X aria-hidden="true" className="size-3.5" />
              </Button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
              {filteredSections.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border bg-card/70 px-3 py-5 text-center">
                  <Caption className="text-muted-foreground">No shapes matching &ldquo;{paletteQuery}&rdquo;.</Caption>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {filteredSections.map((section) => {
                    const isOpen = trimmedQuery.length > 0 || openSections[section.id];
                    return (
                      <div key={section.id}>
                        <button
                          aria-expanded={isOpen}
                          className="mb-1 flex w-full items-center justify-between rounded-md px-1 py-1 text-left transition hover:bg-muted/60"
                          onClick={() =>
                            setOpenSections((current) => ({
                              ...current,
                              [section.id]: !current[section.id],
                            }))
                          }
                          type="button"
                        >
                          <span className="flex items-center gap-1 text-[10px] font-bold tracking-[0.06em] text-muted-foreground uppercase">
                            {isOpen ? (
                              <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
                            ) : (
                              <ChevronRight aria-hidden="true" className="size-3 shrink-0" />
                            )}
                            {section.title}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                            {section.items.length}
                          </span>
                        </button>

                        {isOpen ? (
                          <div className="grid grid-cols-2 gap-1.5 pb-1">
                            {section.items.map((item) => {
                              const theme = DIAGRAM_COLORS[item.color];
                              const IconComp = item.icon !== "none" ? DIAGRAM_ICONS[item.icon]?.icon : null;
                              const showIconTile = item.previewMode === "icon" && IconComp !== null;
                              return (
                                <button
                                  className="flex min-h-[58px] cursor-grab flex-col items-center justify-center gap-1 rounded-lg border border-border/75 bg-card px-1.5 py-2 text-center shadow-2xs transition hover:border-primary/45 hover:bg-accent/45 active:scale-[0.97] active:cursor-grabbing"
                                  disabled={props.disabled}
                                  draggable={!props.disabled}
                                  key={item.id}
                                  onClick={() => {
                                    addPaletteItemAtCenter(item);
                                    setMobilePaletteOpen(false);
                                  }}
                                  onDragStart={(event) => handlePaletteDragStart(event, item)}
                                  type="button"
                                >
                                  {showIconTile && IconComp ? (
                                    <span
                                      className="grid size-6 shrink-0 place-items-center rounded-md"
                                      style={{ backgroundColor: theme.iconBg, color: theme.iconColor }}
                                    >
                                      <IconComp aria-hidden="true" className="size-3.5" />
                                    </span>
                                  ) : (
                                    <ShapePreviewBadge color={item.color} kind={item.kind} />
                                  )}
                                  <span className="w-full truncate text-[11px] leading-tight font-medium text-foreground">
                                    {item.label}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          {/* Center Interactive Diagram Canvas */}
          <WorkspaceSurface
            actions={
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  aria-expanded={mobilePaletteOpen}
                  aria-label={mobilePaletteOpen ? "Close shapes library" : "Open shapes library"}
                  className="md:hidden"
                  disabled={props.disabled}
                  onClick={() => setMobilePaletteOpen((open) => !open)}
                  size="xs"
                  type="button"
                  variant={mobilePaletteOpen ? "secondary" : "outline"}
                >
                  <Shapes aria-hidden="true" className="size-3.5" />
                  <span>Shapes</span>
                </Button>
                <TooltipIconButton
                  disabled={props.disabled || history.past.length === 0}
                  label="Undo (⌘Z)"
                  onClick={handleUndo}
                  size="icon-xs"
                  variant="ghost"
                >
                  <Undo2 aria-hidden="true" />
                </TooltipIconButton>
                <TooltipIconButton
                  disabled={props.disabled || history.future.length === 0}
                  label="Redo (⌘⇧Z)"
                  onClick={handleRedo}
                  size="icon-xs"
                  variant="ghost"
                >
                  <Redo2 aria-hidden="true" />
                </TooltipIconButton>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen diagram"}
                      aria-pressed={fullscreen}
                      className="text-muted-foreground"
                      onClick={() => setFullscreen((current) => !current)}
                      size="icon-xs"
                      variant="ghost"
                    >
                      {fullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{fullscreen ? "Exit fullscreen (Esc)" : "Fullscreen diagram"}</TooltipContent>
                </Tooltip>

                <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />

                <input
                  accept=".json,application/json"
                  aria-label="Import diagram JSON"
                  className="sr-only"
                  disabled={props.disabled}
                  onChange={(event) => void handleImportJson(event)}
                  ref={importInputRef}
                  tabIndex={-1}
                  type="file"
                />
                <ToolActionButton
                  action="upload"
                  disabled={props.disabled}
                  onClick={() => importInputRef.current?.click()}
                >
                  Import
                </ToolActionButton>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button disabled={props.disabled || exportingScale !== null} size="xs" variant="default">
                      <Download aria-hidden="true" />
                      {exportingScale ? `PNG ${exportingScale}x…` : "Export"}
                      <ChevronDown aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" size="sm">
                    <DropdownMenuItem onSelect={handleDownloadSvg}>
                      <Download aria-hidden="true" className="text-muted-foreground" />
                      Download SVG (Vector)
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void handleDownloadPng(2)}>
                      <ImageIcon aria-hidden="true" className="text-muted-foreground" />
                      Download PNG 2x
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void handleDownloadPng(3)}>
                      <ImageIcon aria-hidden="true" className="text-muted-foreground" />
                      Download PNG 3x
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={handleDownloadJson}>
                      <FileJson aria-hidden="true" className="text-muted-foreground" />
                      Download JSON
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            }
            className={
              fullscreen
                ? "fixed inset-0 z-50 flex flex-col bg-background"
                : "h-full min-h-[472px] min-w-0 flex-1 md:min-h-0"
            }
            contentClassName="min-h-0 flex-1"
            purpose="preview"
            title="Diagram Canvas"
          >
            <div
              className="relative min-h-[420px] flex-1 bg-white md:min-h-0"
              onDragOver={handleCanvasDragOver}
              onDrop={handleCanvasDrop}
              ref={canvasContainerRef}
            >
              <DiagramInlineEditContext.Provider
                value={{
                  updateNodeLabel: (id, label) => updateNodeData(id, { label }),
                  updateNodeSubtitle: (id, subtitle) => updateNodeData(id, { subtitle: subtitle || undefined }),
                  updateEdgeLabel: (id, label) => updateEdgeData(id, { label }),
                }}
              >
                <ReactFlow
                  className="light bg-white"
                  connectionMode={ConnectionMode.Loose}
                  defaultEdgeOptions={{ type: "diagramEdge" }}
                  deleteKeyCode={["Backspace", "Delete"]}
                  edgeTypes={FLOWCHART_EDGE_TYPES}
                  edges={edges}
                  fitView
                  fitViewOptions={{ padding: 0.16, maxZoom: 1.25 }}
                  maxZoom={2.2}
                  minZoom={0.2}
                  nodeTypes={FLOWCHART_NODE_TYPES}
                  nodes={nodes}
                  onConnect={handleConnect}
                  onEdgesChange={handleEdgesChange}
                  onNodeDragStart={() => pushHistory()}
                  onNodesChange={handleNodesChange}
                  proOptions={{ hideAttribution: true }}
                  snapGrid={[16, 16]}
                  snapToGrid={snapGrid}
                  style={LIGHT_FLOW_STYLE}
                >
                  {/* Custom SVG arrowhead markers for every theme color + selected state */}
                  <svg aria-hidden="true" className="pointer-events-none absolute h-0 w-0">
                    <defs>
                      {COLOR_ORDER.map((colorKey) => (
                        <marker
                          id={`fc-arrow-${colorKey}`}
                          key={colorKey}
                          markerHeight="6.5"
                          markerWidth="6.5"
                          orient="auto-start-reverse"
                          refX="8"
                          refY="5"
                          viewBox="0 0 10 10"
                        >
                          <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill={DIAGRAM_COLORS[colorKey].accent} />
                        </marker>
                      ))}
                      <marker
                        id="fc-arrow-selected"
                        markerHeight="6.5"
                        markerWidth="6.5"
                        orient="auto-start-reverse"
                        refX="8"
                        refY="5"
                        viewBox="0 0 10 10"
                      >
                        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#0066ff" />
                      </marker>
                    </defs>
                  </svg>

                  {backgroundKind === "dots" ? (
                    <Background
                      bgColor="#ffffff"
                      color="#cbd5e1"
                      gap={20}
                      size={1.25}
                      variant={BackgroundVariant.Dots}
                    />
                  ) : backgroundKind === "grid" ? (
                    <Background bgColor="#ffffff" color="#e2e8f0" gap={20} size={1} variant={BackgroundVariant.Lines} />
                  ) : null}

                  {showMinimap ? (
                    <MiniMap
                      ariaLabel="Diagram overview minimap"
                      bgColor="rgba(241, 245, 249, 0.88)"
                      className="!m-3 !rounded-lg !border !border-slate-300/80 !shadow-none backdrop-blur-sm"
                      maskColor="rgba(15, 23, 42, 0.12)"
                      maskStrokeColor="#2563eb"
                      maskStrokeWidth={1.5}
                      nodeColor={(node) => {
                        if (node.selected) return "#2563eb";
                        const data = node.data as DiagramNodeData | undefined;
                        if (data && isContainerKind(data.kind)) return "rgba(148, 163, 184, 0.25)";
                        return "#94a3b8";
                      }}
                      pannable
                      style={{ width: 140, height: 88 }}
                      zoomable
                    />
                  ) : null}
                </ReactFlow>
              </DiagramInlineEditContext.Provider>

              {/* Floating Bottom Canvas HUD */}
              <div
                aria-label="Canvas controls"
                className="absolute bottom-3 left-1/2 z-10 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-0.5 rounded-lg border border-border bg-card/95 px-1.5 py-1 shadow-md backdrop-blur-xs"
                role="toolbar"
              >
                <TooltipIconButton
                  label="Zoom out"
                  onClick={() => void reactFlow.zoomOut({ duration: 150 })}
                  size="icon-xs"
                  variant="ghost"
                >
                  <Minus aria-hidden="true" />
                </TooltipIconButton>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Reset zoom to 100%"
                      className="min-w-11 px-1.5 font-mono text-[11px] text-foreground tabular-nums"
                      onClick={() => void reactFlow.zoomTo(1, { duration: 150 })}
                      size="xs"
                      variant="ghost"
                    >
                      {zoomPercent}%
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">Reset zoom to 100%</TooltipContent>
                </Tooltip>

                <TooltipIconButton
                  label="Zoom in"
                  onClick={() => void reactFlow.zoomIn({ duration: 150 })}
                  size="icon-xs"
                  variant="ghost"
                >
                  <Plus aria-hidden="true" />
                </TooltipIconButton>

                <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />

                <TooltipIconButton
                  label="Fit view"
                  onClick={() => void reactFlow.fitView({ padding: 0.16, duration: 200, maxZoom: 1.25 })}
                  size="icon-xs"
                  variant="ghost"
                >
                  <Scan aria-hidden="true" />
                </TooltipIconButton>

                <TooltipIconButton
                  aria-pressed={snapGrid}
                  label={snapGrid ? "Snap to grid: On" : "Snap to grid: Off"}
                  onClick={() => props.onSettingChange("snapGrid", !snapGrid)}
                  size="icon-xs"
                  variant="ghost"
                >
                  <Grid2x2 aria-hidden="true" />
                </TooltipIconButton>

                <TooltipIconButton
                  aria-pressed={showMinimap}
                  label={showMinimap ? "Hide minimap" : "Show minimap"}
                  onClick={() => setShowMinimap((current) => !current)}
                  size="icon-xs"
                  variant="ghost"
                >
                  <MapIcon aria-hidden="true" />
                </TooltipIconButton>

                <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Auto-layout left to right"
                      onClick={() => handleAutoLayout("LR")}
                      size="xs"
                      variant="ghost"
                    >
                      <LayoutGrid aria-hidden="true" />
                      <span className="hidden sm:inline">Auto-layout</span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">Arrange nodes left to right</TooltipContent>
                </Tooltip>
              </div>
            </div>
          </WorkspaceSurface>
        </div>

        {/* Right Context-Aware Inspector */}
        <ToolOptionsPanel
          action={inspectorStickyAction}
          className="h-full min-h-0 min-w-0 overflow-y-auto bg-card"
          stickyAction
          title={inspectorTitle}
          variant="plain"
        >
          {selectedNodes.length >= 2 ? (
            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel>Align</FieldLabel>
                <div className="grid grid-cols-6 gap-1.5">
                  <TooltipIconButton
                    disabled={props.disabled}
                    label="Align left"
                    onClick={() => alignSelectedNodes("left")}
                    size="icon-sm"
                    variant="outline"
                  >
                    <AlignStartVertical aria-hidden="true" />
                  </TooltipIconButton>
                  <TooltipIconButton
                    disabled={props.disabled}
                    label="Align center horizontally"
                    onClick={() => alignSelectedNodes("centerH")}
                    size="icon-sm"
                    variant="outline"
                  >
                    <AlignCenterVertical aria-hidden="true" />
                  </TooltipIconButton>
                  <TooltipIconButton
                    disabled={props.disabled}
                    label="Align right"
                    onClick={() => alignSelectedNodes("right")}
                    size="icon-sm"
                    variant="outline"
                  >
                    <AlignEndVertical aria-hidden="true" />
                  </TooltipIconButton>
                  <TooltipIconButton
                    disabled={props.disabled}
                    label="Align top"
                    onClick={() => alignSelectedNodes("top")}
                    size="icon-sm"
                    variant="outline"
                  >
                    <AlignStartHorizontal aria-hidden="true" />
                  </TooltipIconButton>
                  <TooltipIconButton
                    disabled={props.disabled}
                    label="Align middle vertically"
                    onClick={() => alignSelectedNodes("middleV")}
                    size="icon-sm"
                    variant="outline"
                  >
                    <AlignCenterHorizontal aria-hidden="true" />
                  </TooltipIconButton>
                  <TooltipIconButton
                    disabled={props.disabled}
                    label="Align bottom"
                    onClick={() => alignSelectedNodes("bottom")}
                    size="icon-sm"
                    variant="outline"
                  >
                    <AlignEndHorizontal aria-hidden="true" />
                  </TooltipIconButton>
                </div>
              </Field>

              {selectedNodes.length >= 3 ? (
                <Field>
                  <FieldLabel>Distribute</FieldLabel>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      disabled={props.disabled}
                      onClick={() => distributeSelectedNodes("horizontal")}
                      size="xs"
                      variant="outline"
                    >
                      <AlignHorizontalDistributeCenter aria-hidden="true" />
                      Horizontal
                    </Button>
                    <Button
                      disabled={props.disabled}
                      onClick={() => distributeSelectedNodes("vertical")}
                      size="xs"
                      variant="outline"
                    >
                      <AlignVerticalDistributeCenter aria-hidden="true" />
                      Vertical
                    </Button>
                  </div>
                </Field>
              ) : null}

              <Field>
                <FieldLabel>Apply color to selection</FieldLabel>
                <div aria-label="Selection color theme" className="grid grid-cols-8 gap-1.5" role="radiogroup">
                  {COLOR_ORDER.map((colorKey) => {
                    const theme = DIAGRAM_COLORS[colorKey];
                    return (
                      <Tooltip key={colorKey}>
                        <TooltipTrigger asChild>
                          <button
                            aria-label={theme.label}
                            className="flex size-7 items-center justify-center rounded-lg border border-border bg-card transition outline-none hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring"
                            disabled={props.disabled}
                            onClick={() => updateSelectedNodesColor(colorKey)}
                            type="button"
                          >
                            <ColorSwatch className="size-4 rounded-full" color={theme.accent} />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top">{theme.label}</TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              </Field>

              <Caption className="leading-relaxed text-muted-foreground">
                Hold Shift and click or drag a box to adjust multi-selection.
              </Caption>
            </div>
          ) : selectedNode ? (
            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor="fc-node-label">Title</FieldLabel>
                {MULTILINE_TITLE_KINDS.has(selectedNode.data.kind) ? (
                  <Textarea
                    disabled={props.disabled}
                    id="fc-node-label"
                    onChange={(event) =>
                      updateNodeData(selectedNode.id, { label: event.target.value }, `node-label-${selectedNode.id}`)
                    }
                    rows={3}
                    value={selectedNode.data.label}
                  />
                ) : (
                  <Input
                    disabled={props.disabled}
                    id="fc-node-label"
                    onChange={(event) =>
                      updateNodeData(selectedNode.id, { label: event.target.value }, `node-label-${selectedNode.id}`)
                    }
                    size="sm"
                    value={selectedNode.data.label}
                  />
                )}
              </Field>

              {selectedNode.data.kind === "entity" ? (
                <Field>
                  <FieldLabel htmlFor="fc-node-fields">Fields / Columns</FieldLabel>
                  <Textarea
                    className="font-mono text-xs"
                    disabled={props.disabled}
                    id="fc-node-fields"
                    onChange={(event) =>
                      updateNodeData(
                        selectedNode.id,
                        { subtitle: event.target.value || undefined },
                        `node-fields-${selectedNode.id}`,
                      )
                    }
                    placeholder={"id: uuid PK\nemail: text\ncreated_at: timestamp"}
                    rows={4}
                    value={selectedNode.data.subtitle ?? ""}
                  />
                </Field>
              ) : selectedNode.data.kind === "codeBlock" ? (
                <Field>
                  <FieldLabel htmlFor="fc-node-code">Code / JSON / SQL</FieldLabel>
                  <Textarea
                    className="font-mono text-xs"
                    disabled={props.disabled}
                    id="fc-node-code"
                    onChange={(event) =>
                      updateNodeData(
                        selectedNode.id,
                        { subtitle: event.target.value || undefined },
                        `node-code-${selectedNode.id}`,
                      )
                    }
                    placeholder={'{\n  "ok": true\n}'}
                    rows={4}
                    value={selectedNode.data.subtitle ?? ""}
                  />
                </Field>
              ) : selectedNode.data.kind === "checklist" ? (
                <Field>
                  <FieldLabel htmlFor="fc-node-checklist">Checklist items ([x] / [ ])</FieldLabel>
                  <Textarea
                    className="font-mono text-xs"
                    disabled={props.disabled}
                    id="fc-node-checklist"
                    onChange={(event) =>
                      updateNodeData(
                        selectedNode.id,
                        { subtitle: event.target.value || undefined },
                        `node-check-${selectedNode.id}`,
                      )
                    }
                    placeholder={"[x] Step one\n[ ] Step two"}
                    rows={4}
                    value={selectedNode.data.subtitle ?? ""}
                  />
                </Field>
              ) : selectedNode.data.kind === "browser" ? (
                <Field>
                  <FieldLabel htmlFor="fc-node-url">Address bar URL</FieldLabel>
                  <Input
                    disabled={props.disabled}
                    id="fc-node-url"
                    onChange={(event) =>
                      updateNodeData(
                        selectedNode.id,
                        { subtitle: event.target.value || undefined },
                        `node-url-${selectedNode.id}`,
                      )
                    }
                    placeholder="https://app.example.com"
                    size="sm"
                    value={selectedNode.data.subtitle ?? ""}
                  />
                </Field>
              ) : SUBTITLE_KINDS.has(selectedNode.data.kind) ? (
                <Field>
                  <FieldLabel htmlFor="fc-node-subtitle">Subtitle</FieldLabel>
                  <Input
                    disabled={props.disabled}
                    id="fc-node-subtitle"
                    onChange={(event) =>
                      updateNodeData(
                        selectedNode.id,
                        { subtitle: event.target.value || undefined },
                        `node-sub-${selectedNode.id}`,
                      )
                    }
                    placeholder="e.g. REST · TLS 1.3"
                    size="sm"
                    value={selectedNode.data.subtitle ?? ""}
                  />
                </Field>
              ) : null}

              <Field>
                <FieldLabel htmlFor="fc-node-kind">Shape</FieldLabel>
                <Select
                  disabled={props.disabled}
                  id="fc-node-kind"
                  onChange={(event) => updateNodeData(selectedNode.id, { kind: event.target.value as DiagramNodeKind })}
                  size="sm"
                  value={selectedNode.data.kind}
                >
                  {SHAPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel>Color</FieldLabel>
                  {selectedNode.data.customFill || selectedNode.data.customBorder ? (
                    <Button
                      onClick={() =>
                        updateNodeData(selectedNode.id, { customFill: undefined, customBorder: undefined })
                      }
                      size="xs"
                      variant="ghost"
                    >
                      Reset custom
                    </Button>
                  ) : null}
                </div>
                <div aria-label="Node color theme" className="grid grid-cols-8 gap-1.5" role="radiogroup">
                  {COLOR_ORDER.map((colorKey) => {
                    const theme = DIAGRAM_COLORS[colorKey];
                    const active =
                      selectedNode.data.color === colorKey &&
                      !selectedNode.data.customFill &&
                      !selectedNode.data.customBorder;
                    return (
                      <Tooltip key={colorKey}>
                        <TooltipTrigger asChild>
                          <button
                            aria-checked={active}
                            aria-label={theme.label}
                            className={`flex size-7 items-center justify-center rounded-lg border transition outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              active
                                ? "scale-105 border-primary bg-accent ring-2 ring-primary/30"
                                : "border-border bg-card hover:scale-105"
                            }`}
                            disabled={props.disabled}
                            onClick={() =>
                              updateNodeData(selectedNode.id, {
                                color: colorKey,
                                customFill: undefined,
                                customBorder: undefined,
                              })
                            }
                            role="radio"
                            type="button"
                          >
                            <ColorSwatch className="size-4 rounded-full" color={theme.accent} />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top">{theme.label}</TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>

                {/* Optional custom fill & border color pickers */}
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-input bg-card px-2 py-1.5 text-[11px] font-medium text-foreground">
                    <span className="relative size-4 shrink-0">
                      <ColorSwatch
                        className="size-4 rounded-full"
                        color={selectedNode.data.customFill || selectedNodeTheme?.fill || "#ffffff"}
                      />
                      <input
                        aria-label="Custom fill color"
                        className="absolute inset-0 size-full cursor-pointer opacity-0"
                        disabled={props.disabled}
                        onChange={(event) =>
                          updateNodeData(
                            selectedNode.id,
                            { customFill: event.target.value },
                            `node-fill-${selectedNode.id}`,
                          )
                        }
                        type="color"
                        value={
                          selectedNode.data.customFill?.startsWith("#")
                            ? selectedNode.data.customFill
                            : selectedNode.data.kind === "note" || selectedNode.data.kind === "callout"
                              ? (selectedNodeTheme?.noteFill ?? "#fef3c7")
                              : "#ffffff"
                        }
                      />
                    </span>
                    <span className="truncate">Custom fill</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-input bg-card px-2 py-1.5 text-[11px] font-medium text-foreground">
                    <span className="relative size-4 shrink-0">
                      <ColorSwatch
                        className="size-4 rounded-full"
                        color={selectedNode.data.customBorder || selectedNodeTheme?.border || "#93c5fd"}
                      />
                      <input
                        aria-label="Custom border color"
                        className="absolute inset-0 size-full cursor-pointer opacity-0"
                        disabled={props.disabled}
                        onChange={(event) =>
                          updateNodeData(
                            selectedNode.id,
                            { customBorder: event.target.value },
                            `node-border-${selectedNode.id}`,
                          )
                        }
                        type="color"
                        value={
                          selectedNode.data.customBorder?.startsWith("#")
                            ? selectedNode.data.customBorder
                            : (selectedNodeTheme?.border ?? "#93c5fd")
                        }
                      />
                    </span>
                    <span className="truncate">Border</span>
                  </label>
                </div>
              </Field>

              <Field>
                <FieldLabel>Icon</FieldLabel>
                <div
                  aria-label="Node icon"
                  className="grid max-h-40 grid-cols-5 gap-1.5 overflow-y-auto pr-0.5"
                  role="radiogroup"
                >
                  {DIAGRAM_ICON_KEYS.map((iconKey) => {
                    const active = (selectedNode.data.icon ?? "none") === iconKey;
                    const entry = iconKey === "none" ? null : DIAGRAM_ICONS[iconKey];
                    const IconComp = entry ? entry.icon : Ban;
                    const label = entry ? entry.label : "No icon";
                    return (
                      <Tooltip key={iconKey}>
                        <TooltipTrigger asChild>
                          <button
                            aria-checked={active}
                            aria-label={label}
                            className={`flex h-8 items-center justify-center rounded-lg border transition outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              active
                                ? "border-primary bg-accent text-accent-foreground"
                                : "border-border bg-card text-muted-foreground hover:border-primary/35 hover:text-foreground"
                            }`}
                            disabled={props.disabled}
                            onClick={() => updateNodeData(selectedNode.id, { icon: iconKey })}
                            role="radio"
                            type="button"
                          >
                            <IconComp aria-hidden="true" className="size-3.5" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top">{label}</TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              </Field>

              <Field>
                <FieldLabel htmlFor="fc-node-border-style">Border style</FieldLabel>
                <Select
                  disabled={props.disabled}
                  id="fc-node-border-style"
                  onChange={(event) =>
                    updateNodeData(selectedNode.id, { borderStyle: event.target.value as DiagramBorderStyle })
                  }
                  size="sm"
                  value={selectedNode.data.borderStyle ?? "solid"}
                >
                  <option value="solid">Solid</option>
                  <option value="dashed">Dashed</option>
                  <option value="dotted">Dotted</option>
                </Select>
              </Field>

              <DesignRange
                disabled={props.disabled}
                label="Font size"
                max={18}
                min={11}
                onChange={(next) => updateNodeData(selectedNode.id, { fontSize: next }, `node-font-${selectedNode.id}`)}
                step={1}
                suffix="px"
                value={selectedNode.data.fontSize ?? 13}
              />

              <Field>
                <FieldLabel>Layer order</FieldLabel>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    disabled={props.disabled}
                    onClick={() => reorderNodeLayer(selectedNode.id, "front")}
                    size="xs"
                    variant="outline"
                  >
                    <BringToFront aria-hidden="true" />
                    Bring to front
                  </Button>
                  <Button
                    disabled={props.disabled}
                    onClick={() => reorderNodeLayer(selectedNode.id, "back")}
                    size="xs"
                    variant="outline"
                  >
                    <SendToBack aria-hidden="true" />
                    Send to back
                  </Button>
                </div>
              </Field>
            </div>
          ) : selectedEdge ? (
            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor="fc-edge-label">Connector label</FieldLabel>
                <Input
                  disabled={props.disabled}
                  id="fc-edge-label"
                  onChange={(event) =>
                    updateEdgeData(selectedEdge.id, { label: event.target.value }, `edge-label-${selectedEdge.id}`)
                  }
                  placeholder="e.g. HTTPS, Yes, order.created"
                  size="sm"
                  value={selectedEdge.data?.label ?? ""}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="fc-edge-routing">Routing</FieldLabel>
                <Select
                  disabled={props.disabled}
                  id="fc-edge-routing"
                  onChange={(event) =>
                    updateEdgeData(selectedEdge.id, { routing: event.target.value as DiagramEdgeRouting })
                  }
                  size="sm"
                  value={selectedEdge.data?.routing ?? "smoothstep"}
                >
                  <option value="smoothstep">Orthogonal</option>
                  <option value="bezier">Curved</option>
                  <option value="straight">Straight</option>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="fc-edge-arrow">Arrowhead</FieldLabel>
                <Select
                  disabled={props.disabled}
                  id="fc-edge-arrow"
                  onChange={(event) =>
                    updateEdgeData(selectedEdge.id, { arrow: event.target.value as DiagramArrowStyle })
                  }
                  size="sm"
                  value={selectedEdge.data?.arrow ?? "end"}
                >
                  <option value="end">End Arrow</option>
                  <option value="both">Both Ends</option>
                  <option value="none">No Arrow</option>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="fc-edge-stroke">Stroke</FieldLabel>
                <Select
                  disabled={props.disabled}
                  id="fc-edge-stroke"
                  onChange={(event) =>
                    updateEdgeData(selectedEdge.id, { strokeStyle: event.target.value as DiagramEdgeStrokeStyle })
                  }
                  size="sm"
                  value={selectedEdge.data?.strokeStyle ?? "solid"}
                >
                  <option value="solid">Solid</option>
                  <option value="dashed">Dashed</option>
                  <option value="dotted">Dotted</option>
                </Select>
              </Field>

              <div className="flex items-center justify-between gap-3 py-1">
                <FieldLabel className="mb-0" htmlFor="fc-edge-animated">
                  Animated flow
                </FieldLabel>
                <Switch
                  checked={Boolean(selectedEdge.data?.animated)}
                  disabled={props.disabled}
                  id="fc-edge-animated"
                  onCheckedChange={(checked) => updateEdgeData(selectedEdge.id, { animated: checked })}
                />
              </div>

              <Field>
                <FieldLabel>Color</FieldLabel>
                <div aria-label="Connector color" className="grid grid-cols-8 gap-1.5" role="radiogroup">
                  {COLOR_ORDER.map((colorKey) => {
                    const theme = DIAGRAM_COLORS[colorKey];
                    const active = (selectedEdge.data?.color ?? "slate") === colorKey;
                    return (
                      <Tooltip key={colorKey}>
                        <TooltipTrigger asChild>
                          <button
                            aria-checked={active}
                            aria-label={theme.label}
                            className={`flex size-7 items-center justify-center rounded-lg border transition outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              active
                                ? "scale-105 border-primary bg-accent ring-2 ring-primary/30"
                                : "border-border bg-card hover:scale-105"
                            }`}
                            disabled={props.disabled}
                            onClick={() => updateEdgeData(selectedEdge.id, { color: colorKey })}
                            role="radio"
                            type="button"
                          >
                            <ColorSwatch className="size-4 rounded-full" color={theme.accent} />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top">{theme.label}</TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              </Field>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor="fc-canvas-bg">Canvas background</FieldLabel>
                <Select
                  disabled={props.disabled}
                  id="fc-canvas-bg"
                  onChange={(event) => props.onSettingChange("background", event.target.value)}
                  size="sm"
                  value={backgroundKind}
                >
                  <option value="dots">Dots</option>
                  <option value="grid">Grid</option>
                  <option value="blank">Blank</option>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="fc-export-bg">Export background</FieldLabel>
                <Select
                  disabled={props.disabled}
                  id="fc-export-bg"
                  onChange={(event) => props.onSettingChange("exportBackground", event.target.value)}
                  size="sm"
                  value={exportBackground}
                >
                  <option value="white">White</option>
                  <option value="dots">Dot Grid</option>
                  <option value="transparent">Transparent</option>
                </Select>
              </Field>

              <div className="flex items-center justify-between gap-3 py-1">
                <FieldLabel className="mb-0" htmlFor="fc-snap-grid">
                  Snap to grid
                </FieldLabel>
                <Switch
                  checked={snapGrid}
                  disabled={props.disabled}
                  id="fc-snap-grid"
                  onCheckedChange={(checked) => props.onSettingChange("snapGrid", checked)}
                />
              </div>

              <div className="flex items-center justify-between gap-3 py-1">
                <FieldLabel className="mb-0" htmlFor="fc-show-minimap">
                  Show minimap
                </FieldLabel>
                <Switch
                  checked={showMinimap}
                  disabled={props.disabled}
                  id="fc-show-minimap"
                  onCheckedChange={setShowMinimap}
                />
              </div>

              <Field>
                <FieldLabel htmlFor="fc-default-routing">Default edge routing</FieldLabel>
                <Select
                  disabled={props.disabled}
                  id="fc-default-routing"
                  onChange={(event) => props.onSettingChange("defaultRouting", event.target.value)}
                  size="sm"
                  value={defaultRouting}
                >
                  <option value="smoothstep">Orthogonal</option>
                  <option value="bezier">Curved</option>
                  <option value="straight">Straight</option>
                </Select>
              </Field>

              <Field>
                <FieldLabel>Auto-layout direction</FieldLabel>
                <div className="grid grid-cols-2 gap-2">
                  <Button disabled={props.disabled} onClick={() => handleAutoLayout("LR")} size="xs" variant="outline">
                    <ArrowRight aria-hidden="true" />
                    Left → Right
                  </Button>
                  <Button disabled={props.disabled} onClick={() => handleAutoLayout("TB")} size="xs" variant="outline">
                    <ArrowDown aria-hidden="true" />
                    Top → Bottom
                  </Button>
                </div>
              </Field>

              <Caption className="leading-relaxed text-muted-foreground">
                Click or drag shapes from the left library onto the canvas. Drag from any node port to connect, or
                double-click any node or connector to edit inline.
              </Caption>
            </div>
          )}
        </ToolOptionsPanel>
      </SettingsStack>
    </TooltipProvider>
  );
}

export default function FlowchartStudioWorkspace(props: WorkspaceProps) {
  return (
    <ReactFlowProvider>
      <FlowchartStudioInner {...props} />
    </ReactFlowProvider>
  );
}

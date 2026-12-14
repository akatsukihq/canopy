import type { Edge, Node } from "@xyflow/react";

export type DiagramNodeKind =
  | "process"
  | "rectangle"
  | "decision"
  | "database"
  | "cloud"
  | "terminator"
  | "parallelogram"
  | "document"
  | "hexagon"
  | "circle"
  | "subroutine"
  | "actor"
  | "entity"
  | "delay"
  | "manualInput"
  | "multiDocument"
  | "display"
  | "trapezoid"
  | "triangle"
  | "star"
  | "card"
  | "callout"
  | "swimlane"
  | "browser"
  | "mobile"
  | "codeBlock"
  | "checklist"
  | "group"
  | "note"
  | "text";

export function isContainerKind(kind: DiagramNodeKind): boolean {
  return kind === "group" || kind === "swimlane";
}

export function defaultZIndexForKind(kind: DiagramNodeKind): number {
  if (kind === "group" || kind === "swimlane") return -10;
  if (kind === "browser" || kind === "mobile") return -2;
  return 1;
}

export type DiagramColorKey = "cobalt" | "indigo" | "emerald" | "amber" | "rose" | "violet" | "teal" | "slate";

export type DiagramIconKey =
  | "none"
  | "server"
  | "globe"
  | "database"
  | "cpu"
  | "shield"
  | "user"
  | "cloud"
  | "layers"
  | "zap"
  | "mail"
  | "lock"
  | "terminal"
  | "workflow"
  | "box"
  | "webhook"
  | "smartphone"
  | "hard-drive"
  | "activity"
  | "network"
  | "flame"
  | "sparkles"
  | "brain"
  | "git-branch"
  | "container"
  | "key"
  | "search"
  | "bar-chart"
  | "clock"
  | "bell"
  | "credit-card"
  | "folder"
  | "file-code"
  | "radio"
  | "blocks"
  | "message-square"
  | "shield-alert";

export type DiagramBorderStyle = "solid" | "dashed" | "dotted";
export type DiagramEdgeStrokeStyle = "solid" | "dashed" | "dotted";
export type DiagramEdgeRouting = "smoothstep" | "bezier" | "straight";
export type DiagramArrowStyle = "end" | "both" | "none";
export type DiagramBackgroundKind = "dots" | "grid" | "blank";

export interface DiagramColorTheme {
  readonly key: DiagramColorKey;
  readonly label: string;
  readonly fill: string;
  readonly groupFill: string;
  readonly noteFill: string;
  readonly border: string;
  readonly accent: string;
  readonly iconBg: string;
  readonly iconColor: string;
  readonly text: string;
  readonly subtext: string;
}

export const DIAGRAM_COLORS: Readonly<Record<DiagramColorKey, DiagramColorTheme>> = {
  cobalt: {
    key: "cobalt",
    label: "Cobalt",
    fill: "#ffffff",
    groupFill: "rgba(239, 246, 255, 0.55)",
    noteFill: "#eff6ff",
    border: "#93c5fd",
    accent: "#2563eb",
    iconBg: "#eff6ff",
    iconColor: "#1d4ed8",
    text: "#0f172a",
    subtext: "#475569",
  },
  indigo: {
    key: "indigo",
    label: "Indigo",
    fill: "#ffffff",
    groupFill: "rgba(238, 242, 255, 0.55)",
    noteFill: "#eef2ff",
    border: "#a5b4fc",
    accent: "#4f46e5",
    iconBg: "#eef2ff",
    iconColor: "#4338ca",
    text: "#0f172a",
    subtext: "#475569",
  },
  emerald: {
    key: "emerald",
    label: "Emerald",
    fill: "#ffffff",
    groupFill: "rgba(236, 253, 245, 0.6)",
    noteFill: "#ecfdf5",
    border: "#6ee7b7",
    accent: "#059669",
    iconBg: "#ecfdf5",
    iconColor: "#047857",
    text: "#0f172a",
    subtext: "#475569",
  },
  amber: {
    key: "amber",
    label: "Amber",
    fill: "#ffffff",
    groupFill: "rgba(255, 251, 235, 0.68)",
    noteFill: "#fef3c7",
    border: "#fcd34d",
    accent: "#d97706",
    iconBg: "#fffbeb",
    iconColor: "#b45309",
    text: "#0f172a",
    subtext: "#64748b",
  },
  rose: {
    key: "rose",
    label: "Rose",
    fill: "#ffffff",
    groupFill: "rgba(255, 241, 242, 0.58)",
    noteFill: "#ffe4e6",
    border: "#fda4af",
    accent: "#e11d48",
    iconBg: "#fff1f2",
    iconColor: "#be123c",
    text: "#0f172a",
    subtext: "#64748b",
  },
  violet: {
    key: "violet",
    label: "Violet",
    fill: "#ffffff",
    groupFill: "rgba(245, 243, 255, 0.58)",
    noteFill: "#f3e8ff",
    border: "#c4b5fd",
    accent: "#7c3aed",
    iconBg: "#f5f3ff",
    iconColor: "#6d28d9",
    text: "#0f172a",
    subtext: "#475569",
  },
  teal: {
    key: "teal",
    label: "Teal",
    fill: "#ffffff",
    groupFill: "rgba(240, 253, 250, 0.62)",
    noteFill: "#ccfbf1",
    border: "#5eead4",
    accent: "#0d9488",
    iconBg: "#f0fdfa",
    iconColor: "#0f766e",
    text: "#0f172a",
    subtext: "#475569",
  },
  slate: {
    key: "slate",
    label: "Slate",
    fill: "#ffffff",
    groupFill: "rgba(248, 250, 252, 0.72)",
    noteFill: "#f1f5f9",
    border: "#cbd5e1",
    accent: "#475569",
    iconBg: "#f1f5f9",
    iconColor: "#334155",
    text: "#0f172a",
    subtext: "#64748b",
  },
};

export const COLOR_ORDER: readonly DiagramColorKey[] = [
  "cobalt",
  "indigo",
  "emerald",
  "amber",
  "rose",
  "violet",
  "teal",
  "slate",
];

export interface DiagramNodeData extends Record<string, unknown> {
  label: string;
  subtitle?: string;
  kind: DiagramNodeKind;
  color: DiagramColorKey;
  customFill?: string;
  customBorder?: string;
  icon?: DiagramIconKey;
  borderStyle?: DiagramBorderStyle;
  fontSize?: number;
}

export interface DiagramEdgeData extends Record<string, unknown> {
  label?: string;
  routing?: DiagramEdgeRouting;
  strokeStyle?: DiagramEdgeStrokeStyle;
  arrow?: DiagramArrowStyle;
  color?: DiagramColorKey;
  animated?: boolean;
}

export type FlowchartNode = Node<DiagramNodeData, "diagramNode">;
export type FlowchartEdge = Edge<DiagramEdgeData, "diagramEdge">;

export interface DiagramDocument {
  readonly version: 1;
  readonly nodes: FlowchartNode[];
  readonly edges: FlowchartEdge[];
}

export const DEFAULT_NODE_DIMENSIONS: Readonly<Record<DiagramNodeKind, { width: number; height: number }>> = {
  process: { width: 204, height: 68 },
  rectangle: { width: 184, height: 64 },
  decision: { width: 176, height: 108 },
  database: { width: 168, height: 92 },
  cloud: { width: 186, height: 102 },
  terminator: { width: 164, height: 52 },
  parallelogram: { width: 192, height: 68 },
  document: { width: 176, height: 86 },
  hexagon: { width: 184, height: 84 },
  circle: { width: 92, height: 92 },
  subroutine: { width: 196, height: 68 },
  actor: { width: 128, height: 112 },
  entity: { width: 212, height: 148 },
  delay: { width: 172, height: 66 },
  manualInput: { width: 186, height: 76 },
  multiDocument: { width: 184, height: 96 },
  display: { width: 186, height: 68 },
  trapezoid: { width: 188, height: 68 },
  triangle: { width: 156, height: 120 },
  star: { width: 124, height: 120 },
  card: { width: 196, height: 84 },
  callout: { width: 206, height: 102 },
  swimlane: { width: 480, height: 220 },
  browser: { width: 320, height: 210 },
  mobile: { width: 184, height: 290 },
  codeBlock: { width: 252, height: 148 },
  checklist: { width: 230, height: 152 },
  group: { width: 420, height: 240 },
  note: { width: 196, height: 112 },
  text: { width: 170, height: 40 },
};

export function resolveNodeDimensions(node: FlowchartNode): { width: number; height: number } {
  const defaults = DEFAULT_NODE_DIMENSIONS[node.data.kind] ?? DEFAULT_NODE_DIMENSIONS.process;
  const styleWidth = typeof node.style?.width === "number" ? node.style.width : undefined;
  const styleHeight = typeof node.style?.height === "number" ? node.style.height : undefined;
  return {
    width: node.measured?.width ?? node.width ?? styleWidth ?? defaults.width,
    height: node.measured?.height ?? node.height ?? styleHeight ?? defaults.height,
  };
}

interface MakeNodeOptions {
  subtitle?: string;
  color?: DiagramColorKey;
  customFill?: string;
  customBorder?: string;
  icon?: DiagramIconKey;
  borderStyle?: DiagramBorderStyle;
  fontSize?: number;
  width?: number;
  height?: number;
}

function makeNode(
  id: string,
  kind: DiagramNodeKind,
  x: number,
  y: number,
  label: string,
  options?: MakeNodeOptions,
): FlowchartNode {
  const dims = DEFAULT_NODE_DIMENSIONS[kind];
  const width = options?.width ?? dims.width;
  const height = options?.height ?? dims.height;
  return {
    id,
    type: "diagramNode",
    position: { x, y },
    width,
    height,
    style: { width, height },
    zIndex: defaultZIndexForKind(kind),
    data: {
      label,
      subtitle: options?.subtitle,
      kind,
      color: options?.color ?? (kind === "note" ? "amber" : kind === "group" ? "slate" : "cobalt"),
      icon: options?.icon ?? "none",
      borderStyle: options?.borderStyle ?? (kind === "group" ? "dashed" : "solid"),
      fontSize: options?.fontSize ?? 13,
      customFill: options?.customFill,
      customBorder: options?.customBorder,
    },
  };
}

function makeEdge(
  id: string,
  source: string,
  target: string,
  options?: {
    sourceHandle?: string;
    targetHandle?: string;
    label?: string;
    routing?: DiagramEdgeRouting;
    strokeStyle?: DiagramEdgeStrokeStyle;
    arrow?: DiagramArrowStyle;
    color?: DiagramColorKey;
    animated?: boolean;
  },
): FlowchartEdge {
  return {
    id,
    type: "diagramEdge",
    source,
    target,
    sourceHandle: options?.sourceHandle ?? "right",
    targetHandle: options?.targetHandle ?? "left",
    animated: Boolean(options?.animated),
    data: {
      label: options?.label,
      routing: options?.routing ?? "smoothstep",
      strokeStyle: options?.strokeStyle ?? "solid",
      arrow: options?.arrow ?? "end",
      color: options?.color ?? "slate",
      animated: Boolean(options?.animated),
    },
  };
}

export interface DiagramTemplate {
  readonly id: string;
  readonly label: string;
  readonly doc: DiagramDocument;
}

export const DIAGRAM_TEMPLATES: readonly DiagramTemplate[] = [
  {
    id: "saas-architecture",
    label: "SaaS Microservices",
    doc: {
      version: 1,
      nodes: [
        makeNode("zone-core", "group", 348, 24, "Core API Cluster · Private VPC", {
          color: "cobalt",
          width: 560,
          height: 356,
          icon: "layers",
        }),
        makeNode("zone-data", "group", 992, 24, "Persistence & Messaging", {
          color: "emerald",
          width: 256,
          height: 356,
          icon: "database",
        }),
        makeNode("client", "cloud", 24, 152, "Web & Mobile", {
          subtitle: "HTTPS · TLS 1.3",
          color: "indigo",
          icon: "globe",
          width: 192,
          height: 102,
        }),
        makeNode("gateway", "process", 376, 168, "API Gateway", {
          subtitle: "Rate limit · JWT verify",
          color: "cobalt",
          icon: "shield",
          width: 196,
          height: 70,
        }),
        makeNode("orders", "process", 696, 74, "Orders Service", {
          subtitle: "Node.js · gRPC",
          color: "violet",
          icon: "server",
          width: 184,
          height: 68,
        }),
        makeNode("billing", "process", 696, 264, "Billing Worker", {
          subtitle: "Webhooks · Ledger",
          color: "teal",
          icon: "zap",
          width: 184,
          height: 68,
        }),
        makeNode("postgres", "database", 1032, 62, "PostgreSQL", {
          subtitle: "Primary + Replica",
          color: "emerald",
          width: 176,
          height: 92,
        }),
        makeNode("queue", "process", 1024, 264, "Event Bus", {
          subtitle: "Async jobs · Retries",
          color: "amber",
          icon: "workflow",
          width: 190,
          height: 68,
        }),
        makeNode("note-1", "note", 24, 296, "Tip: Double-click any node or arrow to edit its label inline.", {
          color: "amber",
          width: 220,
          height: 84,
        }),
      ],
      edges: [
        makeEdge("e-client-gw", "client", "gateway", {
          label: "REST / GraphQL",
          color: "cobalt",
          animated: true,
        }),
        makeEdge("e-gw-orders", "gateway", "orders", {
          label: "Sync",
          color: "indigo",
        }),
        makeEdge("e-gw-billing", "gateway", "billing", {
          label: "Invoices",
          color: "teal",
        }),
        makeEdge("e-orders-pg", "orders", "postgres", {
          label: "SQL",
          color: "emerald",
        }),
        makeEdge("e-orders-queue", "orders", "queue", {
          sourceHandle: "bottom",
          targetHandle: "top",
          label: "order.created",
          strokeStyle: "dashed",
          color: "amber",
          animated: true,
        }),
        makeEdge("e-billing-queue", "billing", "queue", {
          label: "Consume",
          strokeStyle: "dashed",
          color: "amber",
        }),
      ],
    },
  },
  {
    id: "oauth-pkce",
    label: "OAuth 2.0 + PKCE Flow",
    doc: {
      version: 1,
      nodes: [
        makeNode("start", "terminator", 40, 146, "User clicks Sign In", {
          color: "emerald",
          icon: "user",
          width: 176,
          height: 54,
        }),
        makeNode("pkce", "process", 268, 138, "Generate PKCE Pair", {
          subtitle: "code_verifier + SHA-256",
          color: "cobalt",
          icon: "lock",
          width: 204,
          height: 70,
        }),
        makeNode("consent", "decision", 532, 118, "Credentials\nValid?", {
          color: "amber",
          width: 170,
          height: 110,
        }),
        makeNode("exchange", "process", 764, 62, "Exchange Auth Code", {
          subtitle: "Verify PKCE challenge",
          color: "indigo",
          icon: "shield",
          width: 204,
          height: 70,
        }),
        makeNode("session", "database", 778, 206, "Session Store", {
          subtitle: "HttpOnly cookie + Refresh",
          color: "emerald",
          width: 176,
          height: 92,
        }),
        makeNode("denied", "terminator", 534, 294, "Show Auth Error", {
          color: "rose",
          width: 166,
          height: 52,
        }),
      ],
      edges: [
        makeEdge("e1", "start", "pkce", { color: "emerald" }),
        makeEdge("e2", "pkce", "consent", { label: "Redirect /authorize", color: "cobalt" }),
        makeEdge("e3", "consent", "exchange", { label: "Yes", color: "emerald", animated: true }),
        makeEdge("e4", "consent", "denied", {
          sourceHandle: "bottom",
          targetHandle: "top",
          label: "No",
          color: "rose",
          strokeStyle: "dashed",
        }),
        makeEdge("e5", "exchange", "session", {
          sourceHandle: "bottom",
          targetHandle: "top",
          label: "Issue tokens",
          color: "indigo",
        }),
      ],
    },
  },
  {
    id: "cicd-pipeline",
    label: "CI/CD Release Pipeline",
    doc: {
      version: 1,
      nodes: [
        makeNode("push", "terminator", 36, 134, "Git Push to main", {
          color: "indigo",
          icon: "terminal",
          width: 170,
          height: 52,
        }),
        makeNode("build", "process", 258, 126, "Build & Typecheck", {
          subtitle: "pnpm lint · next build",
          color: "cobalt",
          icon: "cpu",
          width: 196,
          height: 68,
        }),
        makeNode("tests", "decision", 514, 106, "All Checks\nGreen?", {
          color: "amber",
          width: 172,
          height: 108,
        }),
        makeNode("staging", "process", 750, 56, "Canary Rollout", {
          subtitle: "10% traffic · 5m watch",
          color: "violet",
          icon: "layers",
          width: 196,
          height: 68,
        }),
        makeNode("prod", "cloud", 754, 198, "Production Edge", {
          subtitle: "100% live · Zero downtime",
          color: "emerald",
          icon: "globe",
          width: 188,
          height: 100,
        }),
        makeNode("notify", "process", 512, 286, "Alert Developer", {
          subtitle: "PR comment + logs",
          color: "rose",
          icon: "mail",
          width: 176,
          height: 64,
        }),
      ],
      edges: [
        makeEdge("c1", "push", "build", { color: "indigo" }),
        makeEdge("c2", "build", "tests", { label: "Docker image", color: "cobalt" }),
        makeEdge("c3", "tests", "staging", { label: "Pass", color: "emerald", animated: true }),
        makeEdge("c4", "staging", "prod", {
          sourceHandle: "bottom",
          targetHandle: "top",
          label: "Promote",
          color: "emerald",
        }),
        makeEdge("c5", "tests", "notify", {
          sourceHandle: "bottom",
          targetHandle: "top",
          label: "Fail",
          color: "rose",
          strokeStyle: "dashed",
        }),
      ],
    },
  },
  {
    id: "order-fulfillment",
    label: "E-Commerce Order Flow",
    doc: {
      version: 1,
      nodes: [
        makeNode("checkout", "terminator", 32, 134, "Customer Checkout", {
          color: "cobalt",
          icon: "user",
          width: 178,
          height: 54,
        }),
        makeNode("stock", "decision", 268, 106, "In Stock?", {
          color: "amber",
          width: 168,
          height: 108,
        }),
        makeNode("payment", "process", 500, 62, "Capture Payment", {
          subtitle: "Stripe · 3DS2",
          color: "indigo",
          icon: "shield",
          width: 190,
          height: 68,
        }),
        makeNode("warehouse", "process", 748, 62, "Dispatch Shipment", {
          subtitle: "Print label · Tracking ID",
          color: "emerald",
          icon: "box",
          width: 202,
          height: 68,
        }),
        makeNode("backorder", "process", 500, 214, "Reserve Backorder", {
          subtitle: "Notify ETA via email",
          color: "rose",
          icon: "mail",
          width: 190,
          height: 68,
        }),
      ],
      edges: [
        makeEdge("o1", "checkout", "stock", { color: "cobalt" }),
        makeEdge("o2", "stock", "payment", { label: "Available", color: "emerald", animated: true }),
        makeEdge("o3", "payment", "warehouse", { label: "Paid", color: "emerald" }),
        makeEdge("o4", "stock", "backorder", {
          sourceHandle: "bottom",
          targetHandle: "left",
          label: "Out of stock",
          color: "rose",
          strokeStyle: "dashed",
        }),
      ],
    },
  },
  {
    id: "ai-rag-pipeline",
    label: "AI / RAG Pipeline",
    doc: {
      version: 1,
      nodes: [
        makeNode("rag-zone", "group", 286, 20, "Retrieval & Generation Pipeline", {
          color: "violet",
          width: 786,
          height: 332,
          icon: "sparkles",
        }),
        makeNode("rag-client", "cloud", 20, 140, "User Prompt", {
          subtitle: "Chat UI · Streaming",
          color: "indigo",
          icon: "message-square",
          width: 186,
          height: 98,
        }),
        makeNode("rag-guard", "hexagon", 314, 146, "Guardrails", {
          subtitle: "PII · Policy check",
          color: "amber",
          icon: "shield",
          width: 182,
          height: 86,
        }),
        makeNode("rag-embed", "process", 568, 66, "Embeddings", {
          subtitle: "1536-dim vectors",
          color: "cobalt",
          icon: "cpu",
          width: 186,
          height: 68,
        }),
        makeNode("rag-vector", "database", 574, 214, "Vector DB", {
          subtitle: "Top-K hybrid search",
          color: "emerald",
          icon: "database",
          width: 174,
          height: 92,
        }),
        makeNode("rag-rerank", "process", 844, 66, "Reranker", {
          subtitle: "Cross-encoder · Top 5",
          color: "teal",
          icon: "search",
          width: 196,
          height: 68,
        }),
        makeNode("rag-llm", "process", 844, 224, "LLM Model", {
          subtitle: "Context + Citations",
          color: "violet",
          icon: "sparkles",
          width: 196,
          height: 70,
        }),
        makeNode("rag-stream", "terminator", 1138, 232, "Streamed Answer", {
          color: "emerald",
          icon: "radio",
          width: 186,
          height: 54,
        }),
      ],
      edges: [
        makeEdge("r1", "rag-client", "rag-guard", { label: "Query", color: "indigo", animated: true }),
        makeEdge("r2", "rag-guard", "rag-embed", { label: "Safe", color: "cobalt" }),
        makeEdge("r3", "rag-embed", "rag-vector", {
          sourceHandle: "bottom",
          targetHandle: "top",
          label: "Similarity",
          color: "emerald",
        }),
        makeEdge("r4", "rag-vector", "rag-rerank", {
          sourceHandle: "right",
          targetHandle: "left",
          label: "Top 25",
          color: "teal",
        }),
        makeEdge("r5", "rag-rerank", "rag-llm", {
          sourceHandle: "bottom",
          targetHandle: "top",
          label: "Grounded chunks",
          color: "violet",
          animated: true,
        }),
        makeEdge("r6", "rag-llm", "rag-stream", { label: "SSE tokens", color: "emerald", animated: true }),
      ],
    },
  },
  {
    id: "er-schema",
    label: "SaaS ER Schema",
    doc: {
      version: 1,
      nodes: [
        makeNode("tbl-users", "entity", 36, 92, "users", {
          subtitle: "id: uuid PK\nemail: text UNIQUE\nname: text\ncreated_at: timestamptz",
          color: "cobalt",
          icon: "user",
          width: 224,
          height: 152,
        }),
        makeNode("tbl-workspaces", "entity", 368, 92, "workspaces", {
          subtitle: "id: uuid PK\nowner_id: uuid FK\nslug: text UNIQUE\nplan: text",
          color: "indigo",
          icon: "layers",
          width: 224,
          height: 152,
        }),
        makeNode("tbl-projects", "entity", 712, 24, "projects", {
          subtitle: "id: uuid PK\nworkspace_id: uuid FK\nname: text\nstatus: text",
          color: "emerald",
          icon: "folder",
          width: 226,
          height: 152,
        }),
        makeNode("tbl-subs", "entity", 712, 224, "subscriptions", {
          subtitle: "id: uuid PK\nworkspace_id: uuid FK\nstripe_id: text\nrenews_at: timestamptz",
          color: "amber",
          icon: "credit-card",
          width: 226,
          height: 152,
        }),
      ],
      edges: [
        makeEdge("er1", "tbl-users", "tbl-workspaces", { label: "1 : N owns", color: "cobalt" }),
        makeEdge("er2", "tbl-workspaces", "tbl-projects", { label: "1 : N contains", color: "emerald" }),
        makeEdge("er3", "tbl-workspaces", "tbl-subs", {
          label: "1 : 1 billed",
          color: "amber",
          strokeStyle: "dashed",
        }),
      ],
    },
  },
];

export const DEFAULT_DIAGRAM: DiagramDocument = DIAGRAM_TEMPLATES[0].doc;

export function stringifyDiagram(doc: DiagramDocument): string {
  return JSON.stringify(doc, null, 2);
}

const VALID_KINDS = new Set<DiagramNodeKind>([
  "process",
  "rectangle",
  "decision",
  "database",
  "cloud",
  "terminator",
  "parallelogram",
  "document",
  "hexagon",
  "circle",
  "subroutine",
  "actor",
  "entity",
  "delay",
  "manualInput",
  "multiDocument",
  "display",
  "trapezoid",
  "triangle",
  "star",
  "card",
  "callout",
  "swimlane",
  "browser",
  "mobile",
  "codeBlock",
  "checklist",
  "group",
  "note",
  "text",
]);

const VALID_COLORS = new Set<DiagramColorKey>(COLOR_ORDER);

export function parseDiagramText(raw: string): { ok: true; doc: DiagramDocument } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, doc: DEFAULT_DIAGRAM };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: "Diagram data is not valid JSON." };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "Diagram document must be a JSON object." };
  }
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.nodes) || !Array.isArray(obj.edges)) {
    return { ok: false, error: 'Diagram JSON must include "nodes" and "edges" arrays.' };
  }

  const nodes: FlowchartNode[] = [];
  for (let i = 0; i < obj.nodes.length; i++) {
    const item = obj.nodes[i] as Record<string, unknown> | null;
    if (!item || typeof item !== "object" || typeof item.id !== "string") continue;
    const pos = item.position as Record<string, unknown> | undefined;
    const x = typeof pos?.x === "number" && Number.isFinite(pos.x) ? pos.x : i * 60;
    const y = typeof pos?.y === "number" && Number.isFinite(pos.y) ? pos.y : i * 40;
    const rawData = (item.data ?? {}) as Record<string, unknown>;
    const kind: DiagramNodeKind = VALID_KINDS.has(rawData.kind as DiagramNodeKind)
      ? (rawData.kind as DiagramNodeKind)
      : "process";
    const color: DiagramColorKey = VALID_COLORS.has(rawData.color as DiagramColorKey)
      ? (rawData.color as DiagramColorKey)
      : "cobalt";
    const defaults = DEFAULT_NODE_DIMENSIONS[kind];
    const styleObj = (item.style ?? {}) as Record<string, unknown>;
    const width =
      typeof item.width === "number"
        ? item.width
        : typeof styleObj.width === "number"
          ? styleObj.width
          : defaults.width;
    const height =
      typeof item.height === "number"
        ? item.height
        : typeof styleObj.height === "number"
          ? styleObj.height
          : defaults.height;

    nodes.push({
      id: item.id,
      type: "diagramNode",
      position: { x, y },
      width,
      height,
      style: { width, height },
      zIndex:
        typeof item.zIndex === "number" && Number.isFinite(item.zIndex) ? item.zIndex : defaultZIndexForKind(kind),
      data: {
        label: typeof rawData.label === "string" ? rawData.label : "Node",
        subtitle: typeof rawData.subtitle === "string" ? rawData.subtitle : undefined,
        kind,
        color,
        icon: typeof rawData.icon === "string" ? (rawData.icon as DiagramIconKey) : "none",
        borderStyle:
          rawData.borderStyle === "dashed" || rawData.borderStyle === "dotted" ? rawData.borderStyle : "solid",
        fontSize: typeof rawData.fontSize === "number" ? rawData.fontSize : 13,
        customFill: typeof rawData.customFill === "string" ? rawData.customFill : undefined,
        customBorder: typeof rawData.customBorder === "string" ? rawData.customBorder : undefined,
      },
    });
  }

  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges: FlowchartEdge[] = [];
  for (let i = 0; i < obj.edges.length; i++) {
    const item = obj.edges[i] as Record<string, unknown> | null;
    if (!item || typeof item !== "object") continue;
    if (typeof item.source !== "string" || typeof item.target !== "string") continue;
    if (!nodeIds.has(item.source) || !nodeIds.has(item.target)) continue;
    const rawData = (item.data ?? {}) as Record<string, unknown>;
    const color: DiagramColorKey = VALID_COLORS.has(rawData.color as DiagramColorKey)
      ? (rawData.color as DiagramColorKey)
      : "slate";
    const animated = Boolean(rawData.animated ?? item.animated);
    edges.push({
      id: typeof item.id === "string" ? item.id : `edge-${i}`,
      type: "diagramEdge",
      source: item.source,
      target: item.target,
      sourceHandle: typeof item.sourceHandle === "string" ? item.sourceHandle : "right",
      targetHandle: typeof item.targetHandle === "string" ? item.targetHandle : "left",
      animated,
      data: {
        label: typeof rawData.label === "string" ? rawData.label : undefined,
        routing: rawData.routing === "bezier" || rawData.routing === "straight" ? rawData.routing : "smoothstep",
        strokeStyle:
          rawData.strokeStyle === "dashed" || rawData.strokeStyle === "dotted" ? rawData.strokeStyle : "solid",
        arrow: rawData.arrow === "both" || rawData.arrow === "none" ? rawData.arrow : "end",
        color,
        animated,
      },
    });
  }

  return { ok: true, doc: { version: 1, nodes, edges } };
}

/** Topological layered layout that neatly arranges non-group nodes left-to-right or top-to-bottom. */
export function autoLayoutDiagram(
  nodes: readonly FlowchartNode[],
  edges: readonly FlowchartEdge[],
  direction: "LR" | "TB" = "LR",
): FlowchartNode[] {
  const layoutNodes = nodes.filter((node) => !isContainerKind(node.data.kind));
  const groups = nodes.filter((node) => isContainerKind(node.data.kind));
  if (layoutNodes.length === 0) return [...nodes];

  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const node of layoutNodes) {
    inDegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }
  for (const edge of edges) {
    if (!inDegree.has(edge.source) || !inDegree.has(edge.target) || edge.source === edge.target) continue;
    outgoing.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const level = new Map<string, number>();
  const queue: string[] = [];
  for (const node of layoutNodes) {
    if ((inDegree.get(node.id) ?? 0) === 0) {
      queue.push(node.id);
      level.set(node.id, 0);
    }
  }
  if (queue.length === 0) {
    queue.push(layoutNodes[0].id);
    level.set(layoutNodes[0].id, 0);
  }

  const visited = new Set<string>(queue);
  while (queue.length > 0) {
    const id = queue.shift()!;
    const currentLevel = level.get(id) ?? 0;
    for (const next of outgoing.get(id) ?? []) {
      const nextLevel = Math.max(level.get(next) ?? 0, currentLevel + 1);
      level.set(next, nextLevel);
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  for (const node of layoutNodes) {
    if (!level.has(node.id)) level.set(node.id, 0);
  }

  const columns = new Map<number, FlowchartNode[]>();
  for (const node of layoutNodes) {
    const col = level.get(node.id) ?? 0;
    if (!columns.has(col)) columns.set(col, []);
    columns.get(col)!.push(node);
  }

  const GAP_X = 96;
  const GAP_Y = 56;
  const positions = new Map<string, { x: number; y: number }>();

  const sortedCols = [...columns.keys()].sort((a, b) => a - b);
  if (direction === "LR") {
    let cursorX = 48;
    for (const col of sortedCols) {
      const list = columns.get(col)!;
      const maxWidth = Math.max(...list.map((n) => resolveNodeDimensions(n).width));
      const totalHeight =
        list.reduce((sum, n) => sum + resolveNodeDimensions(n).height, 0) + GAP_Y * Math.max(0, list.length - 1);
      let cursorY = Math.max(48, 200 - totalHeight / 2);
      for (const n of list) {
        const { height } = resolveNodeDimensions(n);
        positions.set(n.id, { x: Math.round(cursorX / 16) * 16, y: Math.round(cursorY / 16) * 16 });
        cursorY += height + GAP_Y;
      }
      cursorX += maxWidth + GAP_X;
    }
  } else {
    let cursorY = 48;
    for (const col of sortedCols) {
      const list = columns.get(col)!;
      const maxHeight = Math.max(...list.map((n) => resolveNodeDimensions(n).height));
      const totalWidth =
        list.reduce((sum, n) => sum + resolveNodeDimensions(n).width, 0) + GAP_X * Math.max(0, list.length - 1);
      let cursorX = Math.max(48, 360 - totalWidth / 2);
      for (const n of list) {
        const { width } = resolveNodeDimensions(n);
        positions.set(n.id, { x: Math.round(cursorX / 16) * 16, y: Math.round(cursorY / 16) * 16 });
        cursorX += width + GAP_X;
      }
      cursorY += maxHeight + GAP_Y;
    }
  }

  return [
    ...groups,
    ...layoutNodes.map((node) => ({
      ...node,
      position: positions.get(node.id) ?? node.position,
    })),
  ];
}

// ---------------------------------------------------------------------------
// Pure Vector SVG + High-DPI PNG Export
// ---------------------------------------------------------------------------

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function wrapTextLines(text: string, maxChars: number): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      if (current.length + 1 + words[i].length <= maxChars) {
        current += ` ${words[i]}`;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines.length > 0 ? lines : [text];
}

function handleAnchor(
  node: FlowchartNode,
  handle: string | null | undefined,
  fallbackSide: "top" | "right" | "bottom" | "left",
): { x: number; y: number; side: "top" | "right" | "bottom" | "left" } {
  const { width, height } = resolveNodeDimensions(node);
  const side =
    handle === "top" || handle === "right" || handle === "bottom" || handle === "left" ? handle : fallbackSide;
  const x = node.position.x;
  const y = node.position.y;
  if (side === "top") return { x: x + width / 2, y, side };
  if (side === "bottom") return { x: x + width / 2, y: y + height, side };
  if (side === "left") return { x, y: y + height / 2, side };
  return { x: x + width, y: y + height / 2, side };
}

function buildExportEdgePath(
  start: { x: number; y: number; side: "top" | "right" | "bottom" | "left" },
  end: { x: number; y: number; side: "top" | "right" | "bottom" | "left" },
  routing: DiagramEdgeRouting,
): { d: string; labelX: number; labelY: number } {
  if (routing === "straight") {
    return {
      d: `M ${start.x} ${start.y} L ${end.x} ${end.y}`,
      labelX: (start.x + end.x) / 2,
      labelY: (start.y + end.y) / 2,
    };
  }
  if (routing === "bezier") {
    const offset = Math.max(48, Math.hypot(end.x - start.x, end.y - start.y) * 0.35);
    const c1 = {
      x: start.x + (start.side === "right" ? offset : start.side === "left" ? -offset : 0),
      y: start.y + (start.side === "bottom" ? offset : start.side === "top" ? -offset : 0),
    };
    const c2 = {
      x: end.x + (end.side === "right" ? offset : end.side === "left" ? -offset : 0),
      y: end.y + (end.side === "bottom" ? offset : end.side === "top" ? -offset : 0),
    };
    return {
      d: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`,
      labelX: 0.125 * start.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * end.x,
      labelY: 0.125 * start.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * end.y,
    };
  }
  // Smooth orthogonal routing
  const stub = 24;
  const p1 = {
    x: start.x + (start.side === "right" ? stub : start.side === "left" ? -stub : 0),
    y: start.y + (start.side === "bottom" ? stub : start.side === "top" ? -stub : 0),
  };
  const p4 = {
    x: end.x + (end.side === "right" ? stub : end.side === "left" ? -stub : 0),
    y: end.y + (end.side === "bottom" ? stub : end.side === "top" ? -stub : 0),
  };
  const horizontalFirst = start.side === "left" || start.side === "right";
  const midX = (p1.x + p4.x) / 2;
  const midY = (p1.y + p4.y) / 2;
  const pts = horizontalFirst
    ? [start, p1, { x: midX, y: p1.y }, { x: midX, y: p4.y }, p4, end]
    : [start, p1, { x: p1.x, y: midY }, { x: p4.x, y: midY }, p4, end];

  const d = pts.map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(" ");
  return {
    d,
    labelX: horizontalFirst ? midX : (p1.x + p4.x) / 2,
    labelY: horizontalFirst ? (p1.y + p4.y) / 2 : midY,
  };
}

function strokeDashArray(style: DiagramBorderStyle | undefined): string {
  if (style === "dashed") return ' stroke-dasharray="6 4"';
  if (style === "dotted") return ' stroke-dasharray="2 3"';
  return "";
}

function renderNodeToSvg(node: FlowchartNode): string {
  const { width, height } = resolveNodeDimensions(node);
  const { x, y } = node.position;
  const theme = DIAGRAM_COLORS[node.data.color] ?? DIAGRAM_COLORS.cobalt;
  const fill =
    node.data.customFill ||
    (node.data.kind === "group" ? theme.groupFill : node.data.kind === "note" ? theme.noteFill : theme.fill);
  const border = node.data.customBorder || theme.border;
  const dash = strokeDashArray(node.data.borderStyle);
  const fontSize = node.data.fontSize ?? 13;
  const maxChars = Math.max(10, Math.floor((width - 28) / (fontSize * 0.56)));
  const titleLines = wrapTextLines(node.data.label || "Untitled", maxChars);
  const subtitle = node.data.subtitle?.trim();

  if (node.data.kind === "group") {
    const headerW = Math.min(width - 24, Math.max(110, node.data.label.length * 7.2 + 24));
    return `
      <g transform="translate(${x}, ${y})">
        <rect x="0" y="0" width="${width}" height="${height}" rx="16" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.5"${dash} />
        <rect x="12" y="-12" width="${headerW}" height="24" rx="12" fill="#ffffff" stroke="${escapeXml(border)}" stroke-width="1.2" />
        <text x="${12 + headerW / 2}" y="4" text-anchor="middle" font-size="11" font-weight="600" fill="${escapeXml(theme.iconColor)}">${escapeXml(node.data.label)}</text>
      </g>`;
  }

  if (node.data.kind === "text") {
    const lineHeight = fontSize * 1.4;
    const startY = height / 2 - ((titleLines.length - 1) * lineHeight) / 2 + fontSize * 0.35;
    return `
      <g transform="translate(${x}, ${y})">
        ${titleLines
          .map(
            (line, idx) =>
              `<text x="${width / 2}" y="${startY + idx * lineHeight}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(line)}</text>`,
          )
          .join("")}
      </g>`;
  }

  if (node.data.kind === "decision") {
    const pts = `${width / 2},2 ${width - 2},${height / 2} ${width / 2},${height - 2} 2,${height / 2}`;
    const lineHeight = fontSize * 1.3;
    const startY = height / 2 - ((titleLines.length - 1) * lineHeight) / 2 + fontSize * 0.35;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <polygon points="${pts}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        ${titleLines
          .map(
            (line, idx) =>
              `<text x="${width / 2}" y="${startY + idx * lineHeight}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(line)}</text>`,
          )
          .join("")}
      </g>`;
  }

  if (node.data.kind === "database") {
    const ry = Math.min(16, height * 0.18);
    const bodyPath = `M 2 ${ry + 2} L 2 ${height - ry - 2} A ${width / 2 - 2} ${ry} 0 0 0 ${width - 2} ${height - ry - 2} L ${width - 2} ${ry + 2} Z`;
    const centerY = ry + (height - ry) / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <path d="${bodyPath}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} />
        <ellipse cx="${width / 2}" cy="${ry + 2}" rx="${width / 2 - 2}" ry="${ry}" fill="${escapeXml(theme.iconBg)}" stroke="${escapeXml(border)}" stroke-width="1.6" />
        <text x="${width / 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${
          subtitle
            ? `<text x="${width / 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>`
            : ""
        }
      </g>`;
  }

  if (node.data.kind === "cloud") {
    const sx = width / 200;
    const sy = height / 110;
    const cloudPath =
      "M 46 92 C 20 92 8 76 12 58 C 15 44 27 36 41 37 C 46 18 65 8 86 12 C 102 15 113 24 119 35 C 127 29 139 27 151 32 C 165 38 172 51 171 63 C 185 66 192 78 186 88 C 182 95 173 98 160 98 L 46 98 Z";
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <g transform="scale(${sx.toFixed(4)}, ${sy.toFixed(4)})">
          <path d="${cloudPath}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="${(1.6 / Math.min(sx, sy)).toFixed(2)}"${dash} />
        </g>
        <text x="${width / 2}" y="${subtitle ? height / 2 + 2 : height / 2 + 8}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${
          subtitle
            ? `<text x="${width / 2}" y="${height / 2 + 18}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>`
            : ""
        }
      </g>`;
  }

  if (node.data.kind === "terminator") {
    const radius = height / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="${radius}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} />
        <circle cx="22" cy="${height / 2}" r="4.5" fill="${escapeXml(theme.accent)}" />
        <text x="${width / 2 + 6}" y="${height / 2 + fontSize * 0.35}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
      </g>`;
  }

  if (node.data.kind === "note") {
    const fold = 16;
    const notePath = `M 10 1 L ${width - fold} 1 L ${width - 1} ${fold} L ${width - 1} ${height - 10} Q ${width - 1} ${height - 1} ${width - 10} ${height - 1} L 10 ${height - 1} Q 1 ${height - 1} 1 ${height - 10} L 1 10 Q 1 1 10 1 Z`;
    const foldPath = `M ${width - fold} 1 L ${width - fold} ${fold} L ${width - 1} ${fold}`;
    const lineHeight = fontSize * 1.4;
    const startY = 26;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <path d="${notePath}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.4" />
        <path d="${foldPath}" fill="rgba(15,23,42,0.06)" stroke="${escapeXml(border)}" stroke-width="1.2" stroke-linejoin="round" />
        ${titleLines
          .map(
            (line, idx) =>
              `<text x="14" y="${startY + idx * lineHeight}" font-size="${Math.max(11, fontSize - 1)}" font-weight="500" fill="${escapeXml(theme.text)}">${escapeXml(line)}</text>`,
          )
          .join("")}
      </g>`;
  }

  if (node.data.kind === "rectangle") {
    const centerY = height / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="4" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} />
        <text x="${width / 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${
          subtitle
            ? `<text x="${width / 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>`
            : ""
        }
      </g>`;
  }

  if (node.data.kind === "parallelogram") {
    const slant = Math.min(26, width * 0.14);
    const pts = `${slant},2 ${width - 2},2 ${width - slant},${height - 2} 2,${height - 2}`;
    const centerY = height / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <polygon points="${pts}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        <text x="${width / 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${
          subtitle
            ? `<text x="${width / 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>`
            : ""
        }
      </g>`;
  }

  if (node.data.kind === "document") {
    const waveY = height - 14;
    const docPath = `M 2 10 Q 2 2 10 2 L ${width - 10} 2 Q ${width - 2} 2 ${width - 2} 10 L ${width - 2} ${waveY} C ${(width * 0.72).toFixed(1)} ${(height - 26).toFixed(1)} ${(width * 0.28).toFixed(1)} ${(height + 2).toFixed(1)} 2 ${(height - 10).toFixed(1)} Z`;
    const centerY = (height - 10) / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <path d="${docPath}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        <text x="${width / 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${
          subtitle
            ? `<text x="${width / 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>`
            : ""
        }
      </g>`;
  }

  if (node.data.kind === "hexagon") {
    const inset = Math.min(28, width * 0.16);
    const pts = `${inset},2 ${width - inset},2 ${width - 2},${height / 2} ${width - inset},${height - 2} ${inset},${height - 2} 2,${height / 2}`;
    const centerY = height / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <polygon points="${pts}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        <text x="${width / 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${
          subtitle
            ? `<text x="${width / 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>`
            : ""
        }
      </g>`;
  }

  if (node.data.kind === "circle") {
    const lineHeight = fontSize * 1.25;
    const startY = height / 2 - ((titleLines.length - 1) * lineHeight) / 2 + fontSize * 0.35;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <ellipse cx="${width / 2}" cy="${height / 2}" rx="${width / 2 - 2}" ry="${height / 2 - 2}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} />
        ${titleLines
          .map(
            (line, idx) =>
              `<text x="${width / 2}" y="${startY + idx * lineHeight}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(line)}</text>`,
          )
          .join("")}
      </g>`;
  }

  if (node.data.kind === "subroutine") {
    const centerY = height / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="8" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} />
        <line x1="14" y1="2" x2="14" y2="${height - 2}" stroke="${escapeXml(border)}" stroke-width="1.4" />
        <line x1="${width - 14}" y1="2" x2="${width - 14}" y2="${height - 2}" stroke="${escapeXml(border)}" stroke-width="1.4" />
        <text x="${width / 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${
          subtitle
            ? `<text x="${width / 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>`
            : ""
        }
      </g>`;
  }

  if (node.data.kind === "actor") {
    const cx = width / 2;
    const avatarTop = 10;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <circle cx="${cx}" cy="${avatarTop + 14}" r="13" fill="${escapeXml(theme.iconBg)}" stroke="${escapeXml(border)}" stroke-width="1.6" />
        <path d="M ${cx - 24} ${avatarTop + 58} C ${cx - 24} ${avatarTop + 38} ${cx + 24} ${avatarTop + 38} ${cx + 24} ${avatarTop + 58} Z" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6" stroke-linejoin="round" />
        <text x="${cx}" y="${height - 12}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
      </g>`;
  }

  if (node.data.kind === "entity") {
    const headerH = 34;
    const rows = (node.data.subtitle ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="10" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} />
        <path d="M 1 11 Q 1 1 11 1 L ${width - 11} 1 Q ${width - 1} 1 ${width - 1} 11 L ${width - 1} ${headerH} L 1 ${headerH} Z" fill="${escapeXml(theme.iconBg)}" />
        <line x1="1" y1="${headerH}" x2="${width - 1}" y2="${headerH}" stroke="${escapeXml(border)}" stroke-width="1.3" />
        <text x="14" y="22" font-size="${fontSize}" font-weight="700" fill="${escapeXml(theme.iconColor)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${rows
          .map(
            (row, idx) =>
              `<text x="14" y="${headerH + 20 + idx * 18}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(row)}</text>`,
          )
          .join("")}
      </g>`;
  }

  if (node.data.kind === "delay") {
    const r = Math.min(height / 2 - 2, width * 0.36);
    const flatEnd = width - r - 2;
    const path = `M 2 2 L ${flatEnd} 2 A ${r} ${height / 2 - 2} 0 0 1 ${flatEnd} ${height - 2} L 2 ${height - 2} Z`;
    const centerY = height / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <path d="${path}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        <text x="${(width - r * 0.25) / 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${subtitle ? `<text x="${(width - r * 0.25) / 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>` : ""}
      </g>`;
  }

  if (node.data.kind === "manualInput") {
    const slope = Math.min(18, height * 0.24);
    const pts = `2,${slope + 2} ${width - 2},2 ${width - 2},${height - 2} 2,${height - 2}`;
    const centerY = (height + slope * 0.5) / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <polygon points="${pts}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        <text x="${width / 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${subtitle ? `<text x="${width / 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>` : ""}
      </g>`;
  }

  if (node.data.kind === "multiDocument") {
    const w = width - 12;
    const h = height - 10;
    const frontPath = `M 2 14 Q 2 10 6 10 L ${w - 4} 10 Q ${w} 10 ${w} 14 L ${w} ${h - 6} C ${(w * 0.7).toFixed(1)} ${(h - 18).toFixed(1)} ${(w * 0.3).toFixed(1)} ${(h + 10).toFixed(1)} 2 ${(h - 4).toFixed(1)} Z`;
    const back1 = `M 8 10 L 8 6 L ${w + 5} 6 L ${w + 5} ${h - 10} L ${w} ${h - 10}`;
    const back2 = `M 14 6 L 14 2 L ${w + 10} 2 L ${w + 10} ${h - 14} L ${w + 5} ${h - 14}`;
    const centerY = 10 + (h - 18) / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <path d="${back2}" fill="${escapeXml(theme.iconBg)}" stroke="${escapeXml(border)}" stroke-width="1.3" stroke-linejoin="round" />
        <path d="${back1}" fill="${escapeXml(theme.iconBg)}" stroke="${escapeXml(border)}" stroke-width="1.4" stroke-linejoin="round" />
        <path d="${frontPath}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        <text x="${w / 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${subtitle ? `<text x="${w / 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>` : ""}
      </g>`;
  }

  if (node.data.kind === "display") {
    const nose = Math.min(24, width * 0.14);
    const curve = Math.min(24, width * 0.15);
    const path = `M ${nose} 2 L ${width - curve} 2 Q ${width - 2} 2 ${width - 2} ${height / 2} Q ${width - 2} ${height - 2} ${width - curve} ${height - 2} L ${nose} ${height - 2} L 2 ${height / 2} Z`;
    const centerY = height / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <path d="${path}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        <text x="${width / 2 + 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${subtitle ? `<text x="${width / 2 + 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>` : ""}
      </g>`;
  }

  if (node.data.kind === "trapezoid") {
    const inset = Math.min(24, width * 0.14);
    const pts = `2,2 ${width - 2},2 ${width - inset},${height - 2} ${inset},${height - 2}`;
    const centerY = height / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <polygon points="${pts}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        <text x="${width / 2}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${subtitle ? `<text x="${width / 2}" y="${centerY + 14}" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>` : ""}
      </g>`;
  }

  if (node.data.kind === "triangle") {
    const pts = `${width / 2},4 ${width - 4},${height - 4} 4,${height - 4}`;
    const lineHeight = fontSize * 1.25;
    const startY = height * 0.66 - ((titleLines.length - 1) * lineHeight) / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <polygon points="${pts}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        ${titleLines
          .map(
            (line, idx) =>
              `<text x="${width / 2}" y="${startY + idx * lineHeight}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(line)}</text>`,
          )
          .join("")}
      </g>`;
  }

  if (node.data.kind === "star") {
    const cx = width / 2;
    const cy = height / 2 + 2;
    const outerR = Math.min(width, height) * 0.46;
    const innerR = outerR * 0.44;
    const starPts: string[] = [];
    for (let i = 0; i < 10; i++) {
      const angle = (i * Math.PI) / 5 - Math.PI / 2;
      const r = i % 2 === 0 ? outerR : innerR;
      starPts.push(`${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`);
    }
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <polygon points="${starPts.join(" ")}" fill="${escapeXml(theme.iconBg)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        <text x="${cx}" y="${cy + fontSize * 0.35}" text-anchor="middle" font-size="${Math.max(11, fontSize - 1)}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
      </g>`;
  }

  if (node.data.kind === "card") {
    const cut = 18;
    const path = `M 6 2 L ${width - cut} 2 L ${width - 2} ${cut} L ${width - 2} ${height - 6} Q ${width - 2} ${height - 2} ${width - 6} ${height - 2} L 6 ${height - 2} Q 2 ${height - 2} 2 ${height - 6} L 2 6 Q 2 2 6 2 Z`;
    const centerY = height / 2;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <path d="${path}" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.6"${dash} stroke-linejoin="round" />
        <path d="M ${width - cut} 2 L ${width - cut} ${cut} L ${width - 2} ${cut}" fill="${escapeXml(theme.iconBg)}" stroke="${escapeXml(border)}" stroke-width="1.2" stroke-linejoin="round" />
        <text x="16" y="${subtitle ? centerY - 2 : centerY + 4}" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${subtitle ? `<text x="16" y="${centerY + 14}" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>` : ""}
      </g>`;
  }

  if (node.data.kind === "callout") {
    const bodyH = height - 16;
    const path = `M 12 2 L ${width - 12} 2 Q ${width - 2} 2 ${width - 2} 12 L ${width - 2} ${bodyH - 10} Q ${width - 2} ${bodyH} ${width - 12} ${bodyH} L 42 ${bodyH} L 22 ${height - 2} L 26 ${bodyH} L 12 ${bodyH} Q 2 ${bodyH} 2 ${bodyH - 10} L 2 12 Q 2 2 12 2 Z`;
    const lineHeight = fontSize * 1.35;
    const startY = 24;
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <path d="${path}" fill="${escapeXml(theme.noteFill)}" stroke="${escapeXml(border)}" stroke-width="1.5"${dash} stroke-linejoin="round" />
        ${titleLines
          .map(
            (line, idx) =>
              `<text x="14" y="${startY + idx * lineHeight}" font-size="${Math.max(11, fontSize - 1)}" font-weight="500" fill="${escapeXml(theme.text)}">${escapeXml(line)}</text>`,
          )
          .join("")}
      </g>`;
  }

  if (node.data.kind === "swimlane") {
    const headerH = 34;
    return `
      <g transform="translate(${x}, ${y})">
        <rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.5"${dash} />
        <path d="M 0 12 Q 0 0 12 0 L ${width - 12} 0 Q ${width} 0 ${width} 12 L ${width} ${headerH} L 0 ${headerH} Z" fill="${escapeXml(theme.iconBg)}" />
        <line x1="0" y1="${headerH}" x2="${width}" y2="${headerH}" stroke="${escapeXml(border)}" stroke-width="1.3" />
        <text x="14" y="22" font-size="12" font-weight="700" fill="${escapeXml(theme.iconColor)}">${escapeXml(node.data.label)}</text>
      </g>`;
  }

  if (node.data.kind === "browser") {
    const barH = 34;
    const urlText = subtitle || "https://app.example.com";
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="10" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.5"${dash} />
        <path d="M 1 11 Q 1 1 11 1 L ${width - 11} 1 Q ${width - 1} 1 ${width - 1} 11 L ${width - 1} ${barH} L 1 ${barH} Z" fill="#f8fafc" />
        <line x1="1" y1="${barH}" x2="${width - 1}" y2="${barH}" stroke="${escapeXml(border)}" stroke-width="1.2" />
        <circle cx="14" cy="17" r="3" fill="#cbd5e1" />
        <circle cx="24" cy="17" r="3" fill="#cbd5e1" />
        <circle cx="34" cy="17" r="3" fill="#cbd5e1" />
        <rect x="48" y="8" width="${Math.max(60, width - 62)}" height="18" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="1" />
        <text x="56" y="20" font-size="10" fill="#64748b">${escapeXml(urlText)}</text>
        <text x="16" y="${barH + 26}" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
      </g>`;
  }

  if (node.data.kind === "mobile") {
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="22" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.8"${dash} />
        <rect x="${width / 2 - 20}" y="10" width="40" height="5" rx="2.5" fill="#cbd5e1" />
        <line x1="8" y1="26" x2="${width - 8}" y2="26" stroke="#e2e8f0" stroke-width="1" />
        <text x="${width / 2}" y="48" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${subtitle ? `<text x="${width / 2}" y="64" text-anchor="middle" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>` : ""}
        <rect x="${width / 2 - 26}" y="${height - 14}" width="52" height="4" rx="2" fill="#cbd5e1" />
      </g>`;
  }

  if (node.data.kind === "codeBlock") {
    const headerH = 30;
    const codeLines = (node.data.subtitle ?? "")
      .split(/\r?\n/)
      .slice(0, Math.max(1, Math.floor((height - headerH - 12) / 16)));
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="10" fill="#f8fafc" stroke="${escapeXml(border)}" stroke-width="1.5"${dash} />
        <path d="M 1 11 Q 1 1 11 1 L ${width - 11} 1 Q ${width - 1} 1 ${width - 1} 11 L ${width - 1} ${headerH} L 1 ${headerH} Z" fill="${escapeXml(theme.iconBg)}" />
        <line x1="1" y1="${headerH}" x2="${width - 1}" y2="${headerH}" stroke="${escapeXml(border)}" stroke-width="1.2" />
        <text x="12" y="20" font-size="11" font-weight="700" fill="${escapeXml(theme.iconColor)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${codeLines
          .map(
            (line, idx) =>
              `<text x="12" y="${headerH + 18 + idx * 16}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" fill="#334155">${escapeXml(line)}</text>`,
          )
          .join("")}
      </g>`;
  }

  if (node.data.kind === "checklist") {
    const headerH = 34;
    const items = (node.data.subtitle ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    return `
      <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
        <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="10" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.5"${dash} />
        <path d="M 1 11 Q 1 1 11 1 L ${width - 11} 1 Q ${width - 1} 1 ${width - 1} 11 L ${width - 1} ${headerH} L 1 ${headerH} Z" fill="${escapeXml(theme.iconBg)}" />
        <line x1="1" y1="${headerH}" x2="${width - 1}" y2="${headerH}" stroke="${escapeXml(border)}" stroke-width="1.2" />
        <text x="14" y="22" font-size="${fontSize}" font-weight="700" fill="${escapeXml(theme.iconColor)}">${escapeXml(titleLines[0] ?? "")}</text>
        ${items
          .map((rawItem, idx) => {
            const checked = /^\[x\]\s*/i.test(rawItem);
            const text = rawItem.replace(/^\[[ xX]\]\s*/, "");
            const rowY = headerH + 14 + idx * 20;
            return `<rect x="12" y="${rowY - 8}" width="11" height="11" rx="2.5" fill="${checked ? escapeXml(theme.accent) : "#ffffff"}" stroke="${checked ? escapeXml(theme.accent) : "#94a3b8"}" stroke-width="1.2" />${checked ? `<path d="M 14.5 ${rowY - 2.5} L 16.7 ${rowY - 0.3} L 20.5 ${rowY - 5}" fill="none" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />` : ""}<text x="29" y="${rowY + 1}" font-size="11" fill="${checked ? "#64748b" : escapeXml(theme.text)}">${escapeXml(text)}</text>`;
          })
          .join("")}
      </g>`;
  }

  // Default: crisp Process / Service Card
  const hasIcon = node.data.icon && node.data.icon !== "none";
  const textX = hasIcon ? 54 : width / 2;
  const anchor = hasIcon ? "start" : "middle";
  const centerY = height / 2;
  return `
    <g transform="translate(${x}, ${y})" filter="url(#node-shadow)">
      <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="12" fill="${escapeXml(fill)}" stroke="${escapeXml(border)}" stroke-width="1.5"${dash} />
      ${
        hasIcon
          ? `<rect x="12" y="${(height - 32) / 2}" width="32" height="32" rx="8" fill="${escapeXml(theme.iconBg)}" />
             <circle cx="28" cy="${height / 2}" r="5" fill="${escapeXml(theme.accent)}" />`
          : ""
      }
      <text x="${textX}" y="${subtitle ? centerY - 2 : centerY + 4}" text-anchor="${anchor}" font-size="${fontSize}" font-weight="600" fill="${escapeXml(theme.text)}">${escapeXml(titleLines[0] ?? "")}</text>
      ${
        subtitle
          ? `<text x="${textX}" y="${centerY + 14}" text-anchor="${anchor}" font-size="11" fill="${escapeXml(theme.subtext)}">${escapeXml(subtitle)}</text>`
          : ""
      }
    </g>`;
}

export function exportDiagramSvg(
  doc: DiagramDocument,
  options?: { readonly background?: "white" | "dots" | "transparent"; readonly padding?: number },
): { readonly svg: string; readonly width: number; readonly height: number } {
  const padding = options?.padding ?? 48;
  const bgMode = options?.background ?? "white";

  if (doc.nodes.length === 0) {
    const emptySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#ffffff" /></svg>`;
    return { svg: emptySvg, width: 640, height: 360 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const node of doc.nodes) {
    const { width, height } = resolveNodeDimensions(node);
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y - (node.data.kind === "group" ? 16 : 0));
    maxX = Math.max(maxX, node.position.x + width);
    maxY = Math.max(maxY, node.position.y + height);
  }

  const width = Math.max(320, Math.ceil(maxX - minX + padding * 2));
  const height = Math.max(200, Math.ceil(maxY - minY + padding * 2));
  const offsetX = -minX + padding;
  const offsetY = -minY + padding;

  const nodeMap = new Map(doc.nodes.map((node) => [node.id, node]));
  const groups = doc.nodes.filter((node) => isContainerKind(node.data.kind));
  const foregroundNodes = doc.nodes.filter((node) => !isContainerKind(node.data.kind));

  const markerColors = new Set<string>(["#64748b"]);
  for (const edge of doc.edges) {
    const theme = DIAGRAM_COLORS[edge.data?.color ?? "slate"] ?? DIAGRAM_COLORS.slate;
    markerColors.add(theme.accent);
  }

  const markerDefs = [...markerColors]
    .map((hex) => {
      const id = `arrow-${hex.slice(1)}`;
      return `<marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="${hex}" /></marker>`;
    })
    .join("\n      ");

  const edgeMarkup = doc.edges
    .map((edge) => {
      const sourceNode = nodeMap.get(edge.source);
      const targetNode = nodeMap.get(edge.target);
      if (!sourceNode || !targetNode) return "";
      const start = handleAnchor(sourceNode, edge.sourceHandle, "right");
      const end = handleAnchor(targetNode, edge.targetHandle, "left");
      const routing = edge.data?.routing ?? "smoothstep";
      const { d, labelX, labelY } = buildExportEdgePath(start, end, routing);
      const theme = DIAGRAM_COLORS[edge.data?.color ?? "slate"] ?? DIAGRAM_COLORS.slate;
      const stroke = theme.accent;
      const markerId = `arrow-${stroke.slice(1)}`;
      const arrow = edge.data?.arrow ?? "end";
      const markerEnd = arrow === "end" || arrow === "both" ? ` marker-end="url(#${markerId})"` : "";
      const markerStart = arrow === "both" ? ` marker-start="url(#${markerId})"` : "";
      const dash =
        edge.data?.strokeStyle === "dotted"
          ? ' stroke-dasharray="2 4"'
          : edge.data?.strokeStyle === "dashed" || edge.data?.animated
            ? ' stroke-dasharray="6 4"'
            : "";
      const label = edge.data?.label?.trim();
      const labelW = label ? Math.max(44, label.length * 6.8 + 18) : 0;
      const labelSvg = label
        ? `<rect x="${(labelX - labelW / 2).toFixed(1)}" y="${(labelY - 11).toFixed(1)}" width="${labelW.toFixed(1)}" height="22" rx="11" fill="#ffffff" stroke="#e2e8f0" stroke-width="1" />
           <text x="${labelX.toFixed(1)}" y="${(labelY + 3.8).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="500" fill="#334155">${escapeXml(label)}</text>`
        : "";
      return `<g>
        <path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"${dash}${markerStart}${markerEnd} />
        ${labelSvg}
      </g>`;
    })
    .join("\n");

  const bgRect =
    bgMode === "transparent"
      ? ""
      : bgMode === "dots"
        ? `<rect width="${width}" height="${height}" fill="#fafbfd" /><rect width="${width}" height="${height}" fill="url(#dot-grid)" />`
        : `<rect width="${width}" height="${height}" fill="#ffffff" />`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="-apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif">
  <defs>
    <filter id="node-shadow" x="-12%" y="-12%" width="124%" height="132%">
      <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#0f172a" flood-opacity="0.06" />
    </filter>
    <pattern id="dot-grid" width="20" height="20" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1" fill="#cbd5e1" opacity="0.65" />
    </pattern>
    ${markerDefs}
  </defs>
  ${bgRect}
  <g transform="translate(${offsetX.toFixed(1)}, ${offsetY.toFixed(1)})">
    ${groups.map(renderNodeToSvg).join("\n")}
    ${edgeMarkup}
    ${foregroundNodes.map(renderNodeToSvg).join("\n")}
  </g>
</svg>`;

  return { svg, width, height };
}

export async function rasterizeDiagramPng(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Could not render diagram image."));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable.");
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((output) => {
        if (output) resolve(output);
        else reject(new Error("PNG encoding failed."));
      }, "image/png");
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

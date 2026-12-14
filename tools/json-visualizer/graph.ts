/**
 * Pure JSON parser (with exact line/column error locations), JSON-Crack style
 * node graph builder, deterministic left-to-right layered tree layout engine,
 * and standalone SVG serializer for JSON Visualizer.
 */

export type JsonParseFailure = {
  readonly ok: false;
  readonly message: string;
  readonly line: number;
  readonly column: number;
};

export type JsonParseSuccess = {
  readonly ok: true;
  readonly value: unknown;
};

export type JsonParseResult = JsonParseSuccess | JsonParseFailure;

export type ValueType = "string" | "number" | "boolean" | "null" | "object" | "array";

export type CardEntry = {
  readonly key: string;
  readonly valueText: string;
  readonly valueType: ValueType;
  readonly path: string;
};

export type GraphNode = {
  readonly id: string;
  readonly path: string;
  readonly label: string;
  readonly kind: "object" | "array" | "primitive";
  readonly badge: string;
  readonly entries: readonly CardEntry[];
  readonly totalChildEdges: number;
  readonly collapsed: boolean;
  readonly depth: number;
  readonly rawValue: unknown;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type GraphEdge = {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly label: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
};

export type GraphLayout = {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly width: number;
  readonly height: number;
  readonly totalNodes: number;
  readonly maxDepth: number;
  readonly totalKeys: number;
  readonly truncated: boolean;
};

export const MAX_RENDERED_NODES = 600;
const CARD_HEADER_HEIGHT = 34;
const CARD_ROW_HEIGHT = 24;
const CARD_PADDING_Y = 8;
const CARD_MIN_WIDTH = 196;
const CARD_MAX_WIDTH = 320;
const LEVEL_GAP_X = 88;
const SIBLING_GAP_Y = 22;
const CANVAS_PAD = 48;

function offsetToLineColumn(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return { line, column: clamped - lastNewline };
}

/**
 * Fallback scanner to locate the first likely syntax error when a runtime's
 * JSON.parse SyntaxError does not include line/column or position metadata.
 */
function estimateErrorOffset(text: string): number {
  let i = 0;
  const len = text.length;
  while (i < len && /\s/.test(text[i])) i++;
  if (i >= len) return 0;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (; i < len; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      } else if (ch === "\n" || ch === "\r") {
        return i;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{" || ch === "[") {
      depth++;
    } else if (ch === "}" || ch === "]") {
      depth--;
      if (depth < 0) return i;
    } else if (ch === "," && /^\s*[}\]]/.test(text.slice(i + 1, i + 32))) {
      return i;
    }
  }
  return Math.max(0, len - 1);
}

export function parseJsonWithLocation(text: string): JsonParseResult {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (caught) {
    const rawMessage = caught instanceof Error ? caught.message : String(caught);
    const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(rawMessage);
    if (lineColMatch) {
      return {
        ok: false,
        message: rawMessage,
        line: Math.max(1, Number(lineColMatch[1])),
        column: Math.max(1, Number(lineColMatch[2])),
      };
    }
    const posMatch = /position\s+(\d+)/i.exec(rawMessage);
    if (posMatch) {
      const { line, column } = offsetToLineColumn(text, Number(posMatch[1]));
      return { ok: false, message: rawMessage, line, column };
    }
    const { line, column } = offsetToLineColumn(text, estimateErrorOffset(text));
    return { ok: false, message: rawMessage, line, column };
  }
}

export function formatJsonPathSegment(parentPath: string, key: string): string {
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
    return `${parentPath}.${key}`;
  }
  return `${parentPath}[${JSON.stringify(key)}]`;
}

function classifyValue(value: unknown): ValueType {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  const t = typeof value;
  if (t === "string" || t === "number" || t === "boolean") return t;
  return "object";
}

function formatPrimitiveDisplay(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") {
    const singleLine = value.replace(/\r?\n/g, "↵");
    const clipped = singleLine.length > 34 ? `${singleLine.slice(0, 33)}…` : singleLine;
    return `"${clipped}"`;
  }
  return String(value);
}

function isPrimitive(value: unknown): boolean {
  return value === null || typeof value !== "object";
}

type TreeItem = {
  id: string;
  path: string;
  label: string;
  edgeLabel: string;
  kind: "object" | "array" | "primitive";
  badge: string;
  entries: CardEntry[];
  totalChildEdges: number;
  collapsed: boolean;
  depth: number;
  rawValue: unknown;
  width: number;
  height: number;
  children: TreeItem[];
  subtreeHeight: number;
  x: number;
  y: number;
};

function computeCardSize(
  label: string,
  badge: string,
  entries: readonly CardEntry[],
): { width: number; height: number } {
  const headerChars = label.length + badge.length + 6;
  let maxRowChars = headerChars;
  for (const entry of entries) {
    const rowChars = entry.key.length + entry.valueText.length + 4;
    if (rowChars > maxRowChars) maxRowChars = rowChars;
  }
  const width = Math.max(CARD_MIN_WIDTH, Math.min(CARD_MAX_WIDTH, Math.round(maxRowChars * 7.2 + 34)));
  const rowsHeight = entries.length > 0 ? entries.length * CARD_ROW_HEIGHT + CARD_PADDING_Y * 2 : 0;
  const height = CARD_HEADER_HEIGHT + rowsHeight;
  return { width, height };
}

/**
 * Converts a parsed JSON value into a laid-out left-to-right tree of cards.
 * Object nodes display primitive properties inline and branch out to child cards
 * for nested objects and arrays.
 */
export function buildJsonGraph(rootValue: unknown, collapsedIds: ReadonlySet<string>): GraphLayout {
  let nodeCounter = 0;
  let totalKeys = 0;
  let maxDepth = 0;
  let truncated = false;

  function buildTree(value: unknown, path: string, label: string, edgeLabel: string, depth: number): TreeItem {
    const id = path;
    nodeCounter++;
    if (depth > maxDepth) maxDepth = depth;

    const entries: CardEntry[] = [];
    const childSpecs: { key: string; path: string; label: string; value: unknown }[] = [];
    let kind: "object" | "array" | "primitive" = "primitive";
    let badge = "";

    if (Array.isArray(value)) {
      kind = "array";
      badge = `[${value.length}]`;
      const allPrimitives = value.length > 0 && value.every(isPrimitive);
      if (allPrimitives && value.length <= 16) {
        for (let i = 0; i < value.length; i++) {
          entries.push({
            key: String(i),
            valueText: formatPrimitiveDisplay(value[i]),
            valueType: classifyValue(value[i]),
            path: `${path}[${i}]`,
          });
        }
      } else {
        for (let i = 0; i < value.length; i++) {
          const item = value[i];
          const childPath = `${path}[${i}]`;
          if (isPrimitive(item)) {
            entries.push({
              key: `[${i}]`,
              valueText: formatPrimitiveDisplay(item),
              valueType: classifyValue(item),
              path: childPath,
            });
          } else {
            childSpecs.push({
              key: `[${i}]`,
              path: childPath,
              label: Array.isArray(item) ? `[${i}]` : `${label}[${i}]`,
              value: item,
            });
          }
        }
      }
    } else if (value !== null && typeof value === "object") {
      kind = "object";
      const pairs = Object.entries(value as Record<string, unknown>);
      totalKeys += pairs.length;
      badge = `{${pairs.length}}`;
      for (const [key, childVal] of pairs) {
        const childPath = formatJsonPathSegment(path, key);
        if (isPrimitive(childVal)) {
          entries.push({
            key,
            valueText: formatPrimitiveDisplay(childVal),
            valueType: classifyValue(childVal),
            path: childPath,
          });
        } else {
          childSpecs.push({
            key,
            path: childPath,
            label: key,
            value: childVal,
          });
        }
      }
    } else {
      kind = "primitive";
      badge = classifyValue(value);
      entries.push({
        key: "value",
        valueText: formatPrimitiveDisplay(value),
        valueType: classifyValue(value),
        path,
      });
    }

    const collapsed = childSpecs.length > 0 && collapsedIds.has(id);
    const children: TreeItem[] = [];
    if (!collapsed) {
      for (const spec of childSpecs) {
        if (nodeCounter >= MAX_RENDERED_NODES) {
          truncated = true;
          break;
        }
        children.push(buildTree(spec.value, spec.path, spec.label, spec.key, depth + 1));
      }
    }

    const { width, height } = computeCardSize(label, badge, entries);
    return {
      id,
      path,
      label,
      edgeLabel,
      kind,
      badge,
      entries,
      totalChildEdges: childSpecs.length,
      collapsed,
      depth,
      rawValue: value,
      width,
      height,
      children,
      subtreeHeight: height,
      x: 0,
      y: 0,
    };
  }

  const root = buildTree(rootValue, "$", "root", "", 0);

  // Compute maximum card width per depth so columns align cleanly left-to-right.
  const maxWidthByDepth: number[] = [];
  function measureDepthWidths(item: TreeItem) {
    maxWidthByDepth[item.depth] = Math.max(maxWidthByDepth[item.depth] ?? 0, item.width);
    for (const child of item.children) measureDepthWidths(child);
  }
  measureDepthWidths(root);

  const columnX: number[] = [];
  let cursorX = CANVAS_PAD;
  for (let d = 0; d < maxWidthByDepth.length; d++) {
    columnX[d] = cursorX;
    cursorX += maxWidthByDepth[d] + LEVEL_GAP_X;
  }

  // Bottom-up pass: compute vertical span of each subtree.
  function measureSubtreeHeights(item: TreeItem): number {
    if (item.children.length === 0) {
      item.subtreeHeight = item.height;
      return item.subtreeHeight;
    }
    let childrenSpan = 0;
    for (let i = 0; i < item.children.length; i++) {
      childrenSpan += measureSubtreeHeights(item.children[i]);
      if (i > 0) childrenSpan += SIBLING_GAP_Y;
    }
    item.subtreeHeight = Math.max(item.height, childrenSpan);
    return item.subtreeHeight;
  }
  measureSubtreeHeights(root);

  // Top-down pass: assign deterministic coordinates, centering parents beside children.
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];

  function place(item: TreeItem, topY: number) {
    item.x = columnX[item.depth];
    item.y = topY + (item.subtreeHeight - item.height) / 2;

    nodes.push({
      id: item.id,
      path: item.path,
      label: item.label,
      kind: item.kind,
      badge: item.badge,
      entries: item.entries,
      totalChildEdges: item.totalChildEdges,
      collapsed: item.collapsed,
      depth: item.depth,
      rawValue: item.rawValue,
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
    });

    if (item.children.length === 0) return;

    let childrenSpan = 0;
    for (let i = 0; i < item.children.length; i++) {
      childrenSpan += item.children[i].subtreeHeight;
      if (i > 0) childrenSpan += SIBLING_GAP_Y;
    }
    let childY = topY + Math.max(0, (item.subtreeHeight - childrenSpan) / 2);
    for (const child of item.children) {
      place(child, childY);
      edges.push({
        id: `${item.id}->${child.id}`,
        fromId: item.id,
        toId: child.id,
        label: child.edgeLabel,
        x1: item.x + item.width,
        y1: item.y + CARD_HEADER_HEIGHT / 2,
        x2: child.x,
        y2: child.y + CARD_HEADER_HEIGHT / 2,
      });
      childY += child.subtreeHeight + SIBLING_GAP_Y;
    }
  }
  place(root, CANVAS_PAD);

  const width = Math.max(480, cursorX - LEVEL_GAP_X + CANVAS_PAD);
  const height = Math.max(320, root.subtreeHeight + CANVAS_PAD * 2);

  return {
    nodes,
    edges,
    width,
    height,
    totalNodes: nodes.length,
    maxDepth,
    totalKeys,
    truncated,
  };
}

export function collectCollapsibleIds(value: unknown, path = "$", out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    let hasNested = false;
    for (let i = 0; i < value.length; i++) {
      if (!isPrimitive(value[i])) {
        hasNested = true;
        collectCollapsibleIds(value[i], `${path}[${i}]`, out);
      }
    }
    if (hasNested) out.add(path);
  } else if (value !== null && typeof value === "object") {
    let hasNested = false;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (!isPrimitive(child)) {
        hasNested = true;
        collectCollapsibleIds(child, formatJsonPathSegment(path, key), out);
      }
    }
    if (hasNested) out.add(path);
  }
  return out;
}

export function nodeMatchesQuery(node: GraphNode, normalizedQuery: string): boolean {
  if (!normalizedQuery) return false;
  if (node.label.toLowerCase().includes(normalizedQuery)) return true;
  if (node.path.toLowerCase().includes(normalizedQuery)) return true;
  return node.entries.some(
    (entry) =>
      entry.key.toLowerCase().includes(normalizedQuery) || entry.valueText.toLowerCase().includes(normalizedQuery),
  );
}

export function bezierEdgePath(edge: Pick<GraphEdge, "x1" | "y1" | "x2" | "y2">): string {
  const dx = Math.max(32, (edge.x2 - edge.x1) * 0.48);
  return `M ${edge.x1} ${edge.y1} C ${edge.x1 + dx} ${edge.y1}, ${edge.x2 - dx} ${edge.y2}, ${edge.x2} ${edge.y2}`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function exportValueFill(type: ValueType): string {
  switch (type) {
    case "string":
      return "#047857";
    case "number":
      return "#1D4ED8";
    case "boolean":
      return "#B45309";
    case "null":
      return "#6B7280";
    default:
      return "#111827";
  }
}

/** Generates a clean, self-contained SVG string suitable for SVG download or PNG rasterization. */
export function renderGraphToSvgString(layout: GraphLayout): string {
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">`,
  );
  parts.push(`<rect width="100%" height="100%" fill="#F8FAFC" />`);
  parts.push(
    `<defs><style>text { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }</style></defs>`,
  );

  // Edges
  for (const edge of layout.edges) {
    parts.push(`<path d="${bezierEdgePath(edge)}" fill="none" stroke="#94A3B8" stroke-width="1.6" />`);
    const midX = (edge.x1 + edge.x2) / 2;
    const midY = (edge.y1 + edge.y2) / 2;
    const pillWidth = Math.max(28, Math.min(120, edge.label.length * 7 + 14));
    const clippedLabel = edge.label.length > 15 ? `${edge.label.slice(0, 14)}…` : edge.label;
    parts.push(
      `<rect x="${midX - pillWidth / 2}" y="${midY - 10}" width="${pillWidth}" height="20" rx="10" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1" />`,
    );
    parts.push(
      `<text x="${midX}" y="${midY + 4}" text-anchor="middle" font-size="10.5" fill="#475569">${escapeXml(clippedLabel)}</text>`,
    );
  }

  // Nodes
  for (const node of layout.nodes) {
    const headerFill = node.kind === "array" ? "#EEF2FF" : node.kind === "object" ? "#EFF6FF" : "#F1F5F9";
    const badgeColor = node.kind === "array" ? "#4F46E5" : "#0066FF";
    const clipTitle = node.label.length > 26 ? `${node.label.slice(0, 25)}…` : node.label;
    parts.push(`<g transform="translate(${node.x}, ${node.y})">`);
    parts.push(
      `<rect width="${node.width}" height="${node.height}" rx="10" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.2" />`,
    );
    parts.push(
      `<path d="M 10 0 H ${node.width - 10} Q ${node.width} 0 ${node.width} 10 V ${CARD_HEADER_HEIGHT} H 0 V 10 Q 0 0 10 0 Z" fill="${headerFill}" />`,
    );
    if (node.entries.length > 0) {
      parts.push(
        `<line x1="0" y1="${CARD_HEADER_HEIGHT}" x2="${node.width}" y2="${CARD_HEADER_HEIGHT}" stroke="#E2E8F0" />`,
      );
    }
    parts.push(`<text x="12" y="21" font-size="12" font-weight="700" fill="#0F172A">${escapeXml(clipTitle)}</text>`);
    parts.push(
      `<text x="${node.width - 12}" y="21" text-anchor="end" font-size="11" font-weight="600" fill="${badgeColor}">${escapeXml(node.badge)}</text>`,
    );

    node.entries.forEach((entry, idx) => {
      const rowY = CARD_HEADER_HEIGHT + CARD_PADDING_Y + idx * CARD_ROW_HEIGHT + 16;
      const keyClip = entry.key.length > 18 ? `${entry.key.slice(0, 17)}…` : entry.key;
      const valClip = entry.valueText.length > 26 ? `${entry.valueText.slice(0, 25)}…` : entry.valueText;
      parts.push(`<text x="12" y="${rowY}" font-size="11" fill="#475569">${escapeXml(keyClip)}:</text>`);
      parts.push(
        `<text x="${node.width - 12}" y="${rowY}" text-anchor="end" font-size="11" fill="${exportValueFill(entry.valueType)}">${escapeXml(valClip)}</text>`,
      );
    });
    parts.push(`</g>`);
  }

  parts.push(`</svg>`);
  return parts.join("");
}

export const STARTER_JSON = `{
  "service": "canopy-api",
  "version": "2.4.0",
  "healthy": true,
  "region": "us-east-1",
  "rateLimits": {
    "requestsPerMinute": 1200,
    "burst": 180,
    "enforceAuth": true
  },
  "routes": [
    {
      "path": "/v2/projects",
      "methods": ["GET", "POST"],
      "cache": {
        "enabled": true,
        "ttlSeconds": 60
      }
    },
    {
      "path": "/v2/exports",
      "methods": ["POST"],
      "cache": {
        "enabled": false,
        "ttlSeconds": 0
      },
      "limits": {
        "maxPayloadMb": 50,
        "timeoutMs": 15000
      }
    }
  ],
  "maintainers": [
    {
      "name": "Maya Lin",
      "role": "Platform Lead",
      "onCall": true
    },
    {
      "name": "Devon Patel",
      "role": "API Engineer",
      "onCall": false
    }
  ]
}`;

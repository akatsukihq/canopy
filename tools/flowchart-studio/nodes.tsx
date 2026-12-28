"use client";

import { Button } from "@/components/ui/components/button.tsx";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  Handle,
  NodeResizer,
  Position,
  type EdgeProps,
  type NodeProps,
} from "@xyflow/react";
import {
  Activity,
  BarChart3,
  Bell,
  Blocks,
  Box,
  Brain,
  Check,
  Clock,
  Cloud,
  Container,
  Cpu,
  CreditCard,
  Database,
  FileCode2,
  Flame,
  Folder,
  GitBranch,
  Globe,
  HardDrive,
  Key,
  Layers,
  Lock,
  Mail,
  MessageSquare,
  Network,
  Radio,
  Search,
  Server,
  Shield,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Terminal,
  User,
  Webhook,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";

import {
  DIAGRAM_COLORS,
  type DiagramBorderStyle,
  type DiagramIconKey,
  type FlowchartEdge,
  type FlowchartNode,
} from "./model";

export interface DiagramInlineEditActions {
  readonly updateNodeLabel: (id: string, label: string) => void;
  readonly updateNodeSubtitle: (id: string, subtitle: string) => void;
  readonly updateEdgeLabel: (id: string, label: string) => void;
}

export const DiagramInlineEditContext = createContext<DiagramInlineEditActions>({
  updateNodeLabel: () => {},
  updateNodeSubtitle: () => {},
  updateEdgeLabel: () => {},
});

export const DIAGRAM_ICONS: Readonly<Record<Exclude<DiagramIconKey, "none">, { label: string; icon: LucideIcon }>> = {
  server: { label: "Server", icon: Server },
  globe: { label: "Web / Edge", icon: Globe },
  database: { label: "Database", icon: Database },
  cpu: { label: "Compute", icon: Cpu },
  shield: { label: "Security", icon: Shield },
  user: { label: "User", icon: User },
  cloud: { label: "Cloud", icon: Cloud },
  layers: { label: "Cluster", icon: Layers },
  zap: { label: "Worker", icon: Zap },
  mail: { label: "Email", icon: Mail },
  lock: { label: "Auth", icon: Lock },
  terminal: { label: "CLI / Git", icon: Terminal },
  workflow: { label: "Queue", icon: Workflow },
  box: { label: "Service", icon: Box },
  webhook: { label: "Webhook", icon: Webhook },
  smartphone: { label: "Mobile", icon: Smartphone },
  "hard-drive": { label: "Storage", icon: HardDrive },
  activity: { label: "Monitoring", icon: Activity },
  network: { label: "Load Balancer", icon: Network },
  flame: { label: "Cache", icon: Flame },
  sparkles: { label: "AI / LLM", icon: Sparkles },
  brain: { label: "AI Agent", icon: Brain },
  "git-branch": { label: "Git / CI", icon: GitBranch },
  container: { label: "Container", icon: Container },
  key: { label: "Secrets / Key", icon: Key },
  search: { label: "Search", icon: Search },
  "bar-chart": { label: "Analytics", icon: BarChart3 },
  clock: { label: "Scheduler", icon: Clock },
  bell: { label: "Alerts", icon: Bell },
  "credit-card": { label: "Billing", icon: CreditCard },
  folder: { label: "Data / Repo", icon: Folder },
  "file-code": { label: "Code / Spec", icon: FileCode2 },
  radio: { label: "Streaming", icon: Radio },
  blocks: { label: "Component", icon: Blocks },
  "message-square": { label: "Chat / Prompt", icon: MessageSquare },
  "shield-alert": { label: "WAF / Guard", icon: ShieldAlert },
};

export const DIAGRAM_ICON_KEYS: readonly DiagramIconKey[] = [
  "none",
  "server",
  "globe",
  "database",
  "cpu",
  "shield",
  "user",
  "cloud",
  "layers",
  "zap",
  "mail",
  "lock",
  "terminal",
  "workflow",
  "box",
  "webhook",
  "smartphone",
  "hard-drive",
  "activity",
  "network",
  "flame",
  "sparkles",
  "brain",
  "git-branch",
  "container",
  "key",
  "search",
  "bar-chart",
  "clock",
  "bell",
  "credit-card",
  "folder",
  "file-code",
  "radio",
  "blocks",
  "message-square",
  "shield-alert",
];

function strokeDashFor(style: DiagramBorderStyle | undefined): string | undefined {
  if (style === "dashed") return "6 4";
  if (style === "dotted") return "2 3";
  return undefined;
}

function cssBorderStyleFor(style: DiagramBorderStyle | undefined): "solid" | "dashed" | "dotted" {
  if (style === "dashed" || style === "dotted") return style;
  return "solid";
}

function NodePorts({ selected }: { selected: boolean }) {
  const portClass = `!size-2.5 !rounded-full !border-2 !border-primary !bg-white !shadow-xs transition-all duration-150 hover:!scale-125 ${
    selected ? "!opacity-100" : "!opacity-0 group-hover/node:!opacity-100"
  }`;

  return (
    <>
      <Handle className={portClass} id="top" position={Position.Top} type="source" />
      <Handle className={portClass} id="right" position={Position.Right} type="source" />
      <Handle className={portClass} id="bottom" position={Position.Bottom} type="source" />
      <Handle className={portClass} id="left" position={Position.Left} type="source" />
    </>
  );
}

function InlineLabelEditor({
  value,
  multiline = false,
  autoWidth = false,
  fontSize,
  align = "center",
  color,
  onCommit,
  onCancel,
}: {
  value: string;
  multiline?: boolean;
  autoWidth?: boolean;
  fontSize: number;
  align?: "left" | "center";
  color: string;
  onCommit: (next: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const sharedClass = `nodrag nopan block h-full min-w-0 border-0 bg-transparent p-0 font-semibold leading-inherit outline-none ring-0 focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 ${
    autoWidth ? "w-auto min-w-[6ch]" : "w-full"
  } ${align === "center" ? "text-center" : "text-left"}`;

  if (multiline) {
    return (
      <textarea
        ref={inputRef as React.RefObject<HTMLTextAreaElement>}
        className={`${sharedClass} min-h-full resize-none leading-snug`}
        onBlur={() => onCommit(draft.trim() || value)}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") onCancel();
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            onCommit(draft.trim() || value);
          }
        }}
        rows={3}
        style={{ fontSize, color }}
        value={draft}
      />
    );
  }

  return (
    <input
      ref={inputRef as React.RefObject<HTMLInputElement>}
      className={sharedClass}
      onBlur={() => onCommit(draft.trim() || value)}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") onCancel();
        if (event.key === "Enter") onCommit(draft.trim() || value);
      }}
      size={autoWidth ? Math.max(draft.length + 1, 8) : undefined}
      style={{ fontSize, color }}
      type="text"
      value={draft}
    />
  );
}

export function DiagramNodeComponent({ id, data, selected }: NodeProps<FlowchartNode>) {
  const { updateNodeLabel, updateNodeSubtitle } = useContext(DiagramInlineEditContext);
  const [editing, setEditing] = useState(false);
  const [editingFields, setEditingFields] = useState(false);

  const theme = DIAGRAM_COLORS[data.color] ?? DIAGRAM_COLORS.cobalt;
  const IconComp = data.icon && data.icon !== "none" ? DIAGRAM_ICONS[data.icon]?.icon : null;
  const fontSize = data.fontSize ?? 13;
  const strokeDash = strokeDashFor(data.borderStyle);
  const borderStyle = cssBorderStyleFor(data.borderStyle);
  const effectiveBorder = selected ? theme.accent : data.customBorder || theme.border;
  const effectiveFill =
    data.customFill || (data.kind === "group" ? theme.groupFill : data.kind === "note" ? theme.noteFill : theme.fill);

  function commitLabel(next: string) {
    setEditing(false);
    if (next !== data.label) updateNodeLabel(id, next);
  }

  function commitFields(next: string) {
    setEditingFields(false);
    if (next !== (data.subtitle ?? "")) updateNodeSubtitle(id, next);
  }

  const resizer = (
    <NodeResizer
      handleClassName="!size-2 !rounded-full !border-[1.5px] !border-primary !bg-white !shadow-xs"
      isVisible={selected}
      lineClassName="!border-primary/40"
      minHeight={
        data.kind === "text"
          ? 32
          : data.kind === "terminator"
            ? 44
            : data.kind === "circle"
              ? 56
              : data.kind === "entity"
                ? 88
                : 52
      }
      minWidth={data.kind === "text" ? 80 : data.kind === "circle" ? 56 : data.kind === "actor" ? 96 : 120}
    />
  );

  // 1. Group / Architectural Zone Container
  if (data.kind === "group") {
    return (
      <div
        className="group/node relative h-full w-full rounded-2xl transition-shadow"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
        style={{
          backgroundColor: effectiveFill,
          border: `1.5px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected ? `0 0 0 3px ${theme.accent}1f` : "none",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <div
          className="absolute -top-3 left-3.5 inline-flex h-6 max-w-[calc(100%-28px)] items-center gap-1.5 rounded-full bg-white px-2.5 shadow-2xs"
          style={{ border: `1px solid ${effectiveBorder}` }}
        >
          {IconComp ? (
            <IconComp aria-hidden="true" className="size-3 shrink-0" style={{ color: theme.iconColor }} />
          ) : null}
          {editing ? (
            <InlineLabelEditor
              align="left"
              autoWidth
              color={theme.iconColor}
              fontSize={11}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span className="truncate text-[11px] font-semibold tracking-tight" style={{ color: theme.iconColor }}>
              {data.label}
            </span>
          )}
        </div>
      </div>
    );
  }

  // 2. Frameless Text Annotation
  if (data.kind === "text") {
    return (
      <div
        className={`group/node relative flex h-full w-full items-center justify-center rounded-lg px-2 py-1 transition ${
          selected
            ? "border border-dashed border-primary bg-primary/5"
            : "border border-transparent hover:border-dashed hover:border-border"
        }`}
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        {editing ? (
          <InlineLabelEditor
            align="center"
            color={theme.text}
            fontSize={fontSize}
            onCancel={() => setEditing(false)}
            onCommit={commitLabel}
            value={data.label}
          />
        ) : (
          <span
            className="text-center leading-snug font-semibold tracking-[-0.01em] whitespace-pre-wrap"
            style={{ fontSize, color: theme.text }}
          >
            {data.label}
          </span>
        )}
      </div>
    );
  }

  // 3. Decision Diamond (Precision SVG, non-scaling stroke)
  if (data.kind === "decision") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 180 110"
        >
          <polygon
            fill={effectiveFill}
            points="90,2 178,55 90,108 2,55"
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{
              filter: selected
                ? `drop-shadow(0 0 0 ${theme.accent}) drop-shadow(0 4px 12px rgba(15,23,42,0.08))`
                : "drop-shadow(0 2px 6px rgba(15,23,42,0.05))",
            }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 flex max-w-[66%] flex-col items-center justify-center px-2 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              multiline
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="leading-tight font-semibold tracking-[-0.01em] whitespace-pre-wrap"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
        </div>
      </div>
    );
  }

  // 4. Database Cylinder (Precision SVG with shaded top cap)
  if (data.kind === "database") {
    return (
      <div
        className="group/node relative flex h-full w-full flex-col items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 176 96"
        >
          <path
            d="M 2 18 L 2 78 A 86 15 0 0 0 174 78 L 174 18 Z"
            fill={effectiveFill}
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 8px rgba(15,23,42,0.06))" }}
            vectorEffect="non-scaling-stroke"
          />
          <ellipse
            cx="88"
            cy="18"
            fill={theme.iconBg}
            rx="86"
            ry="15"
            stroke={effectiveBorder}
            strokeWidth={selected ? 2 : 1.5}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 mt-3.5 flex w-full flex-col items-center justify-center px-3 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="truncate max-w-full leading-tight font-semibold tracking-[-0.01em]"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px]" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 5. Cloud / External System (Smooth SVG cloud contour)
  if (data.kind === "cloud") {
    return (
      <div
        className="group/node relative flex h-full w-full flex-col items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 200 110"
        >
          <path
            d="M 46 92 C 20 92 8 76 12 58 C 15 44 27 36 41 37 C 46 18 65 8 86 12 C 102 15 113 24 119 35 C 127 29 139 27 151 32 C 165 38 172 51 171 63 C 185 66 192 78 186 88 C 182 95 173 98 160 98 L 46 98 Z"
            fill={effectiveFill}
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 8px rgba(15,23,42,0.06))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 mt-2.5 flex max-w-[78%] flex-col items-center justify-center text-center">
          <div className="flex items-center gap-1.5">
            {IconComp ? (
              <IconComp aria-hidden="true" className="size-3.5 shrink-0" style={{ color: theme.iconColor }} />
            ) : null}
            {editing ? (
              <InlineLabelEditor
                align="center"
                color={theme.text}
                fontSize={fontSize}
                onCancel={() => setEditing(false)}
                onCommit={commitLabel}
                value={data.label}
              />
            ) : (
              <span
                className="truncate leading-tight font-semibold tracking-[-0.01em]"
                style={{ fontSize, color: theme.text }}
              >
                {data.label}
              </span>
            )}
          </div>
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px]" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 6. Start / End Terminator Pill
  if (data.kind === "terminator") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center gap-2 rounded-full px-4 transition-shadow"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
        style={{
          backgroundColor: effectiveFill,
          border: `${selected ? 2 : 1.5}px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected
            ? `0 0 0 3px ${theme.accent}22, 0 4px 12px rgba(15,23,42,0.08)`
            : "0 1px 2px rgba(15,23,42,0.05), 0 4px 10px rgba(15,23,42,0.04)",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        {IconComp ? (
          <span
            className="grid size-6 shrink-0 place-items-center rounded-full"
            style={{ backgroundColor: theme.iconBg, color: theme.iconColor }}
          >
            <IconComp aria-hidden="true" className="size-3.5" />
          </span>
        ) : (
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: theme.accent, boxShadow: `0 0 0 3px ${theme.iconBg}` }}
          />
        )}
        {editing ? (
          <InlineLabelEditor
            align="center"
            color={theme.text}
            fontSize={fontSize}
            onCancel={() => setEditing(false)}
            onCommit={commitLabel}
            value={data.label}
          />
        ) : (
          <span
            className="truncate leading-tight font-semibold tracking-[-0.01em]"
            style={{ fontSize, color: theme.text }}
          >
            {data.label}
          </span>
        )}
      </div>
    );
  }

  // 7. Sticky Note with folded corner
  if (data.kind === "note") {
    return (
      <div
        className="group/node relative flex h-full w-full flex-col justify-start overflow-hidden rounded-xl p-3.5 pr-6 transition-shadow"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
        style={{
          backgroundColor: effectiveFill,
          border: `${selected ? 2 : 1.4}px solid ${effectiveBorder}`,
          boxShadow: selected
            ? `0 0 0 3px ${theme.accent}22, 0 6px 16px rgba(15,23,42,0.08)`
            : "0 2px 6px rgba(15,23,42,0.06), 0 1px 2px rgba(15,23,42,0.04)",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        {/* Folded corner accent */}
        <svg aria-hidden="true" className="pointer-events-none absolute top-0 right-0 size-4" viewBox="0 0 16 16">
          <path d="M 0 0 L 16 16 L 0 16 Z" fill="rgba(15,23,42,0.07)" />
          <path d="M 0 0 L 0 16 L 16 16" fill="none" stroke={effectiveBorder} strokeWidth="1" />
        </svg>
        {editing ? (
          <InlineLabelEditor
            align="left"
            color={theme.text}
            fontSize={Math.max(11, fontSize - 1)}
            multiline
            onCancel={() => setEditing(false)}
            onCommit={commitLabel}
            value={data.label}
          />
        ) : (
          <p
            className="leading-relaxed font-medium whitespace-pre-wrap"
            style={{ fontSize: Math.max(11, fontSize - 1), color: theme.text }}
          >
            {data.label}
          </p>
        )}
      </div>
    );
  }

  // 8. Sharp Classic Flowchart Rectangle
  if (data.kind === "rectangle") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center gap-2.5 rounded-[4px] px-3.5 py-2 transition-shadow"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
        style={{
          backgroundColor: effectiveFill,
          border: `${selected ? 2 : 1.5}px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected
            ? `0 0 0 3px ${theme.accent}22, 0 4px 12px rgba(15,23,42,0.08)`
            : "0 1px 2px rgba(15,23,42,0.05), 0 3px 8px rgba(15,23,42,0.04)",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        {IconComp ? (
          <IconComp aria-hidden="true" className="size-4 shrink-0" style={{ color: theme.iconColor }} />
        ) : null}
        <div className="flex min-w-0 flex-col items-center justify-center text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 9. Input / Output Slanted Parallelogram (Precision SVG)
  if (data.kind === "parallelogram") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 200 72"
        >
          <polygon
            fill={effectiveFill}
            points="24,2 198,2 176,70 2,70"
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.05))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 flex max-w-[74%] flex-col items-center justify-center px-2 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 10. Document with curved wavy bottom edge (Precision SVG)
  if (data.kind === "document") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 180 90"
        >
          <path
            d="M 2 10 Q 2 2 10 2 L 170 2 Q 178 2 178 10 L 178 74 C 132 60 52 94 2 78 Z"
            fill={effectiveFill}
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.05))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 -mt-2 flex max-w-[82%] flex-col items-center justify-center px-2 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 11. Preparation / Gateway / Load Balancer Hexagon (Precision SVG)
  if (data.kind === "hexagon") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 190 88"
        >
          <polygon
            fill={effectiveFill}
            points="28,2 162,2 188,44 162,86 28,86 2,44"
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.05))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 flex max-w-[70%] flex-col items-center justify-center px-1.5 text-center">
          <div className="flex items-center gap-1.5">
            {IconComp ? (
              <IconComp aria-hidden="true" className="size-3.5 shrink-0" style={{ color: theme.iconColor }} />
            ) : null}
            {editing ? (
              <InlineLabelEditor
                align="center"
                color={theme.text}
                fontSize={fontSize}
                onCancel={() => setEditing(false)}
                onCommit={commitLabel}
                value={data.label}
              />
            ) : (
              <span
                className="max-w-full truncate leading-tight font-semibold tracking-[-0.01em]"
                style={{ fontSize, color: theme.text }}
              >
                {data.label}
              </span>
            )}
          </div>
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 12. Circle (Connector / Event / State)
  if (data.kind === "circle") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center rounded-full px-3 text-center transition-shadow"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
        style={{
          backgroundColor: effectiveFill,
          border: `${selected ? 2 : 1.5}px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected
            ? `0 0 0 3px ${theme.accent}22, 0 4px 12px rgba(15,23,42,0.08)`
            : "0 1px 2px rgba(15,23,42,0.05), 0 4px 10px rgba(15,23,42,0.04)",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        {editing ? (
          <InlineLabelEditor
            align="center"
            color={theme.text}
            fontSize={fontSize}
            onCancel={() => setEditing(false)}
            onCommit={commitLabel}
            value={data.label}
          />
        ) : (
          <span
            className="leading-tight font-semibold tracking-[-0.01em] whitespace-pre-wrap"
            style={{ fontSize, color: theme.text }}
          >
            {data.label}
          </span>
        )}
      </div>
    );
  }

  // 13. Subroutine / Predefined Process with crisp inner left & right vertical bars
  if (data.kind === "subroutine") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center rounded-lg px-6 py-2 transition-shadow"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
        style={{
          backgroundColor: effectiveFill,
          border: `${selected ? 2 : 1.5}px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected
            ? `0 0 0 3px ${theme.accent}22, 0 4px 12px rgba(15,23,42,0.08)`
            : "0 1px 2px rgba(15,23,42,0.05), 0 4px 10px rgba(15,23,42,0.04)",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-3 w-[1.5px]"
          style={{ backgroundColor: effectiveBorder }}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-3 w-[1.5px]"
          style={{ backgroundColor: effectiveBorder }}
        />
        <div className="flex min-w-0 flex-col items-center justify-center text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 14. Actor / User Silhouette
  if (data.kind === "actor") {
    return (
      <div
        className="group/node relative flex h-full w-full flex-col items-center justify-center gap-1.5 rounded-xl px-2 py-2 transition"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
        style={{
          boxShadow: selected ? `0 0 0 2px ${theme.accent}35` : "none",
          backgroundColor: selected ? `${theme.iconBg}66` : "transparent",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg aria-hidden="true" className="h-14 w-14 shrink-0 overflow-visible" viewBox="0 0 64 64">
          <circle
            cx="32"
            cy="18"
            fill={theme.iconBg}
            r="12"
            stroke={effectiveBorder}
            strokeWidth={selected ? 2 : 1.6}
            style={{ filter: "drop-shadow(0 2px 5px rgba(15,23,42,0.06))" }}
          />
          <path
            d="M 10 56 C 10 38 54 38 54 56 Z"
            fill={effectiveFill}
            stroke={effectiveBorder}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.6}
            style={{ filter: "drop-shadow(0 2px 5px rgba(15,23,42,0.06))" }}
          />
        </svg>
        {editing ? (
          <InlineLabelEditor
            align="center"
            color={theme.text}
            fontSize={fontSize}
            onCancel={() => setEditing(false)}
            onCommit={commitLabel}
            value={data.label}
          />
        ) : (
          <span
            className="max-w-full truncate rounded-full bg-white/90 px-2 py-0.5 text-center leading-tight font-semibold tracking-[-0.01em]"
            style={{ fontSize, color: theme.text }}
          >
            {data.label}
          </span>
        )}
      </div>
    );
  }

  // 15. Entity / DB Table / Class Card (header + multi-line field rows)
  if (data.kind === "entity") {
    const fieldLines = (data.subtitle ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    return (
      <div
        className="group/node relative flex h-full w-full flex-col overflow-hidden rounded-xl transition-shadow"
        style={{
          backgroundColor: effectiveFill,
          border: `${selected ? 2 : 1.5}px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected
            ? `0 0 0 3px ${theme.accent}22, 0 6px 16px rgba(15,23,42,0.08)`
            : "0 1px 2px rgba(15,23,42,0.05), 0 4px 12px rgba(15,23,42,0.04)",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <div
          className="flex shrink-0 items-center gap-2 px-3 py-2"
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditingFields(false);
            setEditing(true);
          }}
          style={{
            backgroundColor: theme.iconBg,
            borderBottom: `1px solid ${effectiveBorder}`,
          }}
        >
          {IconComp ? (
            <IconComp aria-hidden="true" className="size-3.5 shrink-0" style={{ color: theme.iconColor }} />
          ) : null}
          {editing ? (
            <InlineLabelEditor
              align="left"
              color={theme.iconColor}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-tight font-bold tracking-[-0.01em]"
              style={{ fontSize, color: theme.iconColor }}
            >
              {data.label}
            </span>
          )}
        </div>
        <div
          className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden px-3 py-2"
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditing(false);
            setEditingFields(true);
          }}
        >
          {editingFields ? (
            <InlineLabelEditor
              align="left"
              color={theme.subtext}
              fontSize={11}
              multiline
              onCancel={() => setEditingFields(false)}
              onCommit={commitFields}
              value={data.subtitle ?? ""}
            />
          ) : fieldLines.length > 0 ? (
            fieldLines.map((line, index) => (
              <span
                className="truncate font-mono text-[11px] leading-snug"
                key={`${index}-${line}`}
                style={{ color: theme.subtext }}
              >
                {line}
              </span>
            ))
          ) : (
            <span className="text-[11px] italic" style={{ color: theme.subtext }}>
              Double-click to add fields…
            </span>
          )}
        </div>
      </div>
    );
  }

  // 16. ISO D-Shaped Delay / Wait
  if (data.kind === "delay") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 180 70"
        >
          <path
            d="M 2 2 L 134 2 A 44 33 0 0 1 134 68 L 2 68 Z"
            fill={effectiveFill}
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.05))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 -ml-2 flex max-w-[74%] flex-col items-center justify-center px-2 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 17. Manual Input (Sloped-top trapezoid)
  if (data.kind === "manualInput") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 190 78"
        >
          <polygon
            fill={effectiveFill}
            points="2,20 188,2 188,76 2,76"
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.05))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 mt-2 flex max-w-[84%] flex-col items-center justify-center px-2 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 18. Multi-Document Stack
  if (data.kind === "multiDocument") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 190 100"
        >
          <path
            d="M 16 8 L 16 2 L 186 2 L 186 72 L 180 72"
            fill={theme.iconBg}
            stroke={effectiveBorder}
            strokeLinejoin="round"
            strokeWidth={1.3}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M 9 14 L 9 8 L 179 8 L 179 78 L 173 78"
            fill={theme.iconBg}
            stroke={effectiveBorder}
            strokeLinejoin="round"
            strokeWidth={1.4}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M 2 18 Q 2 14 6 14 L 168 14 Q 172 14 172 18 L 172 82 C 126 68 50 100 2 84 Z"
            fill={effectiveFill}
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.05))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 mt-1 -ml-2 flex max-w-[78%] flex-col items-center justify-center px-2 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 19. Display / Output Screen (Curved-nose bullet)
  if (data.kind === "display") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 190 70"
        >
          <path
            d="M 26 2 L 162 2 Q 188 2 188 35 Q 188 68 162 68 L 26 68 L 2 35 Z"
            fill={effectiveFill}
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.05))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 ml-1 flex max-w-[72%] flex-col items-center justify-center px-2 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 20. Manual Operation Trapezoid
  if (data.kind === "trapezoid") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 190 70"
        >
          <polygon
            fill={effectiveFill}
            points="2,2 188,2 164,68 26,68"
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.05))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 flex max-w-[70%] flex-col items-center justify-center px-2 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // 21. Triangle (Merge / Warning / Gateway)
  if (data.kind === "triangle") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 160 124"
        >
          <polygon
            fill={effectiveFill}
            points="80,4 156,120 4,120"
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.05))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 mt-8 flex max-w-[64%] flex-col items-center justify-center px-2 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="leading-tight font-semibold tracking-[-0.01em] whitespace-pre-wrap"
              style={{ fontSize, color: theme.text }}
            >
              {data.label}
            </span>
          )}
        </div>
      </div>
    );
  }

  // 22. 5-Point Milestone Star
  if (data.kind === "star") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-center"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 124 120"
        >
          <polygon
            fill={data.customFill || theme.iconBg}
            points="62,4 78,40 118,44 88,71 96,112 62,92 28,112 36,71 6,44 46,40"
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.06))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 mt-1 flex max-w-[64%] flex-col items-center justify-center px-1 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={Math.max(11, fontSize - 1)}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="max-w-full truncate leading-tight font-semibold tracking-[-0.01em]"
              style={{ fontSize: Math.max(11, fontSize - 1), color: theme.text }}
            >
              {data.label}
            </span>
          )}
        </div>
      </div>
    );
  }

  // 23. Chamfered Corner Card (Config / Policy / Manifest / API Spec)
  if (data.kind === "card") {
    return (
      <div
        className="group/node relative flex h-full w-full items-center justify-start px-4 py-2.5"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 200 88"
        >
          <path
            d="M 6 2 L 180 2 L 198 20 L 198 82 Q 198 86 194 86 L 6 86 Q 2 86 2 82 L 2 6 Q 2 2 6 2 Z"
            fill={effectiveFill}
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.05))" }}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M 180 2 L 180 20 L 198 20"
            fill={theme.iconBg}
            stroke={effectiveBorder}
            strokeLinejoin="round"
            strokeWidth={1.2}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 flex min-w-0 flex-1 items-center gap-2.5 pr-3">
          {IconComp ? (
            <span
              className="grid size-7 shrink-0 place-items-center rounded-md"
              style={{ backgroundColor: theme.iconBg, color: theme.iconColor }}
            >
              <IconComp aria-hidden="true" className="size-3.5" />
            </span>
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col">
            {editing ? (
              <InlineLabelEditor
                align="left"
                color={theme.text}
                fontSize={fontSize}
                onCancel={() => setEditing(false)}
                onCommit={commitLabel}
                value={data.label}
              />
            ) : (
              <span
                className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
                style={{ fontSize, color: theme.text }}
              >
                {data.label}
              </span>
            )}
            {data.subtitle && !editing ? (
              <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
                {data.subtitle}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  // 24. Callout Speech Bubble (Bottom-left pointer tail)
  if (data.kind === "callout") {
    return (
      <div
        className="group/node relative flex h-full w-full flex-col justify-start px-3.5 pt-3 pb-6"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 210 104"
        >
          <path
            d="M 12 2 L 198 2 Q 208 2 208 12 L 208 76 Q 208 86 198 86 L 44 86 L 22 102 L 28 86 L 12 86 Q 2 86 2 76 L 2 12 Q 2 2 12 2 Z"
            fill={data.customFill || theme.noteFill}
            stroke={effectiveBorder}
            strokeDasharray={strokeDash}
            strokeLinejoin="round"
            strokeWidth={selected ? 2 : 1.5}
            style={{ filter: "drop-shadow(0 2px 6px rgba(15,23,42,0.06))" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 min-w-0 flex-1 overflow-hidden">
          {editing ? (
            <InlineLabelEditor
              align="left"
              color={theme.text}
              fontSize={Math.max(11, fontSize - 1)}
              multiline
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <p
              className="leading-snug font-medium whitespace-pre-wrap"
              style={{ fontSize: Math.max(11, fontSize - 1), color: theme.text }}
            >
              {data.label}
            </p>
          )}
        </div>
      </div>
    );
  }

  // 25. Swimlane Container (Tinted header band + clean body)
  if (data.kind === "swimlane") {
    return (
      <div
        className="group/node relative flex h-full w-full flex-col overflow-hidden rounded-xl transition-shadow"
        style={{
          backgroundColor: data.customFill || theme.groupFill,
          border: `1.5px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected ? `0 0 0 3px ${theme.accent}1f` : "none",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <div
          className="flex shrink-0 items-center gap-2 px-3.5 py-2"
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditing(true);
          }}
          style={{
            backgroundColor: theme.iconBg,
            borderBottom: `1px solid ${effectiveBorder}`,
          }}
        >
          {IconComp ? (
            <IconComp aria-hidden="true" className="size-3.5 shrink-0" style={{ color: theme.iconColor }} />
          ) : null}
          {editing ? (
            <InlineLabelEditor
              align="left"
              color={theme.iconColor}
              fontSize={12}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span className="truncate text-xs font-bold tracking-tight" style={{ color: theme.iconColor }}>
              {data.label}
            </span>
          )}
        </div>
        <div className="min-h-0 flex-1" />
      </div>
    );
  }

  // 26. Browser Window Wireframe Frame
  if (data.kind === "browser") {
    return (
      <div
        className="group/node relative flex h-full w-full flex-col overflow-hidden rounded-xl transition-shadow"
        style={{
          backgroundColor: effectiveFill,
          border: `${selected ? 2 : 1.5}px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected
            ? `0 0 0 3px ${theme.accent}22, 0 6px 16px rgba(15,23,42,0.08)`
            : "0 1px 2px rgba(15,23,42,0.05), 0 4px 12px rgba(15,23,42,0.04)",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <div
          className="flex shrink-0 items-center gap-2 border-b bg-slate-50 px-3 py-2"
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditing(false);
            setEditingFields(true);
          }}
          style={{ borderColor: effectiveBorder }}
        >
          <span aria-hidden="true" className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-slate-300" />
            <span className="size-2 rounded-full bg-slate-300" />
            <span className="size-2 rounded-full bg-slate-300" />
          </span>
          <div className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-500">
            {editingFields ? (
              <InlineLabelEditor
                align="left"
                color="#475569"
                fontSize={10}
                onCancel={() => setEditingFields(false)}
                onCommit={commitFields}
                value={data.subtitle ?? "https://app.example.com"}
              />
            ) : (
              <span className="block truncate">{data.subtitle || "https://app.example.com"}</span>
            )}
          </div>
        </div>
        <div
          className="flex min-h-0 flex-1 flex-col items-start justify-start p-3"
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditingFields(false);
            setEditing(true);
          }}
        >
          {editing ? (
            <InlineLabelEditor
              align="left"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span className="truncate leading-snug font-semibold" style={{ fontSize, color: theme.text }}>
              {data.label}
            </span>
          )}
        </div>
      </div>
    );
  }

  // 27. Mobile Phone Wireframe Frame
  if (data.kind === "mobile") {
    return (
      <div
        className="group/node relative flex h-full w-full flex-col items-center justify-between overflow-hidden rounded-[22px] px-3 py-2.5 transition-shadow"
        onDoubleClick={(event) => {
          event.stopPropagation();
          setEditing(true);
        }}
        style={{
          backgroundColor: effectiveFill,
          border: `${selected ? 2 : 1.75}px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected
            ? `0 0 0 3px ${theme.accent}22, 0 6px 16px rgba(15,23,42,0.08)`
            : "0 1px 2px rgba(15,23,42,0.05), 0 4px 12px rgba(15,23,42,0.04)",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <div className="flex w-full flex-col items-center gap-2 border-b border-slate-100 pb-2">
          <span aria-hidden="true" className="h-1 w-10 rounded-full bg-slate-300" />
        </div>
        <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-start pt-3 text-center">
          {editing ? (
            <InlineLabelEditor
              align="center"
              color={theme.text}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span className="max-w-full truncate font-semibold" style={{ fontSize, color: theme.text }}>
              {data.label}
            </span>
          )}
          {data.subtitle && !editing ? (
            <span className="mt-1 max-w-full truncate text-[11px]" style={{ color: theme.subtext }}>
              {data.subtitle}
            </span>
          ) : null}
        </div>
        <span aria-hidden="true" className="mt-2 h-1 w-12 shrink-0 rounded-full bg-slate-300" />
      </div>
    );
  }

  // 28. Code / JSON / SQL Snippet Block
  if (data.kind === "codeBlock") {
    return (
      <div
        className="group/node relative flex h-full w-full flex-col overflow-hidden rounded-xl bg-slate-50 transition-shadow"
        style={{
          border: `${selected ? 2 : 1.5}px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected
            ? `0 0 0 3px ${theme.accent}22, 0 6px 16px rgba(15,23,42,0.08)`
            : "0 1px 2px rgba(15,23,42,0.05), 0 4px 12px rgba(15,23,42,0.04)",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <div
          className="flex shrink-0 items-center gap-1.5 px-3 py-1.5"
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditingFields(false);
            setEditing(true);
          }}
          style={{
            backgroundColor: theme.iconBg,
            borderBottom: `1px solid ${effectiveBorder}`,
          }}
        >
          {IconComp ? (
            <IconComp aria-hidden="true" className="size-3.5 shrink-0" style={{ color: theme.iconColor }} />
          ) : null}
          {editing ? (
            <InlineLabelEditor
              align="left"
              color={theme.iconColor}
              fontSize={11}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span className="truncate font-mono text-[11px] font-bold" style={{ color: theme.iconColor }}>
              {data.label}
            </span>
          )}
        </div>
        <div
          className="min-h-0 flex-1 overflow-hidden px-3 py-2"
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditing(false);
            setEditingFields(true);
          }}
        >
          {editingFields ? (
            <InlineLabelEditor
              align="left"
              color="#334155"
              fontSize={11}
              multiline
              onCancel={() => setEditingFields(false)}
              onCommit={commitFields}
              value={data.subtitle ?? ""}
            />
          ) : (
            <pre className="overflow-hidden font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-slate-700">
              {data.subtitle || "// Double-click to edit snippet"}
            </pre>
          )}
        </div>
      </div>
    );
  }

  // 29. Task / Runbook Checklist Card
  if (data.kind === "checklist") {
    const rawItems = (data.subtitle ?? "").split(/\r?\n/).filter((line) => line.trim().length > 0);

    function toggleChecklistItem(targetIdx: number) {
      const next = rawItems.map((line, idx) => {
        if (idx !== targetIdx) return line;
        if (/^\[x\]\s*/i.test(line.trim())) return line.trim().replace(/^\[x\]\s*/i, "[ ] ");
        if (/^\[\s?\]\s*/.test(line.trim())) return line.trim().replace(/^\[\s?\]\s*/, "[x] ");
        return `[x] ${line.trim()}`;
      });
      updateNodeSubtitle(id, next.join("\n"));
    }

    return (
      <div
        className="group/node relative flex h-full w-full flex-col overflow-hidden rounded-xl transition-shadow"
        style={{
          backgroundColor: effectiveFill,
          border: `${selected ? 2 : 1.5}px ${borderStyle} ${effectiveBorder}`,
          boxShadow: selected
            ? `0 0 0 3px ${theme.accent}22, 0 6px 16px rgba(15,23,42,0.08)`
            : "0 1px 2px rgba(15,23,42,0.05), 0 4px 12px rgba(15,23,42,0.04)",
        }}
      >
        {resizer}
        <NodePorts selected={selected} />
        <div
          className="flex shrink-0 items-center gap-2 px-3 py-2"
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditingFields(false);
            setEditing(true);
          }}
          style={{
            backgroundColor: theme.iconBg,
            borderBottom: `1px solid ${effectiveBorder}`,
          }}
        >
          {IconComp ? (
            <IconComp aria-hidden="true" className="size-3.5 shrink-0" style={{ color: theme.iconColor }} />
          ) : null}
          {editing ? (
            <InlineLabelEditor
              align="left"
              color={theme.iconColor}
              fontSize={fontSize}
              onCancel={() => setEditing(false)}
              onCommit={commitLabel}
              value={data.label}
            />
          ) : (
            <span
              className="truncate leading-tight font-bold tracking-[-0.01em]"
              style={{ fontSize, color: theme.iconColor }}
            >
              {data.label}
            </span>
          )}
        </div>
        <div
          className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden px-3 py-2"
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditing(false);
            setEditingFields(true);
          }}
        >
          {editingFields ? (
            <InlineLabelEditor
              align="left"
              color={theme.text}
              fontSize={11}
              multiline
              onCancel={() => setEditingFields(false)}
              onCommit={commitFields}
              value={data.subtitle ?? ""}
            />
          ) : rawItems.length > 0 ? (
            rawItems.map((rawLine, idx) => {
              const trimmed = rawLine.trim();
              const checked = /^\[x\]\s*/i.test(trimmed);
              const text = trimmed.replace(/^\[[ xX]\]\s*/, "");
              return (
                <Button
                  variant="ghost"
                  size="xs"
                  className="nodrag h-auto w-full justify-start px-0 text-start font-normal"

                  key={`${idx}-${trimmed}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleChecklistItem(idx);
                  }}
                  type="button"
                >
                  <span
                    className="grid size-3.5 shrink-0 place-items-center rounded-[3px] border transition"
                    style={{
                      backgroundColor: checked ? theme.accent : "#ffffff",
                      borderColor: checked ? theme.accent : "#94a3b8",
                    }}
                  >
                    {checked ? <Check aria-hidden="true" className="size-2.5 text-white" strokeWidth={3} /> : null}
                  </span>
                  <span
                    className={`truncate ${checked ? "line-through opacity-65" : ""}`}
                    style={{ color: checked ? theme.subtext : theme.text }}
                  >
                    {text}
                  </span>
                </Button>
              );
            })
          ) : (
            <span className="text-[11px] italic" style={{ color: theme.subtext }}>
              Double-click to add checklist items…
            </span>
          )}
        </div>
      </div>
    );
  }

  // 30. Process / Architecture Service Card (Default)
  return (
    <div
      className="group/node relative flex h-full w-full items-center gap-3 rounded-xl px-3.5 py-2.5 transition-shadow"
      onDoubleClick={(event) => {
        event.stopPropagation();
        setEditing(true);
      }}
      style={{
        backgroundColor: effectiveFill,
        border: `${selected ? 2 : 1.5}px ${borderStyle} ${effectiveBorder}`,
        boxShadow: selected
          ? `0 0 0 3px ${theme.accent}22, 0 6px 16px rgba(15,23,42,0.08)`
          : "0 1px 2px rgba(15,23,42,0.05), 0 4px 12px rgba(15,23,42,0.04)",
      }}
    >
      {resizer}
      <NodePorts selected={selected} />
      {IconComp ? (
        <div
          className="grid size-8 shrink-0 place-items-center rounded-lg"
          style={{ backgroundColor: theme.iconBg, color: theme.iconColor }}
        >
          <IconComp aria-hidden="true" className="size-4" />
        </div>
      ) : null}
      <div
        className={`flex min-w-0 flex-1 flex-col ${IconComp ? "items-start text-left" : "items-center text-center"}`}
      >
        {editing ? (
          <InlineLabelEditor
            align={IconComp ? "left" : "center"}
            color={theme.text}
            fontSize={fontSize}
            onCancel={() => setEditing(false)}
            onCommit={commitLabel}
            value={data.label}
          />
        ) : (
          <span
            className="max-w-full truncate leading-snug font-semibold tracking-[-0.01em]"
            style={{ fontSize, color: theme.text }}
          >
            {data.label}
          </span>
        )}
        {data.subtitle && !editing ? (
          <span className="mt-0.5 max-w-full truncate text-[11px] leading-tight" style={{ color: theme.subtext }}>
            {data.subtitle}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function DiagramEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<FlowchartEdge>) {
  const { updateEdgeLabel } = useContext(DiagramInlineEditContext);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data?.label ?? "");

  const routing = data?.routing ?? "smoothstep";
  const pathParams = { sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition };
  const [edgePath, labelX, labelY] =
    routing === "bezier"
      ? getBezierPath(pathParams)
      : routing === "straight"
        ? getStraightPath(pathParams)
        : getSmoothStepPath({ ...pathParams, borderRadius: 14 });

  const colorKey = data?.color ?? "slate";
  const theme = DIAGRAM_COLORS[colorKey] ?? DIAGRAM_COLORS.slate;
  const strokeColor = selected ? "#0066ff" : theme.accent;
  const markerKey = selected ? "selected" : colorKey;
  const arrow = data?.arrow ?? "end";
  const strokeDasharray =
    data?.strokeStyle === "dotted"
      ? "2 4"
      : data?.strokeStyle === "dashed" || Boolean(data?.animated)
        ? "6 4"
        : undefined;

  function commitEdgeLabel() {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed !== (data?.label ?? "")) {
      updateEdgeLabel(id, trimmed);
    }
  }

  return (
    <>
      <BaseEdge
        id={id}
        markerEnd={arrow === "end" || arrow === "both" ? `url(#fc-arrow-${markerKey})` : undefined}
        markerStart={arrow === "both" ? `url(#fc-arrow-${markerKey})` : undefined}
        path={edgePath}
        style={{
          stroke: strokeColor,
          strokeWidth: selected ? 2.25 : 1.75,
          strokeDasharray,
        }}
      />
      {data?.label || editing || selected ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-auto"
            onDoubleClick={(event) => {
              event.stopPropagation();
              setDraft(data?.label ?? "");
              setEditing(true);
            }}
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            }}
          >
            {editing ? (
              <input
                autoFocus
                className="h-6 min-w-20 rounded-full border border-primary/70 bg-white px-2.5 text-center text-[11px] font-medium text-foreground shadow-2xs outline-none ring-0 focus:outline-none focus:ring-0"
                onBlur={commitEdgeLabel}
                onChange={(event) => setDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Escape") setEditing(false);
                  if (event.key === "Enter") commitEdgeLabel();
                }}
                placeholder="Label…"
                size={Math.max(draft.length + 1, 8)}
                type="text"
                value={draft}
              />
            ) : data?.label ? (
              <span
                className={`inline-flex cursor-pointer items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium shadow-2xs transition ${
                  selected
                    ? "border-primary bg-accent text-accent-foreground"
                    : "border-border bg-white text-slate-700 hover:border-primary/40"
                }`}
              >
                {data.label}
              </span>
            ) : selected ? (
              <Button
                variant="outline"
                size="xs"
                className="rounded-full border-dashed"

                onClick={(event) => {
                  event.stopPropagation();
                  setDraft("");
                  setEditing(true);
                }}
                type="button"
              >
                + Label
              </Button>
            ) : null}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export const FLOWCHART_NODE_TYPES = {
  diagramNode: DiagramNodeComponent,
};

export const FLOWCHART_EDGE_TYPES = {
  diagramEdge: DiagramEdgeComponent,
};

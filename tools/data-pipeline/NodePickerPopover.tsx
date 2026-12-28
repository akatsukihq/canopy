"use client";

import { Button } from "@/components/ui/components/button.tsx";
import { Plus, Search } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { Input, Popover, Tabs, TabsList, TabsTrigger } from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { getCompatibleNextNodes, WORKFLOW_NODE_DEFINITIONS } from "./nodeCatalog.ts";
import { getIconBadgeTone, WorkflowNodeIcon } from "./WorkflowNode.tsx";
import {
  PORT_KIND_LABELS,
  type NodeFamily,
  type PortKind,
  type WorkflowNodeDefinition,
} from "../../lib/workflow/workflowTypes.ts";

const FAMILY_TABS: readonly { readonly id: "all" | NodeFamily; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "input", label: "Inputs" },
  { id: "image", label: "Image" },
  { id: "pdf", label: "PDF" },
  { id: "video-audio", label: "Video" },
  { id: "data", label: "Data" },
  { id: "output", label: "Outputs" },
];

function matchesSearch(def: WorkflowNodeDefinition, query: string): boolean {
  if (!query) return true;
  const hay = [def.name, def.shortName ?? "", def.group, def.description, ...(def.keywords ?? [])]
    .join(" ")
    .toLowerCase();
  return query
    .split(/\s+/)
    .filter(Boolean)
    .every((token) => hay.includes(token));
}

type GroupedSection = {
  readonly group: string;
  readonly items: readonly WorkflowNodeDefinition[];
};

function groupDefinitions(items: readonly WorkflowNodeDefinition[]): readonly GroupedSection[] {
  const map = new Map<string, WorkflowNodeDefinition[]>();
  for (const item of items) {
    const existing = map.get(item.group);
    if (existing) existing.push(item);
    else map.set(item.group, [item]);
  }
  return [...map.entries()].map(([group, list]) => ({ group, items: list }));
}

export interface NodePickerContentProps {
  readonly className?: string;
  readonly contextSourceKind?: PortKind | null;
  readonly onSelect: (typeId: string) => void;
  readonly onClose: () => void;
}

export function NodePickerContent({ className, contextSourceKind, onSelect, onClose }: NodePickerContentProps) {
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<"all" | NodeFamily>("all");
  const [showAllInContext, setShowAllInContext] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const isContextFiltered = Boolean(contextSourceKind && !showAllInContext);
  const basePool =
    isContextFiltered && contextSourceKind ? getCompatibleNextNodes(contextSourceKind) : WORKFLOW_NODE_DEFINITIONS;

  const trimmedQuery = query.trim().toLowerCase();
  const filtered = basePool.filter((def) => {
    if (!isContextFiltered && family !== "all" && def.family !== family) return false;
    return matchesSearch(def, trimmedQuery);
  });

  const sections = trimmedQuery ? null : groupDefinitions(filtered);

  // Clamp active keyboard highlight index when filtered list shrinks
  const safeActiveIndex = filtered.length === 0 ? -1 : Math.min(activeIndex, filtered.length - 1);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length > 0) setActiveIndex((prev) => (prev + 1) % filtered.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      return;
    }
    if (event.key === "Enter" && safeActiveIndex >= 0) {
      const target = filtered[safeActiveIndex];
      if (target) {
        event.preventDefault();
        onSelect(target.typeId);
        onClose();
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  function renderRow(def: WorkflowNodeDefinition, flatIndex: number) {
    const highlighted = flatIndex === safeActiveIndex;
    const outputKind = def.outputs[0]?.kind;
    return (
      <Button
        variant="card-action"
        className={cn(
          "h-auto w-full justify-start gap-2.5 px-3 py-1.5 text-start font-normal whitespace-normal",
          highlighted && "bg-accent",
        )}

        key={def.typeId}
        onClick={() => {
          onSelect(def.typeId);
          onClose();
        }}
        onMouseEnter={() => setActiveIndex(flatIndex)}
        type="button"
      >
        <div
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-md",
            getIconBadgeTone(def.family, false, def),
          )}
        >
          <WorkflowNodeIcon definition={def} iconName={def.iconName} size="sm" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] leading-snug font-medium text-slate-900">{def.name}</div>
          <div className="truncate text-[11px] leading-snug text-slate-500">{def.description}</div>
        </div>
        {outputKind && family === "all" && !isContextFiltered ? (
          <span className="shrink-0 text-[10px] font-medium text-slate-400">{PORT_KIND_LABELS[outputKind]}</span>
        ) : (
          <Plus
            aria-hidden="true"
            className={cn("size-3.5 shrink-0 transition-colors", highlighted ? "text-primary" : "text-slate-300")}
          />
        )}
      </Button>
    );
  }

  let runningIndex = 0;

  return (
    <div className={cn("flex max-h-[420px] w-[340px] max-w-[92vw] flex-col", className)} onKeyDown={handleKeyDown}>
      {/* Context header when opened from a node's output '+' button */}
      {contextSourceKind ? (
        <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-slate-50/90 px-3 py-1.5 text-[11px]">
          <span className="truncate text-slate-500">
            Connect after <span className="font-medium text-slate-800">{PORT_KIND_LABELS[contextSourceKind]}</span>
          </span>
          <Button
            variant="link"
            size="xs"
            className="shrink-0"

            onClick={() => {
              setShowAllInContext((prev) => !prev);
              setActiveIndex(0);
            }}
            type="button"
          >
            {showAllInContext ? "Compatible only" : "Show all"}
          </Button>
        </div>
      ) : null}

      {/* Search input */}
      <div className="border-b border-border/70 p-2">
        <Input
          aria-label="Search workflow nodes"
          leadingIcon={<Search aria-hidden="true" />}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          placeholder="Search nodes (resize, pdf, json, zip)…"
          ref={searchInputRef}
          size="sm"
          type="search"
          value={query}
        />
      </div>

      {/* Family filter strip */}
      {!isContextFiltered ? (
        <Tabs
          onValueChange={(value) => {
            setFamily(value as "all" | NodeFamily);
            setActiveIndex(0);
          }}
          value={family}
        >
          <TabsList
            aria-label="Filter nodes by category"
            className="w-full gap-0 overflow-x-auto border-border/70 px-2"
            variant="line"
          >
            {FAMILY_TABS.map((tab) => (
              <TabsTrigger className="flex-none px-2 py-2 text-xs" key={tab.id} value={tab.id}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : null}

      {/* Results list */}
      <div className="min-h-0 flex-1 overflow-y-auto py-1" ref={listRef}>
        {filtered.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-xs font-medium text-slate-700">No matching nodes</p>
            <p className="mt-1 text-[11px] text-slate-500">
              {isContextFiltered
                ? "Try another term or switch to Show all."
                : "Try searching for resize, compress, pdf, csv, json, or zip."}
            </p>
          </div>
        ) : sections ? (
          sections.map((section) => (
            <div className="pb-1" key={section.group}>
              <div className="px-3 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {section.group}
              </div>
              {section.items.map((def) => {
                const idx = runningIndex;
                runningIndex += 1;
                return renderRow(def, idx);
              })}
            </div>
          ))
        ) : (
          filtered.map((def, idx) => renderRow(def, idx))
        )}
      </div>

      {/* Subtle keyboard hint footer */}
      <div className="flex items-center justify-between border-t border-border/70 bg-slate-50/70 px-3 py-1.5 text-[10.5px] text-slate-400">
        <span>
          {filtered.length} {filtered.length === 1 ? "node" : "nodes"}
        </span>
        <span className="font-mono">↑↓ · Enter</span>
      </div>
    </div>
  );
}

export interface NodePickerPopoverProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSelect: (typeId: string) => void;
  readonly contextSourceKind?: PortKind | null;
  readonly align?: "start" | "center" | "end";
  readonly side?: "top" | "right" | "bottom" | "left";
  readonly children?: ReactNode;
  /** Optional viewport anchor rect when opening from a canvas node's '+' button. */
  readonly anchorRect?: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  } | null;
}

export function NodePickerPopover({
  open,
  onOpenChange,
  onSelect,
  contextSourceKind = null,
  align = "start",
  side = "bottom",
  children,
  anchorRect = null,
}: NodePickerPopoverProps) {
  return (
    <Popover.Root onOpenChange={onOpenChange} open={open}>
      {children ? <Popover.Trigger asChild>{children}</Popover.Trigger> : null}
      {!children && anchorRect ? (
        <Popover.Anchor asChild>
          <span
            aria-hidden="true"
            className="pointer-events-none fixed"
            style={{
              left: anchorRect.left,
              top: anchorRect.top,
              width: Math.max(1, anchorRect.width),
              height: Math.max(1, anchorRect.height),
            }}
          />
        </Popover.Anchor>
      ) : null}
      <Popover.Portal>
        <Popover.Content
          align={align}
          className="z-50 overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_14px_34px_-10px_rgba(15,23,42,0.16),0_2px_6px_-2px_rgba(15,23,42,0.06)] outline-none"
          collisionPadding={12}
          side={side}
          sideOffset={8}
        >
          {open ? (
            <NodePickerContent
              contextSourceKind={contextSourceKind}
              onClose={() => onOpenChange(false)}
              onSelect={onSelect}
            />
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

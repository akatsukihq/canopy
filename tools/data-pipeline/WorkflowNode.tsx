"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { Copy, Play, Plus, Power, Trash2 } from "lucide-react";
import { type DragEvent, memo, useState } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import {
  buildWorkflowNodeSubtitle,
  getIconBadgeTone,
  resolveToolIconKey,
  WorkflowNodeCard,
  WorkflowNodeIcon,
  workflowPortTopPercent,
} from "./WorkflowNodeCard.tsx";
import type { NodeRunResult, PortKind, WorkflowNodeDefinition, WorkflowNodeRecord } from "./workflowTypes.ts";

export { getIconBadgeTone, resolveToolIconKey, WorkflowNodeIcon };

export type WorkflowNodeData = {
  readonly node: WorkflowNodeRecord;
  readonly definition?: WorkflowNodeDefinition;
  readonly summary: string;
  readonly runResult?: NodeRunResult;
  readonly needsInput?: boolean;
  readonly attachedFilesCount?: number;
  readonly attachedFilesBytes?: number;
  readonly isWorkflowRunning?: boolean;
  readonly onQuickAdd?: (
    nodeId: string,
    sourceHandle: string,
    sourceKind: PortKind,
    anchorElement: HTMLElement,
  ) => void;
  readonly onDropFiles?: (nodeId: string, files: readonly File[]) => void;
  readonly onRunNode?: (nodeId: string) => void;
  readonly onToggleDisable?: (nodeId: string) => void;
  readonly onDuplicateNode?: (nodeId: string) => void;
  readonly onDeleteNode?: (nodeId: string) => void;
};

export type WorkflowCanvasNode = Node<WorkflowNodeData, "workflowNode">;

export const WorkflowNode = memo(function WorkflowNode({ id, data, selected }: NodeProps<WorkflowCanvasNode>) {
  const {
    node,
    definition,
    runResult,
    needsInput = false,
    isWorkflowRunning = false,
    onQuickAdd,
    onDropFiles,
    onRunNode,
    onToggleDisable,
    onDuplicateNode,
    onDeleteNode,
  } = data;
  const [isDragOver, setIsDragOver] = useState(false);
  const status = node.disabled ? "disabled" : (runResult?.status ?? "idle");
  const isError = status === "error";
  const isRunning = status === "running";
  const isDisabled = node.disabled === true;
  const hasQuickActions = Boolean(onRunNode || onToggleDisable || onDuplicateNode || onDeleteNode);
  const canDropFiles =
    definition?.binding.kind === "input-files" &&
    !isDisabled &&
    !isRunning &&
    !isWorkflowRunning &&
    Boolean(onDropFiles);

  const title = node.label?.trim() || definition?.shortName || definition?.name || node.typeId;
  const subtitle = isDragOver ? "Drop to attach files" : buildWorkflowNodeSubtitle(data);
  const inputs = definition?.inputs ?? [];
  const outputs = definition?.outputs ?? [];

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (!canDropFiles) return;
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    if (!isDragOver) setIsDragOver(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!isDragOver) return;
    if (event.relatedTarget instanceof globalThis.Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setIsDragOver(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (!canDropFiles) return;
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    setIsDragOver(false);
    const dropped = Array.from(event.dataTransfer.files);
    if (dropped.length > 0) {
      onDropFiles?.(id, dropped);
    }
  }

  const progressRatio =
    isRunning && runResult?.progress && runResult.progress.total > 0
      ? Math.max(8, Math.min(100, Math.round((runResult.progress.completed / runResult.progress.total) * 100)))
      : null;

  return (
    <WorkflowNodeCard
      definition={definition}
      isDisabled={isDisabled}
      isDragOver={isDragOver}
      needsInput={needsInput}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      runResult={runResult}
      selected={selected}
      subtitle={subtitle}
      title={title}
    >
      {/* Floating quick-action pill above the node on hover or selection */}
      {hasQuickActions ? (
        <div
          className={cn(
            "nodrag nopan absolute right-0 bottom-full z-20 pb-2 transition-[opacity,transform] duration-150",
            selected
              ? "pointer-events-auto translate-y-0 opacity-100"
              : "pointer-events-none translate-y-0.5 opacity-0 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100",
          )}
        >
          <div className="flex items-center gap-0.5 rounded-lg border border-slate-200/90 bg-white/95 p-0.5 shadow-[0_2px_8px_rgba(15,23,42,0.08)] backdrop-blur-xs">
            {onRunNode ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    aria-label={`Run from ${title}`}
                    className="flex size-6 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-accent hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 disabled:pointer-events-none disabled:opacity-40"
                    disabled={isWorkflowRunning || isRunning || isDisabled}
                    onClick={(event) => {
                      event.stopPropagation();
                      onRunNode(id);
                    }}
                    type="button"
                  >
                    <Play aria-hidden="true" className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Run from here</TooltipContent>
              </Tooltip>
            ) : null}
            {onToggleDisable ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    aria-label={isDisabled ? `Enable ${title}` : `Disable ${title}`}
                    className={cn(
                      "flex size-6 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 disabled:pointer-events-none disabled:opacity-40",
                      isDisabled
                        ? "bg-amber-50 text-amber-600 hover:bg-amber-100"
                        : "text-slate-600 hover:bg-accent hover:text-foreground",
                    )}
                    disabled={isWorkflowRunning || isRunning}
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleDisable(id);
                    }}
                    type="button"
                  >
                    <Power aria-hidden="true" className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>{isDisabled ? "Enable node" : "Disable node"}</TooltipContent>
              </Tooltip>
            ) : null}
            {onDuplicateNode ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    aria-label={`Duplicate ${title}`}
                    className="flex size-6 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 disabled:pointer-events-none disabled:opacity-40"
                    disabled={isWorkflowRunning || isRunning}
                    onClick={(event) => {
                      event.stopPropagation();
                      onDuplicateNode(id);
                    }}
                    type="button"
                  >
                    <Copy aria-hidden="true" className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Duplicate</TooltipContent>
              </Tooltip>
            ) : null}
            {onDeleteNode ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    aria-label={`Delete ${title}`}
                    className="flex size-6 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 disabled:pointer-events-none disabled:opacity-40"
                    disabled={isWorkflowRunning || isRunning}
                    onClick={(event) => {
                      event.stopPropagation();
                      onDeleteNode(id);
                    }}
                    type="button"
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Delete node</TooltipContent>
              </Tooltip>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Invisible right-edge hover bridge so moving from card to quick-add button keeps hover active */}
      {outputs.length > 0 && onQuickAdd ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-8 top-0 bottom-0 w-8 group-hover:pointer-events-auto"
        />
      ) : null}

      {/* Input Handles */}
      {inputs.map((port, index) => {
        const topPercent = workflowPortTopPercent(index, inputs.length);
        return (
          <div key={port.id}>
            <Handle
              className="!h-2.5 !w-2.5 !border-[1.5px] !border-slate-400 !bg-white transition-transform hover:!scale-110 hover:!border-primary"
              id={port.id}
              position={Position.Left}
              style={{ top: `${topPercent}%` }}
              type="target"
            />
            {inputs.length > 1 ? (
              <span
                className="pointer-events-none absolute right-full mr-2 -translate-y-1/2 rounded border border-slate-200/90 bg-white/95 px-1 py-px text-[9px] font-medium whitespace-nowrap text-slate-500 shadow-[0_1px_1px_rgba(15,23,42,0.04)]"
                style={{ top: `${topPercent}%` }}
              >
                {port.label}
              </span>
            ) : null}
          </div>
        );
      })}

      {/* Ultra-thin 2px running progress bar clipped to the card's inner border radius */}
      {isRunning ? (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-[11px]">
          <div className="absolute inset-x-0 bottom-0 h-[2px] bg-slate-100">
            <div
              className={cn(
                "h-full bg-primary transition-[width] duration-200",
                progressRatio === null && "w-1/2 animate-pulse",
              )}
              style={progressRatio !== null ? { width: `${progressRatio}%` } : undefined}
            />
          </div>
        </div>
      ) : null}

      {/* Output Handles + Quick-Add '+' Trigger */}
      {outputs.map((port, index) => {
        const topPercent = workflowPortTopPercent(index, outputs.length);
        return (
          <div key={port.id}>
            <Handle
              className="!z-20 !h-2.5 !w-2.5 !border-[1.5px] !border-slate-400 !bg-white transition-transform hover:!scale-110 hover:!border-primary"
              id={port.id}
              position={Position.Right}
              style={{ top: `${topPercent}%` }}
              type="source"
            />
            {onQuickAdd ? (
              <button
                aria-label={`Add node after ${title}`}
                className={cn(
                  "nodrag nopan absolute left-full z-10 ml-3 flex size-5 -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-[0_1px_3px_rgba(15,23,42,0.12)] ring-2 ring-white transition-[opacity,transform,border-color,color,background-color] duration-150 before:pointer-events-none before:absolute before:-inset-y-1 before:-left-3 before:w-3.5 before:content-[''] group-hover:before:pointer-events-auto hover:border-primary hover:bg-accent hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
                  selected
                    ? "pointer-events-auto scale-100 opacity-100"
                    : "pointer-events-none scale-95 opacity-0 group-hover:pointer-events-auto group-hover:scale-100 group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:scale-100 focus-visible:opacity-100",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  onQuickAdd(id, port.id, port.kind, event.currentTarget);
                }}
                style={{ top: `${topPercent}%` }}
                type="button"
              >
                <Plus aria-hidden="true" className="size-3" strokeWidth={2.25} />
              </button>
            ) : null}
          </div>
        );
      })}
    </WorkflowNodeCard>
  );
});

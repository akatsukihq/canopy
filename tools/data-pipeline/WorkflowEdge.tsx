"use client";

import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type Edge, type EdgeProps } from "@xyflow/react";
import { X } from "lucide-react";
import { memo, useState } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";

export type WorkflowEdgeData = {
  readonly isRunning?: boolean;
  readonly onDeleteEdge?: (edgeId: string) => void;
};

export type WorkflowCanvasEdge = Edge<WorkflowEdgeData, "workflowEdge">;

export const WorkflowEdge = memo(function WorkflowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  selected,
  data,
}: EdgeProps<WorkflowCanvasEdge>) {
  const [hovered, setHovered] = useState(false);

  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const isRunning = data?.isRunning === true;
  const showDisconnect = !isRunning && Boolean(data?.onDeleteEdge) && (hovered || Boolean(selected));

  return (
    <>
      <BaseEdge id={id} interactionWidth={20} markerEnd={markerEnd} path={edgePath} style={style} />
      {/* Wide transparent hover sensor so moving along the connection reveals the midpoint disconnect button */}
      <path
        className="react-flow__edge-interaction"
        d={edgePath}
        fill="none"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        stroke="transparent"
        strokeWidth={22}
      />
      {showDisconnect ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-auto absolute z-30"
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  aria-label="Disconnect nodes"
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-[0_1px_3px_rgba(15,23,42,0.14)] ring-2 ring-white transition-colors hover:border-red-300 hover:bg-red-50 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
                    selected && "border-primary/40 text-primary",
                  )}
                  onClick={(event) => {
                    event.stopPropagation();
                    data?.onDeleteEdge?.(id);
                  }}
                  type="button"
                >
                  <X aria-hidden="true" className="size-3" strokeWidth={2.25} />
                </button>
              </TooltipTrigger>
              <TooltipContent>Disconnect</TooltipContent>
            </Tooltip>
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});

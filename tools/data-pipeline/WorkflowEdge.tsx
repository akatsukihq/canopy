"use client";

import { Button } from "@/components/ui/components/button.tsx";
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
                <Button
                  variant="outline"
                  size="icon-xs"
                  className={cn(
                    "size-5 rounded-full hover:text-destructive",
                    selected && "border-primary/40 text-primary",
                  )}
                  aria-label="Disconnect nodes"

                  onClick={(event) => {
                    event.stopPropagation();
                    data?.onDeleteEdge?.(id);
                  }}
                  type="button"
                >
                  <X aria-hidden="true" className="size-3" strokeWidth={2.25} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Disconnect</TooltipContent>
            </Tooltip>
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});

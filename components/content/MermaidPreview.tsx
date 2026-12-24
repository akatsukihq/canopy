"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { MediaPreview, PreviewZoomControls, usePreviewPinchZoom } from "@/components/ui/index.tsx";

export function MermaidPreview({
  svg,
  onClose,
  downloads,
}: {
  svg: string;
  onClose: () => void;
  downloads: ReactNode;
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const didDrag = useRef(false);
  const [panning, setPanning] = useState(false);
  const bounds = svg
    .match(/\bviewBox=["']([^"']+)["']/)?.[1]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const width = bounds && Number.isFinite(bounds[2]) && bounds[2] > 0 ? bounds[2] : 1000;
  const height = bounds && Number.isFinite(bounds[3]) && bounds[3] > 0 ? bounds[3] : 600;
  const cardPadding = 48;
  const fit =
    area.width && area.height
      ? Math.min(
          100,
          Math.min((area.width - cardPadding - 48) / width, (area.height - cardPadding - 48) / height) * 100,
        )
      : 100;
  const scale = Math.max(10, zoom ?? fit);
  const canPan = scale > fit + 0.5;

  usePreviewPinchZoom(viewport, scale, (value) => setZoom(Math.min(400, Math.max(10, value))));

  useEffect(() => {
    if (!viewport) return;
    const observer = new ResizeObserver(([entry]) =>
      setArea({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewport]);

  function changeZoom(value: number | null) {
    setZoom(value === null ? null : Math.min(400, Math.max(10, value)));
    viewport?.scrollTo({ left: 0, top: 0 });
  }

  function toggleQuickZoom() {
    if (zoom !== null) {
      changeZoom(null);
      return;
    }
    changeZoom(fit >= 95 ? 150 : 100);
  }

  function stopPanning() {
    drag.current = null;
    setPanning(false);
  }

  return (
    <MediaPreview
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Mermaid diagram"
      actions={
        <>
          <PreviewZoomControls scale={scale} zoom={zoom} onZoomChange={changeZoom} />
          {downloads}
        </>
      }
      viewportClassName="overflow-hidden"
    >
      <div
        ref={setViewport}
        role="region"
        aria-label="Diagram canvas. Use arrow keys to pan when zoomed in."
        tabIndex={0}
        className="flex h-full min-h-0 w-full touch-pan-x touch-pan-y overflow-auto outline-none"
        style={{ cursor: canPan ? (panning ? "grabbing" : "grab") : undefined }}
        onClick={(event) => {
          if (event.target === event.currentTarget && !didDrag.current) {
            onClose();
          }
          didDrag.current = false;
        }}
        onPointerDown={(event) => {
          didDrag.current = false;
          if (!canPan || event.button !== 0 || event.pointerType === "touch") return;
          const node = event.currentTarget;
          drag.current = { x: event.clientX, y: event.clientY, left: node.scrollLeft, top: node.scrollTop };
          node.setPointerCapture(event.pointerId);
          setPanning(true);
          event.preventDefault();
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          if (Math.abs(event.clientX - drag.current.x) > 3 || Math.abs(event.clientY - drag.current.y) > 3) {
            didDrag.current = true;
          }
          event.currentTarget.scrollLeft = drag.current.left + drag.current.x - event.clientX;
          event.currentTarget.scrollTop = drag.current.top + drag.current.y - event.clientY;
        }}
        onPointerUp={stopPanning}
        onPointerCancel={stopPanning}
        onLostPointerCapture={stopPanning}
      >
        <div
          role="img"
          aria-label="Mermaid diagram"
          onDoubleClick={toggleQuickZoom}
          className="m-auto shrink-0 rounded-xl bg-card p-6 text-foreground shadow-2xl ring-1 ring-border/70 select-none [&>svg]:!h-full [&>svg]:!w-full [&>svg]:!max-w-none"
          style={{ width: (width * scale) / 100 + cardPadding, height: (height * scale) / 100 + cardPadding }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
    </MediaPreview>
  );
}

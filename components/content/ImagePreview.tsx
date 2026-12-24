"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Download, Maximize2 } from "lucide-react";
import {
  Button,
  MediaPreview,
  PreviewZoomControls,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  usePreviewPinchZoom,
} from "@/components/ui/index.tsx";

export interface PreviewImageItem {
  src: string;
  alt: string;
  caption?: string | null;
}

function imageDownloadName(src: string, alt: string): string {
  try {
    const pathname = new URL(src, window.location.href).pathname;
    const rawSegment = pathname.split("/").filter(Boolean).pop() ?? "";
    const decoded = decodeURIComponent(rawSegment);
    if (/\.[a-z0-9]{2,5}$/i.test(decoded)) return decoded;
  } catch {
    // Fallback to alt-derived filename below.
  }
  const slug = alt
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${slug || "image"}.png`;
}

/** Collects every previewable image inside the enclosing article/gallery in reading order. */
function collectGalleryImages(
  trigger: HTMLElement | null,
  fallback: PreviewImageItem,
): {
  items: PreviewImageItem[];
  index: number;
} {
  const scope = trigger?.closest("article") ?? trigger?.closest("[data-preview-images='true']");
  if (!scope) return { items: [fallback], index: 0 };

  const currentImg = trigger?.parentElement?.querySelector("img[src]") ?? null;
  const nodes = Array.from(
    scope.querySelectorAll<HTMLImageElement>(
      '[data-preview-image="true"] img[src], [data-preview-images="true"] img[src]',
    ),
  ).filter((img) => !img.closest("a") && !img.closest("section[data-workflow-recipe]"));

  const seen = new Set<HTMLImageElement>();
  const uniqueNodes = nodes.filter((img) => {
    if (seen.has(img)) return false;
    seen.add(img);
    return Boolean(img.getAttribute("src"));
  });

  if (uniqueNodes.length <= 1) return { items: [fallback], index: 0 };

  const items: PreviewImageItem[] = uniqueNodes.map((img) => {
    const wrapperCaption = img.closest<HTMLElement>("[data-preview-caption]")?.dataset.previewCaption?.trim() || null;
    const figureCaption = img.closest("figure")?.querySelector("figcaption")?.textContent?.trim() || null;
    return {
      src: img.getAttribute("src") ?? "",
      alt: img.getAttribute("alt") ?? "",
      caption: wrapperCaption || figureCaption,
    };
  });

  const matchedIndex = currentImg ? uniqueNodes.indexOf(currentImg as HTMLImageElement) : -1;
  const index =
    matchedIndex >= 0
      ? matchedIndex
      : Math.max(
          0,
          items.findIndex((item) => item.src === fallback.src),
        );

  return { items, index };
}

export function ImagePreview({
  src,
  alt,
  caption,
  items,
  initialIndex = 0,
  onClose,
}: {
  src: string;
  alt: string;
  caption?: string | null;
  items?: readonly PreviewImageItem[];
  initialIndex?: number;
  onClose: () => void;
}) {
  const gallery: readonly PreviewImageItem[] = items && items.length > 0 ? items : [{ src, alt, caption }];
  const [selected, setSelected] = useState(() => Math.min(Math.max(initialIndex, 0), gallery.length - 1));
  const activeItem = gallery[selected] ?? gallery[0];

  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const didDrag = useRef(false);
  const activeThumbnail = useRef<HTMLButtonElement | null>(null);
  const [panning, setPanning] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    setZoom(null);
    setDimensions({ width: 0, height: 0 });
    viewport?.scrollTo({ left: 0, top: 0 });
    activeThumbnail.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeItem.src, viewport]);

  const fit =
    dimensions.width && dimensions.height && area.width && area.height
      ? Math.min(100, Math.min((area.width - 48) / dimensions.width, (area.height - 48) / dimensions.height) * 100)
      : 100;
  const scale = zoom ?? fit;
  const canPan = scale > fit + 0.5;

  usePreviewPinchZoom(viewport, scale, (value) => setZoom(Math.min(400, Math.max(10, value))));

  useEffect(() => {
    if (gallery.length <= 1 || canPan) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((current) => (current - 1 + gallery.length) % gallery.length);
      } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((current) => (current + 1) % gallery.length);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [gallery.length, canPan]);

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

  async function handleDownload() {
    if (downloading) return;
    const filename = imageDownloadName(activeItem.src, activeItem.alt);
    setDownloading(true);
    try {
      const response = await fetch(activeItem.src);
      if (!response.ok) throw new Error("Download fetch failed");
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      const link = document.createElement("a");
      link.href = activeItem.src;
      link.download = filename;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      document.body.append(link);
      link.click();
      link.remove();
    } finally {
      setDownloading(false);
    }
  }

  function stopPanning() {
    drag.current = null;
    setPanning(false);
  }

  const title = activeItem.alt.trim() || "Image preview";
  const trimmedCaption = activeItem.caption?.trim() || undefined;
  const description =
    gallery.length > 1
      ? trimmedCaption
        ? `${selected + 1} of ${gallery.length} · ${trimmedCaption}`
        : `${selected + 1} of ${gallery.length}`
      : trimmedCaption;

  return (
    <MediaPreview
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      description={description}
      viewportClassName="overflow-hidden"
      actions={
        <>
          <PreviewZoomControls scale={scale} zoom={zoom} onZoomChange={changeZoom} />
          <Button
            variant="secondary"
            size="sm"
            loading={downloading}
            className="h-8 rounded-lg bg-card/90 shadow-xs backdrop-blur-md"
            onClick={() => void handleDownload()}
          >
            <Download aria-hidden="true" className="size-3.5" />
            Download
          </Button>
        </>
      }
    >
      <div className="flex h-full min-h-0 w-full flex-col gap-3 sm:flex-row sm:items-stretch">
        {gallery.length > 1 && (
          <nav
            aria-label="Article images"
            className={`order-2 mx-auto flex max-w-full shrink-0 flex-row items-center justify-start gap-2.5 overflow-x-auto overflow-y-hidden p-2 transition-opacity sm:order-1 sm:mx-0 sm:w-[72px] sm:flex-col sm:items-center sm:overflow-x-hidden sm:overflow-y-auto sm:py-2 ${panning ? "pointer-events-none opacity-30" : ""}`}
          >
            {gallery.map((item, index) => (
              <button
                key={`${item.src}-${index}`}
                ref={index === selected ? activeThumbnail : undefined}
                type="button"
                aria-label={`Preview image ${index + 1}${item.alt.trim() ? `: ${item.alt.trim()}` : ""}`}
                aria-current={index === selected ? "true" : undefined}
                className={`shrink-0 cursor-pointer overflow-hidden rounded-xl bg-card p-0 transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  index === selected
                    ? "size-12 opacity-100 shadow-md ring-2 ring-primary sm:size-14"
                    : "size-10 opacity-55 shadow-xs ring-1 ring-foreground/15 hover:opacity-90 hover:ring-foreground/30 sm:size-11"
                }`}
                onClick={() => setSelected(index)}
              >
                <img src={item.src} alt="" className="size-full object-cover" loading="lazy" />
              </button>
            ))}
          </nav>
        )}
        <div
          ref={setViewport}
          role="region"
          aria-label="Image canvas. Use arrow keys to pan when zoomed in."
          tabIndex={0}
          className="order-1 flex min-h-0 min-w-0 flex-1 touch-pan-x touch-pan-y overflow-auto outline-none sm:order-2"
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
          <img
            key={activeItem.src}
            src={activeItem.src}
            alt={activeItem.alt}
            draggable={false}
            onDoubleClick={toggleQuickZoom}
            ref={(node) => {
              if (node?.complete && node.naturalWidth > 0 && dimensions.width === 0) {
                setDimensions({ width: node.naturalWidth, height: node.naturalHeight });
              }
            }}
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              if (naturalWidth > 0 && naturalHeight > 0) {
                setDimensions({ width: naturalWidth, height: naturalHeight });
              }
            }}
            className="m-auto max-w-none shrink-0 rounded-xl bg-card object-contain shadow-2xl ring-1 ring-border/70 select-none"
            style={
              dimensions.width && dimensions.height
                ? { width: (dimensions.width * scale) / 100, height: (dimensions.height * scale) / 100 }
                : { maxWidth: "100%", maxHeight: "100%" }
            }
          />
        </div>
        {gallery.length > 1 && (
          <div aria-hidden="true" className="hidden sm:order-3 sm:block sm:w-[72px] sm:shrink-0" />
        )}
      </div>
    </MediaPreview>
  );
}

/** Accessible click/keyboard overlay placed inside a positioned wrapper around an existing <img>. */
export function ImagePreviewOverlay({ src, alt, caption }: { src: string; alt: string; caption?: string | null }) {
  const [galleryState, setGalleryState] = useState<{ items: PreviewImageItem[]; index: number } | null>(null);
  const ariaLabel = alt.trim() ? `Open full-size image: ${alt.trim()}` : "Open full-size image";

  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={ariaLabel}
              onClick={(event) =>
                setGalleryState(collectGalleryImages(event?.currentTarget ?? null, { src, alt, caption }))
              }
              className="group/img-overlay absolute inset-0 flex cursor-zoom-in items-start justify-end rounded-lg bg-transparent p-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <span
                aria-hidden="true"
                className="inline-flex size-7 items-center justify-center rounded-md border border-border/80 bg-card/85 text-foreground opacity-0 shadow-sm backdrop-blur-sm transition-opacity group-hover/img-overlay:opacity-100 group-focus-visible/img-overlay:opacity-100 [@media(hover:none)]:opacity-100"
              >
                <Maximize2 className="size-3.5" />
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>Open full-size image</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {galleryState && (
        <ImagePreview
          src={src}
          alt={alt}
          caption={caption}
          items={galleryState.items}
          initialIndex={galleryState.index}
          onClose={() => setGalleryState(null)}
        />
      )}
    </>
  );
}

/** Renders an image with a full-size MediaPreview overlay on click/keyboard activation. */
export function PreviewableImage({
  caption,
  src,
  alt = "",
  ...imgProps
}: ComponentProps<"img"> & { src: string; alt: string; caption?: string | null }) {
  return (
    <div className="relative block" data-preview-image="true" data-preview-caption={caption ?? undefined}>
      <img src={src} alt={alt} {...imgProps} />
      <ImagePreviewOverlay src={src} alt={alt} caption={caption} />
    </div>
  );
}

"use client";

import { useState } from "react";
import { ChevronDown, Download, Image as ImageIcon } from "lucide-react";
import { CopyButton, downloadResultContent } from "@/components/ResultView";
import { ToolWorkspace, type WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  toast,
} from "@/components/ui/index.tsx";
import type { ToolResult } from "@/lib/tool-framework/result";

function extractSvgMarkup(result: ToolResult | null): string | null {
  if (result?.render !== "image") return null;
  const inline = result.artifacts?.find(
    (artifact) => artifact.storage === "inline" && artifact.mimeType.startsWith("image/svg+xml"),
  );
  if (inline && inline.storage === "inline" && typeof inline.content === "string") {
    return inline.content;
  }
  return null;
}

async function svgToPngBlob(svgMarkup: string, width: number, height: number, scale = 2): Promise<Blob> {
  const svgBlob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
  const objectUrl = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Could not rasterize SVG barcode."));
      element.src = objectUrl;
    });

    const targetWidth = Math.max(1, Math.round((img.naturalWidth || width || 320) * scale));
    const targetHeight = Math.max(1, Math.round((img.naturalHeight || height || 120) * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2D canvas is unavailable.");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(img, 0, 0, targetWidth, targetHeight);

    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("Could not encode PNG.");
    return png;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export default function BarcodeGeneratorWorkspace(props: WorkspaceProps) {
  const [exportingPng, setExportingPng] = useState(false);

  const imageResult = props.result?.render === "image" ? props.result : null;
  const svgMarkup = extractSvgMarkup(props.result);
  const baseName = (imageResult?.downloadName ?? "barcode.svg").replace(/\.svg$/i, "");

  function handleDownloadSvg() {
    if (!svgMarkup) return;
    downloadResultContent(svgMarkup, "image/svg+xml;charset=utf-8", `${baseName}.svg`);
  }

  async function handleDownloadPng2x() {
    if (!svgMarkup || !imageResult || exportingPng) return;
    setExportingPng(true);
    try {
      const pngBlob = await svgToPngBlob(svgMarkup, imageResult.width ?? 320, imageResult.height ?? 120, 2);
      downloadResultContent(pngBlob, "image/png", `${baseName}-2x.png`);
    } catch {
      toast.error("Could not export PNG barcode.");
    } finally {
      setExportingPng(false);
    }
  }

  return (
    <ToolWorkspace
      {...props}
      renderResult={(result) =>
        result.render === "image" ? (
          <div className="grid min-h-72 flex-1 place-items-center overflow-auto bg-muted/45 p-6">
            <div className="max-w-full rounded-xl border border-border bg-card p-4 shadow-sm">
              <img
                alt={result.alt}
                className="block max-h-72 max-w-full object-contain"
                height={result.height}
                src={result.src}
                width={result.width}
              />
            </div>
          </div>
        ) : null
      }
      renderResultActions={(result) => {
        const markup = extractSvgMarkup(result);
        const disabled = !markup;
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            <CopyButton content={markup ?? ""} disabled={disabled} label="Copy SVG" />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button disabled={disabled || exportingPng} size="xs" type="button" variant="default">
                  <Download aria-hidden="true" className="size-3.5" />
                  {exportingPng ? "Exporting…" : "Export"}
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={disabled} onSelect={handleDownloadSvg}>
                  <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  Download SVG (Vector)
                </DropdownMenuItem>
                <DropdownMenuItem disabled={disabled || exportingPng} onSelect={() => void handleDownloadPng2x()}>
                  <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  Download PNG (2x)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      }}
    />
  );
}

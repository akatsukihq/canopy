"use client";

import { useEffect, useState } from "react";
import { Globe, Smartphone } from "lucide-react";
import { FileProcessorWorkspace } from "@/components/FileProcessorWorkspace";
import { workspaceFileId } from "@/components/FileInput";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import { Badge, Caption, InlineCode, Muted, Overline, Strong } from "@/components/ui/index.tsx";

const BUNDLE_FILES = [
  { name: "favicon.ico", detail: "16×16, 32×32, 48×48" },
  { name: "favicon-16x16.png", detail: "16×16 PNG" },
  { name: "favicon-32x32.png", detail: "32×32 PNG" },
  { name: "apple-touch-icon.png", detail: "180×180 PNG" },
  { name: "android-chrome-192x192.png", detail: "192×192 PNG" },
  { name: "android-chrome-512x512.png", detail: "512×512 PNG" },
  { name: "site.webmanifest", detail: "Web App Manifest" },
  { name: "head-tags.html", detail: "HTML <link> & <meta>" },
] as const;

function usePreviewUrl(file: File | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const fileKey = file ? `${workspaceFileId(file)}:${file.size}:${file.lastModified}` : "";

  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const nextUrl = URL.createObjectURL(file);
    setUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
    // `file` is tracked by `fileKey` to avoid revoking on parent re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileKey]);

  return url;
}

function FaviconLivePreview({
  file,
  settings,
}: {
  file: File | undefined;
  settings: Readonly<Record<string, unknown>>;
}) {
  const previewUrl = usePreviewUrl(file);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);

  const appName = typeof settings.appName === "string" && settings.appName.trim() ? settings.appName.trim() : "My App";
  const themeColor =
    typeof settings.themeColor === "string" && settings.themeColor.trim() ? settings.themeColor : "#0066ff";
  const backgroundColor =
    typeof settings.backgroundColor === "string" && settings.backgroundColor.trim()
      ? settings.backgroundColor
      : "#ffffff";
  const padding =
    typeof settings.padding === "number" && Number.isFinite(settings.padding)
      ? Math.max(0, Math.min(25, settings.padding))
      : 0;

  if (!previewUrl) return null;

  const iconBoxStyle = (forceBackground: boolean) => ({
    backgroundColor: forceBackground || padding > 0 ? backgroundColor : "transparent",
    padding: `${padding}%`,
  });

  return (
    <div className="grid gap-5 p-4">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Overline className="text-muted-foreground">Live icon preview</Overline>
          {dimensions ? (
            <Badge variant="secondary">
              {dimensions.width} × {dimensions.height} px
            </Badge>
          ) : null}
        </div>

        {/* Browser tab preview */}
        <div className="overflow-hidden rounded-xl border border-border bg-muted/40">
          <div
            className="flex items-center gap-2 border-b border-border px-3 py-2"
            style={{ backgroundColor: themeColor }}
          >
            <span className="inline-flex items-center gap-2 rounded-t-md bg-card px-3 py-1.5 shadow-sm">
              <span
                className="grid size-4 shrink-0 place-items-center overflow-hidden rounded-[3px]"
                style={iconBoxStyle(false)}
              >
                <img
                  alt=""
                  className="size-full object-contain"
                  onLoad={(event) =>
                    setDimensions({
                      width: event.currentTarget.naturalWidth,
                      height: event.currentTarget.naturalHeight,
                    })
                  }
                  src={previewUrl}
                />
              </span>
              <Caption className="max-w-44 truncate text-foreground">
                <Strong>{appName}</Strong>
              </Caption>
            </span>
          </div>
          <div className="flex flex-wrap items-end gap-5 p-4">
            <div className="grid justify-items-center gap-1.5">
              <span
                className="grid size-4 place-items-center overflow-hidden rounded-[2px] border border-border"
                style={iconBoxStyle(false)}
              >
                <img alt="16 by 16 favicon preview" className="size-full object-contain" src={previewUrl} />
              </span>
              <Caption className="text-muted-foreground">16px</Caption>
            </div>

            <div className="grid justify-items-center gap-1.5">
              <span
                className="grid size-8 place-items-center overflow-hidden rounded-sm border border-border"
                style={iconBoxStyle(false)}
              >
                <img alt="32 by 32 favicon preview" className="size-full object-contain" src={previewUrl} />
              </span>
              <Caption className="text-muted-foreground">32px</Caption>
            </div>

            <div className="grid justify-items-center gap-1.5">
              <span
                className="grid size-12 place-items-center overflow-hidden rounded-md border border-border"
                style={iconBoxStyle(false)}
              >
                <img alt="48 by 48 favicon preview" className="size-full object-contain" src={previewUrl} />
              </span>
              <Caption className="text-muted-foreground">48px</Caption>
            </div>

            <div className="grid justify-items-center gap-1.5">
              <span
                className="grid size-16 place-items-center overflow-hidden rounded-2xl border border-border shadow-sm"
                style={iconBoxStyle(true)}
              >
                <img alt="Apple touch icon preview" className="size-full object-contain" src={previewUrl} />
              </span>
              <Caption className="inline-flex items-center gap-1 text-muted-foreground">
                <Smartphone aria-hidden="true" className="size-3" />
                180px iOS
              </Caption>
            </div>

            <div className="grid justify-items-center gap-1.5">
              <span
                className="grid size-16 place-items-center overflow-hidden rounded-full border border-border shadow-sm"
                style={iconBoxStyle(false)}
              >
                <img alt="Android Chrome icon preview" className="size-full object-contain" src={previewUrl} />
              </span>
              <Caption className="inline-flex items-center gap-1 text-muted-foreground">
                <Globe aria-hidden="true" className="size-3" />
                192 / 512px
              </Caption>
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-2">
        <Overline className="text-muted-foreground">Included in favicons.zip</Overline>
        <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {BUNDLE_FILES.map((item) => (
            <li
              className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2"
              key={item.name}
            >
              <InlineCode className="truncate text-xs">{item.name}</InlineCode>
              <Caption className="shrink-0 text-muted-foreground">{item.detail}</Caption>
            </li>
          ))}
        </ul>
        <Muted className="text-muted-foreground">
          Non-square images are centered cleanly inside each square icon without stretching.
        </Muted>
      </div>
    </div>
  );
}

export default function FaviconGeneratorWorkspace(props: WorkspaceProps) {
  const file = props.input.files[0];
  return (
    <FileProcessorWorkspace
      {...props}
      compactFileToolbar
      detail={() => <FaviconLivePreview file={file} settings={props.settings} />}
    />
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRightLeft, ClipboardPaste, Download, Image as ImageIcon, Trash2, Upload } from "lucide-react";
import { CopyButton, downloadResultContent } from "@/components/ResultView";
import { SplitStack, Stack } from "@/components/Stacks";
import { FileIntakeSurface, WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Caption,
  CodeBlock,
  ContentState,
  Muted,
  Overline,
  SegmentedControl,
  Strong,
  Textarea,
  ToolActionButton,
  toast,
} from "@/components/ui/index.tsx";

type Mode = "encode" | "decode";

type EncodedImage = {
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly width: number;
  readonly height: number;
  readonly dataUri: string;
  readonly rawBase64: string;
};

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const ACCEPTED_IMAGES =
  "image/png,image/jpeg,image/webp,image/svg+xml,image/gif,image/avif,.png,.jpg,.jpeg,.webp,.svg,.gif,.avif";
const PREVIEW_CHAR_LIMIT = 4_000;

function formatBytes(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1_000)), units.length);
  const value = bytes / 1_000 ** unit;
  return `${value.toFixed(1).replace(/\.0$/, "")} ${units[unit - 1]}`;
}

function escapeHtmlAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function previewSlice(value: string): { readonly text: string; readonly truncated: boolean } {
  if (value.length <= PREVIEW_CHAR_LIMIT) return { text: value, truncated: false };
  return {
    text: `${value.slice(0, PREVIEW_CHAR_LIMIT)}…`,
    truncated: true,
  };
}

async function readImageFile(file: File): Promise<EncodedImage> {
  if (file.size <= 0) {
    throw new Error("The selected image file is empty.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("Image must be 25 MiB or smaller.");
  }

  const dataUri = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read image as Base64."));
    };
    reader.onerror = () => reject(new Error("Could not read the selected file."));
    reader.readAsDataURL(file);
  });

  const commaIndex = dataUri.indexOf(",");
  const rawBase64 = commaIndex >= 0 ? dataUri.slice(commaIndex + 1) : dataUri;
  const headerMime = /^data:([^;,]+)/i.exec(dataUri)?.[1]?.toLowerCase() ?? "";
  const mime = headerMime || file.type || "image/png";

  const dimensions = await new Promise<{ width: number; height: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = dataUri;
  });

  return {
    name: file.name || "image",
    mime,
    size: file.size,
    width: dimensions.width,
    height: dimensions.height,
    dataUri,
    rawBase64,
  };
}

function SnippetCard({ label, value, meta }: { label: string; value: string; meta: string }) {
  const preview = previewSlice(value);
  return (
    <div className="grid gap-2 rounded-xl border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Overline className="text-foreground">{label}</Overline>
          <Caption className="text-muted-foreground">{meta}</Caption>
        </div>
        <CopyButton content={value} label={`Copy ${label}`} />
      </div>
      <CodeBlock className="max-h-28 overflow-auto break-all whitespace-pre-wrap rounded-lg border border-border bg-card p-2.5 text-xs">
        {preview.text}
      </CodeBlock>
      {preview.truncated ? (
        <Caption className="text-muted-foreground">
          Showing first {PREVIEW_CHAR_LIMIT.toLocaleString("en-US")} of {value.length.toLocaleString("en-US")}{" "}
          characters — Copy copies the complete string.
        </Caption>
      ) : null}
    </div>
  );
}

export default function ImageToBase64Workspace(props: WorkspaceProps) {
  const [mode, setMode] = useState<Mode>(() => (props.input.text.trim() ? "decode" : "encode"));
  const [encoded, setEncoded] = useState<EncodedImage | null>(null);
  const [encodeError, setEncodeError] = useState<string>("");
  const [decodedDimensions, setDecodedDimensions] = useState<{ width: number; height: number } | null>(null);
  const [decodePreviewFailed, setDecodePreviewFailed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previousTextRef = useRef(props.input.text);
  const decodeSrc = props.result?.render === "image" ? props.result.src : "";

  // If external controls (like the toolbar Example button) populate input.text, switch to Decode mode.
  useEffect(() => {
    if (props.input.text !== previousTextRef.current) {
      previousTextRef.current = props.input.text;
      if (props.input.text.trim() && mode === "encode") {
        setMode("decode");
      }
    }
  }, [props.input.text, mode]);

  useEffect(() => {
    setDecodedDimensions(null);
    setDecodePreviewFailed(false);
  }, [decodeSrc]);

  async function handleFiles(files: File[]) {
    const file = files[0];
    if (!file) return;
    setEncodeError("");
    try {
      const next = await readImageFile(file);
      setEncoded(next);
    } catch (error) {
      setEncoded(null);
      setEncodeError(error instanceof Error ? error.message : "Could not read this image.");
    }
  }

  async function pasteImageFromClipboard() {
    if (typeof navigator.clipboard?.read !== "function") {
      toast.error("Clipboard image paste is unavailable in this browser.");
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith("image/"));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        const ext = imageType === "image/jpeg" ? "jpg" : imageType.slice(6).split("+")[0];
        const pastedFile = new File([blob], `pasted-image.${ext}`, { type: imageType });
        await handleFiles([pastedFile]);
        return;
      }
      toast.error("No image found in your clipboard.");
    } catch {
      toast.error("Could not read an image from your clipboard.");
    }
  }

  async function pasteTextFromClipboard() {
    if (typeof navigator.clipboard?.readText !== "function") {
      toast.error("Clipboard text paste is unavailable in this browser.");
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        toast.error("Your clipboard is empty.");
        return;
      }
      props.onInputChange({ ...props.input, text });
    } catch {
      toast.error("Could not read text from your clipboard.");
    }
  }

  // Allow Ctrl+V / Cmd+V screenshot paste while in Image -> Base64 mode.
  useEffect(() => {
    if (mode !== "encode") return;
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, [contenteditable]")) return;
      const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
      if (files.length === 0) return;
      event.preventDefault();
      void handleFiles(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [mode]);

  const imgTag = encoded
    ? `<img src="${encoded.dataUri}" alt="${escapeHtmlAttr(encoded.name)}"${
        encoded.width > 0 && encoded.height > 0 ? ` width="${encoded.width}" height="${encoded.height}"` : ""
      } />`
    : "";
  const cssSnippet = encoded ? `background-image: url("${encoded.dataUri}");` : "";

  const decodedImage = props.result?.render === "image" ? props.result : null;

  async function downloadDecodedImage() {
    if (!decodedImage) return;
    try {
      const response = await fetch(decodedImage.src);
      const blob = await response.blob();
      downloadResultContent(blob, decodedImage.mime, decodedImage.downloadName ?? "decoded-image.png");
    } catch {
      toast.error("Could not download the decoded image.");
    }
  }

  return (
    <Stack className="h-full min-h-0">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5">
        <SegmentedControl
          items={[
            { label: "Image → Base64", value: "encode" },
            { label: "Base64 → Image", value: "decode" },
          ]}
          onValueChange={(next) => setMode(next as Mode)}
          value={mode}
        />
        {mode === "encode" && encoded ? (
          <Button
            onClick={() => {
              props.onInputChange({ ...props.input, text: encoded.dataUri });
              setMode("decode");
            }}
            size="xs"
            type="button"
            variant="outline"
          >
            <ArrowRightLeft aria-hidden="true" className="size-3.5" />
            Preview in Base64 → Image
          </Button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1">
        {mode === "encode" ? (
          <SplitStack className="h-full" defaultSize={44} minSize={30} presentation>
            <Stack className="h-full min-h-0">
              <input
                accept={ACCEPTED_IMAGES}
                aria-label="Choose an image file"
                className="sr-only"
                onChange={(event) => {
                  if (event.currentTarget.files) void handleFiles(Array.from(event.currentTarget.files));
                  event.currentTarget.value = "";
                }}
                ref={fileInputRef}
                tabIndex={-1}
                type="file"
              />
              {!encoded ? (
                <FileIntakeSurface
                  accept={ACCEPTED_IMAGES}
                  actions={
                    <>
                      <ToolActionButton action="paste" onClick={() => void pasteImageFromClipboard()}>
                        Paste
                      </ToolActionButton>
                      <ToolActionButton action="upload" onClick={() => fileInputRef.current?.click()}>
                        Choose image
                      </ToolActionButton>
                    </>
                  }
                  className="h-full min-h-64 flex-1"
                  intakeDescription="PNG, JPG, WebP, SVG, GIF, or AVIF · up to 25 MiB · or press Ctrl+V"
                  intakeIcon={<Upload aria-hidden="true" />}
                  intakeTitle="Drop an image to encode"
                  multiple={false}
                  onFiles={(files) => void handleFiles(files)}
                  title="Source image"
                />
              ) : (
                <WorkspaceSurface
                  actions={
                    <>
                      <ToolActionButton action="upload" onClick={() => fileInputRef.current?.click()}>
                        Replace
                      </ToolActionButton>
                      <Button
                        aria-label="Clear image"
                        onClick={() => {
                          setEncoded(null);
                          setEncodeError("");
                        }}
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                        Clear
                      </Button>
                    </>
                  }
                  className="h-full min-h-0 flex-1"
                  contentClassName="gap-4 p-4"
                  purpose="source"
                  scroll="content"
                  title="Source image"
                >
                  <div className="grid min-h-52 place-items-center overflow-hidden rounded-xl border border-border bg-muted/45 p-4">
                    <img alt={encoded.name} className="max-h-72 max-w-full object-contain" src={encoded.dataUri} />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-lg border border-border bg-muted/35 p-2.5">
                      <Caption className="block text-muted-foreground">Dimensions</Caption>
                      <Strong className="mt-0.5 block text-sm">
                        {encoded.width > 0 && encoded.height > 0 ? `${encoded.width} × ${encoded.height}` : "Vector"}
                      </Strong>
                    </div>
                    <div className="rounded-lg border border-border bg-muted/35 p-2.5">
                      <Caption className="block text-muted-foreground">File size</Caption>
                      <Strong className="mt-0.5 block text-sm">{formatBytes(encoded.size)}</Strong>
                    </div>
                    <div className="rounded-lg border border-border bg-muted/35 p-2.5">
                      <Caption className="block text-muted-foreground">MIME type</Caption>
                      <Strong className="mt-0.5 block truncate text-sm">{encoded.mime}</Strong>
                    </div>
                    <div className="rounded-lg border border-border bg-muted/35 p-2.5">
                      <Caption className="block text-muted-foreground">Base64 chars</Caption>
                      <Strong className="mt-0.5 block text-sm">
                        {encoded.rawBase64.length.toLocaleString("en-US")}
                      </Strong>
                    </div>
                  </div>
                  <Caption className="truncate text-muted-foreground">File: {encoded.name}</Caption>
                </WorkspaceSurface>
              )}
              {encodeError ? (
                <Alert className="m-3 shrink-0" variant="destructive">
                  <AlertTitle>Could not encode image</AlertTitle>
                  <AlertDescription>{encodeError}</AlertDescription>
                </Alert>
              ) : null}
            </Stack>

            <WorkspaceSurface
              className="h-full min-h-0"
              contentClassName="gap-3 p-4"
              purpose="result"
              scroll="content"
              state={encoded ? "ready" : "empty"}
              stateDescription="Drop or choose a PNG, JPG, WebP, SVG, GIF, or AVIF image to generate copy-ready Data URI, Base64, HTML, and CSS outputs."
              stateTitle="Waiting for an image"
              title="Encoded outputs"
            >
              {encoded ? (
                <>
                  <SnippetCard
                    label="Data URI"
                    meta={`${encoded.dataUri.length.toLocaleString("en-US")} chars`}
                    value={encoded.dataUri}
                  />
                  <SnippetCard
                    label="Raw Base64"
                    meta={`${encoded.rawBase64.length.toLocaleString("en-US")} chars`}
                    value={encoded.rawBase64}
                  />
                  <SnippetCard label="HTML <img> tag" meta="Ready to paste" value={imgTag} />
                  <SnippetCard label="CSS background-image" meta="Ready to paste" value={cssSnippet} />
                </>
              ) : null}
            </WorkspaceSurface>
          </SplitStack>
        ) : (
          <SplitStack className="h-full" defaultSize={48} minSize={30} presentation>
            <WorkspaceSurface
              actions={
                <>
                  <Button onClick={() => void pasteTextFromClipboard()} size="xs" type="button" variant="outline">
                    <ClipboardPaste aria-hidden="true" className="size-3.5" />
                    Paste
                  </Button>
                  <Button
                    disabled={!props.input.text}
                    onClick={() => props.onInputChange({ ...props.input, text: "" })}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                    Clear
                  </Button>
                </>
              }
              className="h-full min-h-0"
              contentClassName="gap-3 p-4"
              meta={
                props.input.text.trim() ? `${props.input.text.trim().length.toLocaleString("en-US")} chars` : undefined
              }
              purpose="source"
              title="Base64 or Data URI"
            >
              <Textarea
                aria-label="Base64 or Data URI"
                className="min-h-60 flex-1 resize-none font-mono text-xs"
                onChange={(event) => props.onInputChange({ ...props.input, text: event.currentTarget.value })}
                placeholder="Paste a Data URI (data:image/png;base64,...) or raw Base64 image string…"
                value={props.input.text}
              />
              <Muted className="text-muted-foreground">
                Automatically detects PNG, JPG, WebP, GIF, SVG, AVIF, BMP, and ICO from either a Data URI or raw Base64.
              </Muted>
            </WorkspaceSurface>

            <WorkspaceSurface
              actions={
                decodedImage ? (
                  <Button onClick={() => void downloadDecodedImage()} size="xs" type="button">
                    <Download aria-hidden="true" className="size-3.5" />
                    Download image
                  </Button>
                ) : null
              }
              className="h-full min-h-0"
              contentClassName="gap-4 p-4"
              purpose="result"
              scroll="content"
              state={props.error ? "error" : decodedImage ? "ready" : "empty"}
              stateDescription={
                props.error
                  ? props.error
                  : "Paste a Data URI or raw Base64 string on the left to preview and download the decoded image."
              }
              stateTitle={props.error ? "Could not decode image" : "Waiting for Base64 input"}
              title="Decoded image preview"
            >
              {decodedImage ? (
                <>
                  {decodePreviewFailed ? (
                    <ContentState
                      density="compact"
                      description="The bytes decoded, but this browser could not display the image. You can still download the file."
                      icon={<ImageIcon aria-hidden="true" />}
                      state="error"
                      title="Preview unavailable"
                    />
                  ) : (
                    <div className="grid min-h-60 flex-1 place-items-center overflow-auto rounded-xl border border-border bg-muted/45 p-6">
                      <img
                        alt={decodedImage.alt}
                        className="max-h-96 max-w-full object-contain"
                        onError={() => setDecodePreviewFailed(true)}
                        onLoad={(event) =>
                          setDecodedDimensions({
                            width: event.currentTarget.naturalWidth,
                            height: event.currentTarget.naturalHeight,
                          })
                        }
                        src={decodedImage.src}
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">{decodedImage.mime}</Badge>
                    {decodedDimensions && decodedDimensions.width > 0 && decodedDimensions.height > 0 ? (
                      <Badge variant="secondary">
                        {decodedDimensions.width} × {decodedDimensions.height} px
                      </Badge>
                    ) : null}
                    {decodedImage.stats
                      ?.filter((stat) => stat.label !== "MIME type")
                      .map((stat) => (
                        <Badge key={stat.label} variant="secondary">
                          {stat.label}: {stat.value}
                        </Badge>
                      ))}
                  </div>
                </>
              ) : null}
            </WorkspaceSurface>
          </SplitStack>
        )}
      </div>
    </Stack>
  );
}

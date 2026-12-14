"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, ExternalLink, Mail, QrCode, Trash2, Upload, Wifi } from "lucide-react";
import { validateFileSelection, workspaceFileId } from "@/components/FileInput";
import { CopyButton } from "@/components/ResultView";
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
  ToolActionButton,
  toast,
} from "@/components/ui/index.tsx";
import { classifyQrPayload, type ParsedQrPayload } from "./payload";

type ScanSource = "upload" | "camera";

type CameraScanHit = {
  readonly data: string;
  readonly version: number;
};

function formatFileSize(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1_000)), units.length);
  const value = bytes / 1_000 ** unit;
  return `${value.toFixed(1).replace(/\.0$/, "")} ${units[unit - 1]}`;
}

function useImagePreviewUrl(file: File | undefined): string | null {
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
    // Tracked via fileKey to avoid unnecessary revocations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileKey]);

  return url;
}

function PayloadDetails({ payload }: { payload: ParsedQrPayload }) {
  if (payload.kind === "wifi") {
    return (
      <div className="grid gap-2 rounded-xl border border-border bg-muted/35 p-3.5">
        <div className="flex items-center gap-2">
          <Wifi aria-hidden="true" className="size-4 text-primary" />
          <Overline className="text-foreground">Wi-Fi network details</Overline>
        </div>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-border bg-card p-2.5">
            <Caption className="block text-muted-foreground">Network name (SSID)</Caption>
            <Strong className="mt-0.5 block break-all text-sm">{payload.ssid || "—"}</Strong>
          </div>
          <div className="rounded-lg border border-border bg-card p-2.5">
            <Caption className="block text-muted-foreground">Security</Caption>
            <Strong className="mt-0.5 block text-sm">{payload.security}</Strong>
          </div>
          {payload.password ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card p-2.5 sm:col-span-2">
              <div className="min-w-0">
                <Caption className="block text-muted-foreground">Password</Caption>
                <Strong className="mt-0.5 block break-all font-mono text-sm">{payload.password}</Strong>
              </div>
              <CopyButton content={payload.password} label="Copy password" />
            </div>
          ) : null}
          {payload.hidden ? <Caption className="text-muted-foreground sm:col-span-2">Hidden network</Caption> : null}
        </dl>
      </div>
    );
  }

  if (payload.kind === "email") {
    return (
      <div className="grid gap-2 rounded-xl border border-border bg-muted/35 p-3.5">
        <div className="flex items-center gap-2">
          <Mail aria-hidden="true" className="size-4 text-primary" />
          <Overline className="text-foreground">Email details</Overline>
        </div>
        <dl className="grid gap-2">
          <div className="rounded-lg border border-border bg-card p-2.5">
            <Caption className="block text-muted-foreground">Recipient</Caption>
            <Strong className="mt-0.5 block break-all text-sm">{payload.to}</Strong>
          </div>
          {payload.subject ? (
            <div className="rounded-lg border border-border bg-card p-2.5">
              <Caption className="block text-muted-foreground">Subject</Caption>
              <Strong className="mt-0.5 block break-words text-sm">{payload.subject}</Strong>
            </div>
          ) : null}
          {payload.body ? (
            <div className="rounded-lg border border-border bg-card p-2.5">
              <Caption className="block text-muted-foreground">Message</Caption>
              <Muted className="mt-0.5 whitespace-pre-wrap break-words text-foreground">{payload.body}</Muted>
            </div>
          ) : null}
        </dl>
      </div>
    );
  }

  if (payload.kind === "url") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/35 p-3.5">
        <div className="min-w-0">
          <Caption className="block text-muted-foreground">Destination host</Caption>
          <Strong className="mt-0.5 block truncate text-sm">{payload.host}</Strong>
        </div>
        <Button asChild size="xs" variant="outline">
          <a href={payload.href} rel="noopener noreferrer" target="_blank">
            <ExternalLink aria-hidden="true" className="size-3.5" />
            Open link
          </a>
        </Button>
      </div>
    );
  }

  return null;
}

export default function QrCodeScannerWorkspace(props: WorkspaceProps) {
  const [source, setSource] = useState<ScanSource>("upload");
  const [inputIssue, setInputIssue] = useState("");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [cameraHit, setCameraHit] = useState<CameraScanHit | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameIdRef = useRef<number | null>(null);
  const activeRunRef = useRef(0);

  const fileInputSpec = props.spec.input.kind === "files" ? props.spec.input : null;
  const activeFile = props.input.files[0];
  const previewUrl = useImagePreviewUrl(activeFile);

  function stopCamera() {
    activeRunRef.current += 1;
    if (frameIdRef.current !== null) {
      cancelAnimationFrame(frameIdRef.current);
      frameIdRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraStarting(false);
  }

  // Always tear down webcam streams and animation loops on unmount.
  useEffect(() => () => stopCamera(), []);

  // Stop webcam automatically if the user switches back to Upload / Paste mode.
  useEffect(() => {
    if (source !== "camera") {
      stopCamera();
    }
  }, [source]);

  function addFiles(files: File[]) {
    if (!fileInputSpec || props.disabled) return;
    const selection = validateFileSelection([], files, fileInputSpec);
    setInputIssue(selection.issue);
    if (selection.files.length > 0) {
      setCameraHit(null);
      props.onInputChange({ ...props.input, files: selection.files });
    }
  }

  async function pasteScreenshot() {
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
        addFiles([new File([blob], `pasted-qr.${ext}`, { type: imageType })]);
        return;
      }
      toast.error("No image found in your clipboard.");
    } catch {
      toast.error("Could not read an image from your clipboard.");
    }
  }

  // Global Ctrl+V / Cmd+V screenshot paste in Upload mode.
  useEffect(() => {
    if (source !== "upload") return;
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, [contenteditable]")) return;
      const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
      if (files.length === 0) return;
      event.preventDefault();
      addFiles(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // Re-register cleanly when file input props change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, props.input, props.disabled]);

  async function startCamera() {
    if (cameraStarting || cameraActive) return;
    setCameraError("");

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Webcam access is unavailable in this browser or requires a secure HTTPS connection.");
      return;
    }

    const sessionId = ++activeRunRef.current;
    setCameraStarting(true);

    try {
      const [{ default: jsQR }, stream] = await Promise.all([
        import("jsqr"),
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        }),
      ]);

      if (sessionId !== activeRunRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      streamRef.current = stream;
      setCameraActive(true);
      setCameraStarting(false);

      // Attach stream once video element is mounted.
      const attachAndScan = async () => {
        const video = videoRef.current;
        if (!video || sessionId !== activeRunRef.current) return;
        video.srcObject = stream;
        try {
          await video.play();
        } catch {
          // Autoplay promise may resolve asynchronously on some mobile browsers.
        }

        let lastScanTime = 0;
        const tick = (timestamp: number) => {
          if (sessionId !== activeRunRef.current) return;
          const activeVideo = videoRef.current;
          if (
            activeVideo &&
            activeVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
            activeVideo.videoWidth > 0 &&
            activeVideo.videoHeight > 0 &&
            timestamp - lastScanTime >= 140
          ) {
            lastScanTime = timestamp;
            let canvas = canvasRef.current;
            if (!canvas) {
              canvas = document.createElement("canvas");
              canvasRef.current = canvas;
            }
            const maxSide = 960;
            const longest = Math.max(activeVideo.videoWidth, activeVideo.videoHeight);
            const scale = longest > maxSide ? maxSide / longest : 1;
            const width = Math.max(1, Math.round(activeVideo.videoWidth * scale));
            const height = Math.max(1, Math.round(activeVideo.videoHeight * scale));
            if (canvas.width !== width || canvas.height !== height) {
              canvas.width = width;
              canvas.height = height;
            }
            const context = canvas.getContext("2d", { willReadFrequently: true });
            if (context) {
              context.drawImage(activeVideo, 0, 0, width, height);
              const frame = context.getImageData(0, 0, width, height);
              const detected = jsQR(frame.data, frame.width, frame.height, {
                inversionAttempts: "attemptBoth",
              });
              if (detected?.data) {
                setCameraHit({ data: detected.data, version: detected.version });
                toast.success("QR code scanned");
                stopCamera();
                return;
              }
            }
          }
          frameIdRef.current = requestAnimationFrame(tick);
        };
        frameIdRef.current = requestAnimationFrame(tick);
      };

      requestAnimationFrame(() => void attachAndScan());
    } catch (error) {
      if (sessionId !== activeRunRef.current) return;
      stopCamera();
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        setCameraError("Camera permission was denied. Allow camera access in your browser settings and try again.");
      } else if (error instanceof DOMException && error.name === "NotFoundError") {
        setCameraError("No camera was found on this device.");
      } else {
        setCameraError("Could not start the webcam. Make sure no other app is locking the camera.");
      }
    }
  }

  const decodedText =
    source === "camera"
      ? (cameraHit?.data ?? null)
      : props.result?.render === "text"
        ? props.result.text
        : (cameraHit?.data ?? null);

  const parsedPayload = decodedText !== null ? classifyQrPayload(decodedText) : null;
  const resultError = source === "upload" && !decodedText ? props.error : undefined;

  return (
    <Stack className="h-full min-h-0">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5">
        <SegmentedControl
          items={[
            { label: "Upload / Paste", value: "upload" },
            { label: "Live Webcam", value: "camera" },
          ]}
          onValueChange={(next) => setSource(next as ScanSource)}
          value={source}
        />
        <Caption className="text-muted-foreground">
          {source === "upload"
            ? "Drop an image or press Ctrl+V to paste a screenshot"
            : cameraActive
              ? "Point a QR code at your camera — scanning locally"
              : "Camera video stays entirely on this device"}
        </Caption>
      </div>

      <div className="min-h-0 flex-1">
        <SplitStack className="h-full" defaultSize={50} minSize={30} presentation>
          <Stack className="h-full min-h-0">
            <input
              accept={fileInputSpec?.accept}
              aria-label="Upload QR code image"
              className="sr-only"
              disabled={props.disabled}
              onChange={(event) => {
                if (event.currentTarget.files) addFiles(Array.from(event.currentTarget.files));
                event.currentTarget.value = "";
              }}
              ref={fileInputRef}
              tabIndex={-1}
              type="file"
            />

            {source === "upload" ? (
              !activeFile ? (
                <FileIntakeSurface
                  accept={fileInputSpec?.accept}
                  actions={
                    <>
                      <ToolActionButton action="paste" onClick={() => void pasteScreenshot()}>
                        Paste screenshot
                      </ToolActionButton>
                      <ToolActionButton action="upload" onClick={() => fileInputRef.current?.click()}>
                        Choose image
                      </ToolActionButton>
                    </>
                  }
                  className="h-full min-h-64 flex-1"
                  disabled={props.disabled}
                  intakeDescription={fileInputSpec?.dropzoneDescription}
                  intakeIcon={<Upload aria-hidden="true" />}
                  intakeTitle={fileInputSpec?.label ?? "Drop a QR code image"}
                  multiple={false}
                  onFiles={addFiles}
                  title="QR code image"
                />
              ) : (
                <WorkspaceSurface
                  actions={
                    <>
                      <ToolActionButton action="paste" onClick={() => void pasteScreenshot()}>
                        Paste
                      </ToolActionButton>
                      <ToolActionButton action="upload" onClick={() => fileInputRef.current?.click()}>
                        Replace
                      </ToolActionButton>
                      <Button
                        aria-label="Remove image"
                        onClick={() => {
                          setInputIssue("");
                          props.onInputChange({ ...props.input, files: [] });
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
                  contentClassName="gap-3 p-4"
                  meta={formatFileSize(activeFile.size)}
                  purpose="source"
                  scroll="content"
                  title="QR code image"
                >
                  {previewUrl ? (
                    <div className="grid min-h-60 flex-1 place-items-center overflow-hidden rounded-xl border border-border bg-muted/45 p-4">
                      <img alt={activeFile.name} className="max-h-80 max-w-full object-contain" src={previewUrl} />
                    </div>
                  ) : null}
                  <Caption className="truncate text-muted-foreground">{activeFile.name}</Caption>
                </WorkspaceSurface>
              )
            ) : (
              <WorkspaceSurface
                actions={
                  cameraActive ? (
                    <Button onClick={stopCamera} size="xs" type="button" variant="destructive">
                      <CameraOff aria-hidden="true" className="size-3.5" />
                      Stop camera
                    </Button>
                  ) : (
                    <Button disabled={cameraStarting} onClick={() => void startCamera()} size="xs" type="button">
                      <Camera aria-hidden="true" className="size-3.5" />
                      {cameraStarting ? "Starting camera…" : cameraHit ? "Scan again" : "Start camera"}
                    </Button>
                  )
                }
                className="h-full min-h-0 flex-1"
                contentClassName="gap-4 p-4"
                purpose="source"
                title="Live webcam scanner"
              >
                {cameraActive ? (
                  <div className="relative grid min-h-64 flex-1 place-items-center overflow-hidden rounded-xl border border-border bg-muted">
                    <video
                      aria-label="Live webcam QR viewfinder"
                      autoPlay
                      className="size-full max-h-96 object-cover"
                      muted
                      playsInline
                      ref={videoRef}
                    />
                    <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center">
                      <div className="size-48 rounded-2xl border-2 border-primary shadow-sm" />
                    </div>
                  </div>
                ) : (
                  <ContentState
                    action={
                      <Button disabled={cameraStarting} onClick={() => void startCamera()} type="button">
                        <Camera aria-hidden="true" className="size-4" />
                        {cameraStarting ? "Starting camera…" : cameraHit ? "Scan another QR code" : "Start camera"}
                      </Button>
                    }
                    className="min-h-64 flex-1"
                    description="Grant webcam access to scan QR codes in real time. Frames are decoded locally and never leave your browser."
                    icon={<Camera aria-hidden="true" />}
                    state="waiting"
                    title={cameraHit ? "Camera paused after scan" : "Webcam is off"}
                  />
                )}

                {cameraError ? (
                  <Alert variant="destructive">
                    <AlertTitle>Camera unavailable</AlertTitle>
                    <AlertDescription>{cameraError}</AlertDescription>
                  </Alert>
                ) : null}
              </WorkspaceSurface>
            )}

            {inputIssue ? (
              <Alert className="m-3 shrink-0" variant="destructive">
                <AlertTitle>File not added</AlertTitle>
                <AlertDescription>{inputIssue}</AlertDescription>
              </Alert>
            ) : null}
          </Stack>

          <WorkspaceSurface
            actions={
              parsedPayload ? (
                <>
                  {parsedPayload.kind === "url" ? (
                    <Button asChild size="xs" variant="outline">
                      <a href={parsedPayload.href} rel="noopener noreferrer" target="_blank">
                        <ExternalLink aria-hidden="true" className="size-3.5" />
                        Open link
                      </a>
                    </Button>
                  ) : null}
                  <CopyButton content={parsedPayload.raw} label="Copy payload" />
                </>
              ) : null
            }
            className="h-full min-h-0"
            contentClassName="gap-4 p-4"
            purpose="result"
            scroll="content"
            state={props.running ? "loading" : resultError ? "error" : parsedPayload ? "ready" : "empty"}
            stateDescription={
              resultError
                ? resultError
                : "Upload a QR image, press Ctrl+V to paste a screenshot, or start your webcam to decode a QR code."
            }
            stateIcon={<QrCode aria-hidden="true" />}
            stateTitle={resultError ? "No QR code found" : "Waiting for a QR code"}
            title="Decoded payload"
          >
            {parsedPayload ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{parsedPayload.label}</Badge>
                  <Badge variant="secondary">
                    {parsedPayload.raw.length.toLocaleString("en-US")}{" "}
                    {parsedPayload.raw.length === 1 ? "character" : "characters"}
                  </Badge>
                  {source === "camera" && cameraHit ? <Badge variant="secondary">QR v{cameraHit.version}</Badge> : null}
                </div>

                <PayloadDetails payload={parsedPayload} />

                <div className="grid gap-1.5">
                  <Overline className="text-muted-foreground">Raw payload</Overline>
                  <CodeBlock className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-border bg-muted/35 p-3.5 text-sm">
                    {parsedPayload.raw}
                  </CodeBlock>
                </div>
              </>
            ) : null}
          </WorkspaceSurface>
        </SplitStack>
      </div>
    </Stack>
  );
}

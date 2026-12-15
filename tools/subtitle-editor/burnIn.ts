/**
 * Local client-side FFmpeg subtitle export:
 * 1. Soft-subtitled MP4 (`mov_text` lossless mux, toggleable captions in players)
 * 2. Hardcoded Burn-In MP4 (Canvas 2D WYSIWYG PNG overlays + FFmpeg `vf_overlay`, zero external .ttf fonts needed)
 */
import { getLoadedFfmpeg } from "../../lib/tool-framework/media/ffmpeg.ts";
import { DEFAULT_CAPTION_STYLE, serializeSrt, type CaptionStyle, type SubtitleCue } from "./subtitles.ts";

const MAX_OVERLAYS_PER_PASS = 25;
const REFERENCE_HEIGHT = 720;

export interface SubtitleVideoExportOptions {
  readonly videoBytes: Uint8Array;
  readonly inputExt: string;
  readonly cues: readonly SubtitleCue[];
  readonly onProgress?: (ratio: number) => void;
  readonly onStatus?: (message: string) => void;
  readonly signal?: AbortSignal;
}

export interface BurnInVideoExportOptions extends SubtitleVideoExportOptions {
  readonly videoWidth: number;
  readonly videoHeight: number;
  readonly style?: CaptionStyle;
}

export interface OverlayWindow {
  readonly startSec: number;
  readonly endSec: number;
}

export interface OverlayEntry {
  readonly text: string;
  readonly windows: readonly OverlayWindow[];
}

function makeJobId(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function safeExt(ext: string): string {
  return ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "mp4";
}

function formatOverlayTime(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  return safe.toFixed(3);
}

/**
 * Groups cues by identical normalized text so repeated captions share one PNG
 * and emit a single `overlay` filter node with combined `between(...)` windows.
 */
export function groupCueOverlayWindows(cues: readonly SubtitleCue[]): OverlayEntry[] {
  const byText = new Map<string, OverlayWindow[]>();
  const order: string[] = [];

  for (const cue of cues) {
    const text = cue.text.replace(/\r\n?/g, "\n").trim();
    if (!text || cue.endMs <= cue.startMs) continue;
    const window: OverlayWindow = {
      startSec: Math.max(0, cue.startMs) / 1000,
      endSec: Math.max(0, cue.endMs) / 1000,
    };
    const existing = byText.get(text);
    if (existing) {
      existing.push(window);
    } else {
      byText.set(text, [window]);
      order.push(text);
    }
  }

  return order.map((text) => ({
    text,
    windows: byText.get(text) ?? [],
  }));
}

/**
 * Builds an FFmpeg `filter_complex` chain for `entries` where input `0:v` is the
 * video stream and inputs `1:v` .. `N:v` are full-frame transparent caption PNGs.
 */
export function buildOverlayFilterGraph(entries: readonly OverlayEntry[]): {
  readonly filterComplex: string;
  readonly outputLabel: string;
} {
  if (entries.length === 0) {
    return { filterComplex: "", outputLabel: "0:v" };
  }

  const chains: string[] = [];
  let prevLabel = "0:v";

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const enableExpr = entry.windows
      .map((win) => `between(t,${formatOverlayTime(win.startSec)},${formatOverlayTime(win.endSec)})`)
      .join("+");
    const nextLabel = `v${i + 1}`;
    chains.push(`[${prevLabel}][${i + 1}:v]overlay=0:0:eof_action=pass:enable='${enableExpr}'[${nextLabel}]`);
    prevLabel = nextLabel;
  }

  return {
    filterComplex: chains.join(";"),
    outputLabel: `[${prevLabel}]`,
  };
}

function parseCssColorToRgba(color: string, overrideAlpha?: number): string {
  const trimmed = color.trim();
  const alphaClamp = (value: number) => Math.max(0, Math.min(1, value));

  const hex3 = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (hex3) {
    const [r, g, b] = hex3[1].split("").map((ch) => parseInt(ch + ch, 16));
    const a = overrideAlpha !== undefined ? alphaClamp(overrideAlpha) : 1;
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  const hex6 = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hex6) {
    const r = parseInt(hex6[1].slice(0, 2), 16);
    const g = parseInt(hex6[1].slice(2, 4), 16);
    const b = parseInt(hex6[1].slice(4, 6), 16);
    const a = overrideAlpha !== undefined ? alphaClamp(overrideAlpha) : 1;
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  const hex8 = /^#([0-9a-f]{8})$/i.exec(trimmed);
  if (hex8) {
    const r = parseInt(hex8[1].slice(0, 2), 16);
    const g = parseInt(hex8[1].slice(2, 4), 16);
    const b = parseInt(hex8[1].slice(4, 6), 16);
    const parsedA = parseInt(hex8[1].slice(6, 8), 16) / 255;
    const a = overrideAlpha !== undefined ? alphaClamp(overrideAlpha) : parsedA;
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  const rgbMatch = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:\s*[/,]\s*([\d.]+%?))?\s*\)$/i.exec(trimmed);
  if (rgbMatch) {
    const r = Math.min(255, Number(rgbMatch[1]));
    const g = Math.min(255, Number(rgbMatch[2]));
    const b = Math.min(255, Number(rgbMatch[3]));
    let parsedA = 1;
    if (rgbMatch[4]) {
      parsedA = rgbMatch[4].endsWith("%") ? parseFloat(rgbMatch[4]) / 100 : parseFloat(rgbMatch[4]);
    }
    const a = overrideAlpha !== undefined ? alphaClamp(overrideAlpha) : alphaClamp(parsedA);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  return trimmed || "rgba(0, 0, 0, 0.72)";
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapLineToCanvasWidth(ctx: CanvasRenderingContext2D, line: string, maxWidth: number): string[] {
  if (!line || ctx.measureText(line).width <= maxWidth) return [line];
  const words = line.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [line];

  const wrapped: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && ctx.measureText(candidate).width > maxWidth) {
      wrapped.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) wrapped.push(current);
  return wrapped;
}

/**
 * Renders a single styled caption cue onto a full-frame transparent PNG matching the
 * target video's exact pixel dimensions. Supports multi-line text, Unicode, and emoji.
 */
export async function renderCaptionOverlayPng(
  text: string,
  width: number,
  height: number,
  style: CaptionStyle = DEFAULT_CAPTION_STYLE,
): Promise<Uint8Array> {
  if (typeof document === "undefined") {
    throw new Error("Canvas caption rendering is only available in a browser tab.");
  }

  const safeW = Math.max(64, Math.round(width));
  const safeH = Math.max(64, Math.round(height));
  const scale = safeH / REFERENCE_HEIGHT;

  const canvas = document.createElement("canvas");
  canvas.width = safeW;
  canvas.height = safeH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize Canvas 2D context for caption burn-in.");
  }

  const fontSize = Math.max(12, Math.round(style.fontSize * scale));
  const lineHeight = Math.round(fontSize * 1.32);
  const padX = Math.round(fontSize * 0.55);
  const padY = Math.round(fontSize * 0.3);
  const borderRadius = Math.round(fontSize * 0.28);
  const margin = Math.max(8, Math.round(style.marginPx * scale));
  const maxTextWidth = Math.max(80, safeW * 0.88 - padX * 2);

  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const rawLines = text.replace(/\r\n?/g, "\n").split("\n");
  const lines = rawLines.flatMap((line) => wrapLineToCanvasWidth(ctx, line.trim(), maxTextWidth)).filter(Boolean);
  if (lines.length === 0) {
    return canvasToPngBytes(canvas);
  }

  const widestLine = lines.reduce((max, line) => Math.max(max, ctx.measureText(line).width), 0);
  const boxWidth = Math.min(safeW - Math.round(safeW * 0.06), Math.ceil(widestLine + padX * 2));
  const boxHeight = Math.ceil(lines.length * lineHeight + padY * 2);
  const boxX = Math.round((safeW - boxWidth) / 2);

  let boxY: number;
  if (style.position === "top") {
    boxY = margin;
  } else if (style.position === "center") {
    boxY = Math.round((safeH - boxHeight) / 2);
  } else {
    boxY = Math.max(8, safeH - margin - boxHeight);
  }

  const opacity = Math.max(0, Math.min(100, style.backgroundOpacity)) / 100;
  if (opacity > 0.005) {
    ctx.save();
    ctx.fillStyle = parseCssColorToRgba(style.backgroundColor, opacity);
    drawRoundedRect(ctx, boxX, boxY, boxWidth, boxHeight, borderRadius);
    ctx.fill();
    ctx.restore();
  }

  const centerX = safeW / 2;
  const firstLineCenterY = boxY + padY + lineHeight / 2;

  ctx.save();
  if (style.shadow) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
    ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.18));
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(1, Math.round(fontSize * 0.06));
  }

  for (let i = 0; i < lines.length; i += 1) {
    const y = firstLineCenterY + i * lineHeight;
    if (style.outline) {
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.14));
      ctx.strokeStyle = "rgba(0, 0, 0, 0.92)";
      ctx.strokeText(lines[i], centerX, y);
    }
    ctx.fillStyle = parseCssColorToRgba(style.textColor);
    ctx.fillText(lines[i], centerX, y);
  }
  ctx.restore();

  return canvasToPngBytes(canvas);
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("Could not encode caption overlay PNG."));
    }, "image/png");
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Export Path 1: Soft-Subtitled MP4 (`mov_text`).
 * Performs fast lossless stream copy for MP4/MOV inputs, and cleanly transcodes
 * incompatible containers (e.g. WebM VP9/Opus) to MP4 with toggleable `mov_text` captions.
 */
export async function muxSoftSubtitlesMp4(options: SubtitleVideoExportOptions): Promise<Uint8Array> {
  options.signal?.throwIfAborted();
  const ffmpeg = await getLoadedFfmpeg(options.onStatus);
  options.signal?.throwIfAborted();

  const id = makeJobId();
  const ext = safeExt(options.inputExt);
  const inputPath = `sub_in_${id}.${ext}`;
  const srtPath = `sub_track_${id}.srt`;
  const outputPath = `sub_soft_${id}.mp4`;

  const srtBytes = new TextEncoder().encode(serializeSrt(options.cues));
  const progressHandler = ({ progress }: { progress: number }) => {
    if (Number.isFinite(progress)) {
      options.onProgress?.(Math.max(0, Math.min(1, progress)));
    }
  };

  ffmpeg.on("progress", progressHandler);
  try {
    options.onStatus?.("Preparing video and subtitle track…");
    await ffmpeg.writeFile(inputPath, options.videoBytes);
    await ffmpeg.writeFile(srtPath, srtBytes);
    options.signal?.throwIfAborted();

    options.onStatus?.("Muxing toggleable MP4 subtitle track…");
    const copyArgs = [
      "-i",
      inputPath,
      "-sub_charenc",
      "UTF-8",
      "-i",
      srtPath,
      "-map",
      "0:v",
      "-map",
      "0:a?",
      "-map",
      "1:0",
      "-c:v",
      "copy",
      "-c:a",
      "copy",
      "-c:s",
      "mov_text",
      "-metadata:s:s:0",
      "language=eng",
      "-movflags",
      "+faststart",
      outputPath,
    ];

    let exitCode = await ffmpeg.exec(copyArgs, undefined, { signal: options.signal });
    options.signal?.throwIfAborted();

    if (exitCode !== 0) {
      // Fallback for WebM or codecs that cannot stream-copy raw into MP4 container
      options.onStatus?.("Converting stream into MP4 with soft captions…");
      await ffmpeg.deleteFile(outputPath).catch(() => {});
      const transcodeArgs = [
        "-i",
        inputPath,
        "-sub_charenc",
        "UTF-8",
        "-i",
        srtPath,
        "-map",
        "0:v",
        "-map",
        "0:a?",
        "-map",
        "1:0",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "22",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-c:s",
        "mov_text",
        "-metadata:s:s:0",
        "language=eng",
        "-movflags",
        "+faststart",
        outputPath,
      ];
      exitCode = await ffmpeg.exec(transcodeArgs, undefined, { signal: options.signal });
      options.signal?.throwIfAborted();
    }

    if (exitCode !== 0) {
      throw new Error(`Could not mux soft subtitles into MP4 (exit code ${exitCode}).`);
    }

    const output = await ffmpeg.readFile(outputPath);
    if (!(output instanceof Uint8Array) || output.byteLength === 0) {
      throw new Error("Soft-subtitle export produced an empty file.");
    }
    options.onProgress?.(1);
    return output;
  } finally {
    ffmpeg.off("progress", progressHandler);
    await Promise.allSettled([ffmpeg.deleteFile(inputPath), ffmpeg.deleteFile(srtPath), ffmpeg.deleteFile(outputPath)]);
  }
}

/**
 * Export Path 2: Hardcoded Burn-In MP4 (pixel-exact WYSIWYG via Canvas 2D PNG overlays + FFmpeg `vf_overlay`).
 * Works completely offline with zero external `.ttf` fonts in FFmpeg WASM VFS.
 */
export async function burnInSubtitlesMp4(options: BurnInVideoExportOptions): Promise<Uint8Array> {
  options.signal?.throwIfAborted();
  const style = options.style ?? DEFAULT_CAPTION_STYLE;
  const entries = groupCueOverlayWindows(options.cues);
  if (entries.length === 0) {
    throw new Error("Add at least one non-empty subtitle cue before burning captions into video.");
  }

  const ffmpeg = await getLoadedFfmpeg(options.onStatus);
  options.signal?.throwIfAborted();

  const id = makeJobId();
  const ext = safeExt(options.inputExt);
  const needsAacAudio = ext === "webm";
  const tempFiles = new Set<string>();

  const chunks: OverlayEntry[][] = [];
  for (let i = 0; i < entries.length; i += MAX_OVERLAYS_PER_PASS) {
    chunks.push(entries.slice(i, i + MAX_OVERLAYS_PER_PASS));
  }

  // Reserve 0..18% progress for Canvas PNG rendering and 18..100% for FFmpeg pass(es)
  const renderWeight = 0.18;
  const encodeWeight = 1 - renderWeight;

  try {
    options.onStatus?.(`Rendering ${entries.length} styled caption overlays…`);
    const renderedPngs: Uint8Array[] = [];
    for (let i = 0; i < entries.length; i += 1) {
      options.signal?.throwIfAborted();
      const png = await renderCaptionOverlayPng(entries[i].text, options.videoWidth, options.videoHeight, style);
      renderedPngs.push(png);
      options.onProgress?.(((i + 1) / entries.length) * renderWeight);
    }

    let currentInputPath = `burn_in_${id}.${ext}`;
    await ffmpeg.writeFile(currentInputPath, options.videoBytes);
    tempFiles.add(currentInputPath);

    let pngOffset = 0;
    for (let passIndex = 0; passIndex < chunks.length; passIndex += 1) {
      options.signal?.throwIfAborted();
      const chunk = chunks[passIndex];
      const isLastPass = passIndex === chunks.length - 1;
      const passOutputPath = `burn_out_${id}_p${passIndex}.mp4`;
      const passPngPaths: string[] = [];

      for (let j = 0; j < chunk.length; j += 1) {
        const pngPath = `burn_ov_${id}_${passIndex}_${j}.png`;
        await ffmpeg.writeFile(pngPath, renderedPngs[pngOffset + j]);
        tempFiles.add(pngPath);
        passPngPaths.push(pngPath);
      }
      pngOffset += chunk.length;

      const { filterComplex, outputLabel } = buildOverlayFilterGraph(chunk);
      const args: string[] = ["-i", currentInputPath];
      for (const pngPath of passPngPaths) {
        args.push("-i", pngPath);
      }

      const audioArgs = passIndex === 0 && needsAacAudio ? ["-c:a", "aac", "-b:a", "192k"] : ["-c:a", "copy"];

      args.push(
        "-filter_complex",
        filterComplex,
        "-map",
        outputLabel,
        "-map",
        "0:a?",
        "-c:v",
        "libx264",
        "-preset",
        isLastPass ? "veryfast" : "ultrafast",
        "-crf",
        isLastPass ? "22" : "18",
        "-pix_fmt",
        "yuv420p",
        ...audioArgs,
        "-movflags",
        "+faststart",
        passOutputPath,
      );

      const passLabel =
        chunks.length > 1
          ? `Burning captions into MP4 (pass ${passIndex + 1} of ${chunks.length})…`
          : "Burning styled captions into MP4…";
      options.onStatus?.(passLabel);

      const passBase = renderWeight + (passIndex / chunks.length) * encodeWeight;
      const passSpan = encodeWeight / chunks.length;

      const progressHandler = ({ progress }: { progress: number }) => {
        if (Number.isFinite(progress)) {
          const clamped = Math.max(0, Math.min(1, progress));
          options.onProgress?.(Math.min(0.99, passBase + clamped * passSpan));
        }
      };

      ffmpeg.on("progress", progressHandler);
      let exitCode: number;
      try {
        exitCode = await ffmpeg.exec(args, undefined, { signal: options.signal });
      } finally {
        ffmpeg.off("progress", progressHandler);
      }

      options.signal?.throwIfAborted();
      tempFiles.add(passOutputPath);

      // Clean up PNGs and previous pass input immediately to keep WASM memory low
      await Promise.allSettled([...passPngPaths.map((p) => ffmpeg.deleteFile(p)), ffmpeg.deleteFile(currentInputPath)]);
      for (const p of passPngPaths) tempFiles.delete(p);
      tempFiles.delete(currentInputPath);

      if (exitCode !== 0) {
        throw new Error(`Caption burn-in failed with exit code ${exitCode}.`);
      }

      currentInputPath = passOutputPath;
    }

    const output = await ffmpeg.readFile(currentInputPath);
    if (!(output instanceof Uint8Array) || output.byteLength === 0) {
      throw new Error("Caption burn-in produced an empty MP4 file.");
    }
    options.onProgress?.(1);
    return output;
  } finally {
    await Promise.allSettled([...tempFiles].map((file) => ffmpeg.deleteFile(file)));
  }
}

export type BlurMode = "blur" | "pixelate" | "solid";

export interface BlurRegion {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface BlurRenderOptions {
  readonly mode: BlurMode;
  readonly intensity: number;
  readonly fillColor: string;
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
}

const MIN_REGION_SPAN = 0.002;
const MAX_REGIONS = 200;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function roundNormalized(value: number): number {
  return Math.round(value * 100_000) / 100_000;
}

export function normalizeBlurMode(value: unknown): BlurMode {
  return value === "pixelate" || value === "solid" ? value : "blur";
}

export function normalizeBlurIntensity(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 16;
  return Math.round(clamp(value, 4, 40));
}

export function normalizeFillColor(value: unknown): string {
  if (typeof value !== "string") return "#000000";
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return "#000000";
}

export function clampRegion(candidate: BlurRegion): BlurRegion | null {
  if (
    !Number.isFinite(candidate.x) ||
    !Number.isFinite(candidate.y) ||
    !Number.isFinite(candidate.w) ||
    !Number.isFinite(candidate.h)
  ) {
    return null;
  }
  const x1 = clamp(Math.min(candidate.x, candidate.x + candidate.w), 0, 1);
  const y1 = clamp(Math.min(candidate.y, candidate.y + candidate.h), 0, 1);
  const x2 = clamp(Math.max(candidate.x, candidate.x + candidate.w), 0, 1);
  const y2 = clamp(Math.max(candidate.y, candidate.y + candidate.h), 0, 1);
  const w = x2 - x1;
  const h = y2 - y1;
  if (w < MIN_REGION_SPAN || h < MIN_REGION_SPAN) return null;
  return {
    x: roundNormalized(x1),
    y: roundNormalized(y1),
    w: roundNormalized(w),
    h: roundNormalized(h),
  };
}

export function parseBlurRegions(raw: unknown): BlurRegion[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const regions: BlurRegion[] = [];
  for (const entry of parsed) {
    if (regions.length >= MAX_REGIONS) break;
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const normalized = clampRegion({
      x: Number(record.x),
      y: Number(record.y),
      w: Number(record.w),
      h: Number(record.h),
    });
    if (normalized) regions.push(normalized);
  }
  return regions;
}

export function serializeBlurRegions(regions: readonly BlurRegion[]): string {
  const clean = regions.slice(0, MAX_REGIONS).map((region) => ({
    x: roundNormalized(region.x),
    y: roundNormalized(region.y),
    w: roundNormalized(region.w),
    h: roundNormalized(region.h),
  }));
  return JSON.stringify(clean);
}

/** Multi-pass separable box blur fallback when Canvas 2D `filter` is unavailable. */
function boxBlurImageData(data: Uint8ClampedArray, width: number, height: number, radius: number): void {
  const r = Math.max(1, Math.min(radius, 64));
  const temp = new Uint8ClampedArray(data.length);
  const windowSize = r * 2 + 1;

  for (let pass = 0; pass < 3; pass += 1) {
    // Horizontal pass.
    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * width * 4;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      for (let k = -r; k <= r; k += 1) {
        const x = clamp(k, 0, width - 1);
        const idx = rowOffset + x * 4;
        sumR += data[idx];
        sumG += data[idx + 1];
        sumB += data[idx + 2];
        sumA += data[idx + 3];
      }
      for (let x = 0; x < width; x += 1) {
        const out = rowOffset + x * 4;
        temp[out] = Math.round(sumR / windowSize);
        temp[out + 1] = Math.round(sumG / windowSize);
        temp[out + 2] = Math.round(sumB / windowSize);
        temp[out + 3] = Math.round(sumA / windowSize);
        const removeIdx = rowOffset + clamp(x - r, 0, width - 1) * 4;
        const addIdx = rowOffset + clamp(x + r + 1, 0, width - 1) * 4;
        sumR += data[addIdx] - data[removeIdx];
        sumG += data[addIdx + 1] - data[removeIdx + 1];
        sumB += data[addIdx + 2] - data[removeIdx + 2];
        sumA += data[addIdx + 3] - data[removeIdx + 3];
      }
    }
    // Vertical pass.
    for (let x = 0; x < width; x += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      for (let k = -r; k <= r; k += 1) {
        const y = clamp(k, 0, height - 1);
        const idx = (y * width + x) * 4;
        sumR += temp[idx];
        sumG += temp[idx + 1];
        sumB += temp[idx + 2];
        sumA += temp[idx + 3];
      }
      for (let y = 0; y < height; y += 1) {
        const out = (y * width + x) * 4;
        data[out] = Math.round(sumR / windowSize);
        data[out + 1] = Math.round(sumG / windowSize);
        data[out + 2] = Math.round(sumB / windowSize);
        data[out + 3] = Math.round(sumA / windowSize);
        const removeIdx = (clamp(y - r, 0, height - 1) * width + x) * 4;
        const addIdx = (clamp(y + r + 1, 0, height - 1) * width + x) * 4;
        sumR += temp[addIdx] - temp[removeIdx];
        sumG += temp[addIdx + 1] - temp[removeIdx + 1];
        sumB += temp[addIdx + 2] - temp[removeIdx + 2];
        sumA += temp[addIdx + 3] - temp[removeIdx + 3];
      }
    }
  }
}

function createTempCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  return canvas;
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 1;
  canvas.height = 1;
}

/**
 * Renders the source image onto `context` and burns every redaction region into
 * the canvas pixels. Scales blur radius and mosaic block size identically across
 * preview and full-resolution export canvases so WYSIWYG matches the download.
 */
export function applyBlurRegions(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  width: number,
  height: number,
  regions: readonly BlurRegion[],
  options: BlurRenderOptions,
): void {
  context.clearRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.drawImage(source, 0, 0, width, height);

  if (regions.length === 0) return;

  const naturalWidth = options.naturalWidth ?? width;
  const naturalHeight = options.naturalHeight ?? height;
  const naturalLongest = Math.max(naturalWidth, naturalHeight, 1);
  // Reference scale: intensity 4..40 feels right on a ~1000px image and scales up for 4K photos.
  const naturalScale = Math.max(1, naturalLongest / 1000);
  const displayScale = width / Math.max(1, naturalWidth);
  const effectiveStrength = Math.max(2, Math.round(options.intensity * naturalScale * displayScale));
  const mode = options.mode;
  const fillColor = normalizeFillColor(options.fillColor);

  for (const region of regions) {
    const rx = clamp(Math.floor(region.x * width), 0, width - 1);
    const ry = clamp(Math.floor(region.y * height), 0, height - 1);
    const rx2 = clamp(Math.ceil((region.x + region.w) * width), rx + 1, width);
    const ry2 = clamp(Math.ceil((region.y + region.h) * height), ry + 1, height);
    const rw = rx2 - rx;
    const rh = ry2 - ry;
    if (rw < 1 || rh < 1) continue;

    if (mode === "solid") {
      context.save();
      context.fillStyle = fillColor;
      context.fillRect(rx, ry, rw, rh);
      context.restore();
      continue;
    }

    if (mode === "pixelate") {
      const blockSize = Math.max(2, effectiveStrength);
      const smallWidth = Math.max(1, Math.round(rw / blockSize));
      const smallHeight = Math.max(1, Math.round(rh / blockSize));
      const sample = createTempCanvas(smallWidth, smallHeight);
      try {
        const sampleCtx = sample.getContext("2d");
        if (!sampleCtx) continue;
        sampleCtx.imageSmoothingEnabled = true;
        sampleCtx.drawImage(context.canvas, rx, ry, rw, rh, 0, 0, smallWidth, smallHeight);
        context.save();
        context.imageSmoothingEnabled = false;
        context.drawImage(sample, 0, 0, smallWidth, smallHeight, rx, ry, rw, rh);
        context.restore();
      } finally {
        releaseCanvas(sample);
      }
      continue;
    }

    // Gaussian blur mode: crop with edge padding so boundary pixels never bleed transparent black.
    const radius = Math.max(2, effectiveStrength);
    const pad = Math.min(Math.ceil(radius * 2), Math.max(width, height));
    const sx = Math.max(0, rx - pad);
    const sy = Math.max(0, ry - pad);
    const sx2 = Math.min(width, rx2 + pad);
    const sy2 = Math.min(height, ry2 + pad);
    const sw = sx2 - sx;
    const sh = sy2 - sy;

    const patch = createTempCanvas(sw, sh);
    const blurred = createTempCanvas(sw, sh);
    try {
      const patchCtx = patch.getContext("2d");
      const blurCtx = blurred.getContext("2d");
      if (!patchCtx || !blurCtx) continue;

      patchCtx.drawImage(context.canvas, sx, sy, sw, sh, 0, 0, sw, sh);

      let usedNativeFilter = false;
      if ("filter" in blurCtx) {
        blurCtx.filter = `blur(${radius}px)`;
        if (blurCtx.filter === `blur(${radius}px)`) {
          blurCtx.drawImage(patch, 0, 0);
          blurCtx.filter = "none";
          usedNativeFilter = true;
        }
      }

      if (!usedNativeFilter) {
        const imageData = patchCtx.getImageData(0, 0, sw, sh);
        boxBlurImageData(imageData.data, sw, sh, radius);
        blurCtx.putImageData(imageData, 0, 0);
      }

      context.save();
      context.beginPath();
      context.rect(rx, ry, rw, rh);
      context.clip();
      context.drawImage(blurred, sx, sy);
      context.restore();
    } finally {
      releaseCanvas(patch);
      releaseCanvas(blurred);
    }
  }
}

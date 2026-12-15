import {
  clampNumber,
  computeCanvasLayout,
  estimateTextPillSize,
  getBackdropPreset,
  getTiltRadians,
  type Annotation,
  type ArrowAnnotation,
  type BoxAnnotation,
  type CanvasLayout,
  type ExportFormat,
  type ExportScale,
  type PixelRect,
  type RedactAnnotation,
  type SpotlightAnnotation,
  type StepAnnotation,
  type StudioState,
  type TextAnnotation,
} from "./model.ts";

export interface RenderOptions {
  readonly scale?: ExportScale;
  readonly selectedId?: string | null;
  readonly draftAnnotation?: Annotation | null;
  readonly showSelectionOverlay?: boolean;
}

type CornerRadii = readonly [number, number, number, number];

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | CornerRadii,
): void {
  const [rawTl, rawTr, rawBr, rawBl] = typeof radii === "number" ? [radii, radii, radii, radii] : radii;
  const maxR = Math.max(0, Math.min(w / 2, h / 2));
  const tl = Math.min(Math.max(0, rawTl), maxR);
  const tr = Math.min(Math.max(0, rawTr), maxR);
  const br = Math.min(Math.max(0, rawBr), maxR);
  const bl = Math.min(Math.max(0, rawBl), maxR);

  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
  ctx.lineTo(x + w, y + h - br);
  if (br > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
  ctx.lineTo(x + bl, y + h);
  if (bl > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
  ctx.lineTo(x, y + tl);
  if (tl > 0) ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

function drawBackdrop(ctx: CanvasRenderingContext2D, state: StudioState, width: number, height: number): void {
  const { backdrop } = state;
  ctx.clearRect(0, 0, width, height);

  if (backdrop.kind === "transparent") return;

  if (backdrop.kind === "solid") {
    ctx.fillStyle = backdrop.color || "#0f172a";
    ctx.fillRect(0, 0, width, height);
    return;
  }

  const preset = getBackdropPreset(backdrop.presetId);
  const rad = ((preset.angle - 90) * Math.PI) / 180;
  const cx = width / 2;
  const cy = height / 2;
  const halfDiag = Math.hypot(width, height) / 2;
  const x0 = cx - Math.cos(rad) * halfDiag;
  const y0 = cy - Math.sin(rad) * halfDiag;
  const x1 = cx + Math.cos(rad) * halfDiag;
  const y1 = cy + Math.sin(rad) * halfDiag;

  const linear = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const stop of preset.stops) {
    linear.addColorStop(stop.offset, stop.color);
  }
  ctx.fillStyle = linear;
  ctx.fillRect(0, 0, width, height);

  if (preset.meshBlobs) {
    const maxDim = Math.max(width, height);
    for (const blob of preset.meshBlobs) {
      const bx = blob.x * width;
      const by = blob.y * height;
      const br = blob.radius * maxDim;
      const radial = ctx.createRadialGradient(bx, by, 0, bx, by, br);
      radial.addColorStop(0, blob.color);
      radial.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = radial;
      ctx.fillRect(0, 0, width, height);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Pixel-Destructive Redaction                                               */
/* -------------------------------------------------------------------------- */

function pixelateImageData(
  data: Uint8ClampedArray,
  imgWidth: number,
  imgHeight: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  blockSize: number,
): void {
  const step = Math.max(4, Math.round(blockSize));
  const endX = Math.min(imgWidth, rx + rw);
  const endY = Math.min(imgHeight, ry + rh);

  for (let by = ry; by < endY; by += step) {
    const tileEndY = Math.min(endY, by + step);
    for (let bx = rx; bx < endX; bx += step) {
      const tileEndX = Math.min(endX, bx + step);
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let count = 0;

      for (let py = by; py < tileEndY; py += 1) {
        let offset = (py * imgWidth + bx) * 4;
        for (let px = bx; px < tileEndX; px += 1) {
          rSum += data[offset];
          gSum += data[offset + 1];
          bSum += data[offset + 2];
          aSum += data[offset + 3];
          count += 1;
          offset += 4;
        }
      }

      if (count === 0) continue;
      const rAvg = Math.round(rSum / count);
      const gAvg = Math.round(gSum / count);
      const bAvg = Math.round(bSum / count);
      const aAvg = Math.round(aSum / count);

      for (let py = by; py < tileEndY; py += 1) {
        let offset = (py * imgWidth + bx) * 4;
        for (let px = bx; px < tileEndX; px += 1) {
          data[offset] = rAvg;
          data[offset + 1] = gAvg;
          data[offset + 2] = bAvg;
          data[offset + 3] = aAvg;
          offset += 4;
        }
      }
    }
  }
}

function blurImageDataRegion(
  data: Uint8ClampedArray,
  imgWidth: number,
  imgHeight: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  radius: number,
): void {
  const x0 = Math.max(0, rx);
  const y0 = Math.max(0, ry);
  const x1 = Math.min(imgWidth, rx + rw);
  const y1 = Math.min(imgHeight, ry + rh);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 1 || h <= 1) return;

  const r = Math.max(2, Math.min(48, Math.round(radius)));
  const src = new Uint8ClampedArray(w * h * 4);
  const tmp = new Uint8ClampedArray(w * h * 4);

  for (let y = 0; y < h; y += 1) {
    const srcStart = ((y0 + y) * imgWidth + x0) * 4;
    src.set(data.subarray(srcStart, srcStart + w * 4), y * w * 4);
  }

  // 3-pass separable box blur closely approximates Gaussian blur and irreversibly destroys text.
  for (let pass = 0; pass < 3; pass += 1) {
    // Horizontal pass: src -> tmp
    const windowSize = r * 2 + 1;
    for (let y = 0; y < h; y += 1) {
      const rowOffset = y * w * 4;
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (let dx = -r; dx <= r; dx += 1) {
        const sx = Math.max(0, Math.min(w - 1, dx));
        const idx = rowOffset + sx * 4;
        rAcc += src[idx];
        gAcc += src[idx + 1];
        bAcc += src[idx + 2];
        aAcc += src[idx + 3];
      }

      for (let x = 0; x < w; x += 1) {
        const dstIdx = rowOffset + x * 4;
        tmp[dstIdx] = Math.round(rAcc / windowSize);
        tmp[dstIdx + 1] = Math.round(gAcc / windowSize);
        tmp[dstIdx + 2] = Math.round(bAcc / windowSize);
        tmp[dstIdx + 3] = Math.round(aAcc / windowSize);

        const removeX = Math.max(0, Math.min(w - 1, x - r));
        const addX = Math.max(0, Math.min(w - 1, x + r + 1));
        const remIdx = rowOffset + removeX * 4;
        const addIdx = rowOffset + addX * 4;
        rAcc += src[addIdx] - src[remIdx];
        gAcc += src[addIdx + 1] - src[remIdx + 1];
        bAcc += src[addIdx + 2] - src[remIdx + 2];
        aAcc += src[addIdx + 3] - src[remIdx + 3];
      }
    }

    // Vertical pass: tmp -> src
    for (let x = 0; x < w; x += 1) {
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (let dy = -r; dy <= r; dy += 1) {
        const sy = Math.max(0, Math.min(h - 1, dy));
        const idx = (sy * w + x) * 4;
        rAcc += tmp[idx];
        gAcc += tmp[idx + 1];
        bAcc += tmp[idx + 2];
        aAcc += tmp[idx + 3];
      }

      for (let y = 0; y < h; y += 1) {
        const dstIdx = (y * w + x) * 4;
        src[dstIdx] = Math.round(rAcc / windowSize);
        src[dstIdx + 1] = Math.round(gAcc / windowSize);
        src[dstIdx + 2] = Math.round(bAcc / windowSize);
        src[dstIdx + 3] = Math.round(aAcc / windowSize);

        const removeY = Math.max(0, Math.min(h - 1, y - r));
        const addY = Math.max(0, Math.min(h - 1, y + r + 1));
        const remIdx = (removeY * w + x) * 4;
        const addIdx = (addY * w + x) * 4;
        rAcc += tmp[addIdx] - tmp[remIdx];
        gAcc += tmp[addIdx + 1] - tmp[remIdx + 1];
        bAcc += tmp[addIdx + 2] - tmp[remIdx + 2];
        aAcc += tmp[addIdx + 3] - tmp[remIdx + 3];
      }
    }
  }

  for (let y = 0; y < h; y += 1) {
    const dstStart = ((y0 + y) * imgWidth + x0) * 4;
    data.set(src.subarray(y * w * 4, (y + 1) * w * 4), dstStart);
  }
}

function buildRedactedScreenshotCanvas(
  sourceImage: CanvasImageSource,
  imageRect: PixelRect,
  redactions: readonly RedactAnnotation[],
  scale: ExportScale,
): HTMLCanvasElement {
  const bufW = Math.max(1, Math.round(imageRect.width * scale));
  const bufH = Math.max(1, Math.round(imageRect.height * scale));
  const buffer = document.createElement("canvas");
  buffer.width = bufW;
  buffer.height = bufH;
  const bctx = buffer.getContext("2d", { willReadFrequently: redactions.length > 0 });
  if (!bctx) return buffer;

  bctx.imageSmoothingEnabled = true;
  bctx.imageSmoothingQuality = "high";
  bctx.drawImage(sourceImage, 0, 0, bufW, bufH);

  if (redactions.length === 0) return buffer;

  const pixelRedactions = redactions.filter((r) => r.mode === "pixelate" || r.mode === "blur");
  if (pixelRedactions.length > 0) {
    const imageData = bctx.getImageData(0, 0, bufW, bufH);
    for (const item of pixelRedactions) {
      const rx = Math.max(0, Math.floor(item.x * bufW));
      const ry = Math.max(0, Math.floor(item.y * bufH));
      const rw = Math.min(bufW - rx, Math.ceil(item.w * bufW));
      const rh = Math.min(bufH - ry, Math.ceil(item.h * bufH));
      if (rw <= 1 || rh <= 1) continue;

      if (item.mode === "pixelate") {
        pixelateImageData(imageData.data, bufW, bufH, rx, ry, rw, rh, item.strength * scale);
      } else {
        blurImageDataRegion(imageData.data, bufW, bufH, rx, ry, rw, rh, item.strength * scale * 0.7);
      }
    }
    bctx.putImageData(imageData, 0, 0);
  }

  for (const item of redactions) {
    if (item.mode !== "solid") continue;
    const rx = Math.floor(item.x * bufW);
    const ry = Math.floor(item.y * bufH);
    const rw = Math.ceil(item.w * bufW);
    const rh = Math.ceil(item.h * bufH);
    if (rw <= 0 || rh <= 0) continue;
    bctx.fillStyle = item.color || "#0f172a";
    bctx.fillRect(rx, ry, rw, rh);
  }

  return buffer;
}

/* -------------------------------------------------------------------------- */
/*  Frame Chrome                                                              */
/* -------------------------------------------------------------------------- */

function drawFrameBaseAndShadow(
  ctx: CanvasRenderingContext2D,
  state: StudioState,
  layout: CanvasLayout,
  outerRadius: number,
): void {
  const { frameRect } = layout;

  ctx.save();
  if (state.shadow === "soft") {
    ctx.shadowColor = "rgba(15, 23, 42, 0.24)";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 14;
  } else if (state.shadow === "deep") {
    ctx.shadowColor = "rgba(15, 23, 42, 0.42)";
    ctx.shadowBlur = 64;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 28;
  }

  traceRoundedRect(ctx, frameRect.x, frameRect.y, frameRect.width, frameRect.height, outerRadius);
  if (state.frame === "macos-dark" || state.frame === "phone") {
    ctx.fillStyle = "#0f172a";
  } else if (state.frame === "macos-light" || state.frame === "browser") {
    ctx.fillStyle = "#ffffff";
  } else {
    ctx.fillStyle = "#ffffff";
  }
  ctx.fill();
  ctx.restore();
}

function drawFrameChrome(
  ctx: CanvasRenderingContext2D,
  state: StudioState,
  layout: CanvasLayout,
  outerRadius: number,
): void {
  const { frameRect, chromeTop, chromeBottom, chromeSide } = layout;
  const { frame } = state;
  if (frame === "none") return;

  ctx.save();
  traceRoundedRect(ctx, frameRect.x, frameRect.y, frameRect.width, frameRect.height, outerRadius);
  ctx.clip();

  if (frame === "macos-light" || frame === "macos-dark") {
    const isDark = frame === "macos-dark";
    const barGrad = ctx.createLinearGradient(frameRect.x, frameRect.y, frameRect.x, frameRect.y + chromeTop);
    if (isDark) {
      barGrad.addColorStop(0, "#1e293b");
      barGrad.addColorStop(1, "#162033");
    } else {
      barGrad.addColorStop(0, "#f8fafc");
      barGrad.addColorStop(1, "#eef2f7");
    }
    ctx.fillStyle = barGrad;
    ctx.fillRect(frameRect.x, frameRect.y, frameRect.width, chromeTop);

    ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(frameRect.x, frameRect.y + chromeTop - 0.5);
    ctx.lineTo(frameRect.x + frameRect.width, frameRect.y + chromeTop - 0.5);
    ctx.stroke();

    const dotR = clampNumber(chromeTop * 0.165, 4.5, 7);
    const dotY = frameRect.y + chromeTop / 2;
    const dotGap = dotR * 3.1;
    const startX = frameRect.x + Math.max(16, chromeTop * 0.52);
    const colors = ["#ff5f56", "#ffbd2e", "#27c93f"];

    colors.forEach((color, idx) => {
      ctx.beginPath();
      ctx.arc(startX + idx * dotGap, dotY, dotR, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = "rgba(0, 0, 0, 0.14)";
      ctx.lineWidth = 0.75;
      ctx.stroke();
    });
  } else if (frame === "browser") {
    const barGrad = ctx.createLinearGradient(frameRect.x, frameRect.y, frameRect.x, frameRect.y + chromeTop);
    barGrad.addColorStop(0, "#f8fafc");
    barGrad.addColorStop(1, "#f1f5f9");
    ctx.fillStyle = barGrad;
    ctx.fillRect(frameRect.x, frameRect.y, frameRect.width, chromeTop);

    ctx.strokeStyle = "rgba(15, 23, 42, 0.09)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(frameRect.x, frameRect.y + chromeTop - 0.5);
    ctx.lineTo(frameRect.x + frameRect.width, frameRect.y + chromeTop - 0.5);
    ctx.stroke();

    const dotR = clampNumber(chromeTop * 0.135, 4.5, 6.5);
    const centerY = frameRect.y + chromeTop / 2;
    const dotGap = dotR * 3.1;
    const startX = frameRect.x + Math.max(16, chromeTop * 0.45);
    const colors = ["#ff5f56", "#ffbd2e", "#27c93f"];
    colors.forEach((color, idx) => {
      ctx.beginPath();
      ctx.arc(startX + idx * dotGap, centerY, dotR, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    });

    // Address bar pill
    const pillH = Math.round(chromeTop * 0.62);
    const pillW = Math.min(Math.round(frameRect.width * 0.52), Math.max(180, frameRect.width - 170));
    const pillX = Math.round(frameRect.x + (frameRect.width - pillW) / 2);
    const pillY = Math.round(frameRect.y + (chromeTop - pillH) / 2);

    traceRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1;
    ctx.stroke();

    // URL text
    const urlText = (state.browserUrl || "https://app.example.com/dashboard").trim();
    const fontSize = clampNumber(chromeTop * 0.27, 10, 14);
    ctx.font = `500 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.fillStyle = "#475569";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const maxTextWidth = pillW - 28;
    let displayText = urlText;
    if (ctx.measureText(displayText).width > maxTextWidth) {
      while (displayText.length > 8 && ctx.measureText(`${displayText}…`).width > maxTextWidth) {
        displayText = displayText.slice(0, -1);
      }
      displayText = `${displayText}…`;
    }
    ctx.fillText(displayText, pillX + pillW / 2, centerY + 0.5);
  } else if (frame === "phone") {
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(frameRect.x, frameRect.y, frameRect.width, frameRect.height);

    // Top dynamic island / speaker pill
    const islandW = clampNumber(frameRect.width * 0.24, 68, 120);
    const islandH = clampNumber(chromeTop * 0.36, 9, 14);
    const islandX = frameRect.x + (frameRect.width - islandW) / 2;
    const islandY = frameRect.y + (chromeTop - islandH) / 2;
    traceRoundedRect(ctx, islandX, islandY, islandW, islandH, islandH / 2);
    ctx.fillStyle = "#1e293b";
    ctx.fill();

    // Bottom home indicator bar
    const homeW = clampNumber(frameRect.width * 0.28, 72, 140);
    const homeH = clampNumber(chromeBottom * 0.18, 4, 5);
    const homeX = frameRect.x + (frameRect.width - homeW) / 2;
    const homeY = frameRect.y + frameRect.height - chromeBottom / 2 - homeH / 2;
    traceRoundedRect(ctx, homeX, homeY, homeW, homeH, homeH / 2);
    ctx.fillStyle = "#475569";
    ctx.fill();

    // Subtle inner screen border
    const innerR = Math.max(4, outerRadius - chromeSide * 0.55);
    traceRoundedRect(
      ctx,
      layout.imageRect.x - 1,
      layout.imageRect.y - 1,
      layout.imageRect.width + 2,
      layout.imageRect.height + 2,
      innerR,
    );
    ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  ctx.restore();

  // Outer rim highlight for realism
  ctx.save();
  traceRoundedRect(ctx, frameRect.x + 0.5, frameRect.y + 0.5, frameRect.width - 1, frameRect.height - 1, outerRadius);
  ctx.strokeStyle =
    frame === "macos-dark" || frame === "phone" ? "rgba(255, 255, 255, 0.16)" : "rgba(15, 23, 42, 0.12)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/*  Annotations                                                               */
/* -------------------------------------------------------------------------- */

function drawSpotlights(
  ctx: CanvasRenderingContext2D,
  spotlights: readonly SpotlightAnnotation[],
  imageRect: PixelRect,
  imageCornerRadii: CornerRadii,
): void {
  if (spotlights.length === 0) return;

  const maxDim = spotlights.reduce((acc, item) => Math.max(acc, item.dimOpacity), 0.55);

  ctx.save();
  traceRoundedRect(ctx, imageRect.x, imageRect.y, imageRect.width, imageRect.height, imageCornerRadii);
  ctx.clip();

  // Fill entire screenshot with even-odd cutouts around each spotlight rect
  ctx.beginPath();
  ctx.rect(imageRect.x, imageRect.y, imageRect.width, imageRect.height);

  for (const item of spotlights) {
    const sx = imageRect.x + item.x * imageRect.width;
    const sy = imageRect.y + item.y * imageRect.height;
    const sw = item.w * imageRect.width;
    const sh = item.h * imageRect.height;
    if (sw < 2 || sh < 2) continue;
    const r = Math.min(10, sw / 4, sh / 4);
    ctx.moveTo(sx + r, sy);
    ctx.lineTo(sx + sw - r, sy);
    ctx.quadraticCurveTo(sx + sw, sy, sx + sw, sy + r);
    ctx.lineTo(sx + sw, sy + sh - r);
    ctx.quadraticCurveTo(sx + sw, sy + sh, sx + sw - r, sy + sh);
    ctx.lineTo(sx + r, sy + sh);
    ctx.quadraticCurveTo(sx, sy + sh, sx, sy + sh - r);
    ctx.lineTo(sx, sy + r);
    ctx.quadraticCurveTo(sx, sy, sx + r, sy);
    ctx.closePath();
  }

  ctx.fillStyle = `rgba(15, 23, 42, ${clampNumber(maxDim, 0.1, 0.9)})`;
  ctx.fill("evenodd");

  // Crisp highlight rim around each spotlight cutout
  for (const item of spotlights) {
    const sx = imageRect.x + item.x * imageRect.width;
    const sy = imageRect.y + item.y * imageRect.height;
    const sw = item.w * imageRect.width;
    const sh = item.h * imageRect.height;
    if (sw < 2 || sh < 2) continue;
    const r = Math.min(10, sw / 4, sh / 4);
    traceRoundedRect(ctx, sx, sy, sw, sh, r);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.restore();
}

function drawBoxAnnotation(ctx: CanvasRenderingContext2D, item: BoxAnnotation, imageRect: PixelRect): void {
  const x = imageRect.x + item.x * imageRect.width;
  const y = imageRect.y + item.y * imageRect.height;
  const w = item.w * imageRect.width;
  const h = item.h * imageRect.height;
  if (w < 1 && h < 1) return;

  const radius = Math.min(8, w / 4, h / 4);
  ctx.save();
  traceRoundedRect(ctx, x, y, w, h, radius);

  if (item.fillOpacity > 0) {
    ctx.save();
    ctx.globalAlpha = clampNumber(item.fillOpacity, 0, 0.8);
    ctx.fillStyle = item.color;
    ctx.fill();
    ctx.restore();
  }

  ctx.strokeStyle = item.color;
  ctx.lineWidth = item.strokeWidth;
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.restore();
}

function drawArrowAnnotation(ctx: CanvasRenderingContext2D, item: ArrowAnnotation, imageRect: PixelRect): void {
  const x1 = imageRect.x + item.x1 * imageRect.width;
  const y1 = imageRect.y + item.y1 * imageRect.height;
  const x2 = imageRect.x + item.x2 * imageRect.width;
  const y2 = imageRect.y + item.y2 * imageRect.height;

  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length < 2) return;

  const angle = Math.atan2(y2 - y1, x2 - x1);
  const headLength = Math.max(12, item.strokeWidth * 3.6);
  const headHalfWidth = headLength * 0.44;
  const shaftEndX = x2 - Math.cos(angle) * (headLength * 0.72);
  const shaftEndY = y2 - Math.sin(angle) * (headLength * 0.72);

  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.25)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;

  ctx.strokeStyle = item.color;
  ctx.lineWidth = item.strokeWidth;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(shaftEndX, shaftEndY);
  ctx.stroke();

  const leftX = x2 - Math.cos(angle) * headLength + Math.sin(angle) * headHalfWidth;
  const leftY = y2 - Math.sin(angle) * headLength - Math.cos(angle) * headHalfWidth;
  const rightX = x2 - Math.cos(angle) * headLength - Math.sin(angle) * headHalfWidth;
  const rightY = y2 - Math.sin(angle) * headLength + Math.cos(angle) * headHalfWidth;

  ctx.fillStyle = item.color;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(leftX, leftY);
  ctx.lineTo(rightX, rightY);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawStepAnnotation(ctx: CanvasRenderingContext2D, item: StepAnnotation, imageRect: PixelRect): void {
  const cx = imageRect.x + item.x * imageRect.width;
  const cy = imageRect.y + item.y * imageRect.height;
  const radius = item.size / 2;

  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.32)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = item.color;
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = Math.max(2, item.size * 0.08);
  ctx.stroke();

  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${Math.round(item.size * 0.52)}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(item.number), cx, cy + 0.5);
  ctx.restore();
}

function drawTextAnnotation(ctx: CanvasRenderingContext2D, item: TextAnnotation, imageRect: PixelRect): void {
  const cx = imageRect.x + item.x * imageRect.width;
  const cy = imageRect.y + item.y * imageRect.height;
  const label = item.text.trim() || "Callout";

  ctx.save();
  ctx.font = `600 ${item.fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const measured = ctx.measureText(label);
  const padX = Math.max(12, item.fontSize * 0.72);
  const padY = Math.max(6, item.fontSize * 0.4);
  const boxW = Math.max(44, measured.width + padX * 2);
  const boxH = item.fontSize * 1.25 + padY * 2;
  const x = cx - boxW / 2;
  const y = cy - boxH / 2;

  ctx.shadowColor = "rgba(15, 23, 42, 0.24)";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;

  traceRoundedRect(ctx, x, y, boxW, boxH, 8);
  ctx.fillStyle = item.backgroundColor || "#0f172a";
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = item.color || "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, cx, cy + 0.5);
  ctx.restore();
}

function drawSelectionOverlay(ctx: CanvasRenderingContext2D, selected: Annotation, imageRect: PixelRect): void {
  ctx.save();
  ctx.strokeStyle = "#0066ff";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);

  let bx: number;
  let by: number;
  let bw: number;
  let bh: number;

  if (selected.kind === "step") {
    const cx = imageRect.x + selected.x * imageRect.width;
    const cy = imageRect.y + selected.y * imageRect.height;
    const r = selected.size / 2 + 6;
    bx = cx - r;
    by = cy - r;
    bw = r * 2;
    bh = r * 2;
  } else if (selected.kind === "text") {
    const pill = estimateTextPillSize(selected);
    const cx = imageRect.x + selected.x * imageRect.width;
    const cy = imageRect.y + selected.y * imageRect.height;
    bx = cx - pill.width / 2 - 4;
    by = cy - pill.height / 2 - 4;
    bw = pill.width + 8;
    bh = pill.height + 8;
  } else if (selected.kind === "arrow") {
    const x1 = imageRect.x + selected.x1 * imageRect.width;
    const y1 = imageRect.y + selected.y1 * imageRect.height;
    const x2 = imageRect.x + selected.x2 * imageRect.width;
    const y2 = imageRect.y + selected.y2 * imageRect.height;
    bx = Math.min(x1, x2) - 8;
    by = Math.min(y1, y2) - 8;
    bw = Math.max(16, Math.abs(x2 - x1) + 16);
    bh = Math.max(16, Math.abs(y2 - y1) + 16);
  } else {
    bx = imageRect.x + selected.x * imageRect.width - 3;
    by = imageRect.y + selected.y * imageRect.height - 3;
    bw = selected.w * imageRect.width + 6;
    bh = selected.h * imageRect.height + 6;
  }

  ctx.strokeRect(bx, by, bw, bh);
  ctx.setLineDash([]);

  const handles: readonly [number, number][] = [
    [bx, by],
    [bx + bw, by],
    [bx, by + bh],
    [bx + bw, by + bh],
  ];
  for (const [hx, hy] of handles) {
    ctx.beginPath();
    ctx.arc(hx, hy, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#0066ff";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/*  Main Renderer & Export Helpers                                            */
/* -------------------------------------------------------------------------- */

export function renderStudioCanvas(
  canvas: HTMLCanvasElement,
  sourceImage: HTMLImageElement,
  state: StudioState,
  options: RenderOptions = {},
): CanvasLayout {
  const scale = options.scale ?? 1;
  const sourceWidth = sourceImage.naturalWidth || sourceImage.width || 1200;
  const sourceHeight = sourceImage.naturalHeight || sourceImage.height || 760;
  const layout = computeCanvasLayout(sourceWidth, sourceHeight, state);

  canvas.width = Math.max(1, Math.round(layout.canvasWidth * scale));
  canvas.height = Math.max(1, Math.round(layout.canvasHeight * scale));

  const ctx = canvas.getContext("2d");
  if (!ctx) return layout;

  ctx.save();
  ctx.scale(scale, scale);

  // 1. Backdrop
  drawBackdrop(ctx, state, layout.canvasWidth, layout.canvasHeight);

  // 2. Optional tilt transform around canvas center
  const tiltAngle = getTiltRadians(state.tilt);
  if (tiltAngle !== 0) {
    ctx.translate(layout.canvasWidth / 2, layout.canvasHeight / 2);
    ctx.rotate(tiltAngle);
    ctx.translate(-layout.canvasWidth / 2, -layout.canvasHeight / 2);
  }

  const outerRadius = state.frame === "phone" ? Math.max(26, state.borderRadius + 16) : state.borderRadius;
  const imageCornerRadii: CornerRadii =
    state.frame === "none"
      ? [outerRadius, outerRadius, outerRadius, outerRadius]
      : state.frame === "phone"
        ? [
            Math.max(4, outerRadius - layout.chromeSide * 0.6),
            Math.max(4, outerRadius - layout.chromeSide * 0.6),
            Math.max(4, outerRadius - layout.chromeSide * 0.6),
            Math.max(4, outerRadius - layout.chromeSide * 0.6),
          ]
        : [0, 0, outerRadius, outerRadius];

  // 3. Shadow + base frame
  drawFrameBaseAndShadow(ctx, state, layout, outerRadius);

  // 4. Frame chrome
  drawFrameChrome(ctx, state, layout, outerRadius);

  // 5. Screenshot with pixel-destructive redactions baked into offscreen buffer
  const allAnnotations = options.draftAnnotation ? [...state.annotations, options.draftAnnotation] : state.annotations;
  const redactions = allAnnotations.filter((item): item is RedactAnnotation => item.kind === "redact");
  const redactedBuffer = buildRedactedScreenshotCanvas(sourceImage, layout.imageRect, redactions, scale);

  ctx.save();
  traceRoundedRect(
    ctx,
    layout.imageRect.x,
    layout.imageRect.y,
    layout.imageRect.width,
    layout.imageRect.height,
    imageCornerRadii,
  );
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    redactedBuffer,
    layout.imageRect.x,
    layout.imageRect.y,
    layout.imageRect.width,
    layout.imageRect.height,
  );
  ctx.restore();

  // 6. Spotlight dimming overlay
  const spotlights = allAnnotations.filter((item): item is SpotlightAnnotation => item.kind === "spotlight");
  drawSpotlights(ctx, spotlights, layout.imageRect, imageCornerRadii);

  // 7. Foreground annotations in layer order
  for (const annotation of allAnnotations) {
    if (annotation.kind === "box") {
      drawBoxAnnotation(ctx, annotation, layout.imageRect);
    } else if (annotation.kind === "arrow") {
      drawArrowAnnotation(ctx, annotation, layout.imageRect);
    } else if (annotation.kind === "step") {
      drawStepAnnotation(ctx, annotation, layout.imageRect);
    } else if (annotation.kind === "text") {
      drawTextAnnotation(ctx, annotation, layout.imageRect);
    }
  }

  // 8. Interactive selection overlay (preview only, never exported)
  if (options.showSelectionOverlay && options.selectedId) {
    const selected = state.annotations.find((item) => item.id === options.selectedId);
    if (selected) {
      drawSelectionOverlay(ctx, selected, layout.imageRect);
    }
  }

  ctx.restore();
  return layout;
}

export function exportCanvasBlob(
  canvas: HTMLCanvasElement,
  format: ExportFormat = "png",
  quality = 0.92,
): Promise<Blob> {
  const mime = format === "webp" ? "image/webp" : format === "jpeg" ? "image/jpeg" : "image/png";

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`Could not encode ${format.toUpperCase()} image.`));
          return;
        }
        resolve(blob);
      },
      mime,
      format === "png" ? undefined : clampNumber(quality, 0.1, 1),
    );
  });
}

export async function copyCanvasToClipboard(canvas: HTMLCanvasElement): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.clipboard || typeof ClipboardItem === "undefined") {
    throw new Error("Image clipboard copy is not supported in this browser. Use Download instead.");
  }
  const blob = await exportCanvasBlob(canvas, "png");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

export function loadImageFromSource(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not load image. Try a PNG, JPEG, WebP, or SVG screenshot."));
    image.src = src;
  });
}

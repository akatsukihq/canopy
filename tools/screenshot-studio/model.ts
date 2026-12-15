export type BackdropPresetId = "aurora" | "ocean" | "sunset" | "midnight" | "emerald" | "lavender" | "peach" | "slate";

export interface BackdropMeshBlob {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly color: string;
}

export interface BackdropPreset {
  readonly id: BackdropPresetId;
  readonly label: string;
  readonly angle: number;
  readonly stops: readonly { readonly offset: number; readonly color: string }[];
  readonly meshBlobs?: readonly BackdropMeshBlob[];
  readonly css: string;
}

export const BACKDROP_PRESETS: readonly BackdropPreset[] = [
  {
    id: "aurora",
    label: "Aurora Mesh",
    angle: 135,
    stops: [
      { offset: 0, color: "#4f46e5" },
      { offset: 0.52, color: "#c026d3" },
      { offset: 1, color: "#f59e0b" },
    ],
    meshBlobs: [
      { x: 0.18, y: 0.22, radius: 0.55, color: "rgba(56, 189, 248, 0.45)" },
      { x: 0.85, y: 0.78, radius: 0.5, color: "rgba(251, 146, 60, 0.4)" },
    ],
    css: "linear-gradient(135deg, #4f46e5 0%, #c026d3 52%, #f59e0b 100%)",
  },
  {
    id: "ocean",
    label: "Ocean Breeze",
    angle: 135,
    stops: [
      { offset: 0, color: "#0369a1" },
      { offset: 0.5, color: "#0ea5e9" },
      { offset: 1, color: "#2dd4bf" },
    ],
    meshBlobs: [{ x: 0.78, y: 0.2, radius: 0.48, color: "rgba(165, 243, 252, 0.32)" }],
    css: "linear-gradient(135deg, #0369a1 0%, #0ea5e9 50%, #2dd4bf 100%)",
  },
  {
    id: "sunset",
    label: "Sunset Glow",
    angle: 125,
    stops: [
      { offset: 0, color: "#f97316" },
      { offset: 0.55, color: "#ec4899" },
      { offset: 1, color: "#7c3aed" },
    ],
    meshBlobs: [{ x: 0.2, y: 0.15, radius: 0.45, color: "rgba(253, 224, 71, 0.32)" }],
    css: "linear-gradient(125deg, #f97316 0%, #ec4899 55%, #7c3aed 100%)",
  },
  {
    id: "midnight",
    label: "Midnight Indigo",
    angle: 145,
    stops: [
      { offset: 0, color: "#0f172a" },
      { offset: 0.55, color: "#1e1b4b" },
      { offset: 1, color: "#3730a3" },
    ],
    meshBlobs: [
      { x: 0.82, y: 0.25, radius: 0.5, color: "rgba(56, 189, 248, 0.22)" },
      { x: 0.18, y: 0.82, radius: 0.45, color: "rgba(168, 85, 247, 0.22)" },
    ],
    css: "linear-gradient(145deg, #0f172a 0%, #1e1b4b 55%, #3730a3 100%)",
  },
  {
    id: "emerald",
    label: "Emerald Mist",
    angle: 135,
    stops: [
      { offset: 0, color: "#065f46" },
      { offset: 0.5, color: "#10b981" },
      { offset: 1, color: "#a7f3d0" },
    ],
    meshBlobs: [{ x: 0.25, y: 0.78, radius: 0.48, color: "rgba(20, 184, 166, 0.32)" }],
    css: "linear-gradient(135deg, #065f46 0%, #10b981 50%, #a7f3d0 100%)",
  },
  {
    id: "lavender",
    label: "Soft Lavender",
    angle: 130,
    stops: [
      { offset: 0, color: "#a855f7" },
      { offset: 0.52, color: "#6366f1" },
      { offset: 1, color: "#38bdf8" },
    ],
    meshBlobs: [{ x: 0.8, y: 0.8, radius: 0.45, color: "rgba(244, 114, 182, 0.3)" }],
    css: "linear-gradient(130deg, #a855f7 0%, #6366f1 52%, #38bdf8 100%)",
  },
  {
    id: "peach",
    label: "Warm Peach",
    angle: 135,
    stops: [
      { offset: 0, color: "#fb7185" },
      { offset: 0.5, color: "#fda4af" },
      { offset: 1, color: "#fde68a" },
    ],
    meshBlobs: [{ x: 0.2, y: 0.25, radius: 0.5, color: "rgba(255, 255, 255, 0.28)" }],
    css: "linear-gradient(135deg, #fb7185 0%, #fda4af 50%, #fde68a 100%)",
  },
  {
    id: "slate",
    label: "Studio Slate",
    angle: 145,
    stops: [
      { offset: 0, color: "#f1f5f9" },
      { offset: 0.5, color: "#cbd5e1" },
      { offset: 1, color: "#94a3b8" },
    ],
    meshBlobs: [{ x: 0.78, y: 0.2, radius: 0.5, color: "rgba(255, 255, 255, 0.5)" }],
    css: "linear-gradient(145deg, #f1f5f9 0%, #cbd5e1 50%, #94a3b8 100%)",
  },
];

export type BackdropConfig =
  | { readonly kind: "gradient"; readonly presetId: BackdropPresetId }
  | { readonly kind: "solid"; readonly color: string }
  | { readonly kind: "transparent" };

export type AspectRatioPreset = "auto" | "16:9" | "4:3" | "1:1" | "social" | "mobile";

export const ASPECT_RATIO_PRESETS: readonly {
  readonly id: AspectRatioPreset;
  readonly label: string;
  readonly ratio: number | null;
}[] = [
  { id: "auto", label: "Auto (fit image)", ratio: null },
  { id: "16:9", label: "16:9 Widescreen", ratio: 16 / 9 },
  { id: "4:3", label: "4:3 Presentation", ratio: 4 / 3 },
  { id: "1:1", label: "1:1 Square", ratio: 1 },
  { id: "social", label: "Social Card (1200×630)", ratio: 1200 / 630 },
  { id: "mobile", label: "Mobile Story (9:16)", ratio: 9 / 16 },
];

export type FrameStyle = "none" | "macos-light" | "macos-dark" | "browser" | "phone";
export type ShadowDepth = "none" | "soft" | "deep";
export type TiltDirection = "none" | "left" | "right";
export type ExportFormat = "png" | "webp" | "jpeg";
export type ExportScale = 1 | 2 | 3;
export type ToolMode = "select" | "redact" | "arrow" | "box" | "step" | "text" | "spotlight";
export type RedactMode = "pixelate" | "blur" | "solid";

interface BaseAnnotation {
  readonly id: string;
  /** Normalized 0..1 relative to screenshot width/height */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface RedactAnnotation extends BaseAnnotation {
  readonly kind: "redact";
  readonly mode: RedactMode;
  /** Pixel block size (pixelate) or blur radius (blur), 4..32 */
  readonly strength: number;
  readonly color: string;
}

export interface ArrowAnnotation extends BaseAnnotation {
  readonly kind: "arrow";
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: string;
  readonly strokeWidth: number;
}

export interface BoxAnnotation extends BaseAnnotation {
  readonly kind: "box";
  readonly color: string;
  readonly strokeWidth: number;
  readonly fillOpacity: number;
}

export interface StepAnnotation extends BaseAnnotation {
  readonly kind: "step";
  readonly number: number;
  readonly color: string;
  readonly size: number;
}

export interface TextAnnotation extends BaseAnnotation {
  readonly kind: "text";
  readonly text: string;
  readonly color: string;
  readonly backgroundColor: string;
  readonly fontSize: number;
}

export interface SpotlightAnnotation extends BaseAnnotation {
  readonly kind: "spotlight";
  readonly dimOpacity: number;
}

export type Annotation =
  RedactAnnotation | ArrowAnnotation | BoxAnnotation | StepAnnotation | TextAnnotation | SpotlightAnnotation;

export interface StudioState {
  readonly backdrop: BackdropConfig;
  readonly aspectRatio: AspectRatioPreset;
  readonly frame: FrameStyle;
  readonly browserUrl: string;
  readonly padding: number;
  readonly borderRadius: number;
  readonly shadow: ShadowDepth;
  readonly tilt: TiltDirection;
  readonly annotations: readonly Annotation[];
}

export interface ScreenshotStudioSettings {
  readonly backdropPreset: BackdropPresetId | "solid" | "transparent";
  readonly frame: FrameStyle;
  readonly aspectRatio: AspectRatioPreset;
  readonly padding: number;
  readonly borderRadius: number;
  readonly shadow: ShadowDepth;
  readonly tilt: TiltDirection;
  readonly browserUrl: string;
}

export const DEFAULT_STUDIO_STATE: StudioState = {
  backdrop: { kind: "gradient", presetId: "aurora" },
  aspectRatio: "auto",
  frame: "macos-light",
  browserUrl: "https://app.example.com/dashboard",
  padding: 64,
  borderRadius: 14,
  shadow: "deep",
  tilt: "none",
  annotations: [],
};

export const DEFAULT_STUDIO_SETTINGS: ScreenshotStudioSettings = {
  backdropPreset: "aurora",
  frame: "macos-light",
  aspectRatio: "auto",
  padding: 64,
  borderRadius: 14,
  shadow: "deep",
  tilt: "none",
  browserUrl: "https://app.example.com/dashboard",
};

const VALID_BACKDROP_PRESETS = new Set<string>(BACKDROP_PRESETS.map((p) => p.id));
const VALID_FRAMES = new Set<string>(["none", "macos-light", "macos-dark", "browser", "phone"]);
const VALID_ASPECTS = new Set<string>(ASPECT_RATIO_PRESETS.map((a) => a.id));
const VALID_SHADOWS = new Set<string>(["none", "soft", "deep"]);
const VALID_TILTS = new Set<string>(["none", "left", "right"]);

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function clampUnit(value: number): number {
  return clampNumber(value, 0, 1);
}

export function normalizeRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const left = clampUnit(Math.min(x1, x2));
  const top = clampUnit(Math.min(y1, y2));
  const right = clampUnit(Math.max(x1, x2));
  const bottom = clampUnit(Math.max(y1, y2));
  return {
    x: left,
    y: top,
    w: clampUnit(right - left),
    h: clampUnit(bottom - top),
  };
}

export function clampAnnotationCoords<T extends Annotation>(annotation: T): T {
  if (annotation.kind === "arrow") {
    const x1 = clampUnit(annotation.x1);
    const y1 = clampUnit(annotation.y1);
    const x2 = clampUnit(annotation.x2);
    const y2 = clampUnit(annotation.y2);
    const rect = normalizeRect(x1, y1, x2, y2);
    return {
      ...annotation,
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      x1,
      y1,
      x2,
      y2,
      strokeWidth: clampNumber(annotation.strokeWidth, 1, 16),
    };
  }

  if (annotation.kind === "step") {
    return {
      ...annotation,
      x: clampUnit(annotation.x),
      y: clampUnit(annotation.y),
      w: 0,
      h: 0,
      number: Math.max(1, Math.round(annotation.number)),
      size: clampNumber(annotation.size, 18, 64),
    };
  }

  if (annotation.kind === "text") {
    return {
      ...annotation,
      x: clampUnit(annotation.x),
      y: clampUnit(annotation.y),
      w: clampUnit(annotation.w),
      h: clampUnit(annotation.h),
      fontSize: clampNumber(annotation.fontSize, 10, 48),
    };
  }

  const x = clampUnit(annotation.x);
  const y = clampUnit(annotation.y);
  const w = clampNumber(annotation.w, 0, 1 - x);
  const h = clampNumber(annotation.h, 0, 1 - y);

  if (annotation.kind === "redact") {
    return {
      ...annotation,
      x,
      y,
      w,
      h,
      strength: clampNumber(annotation.strength, 4, 40),
    };
  }

  if (annotation.kind === "box") {
    return {
      ...annotation,
      x,
      y,
      w,
      h,
      strokeWidth: clampNumber(annotation.strokeWidth, 1, 16),
      fillOpacity: clampNumber(annotation.fillOpacity, 0, 0.8),
    };
  }

  return {
    ...annotation,
    x,
    y,
    w,
    h,
    dimOpacity: clampNumber(annotation.dimOpacity, 0.1, 0.9),
  };
}

export function getBackdropPreset(id: BackdropPresetId): BackdropPreset {
  return BACKDROP_PRESETS.find((preset) => preset.id === id) ?? BACKDROP_PRESETS[0];
}

export function parseStudioSettings(raw: Readonly<Record<string, unknown>> | undefined): ScreenshotStudioSettings {
  const source = raw ?? {};
  const rawBackdrop =
    typeof source.backdropPreset === "string" ? source.backdropPreset : DEFAULT_STUDIO_SETTINGS.backdropPreset;
  const backdropPreset =
    rawBackdrop === "solid" || rawBackdrop === "transparent" || VALID_BACKDROP_PRESETS.has(rawBackdrop)
      ? (rawBackdrop as ScreenshotStudioSettings["backdropPreset"])
      : DEFAULT_STUDIO_SETTINGS.backdropPreset;

  const frame =
    typeof source.frame === "string" && VALID_FRAMES.has(source.frame)
      ? (source.frame as FrameStyle)
      : DEFAULT_STUDIO_SETTINGS.frame;

  const aspectRatio =
    typeof source.aspectRatio === "string" && VALID_ASPECTS.has(source.aspectRatio)
      ? (source.aspectRatio as AspectRatioPreset)
      : DEFAULT_STUDIO_SETTINGS.aspectRatio;

  const shadow =
    typeof source.shadow === "string" && VALID_SHADOWS.has(source.shadow)
      ? (source.shadow as ShadowDepth)
      : DEFAULT_STUDIO_SETTINGS.shadow;

  const tilt =
    typeof source.tilt === "string" && VALID_TILTS.has(source.tilt)
      ? (source.tilt as TiltDirection)
      : DEFAULT_STUDIO_SETTINGS.tilt;

  const padding = clampNumber(
    typeof source.padding === "number" ? source.padding : Number(source.padding ?? DEFAULT_STUDIO_SETTINGS.padding),
    0,
    160,
  );
  const borderRadius = clampNumber(
    typeof source.borderRadius === "number"
      ? source.borderRadius
      : Number(source.borderRadius ?? DEFAULT_STUDIO_SETTINGS.borderRadius),
    0,
    32,
  );
  const browserUrl =
    typeof source.browserUrl === "string" && source.browserUrl.trim().length > 0
      ? source.browserUrl.trim().slice(0, 180)
      : DEFAULT_STUDIO_SETTINGS.browserUrl;

  return {
    backdropPreset,
    frame,
    aspectRatio,
    padding: Math.round(padding),
    borderRadius: Math.round(borderRadius),
    shadow,
    tilt,
    browserUrl,
  };
}

export function studioStateFromSettings(settings: ScreenshotStudioSettings, existing?: StudioState): StudioState {
  const backdrop: BackdropConfig =
    settings.backdropPreset === "transparent"
      ? { kind: "transparent" }
      : settings.backdropPreset === "solid"
        ? { kind: "solid", color: existing?.backdrop.kind === "solid" ? existing.backdrop.color : "#0f172a" }
        : { kind: "gradient", presetId: settings.backdropPreset };

  return {
    backdrop,
    aspectRatio: settings.aspectRatio,
    frame: settings.frame,
    browserUrl: settings.browserUrl,
    padding: settings.padding,
    borderRadius: settings.borderRadius,
    shadow: settings.shadow,
    tilt: settings.tilt,
    annotations: existing?.annotations ?? [],
  };
}

/* -------------------------------------------------------------------------- */
/*  History Stack (Undo / Redo)                                               */
/* -------------------------------------------------------------------------- */

export interface HistoryState<T = StudioState> {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
}

export function createHistory<T = StudioState>(initial: T): HistoryState<T> {
  return {
    past: [],
    present: initial,
    future: [],
  };
}

export function pushHistory<T = StudioState>(history: HistoryState<T>, next: T, maxEntries = 60): HistoryState<T> {
  if (Object.is(history.present, next)) return history;
  const nextPast = [...history.past, history.present];
  const trimmedPast = nextPast.length > maxEntries ? nextPast.slice(nextPast.length - maxEntries) : nextPast;
  return {
    past: trimmedPast,
    present: next,
    future: [],
  };
}

export function replacePresent<T = StudioState>(history: HistoryState<T>, next: T): HistoryState<T> {
  return {
    ...history,
    present: next,
  };
}

export function undo<T = StudioState>(history: HistoryState<T>): HistoryState<T> {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redo<T = StudioState>(history: HistoryState<T>): HistoryState<T> {
  if (history.future.length === 0) return history;
  const next = history.future[0];
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}

export function canUndo<T>(history: HistoryState<T>): boolean {
  return history.past.length > 0;
}

export function canRedo<T>(history: HistoryState<T>): boolean {
  return history.future.length > 0;
}

/* -------------------------------------------------------------------------- */
/*  Annotation Reducers & Helpers                                             */
/* -------------------------------------------------------------------------- */

let idCounter = 0;

export function createAnnotationId(prefix = "ann"): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function nextStepNumber(annotations: readonly Annotation[]): number {
  let maxNumber = 0;
  for (const annotation of annotations) {
    if (annotation.kind === "step" && annotation.number > maxNumber) {
      maxNumber = annotation.number;
    }
  }
  return maxNumber + 1;
}

export function addAnnotation(state: StudioState, annotation: Annotation): StudioState {
  return {
    ...state,
    annotations: [...state.annotations, clampAnnotationCoords(annotation)],
  };
}

export function updateAnnotation(
  state: StudioState,
  id: string,
  updater: (current: Annotation) => Annotation,
): StudioState {
  let changed = false;
  const nextAnnotations = state.annotations.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    return clampAnnotationCoords(updater(item));
  });
  if (!changed) return state;
  return {
    ...state,
    annotations: nextAnnotations,
  };
}

export function moveAnnotation(state: StudioState, id: string, dx: number, dy: number): StudioState {
  return updateAnnotation(state, id, (item) => {
    if (item.kind === "arrow") {
      const minX = Math.min(item.x1, item.x2);
      const maxX = Math.max(item.x1, item.x2);
      const minY = Math.min(item.y1, item.y2);
      const maxY = Math.max(item.y1, item.y2);
      const clampedDx = clampNumber(dx, -minX, 1 - maxX);
      const clampedDy = clampNumber(dy, -minY, 1 - maxY);
      return {
        ...item,
        x1: item.x1 + clampedDx,
        y1: item.y1 + clampedDy,
        x2: item.x2 + clampedDx,
        y2: item.y2 + clampedDy,
      };
    }

    if (item.kind === "step" || item.kind === "text") {
      return {
        ...item,
        x: clampUnit(item.x + dx),
        y: clampUnit(item.y + dy),
      };
    }

    const nextX = clampNumber(item.x + dx, 0, Math.max(0, 1 - item.w));
    const nextY = clampNumber(item.y + dy, 0, Math.max(0, 1 - item.h));
    return {
      ...item,
      x: nextX,
      y: nextY,
    };
  });
}

export function deleteAnnotation(state: StudioState, id: string): StudioState {
  const nextAnnotations = state.annotations.filter((item) => item.id !== id);
  if (nextAnnotations.length === state.annotations.length) return state;
  return {
    ...state,
    annotations: nextAnnotations,
  };
}

export function reorderAnnotation(
  state: StudioState,
  id: string,
  direction: "up" | "down" | "front" | "back",
): StudioState {
  const index = state.annotations.findIndex((item) => item.id === id);
  if (index === -1) return state;
  const list = [...state.annotations];
  const [target] = list.splice(index, 1);

  if (direction === "front") {
    list.push(target);
  } else if (direction === "back") {
    list.unshift(target);
  } else if (direction === "up") {
    list.splice(Math.min(list.length, index + 1), 0, target);
  } else {
    list.splice(Math.max(0, index - 1), 0, target);
  }

  return {
    ...state,
    annotations: list,
  };
}

/* -------------------------------------------------------------------------- */
/*  Canvas Layout & Coordinate Mapping                                        */
/* -------------------------------------------------------------------------- */

export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasLayout {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly frameRect: PixelRect;
  readonly imageRect: PixelRect;
  readonly chromeTop: number;
  readonly chromeBottom: number;
  readonly chromeSide: number;
}

export function getTiltRadians(tilt: TiltDirection): number {
  if (tilt === "left") return (-2.2 * Math.PI) / 180;
  if (tilt === "right") return (2.2 * Math.PI) / 180;
  return 0;
}

export function computeCanvasLayout(
  sourceWidth: number,
  sourceHeight: number,
  state: Pick<StudioState, "frame" | "padding" | "aspectRatio">,
): CanvasLayout {
  const safeW = Math.max(120, Math.round(sourceWidth));
  const safeH = Math.max(80, Math.round(sourceHeight));

  // Scale chrome proportionally for very high-res or small screenshots while staying crisp.
  const uiScale = clampNumber(Math.min(safeW, safeH) / 720, 0.75, 1.5);
  let chromeTop = 0;
  let chromeBottom = 0;
  let chromeSide = 0;

  if (state.frame === "macos-light" || state.frame === "macos-dark") {
    chromeTop = Math.round(36 * uiScale);
  } else if (state.frame === "browser") {
    chromeTop = Math.round(44 * uiScale);
  } else if (state.frame === "phone") {
    chromeTop = Math.round(34 * uiScale);
    chromeBottom = Math.round(26 * uiScale);
    chromeSide = Math.round(14 * uiScale);
  }

  const frameWidth = safeW + chromeSide * 2;
  const frameHeight = safeH + chromeTop + chromeBottom;
  const pad = Math.round(clampNumber(state.padding, 0, 160));

  let canvasWidth = frameWidth + pad * 2;
  let canvasHeight = frameHeight + pad * 2;

  const preset = ASPECT_RATIO_PRESETS.find((item) => item.id === state.aspectRatio);
  if (preset && preset.ratio) {
    const currentRatio = canvasWidth / canvasHeight;
    if (currentRatio < preset.ratio) {
      canvasWidth = Math.round(canvasHeight * preset.ratio);
    } else if (currentRatio > preset.ratio) {
      canvasHeight = Math.round(canvasWidth / preset.ratio);
    }
  }

  const frameX = Math.round((canvasWidth - frameWidth) / 2);
  const frameY = Math.round((canvasHeight - frameHeight) / 2);

  return {
    canvasWidth,
    canvasHeight,
    frameRect: {
      x: frameX,
      y: frameY,
      width: frameWidth,
      height: frameHeight,
    },
    imageRect: {
      x: frameX + chromeSide,
      y: frameY + chromeTop,
      width: safeW,
      height: safeH,
    },
    chromeTop,
    chromeBottom,
    chromeSide,
  };
}

export function canvasPointToNormalized(
  canvasX: number,
  canvasY: number,
  layout: CanvasLayout,
  tilt: TiltDirection,
): { readonly x: number; readonly y: number; readonly inside: boolean } {
  let px = canvasX;
  let py = canvasY;

  const angle = getTiltRadians(tilt);
  if (angle !== 0) {
    const cx = layout.canvasWidth / 2;
    const cy = layout.canvasHeight / 2;
    const dx = canvasX - cx;
    const dy = canvasY - cy;
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    px = cx + dx * cos - dy * sin;
    py = cy + dx * sin + dy * cos;
  }

  const rawX = (px - layout.imageRect.x) / layout.imageRect.width;
  const rawY = (py - layout.imageRect.y) / layout.imageRect.height;
  const inside = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1;

  return {
    x: clampUnit(rawX),
    y: clampUnit(rawY),
    inside,
  };
}

/* -------------------------------------------------------------------------- */
/*  Hit-Testing                                                               */
/* -------------------------------------------------------------------------- */

function pointToSegmentDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = clampNumber(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

export function estimateTextPillSize(annotation: TextAnnotation): { readonly width: number; readonly height: number } {
  const text = annotation.text.trim() || "Callout";
  const charWidth = annotation.fontSize * 0.62;
  const width = Math.max(48, text.length * charWidth + 24);
  const height = Math.max(28, annotation.fontSize * 1.55 + 10);
  return { width, height };
}

export function hitTestAnnotations(
  annotations: readonly Annotation[],
  normX: number,
  normY: number,
  imageWidth: number,
  imageHeight: number,
): Annotation | null {
  const px = normX * imageWidth;
  const py = normY * imageHeight;

  for (let i = annotations.length - 1; i >= 0; i -= 1) {
    const item = annotations[i];

    if (item.kind === "step") {
      const cx = item.x * imageWidth;
      const cy = item.y * imageHeight;
      const radius = Math.max(18, item.size * 0.65);
      if (Math.hypot(px - cx, py - cy) <= radius) return item;
      continue;
    }

    if (item.kind === "arrow") {
      const x1 = item.x1 * imageWidth;
      const y1 = item.y1 * imageHeight;
      const x2 = item.x2 * imageWidth;
      const y2 = item.y2 * imageHeight;
      const tolerance = Math.max(12, item.strokeWidth * 2.5);
      if (pointToSegmentDistance(px, py, x1, y1, x2, y2) <= tolerance) return item;
      continue;
    }

    if (item.kind === "text") {
      const pill = estimateTextPillSize(item);
      const cx = item.x * imageWidth;
      const cy = item.y * imageHeight;
      const left = cx - pill.width / 2 - 4;
      const right = cx + pill.width / 2 + 4;
      const top = cy - pill.height / 2 - 4;
      const bottom = cy + pill.height / 2 + 4;
      if (px >= left && px <= right && py >= top && py <= bottom) return item;
      continue;
    }

    const left = item.x * imageWidth - 4;
    const top = item.y * imageHeight - 4;
    const right = (item.x + item.w) * imageWidth + 4;
    const bottom = (item.y + item.h) * imageHeight + 4;
    if (px >= left && px <= right && py >= top && py <= bottom) return item;
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/*  Summary & Sample Screenshot Generator                                     */
/* -------------------------------------------------------------------------- */

export interface StudioSummary {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly retinaWidth: number;
  readonly retinaHeight: number;
  readonly annotationCount: number;
  readonly redactionCount: number;
  readonly stepCount: number;
  readonly spotlightCount: number;
  readonly frameLabel: string;
  readonly backdropLabel: string;
  readonly aspectRatioLabel: string;
}

const FRAME_LABELS: Record<FrameStyle, string> = {
  none: "Frameless",
  "macos-light": "macOS Light Window",
  "macos-dark": "macOS Dark Window",
  browser: "Browser Window",
  phone: "Phone Bezel",
};

export function summarizeStudioState(state: StudioState, sourceWidth = 1200, sourceHeight = 760): StudioSummary {
  const layout = computeCanvasLayout(sourceWidth, sourceHeight, state);
  const redactionCount = state.annotations.filter((a) => a.kind === "redact").length;
  const stepCount = state.annotations.filter((a) => a.kind === "step").length;
  const spotlightCount = state.annotations.filter((a) => a.kind === "spotlight").length;
  const backdropLabel =
    state.backdrop.kind === "transparent"
      ? "Transparent"
      : state.backdrop.kind === "solid"
        ? `Solid (${state.backdrop.color})`
        : getBackdropPreset(state.backdrop.presetId).label;
  const aspectRatioLabel = ASPECT_RATIO_PRESETS.find((preset) => preset.id === state.aspectRatio)?.label ?? "Auto";

  return {
    canvasWidth: layout.canvasWidth,
    canvasHeight: layout.canvasHeight,
    retinaWidth: layout.canvasWidth * 2,
    retinaHeight: layout.canvasHeight * 2,
    annotationCount: state.annotations.length,
    redactionCount,
    stepCount,
    spotlightCount,
    frameLabel: FRAME_LABELS[state.frame],
    backdropLabel,
    aspectRatioLabel,
  };
}

/**
 * Generates a realistic 1200×760 SaaS analytics & API keys dashboard SVG data URL
 * so first-time users can immediately test framing, redaction, spotlighting, and callouts.
 */
export function createSampleScreenshotSvg(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="760" viewBox="0 0 1200 760" fill="none">
  <rect width="1200" height="760" fill="#f8fafc"/>
  <!-- Sidebar -->
  <rect width="236" height="760" fill="#0f172a"/>
  <rect x="24" y="24" width="32" height="32" rx="8" fill="#3b82f6"/>
  <path d="M33 40l5 5 9-10" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="68" y="45" fill="#f8fafc" font-family="system-ui,-apple-system,sans-serif" font-size="16" font-weight="700">Northstar Cloud</text>
  <rect x="16" y="84" width="204" height="38" rx="8" fill="#1e293b"/>
  <text x="34" y="108" fill="#f8fafc" font-family="system-ui,-apple-system,sans-serif" font-size="14" font-weight="600">Overview &amp; Billing</text>
  <text x="34" y="152" fill="#94a3b8" font-family="system-ui,-apple-system,sans-serif" font-size="14">Deployments</text>
  <text x="34" y="192" fill="#94a3b8" font-family="system-ui,-apple-system,sans-serif" font-size="14">API Credentials</text>
  <text x="34" y="232" fill="#94a3b8" font-family="system-ui,-apple-system,sans-serif" font-size="14">Audit Logs</text>
  <text x="34" y="272" fill="#94a3b8" font-family="system-ui,-apple-system,sans-serif" font-size="14">Team Members</text>
  <rect x="20" y="676" width="196" height="58" rx="10" fill="#1e293b"/>
  <circle cx="44" cy="705" r="14" fill="#6366f1"/>
  <text x="39" y="710" fill="#ffffff" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="700">AM</text>
  <text x="68" y="701" fill="#f8fafc" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">Alex Morgan</text>
  <text x="68" y="719" fill="#94a3b8" font-family="system-ui,-apple-system,sans-serif" font-size="11">alex@northstar.io</text>

  <!-- Header -->
  <rect x="236" y="0" width="964" height="72" fill="#ffffff"/>
  <line x1="236" y1="72" x2="1200" y2="72" stroke="#e2e8f0"/>
  <text x="272" y="42" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="20" font-weight="700">Production Workspace</text>
  <rect x="942" y="20" width="102" height="32" rx="8" fill="#f1f5f9" stroke="#cbd5e1"/>
  <text x="964" y="40" fill="#334155" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">Export CSV</text>
  <rect x="1056" y="20" width="112" height="32" rx="8" fill="#0066ff"/>
  <text x="1074" y="40" fill="#ffffff" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">+ New Deploy</text>

  <!-- KPI Cards -->
  <rect x="272" y="100" width="280" height="118" rx="14" fill="#ffffff" stroke="#e2e8f0"/>
  <text x="296" y="132" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">Monthly Recurring Revenue</text>
  <text x="296" y="174" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="30" font-weight="700">$148,920</text>
  <rect x="466" y="150" width="66" height="24" rx="12" fill="#dcfce7"/>
  <text x="477" y="166" fill="#15803d" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="700">+18.4%</text>

  <rect x="576" y="100" width="280" height="118" rx="14" fill="#ffffff" stroke="#e2e8f0"/>
  <text x="600" y="132" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">API Requests (24h)</text>
  <text x="600" y="174" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="30" font-weight="700">4.82M</text>
  <rect x="748" y="150" width="84" height="24" rx="12" fill="#dbeafe"/>
  <text x="760" y="166" fill="#1d4ed8" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="700">99.98% OK</text>

  <rect x="880" y="100" width="288" height="118" rx="14" fill="#ffffff" stroke="#e2e8f0"/>
  <text x="904" y="132" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">P95 Edge Latency</text>
  <text x="904" y="174" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="30" font-weight="700">38 ms</text>
  <rect x="1064" y="150" width="80" height="24" rx="12" fill="#f3e8ff"/>
  <text x="1077" y="166" fill="#7e22ce" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="700">-12 ms</text>

  <!-- Chart Card -->
  <rect x="272" y="242" width="560" height="260" rx="14" fill="#ffffff" stroke="#e2e8f0"/>
  <text x="296" y="276" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="16" font-weight="700">Throughput by Region</text>
  <text x="296" y="296" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="12">Live requests per second across active edge clusters</text>
  <line x1="296" y1="454" x2="808" y2="454" stroke="#e2e8f0"/>
  <rect x="316" y="388" width="44" height="66" rx="6" fill="#93c5fd"/>
  <rect x="384" y="352" width="44" height="102" rx="6" fill="#60a5fa"/>
  <rect x="452" y="324" width="44" height="130" rx="6" fill="#3b82f6"/>
  <rect x="520" y="366" width="44" height="88" rx="6" fill="#60a5fa"/>
  <rect x="588" y="308" width="44" height="146" rx="6" fill="#2563eb"/>
  <rect x="656" y="340" width="44" height="114" rx="6" fill="#3b82f6"/>
  <rect x="724" y="318" width="44" height="136" rx="6" fill="#0066ff"/>
  <text x="326" y="476" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="11">Mon</text>
  <text x="394" y="476" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="11">Tue</text>
  <text x="460" y="476" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="11">Wed</text>
  <text x="530" y="476" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="11">Thu</text>
  <text x="600" y="476" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="11">Fri</text>
  <text x="667" y="476" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="11">Sat</text>
  <text x="734" y="476" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="11">Sun</text>

  <!-- Sensitive API Key Card (great for testing Redact!) -->
  <rect x="856" y="242" width="312" height="260" rx="14" fill="#ffffff" stroke="#e2e8f0"/>
  <text x="880" y="276" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="16" font-weight="700">Live API Credentials</text>
  <text x="880" y="298" fill="#64748b" font-family="system-ui,-apple-system,sans-serif" font-size="12">Tip: Use Redact to hide keys before sharing</text>
  <text x="880" y="334" fill="#475569" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="600">Production Secret Key</text>
  <rect x="880" y="344" width="264" height="36" rx="8" fill="#f8fafc" stroke="#cbd5e1"/>
  <text x="894" y="367" fill="#0f172a" font-family="ui-monospace,SFMono-Regular,monospace" font-size="13">sk_live_98f2a4c7e1b09d44</text>
  <text x="880" y="408" fill="#475569" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="600">Webhook Signing Secret</text>
  <rect x="880" y="418" width="264" height="36" rx="8" fill="#f8fafc" stroke="#cbd5e1"/>
  <text x="894" y="441" fill="#0f172a" font-family="ui-monospace,SFMono-Regular,monospace" font-size="13">whsec_4a92c08f71d3e60b</text>
  <text x="880" y="482" fill="#dc2626" font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="600">Confidential — redact before posting publicly</text>

  <!-- Recent Activity Table -->
  <rect x="272" y="526" width="896" height="202" rx="14" fill="#ffffff" stroke="#e2e8f0"/>
  <text x="296" y="560" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="16" font-weight="700">Recent Customer Invoices</text>
  <line x1="272" y1="578" x2="1168" y2="578" stroke="#f1f5f9"/>
  <text x="296" y="608" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">Acme Robotics Inc.</text>
  <text x="530" y="608" fill="#475569" font-family="system-ui,-apple-system,sans-serif" font-size="13">billing@acmerobotics.example</text>
  <text x="860" y="608" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">$4,200.00</text>
  <rect x="1038" y="591" width="74" height="24" rx="12" fill="#dcfce7"/>
  <text x="1060" y="607" fill="#15803d" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="700">Paid</text>

  <line x1="296" y1="628" x2="1144" y2="628" stroke="#f1f5f9"/>
  <text x="296" y="656" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">Helios Health Systems</text>
  <text x="530" y="656" fill="#475569" font-family="system-ui,-apple-system,sans-serif" font-size="13">ap-team@helioshealth.example</text>
  <text x="860" y="656" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">$8,950.00</text>
  <rect x="1038" y="639" width="74" height="24" rx="12" fill="#dcfce7"/>
  <text x="1060" y="655" fill="#15803d" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="700">Paid</text>

  <line x1="296" y1="676" x2="1144" y2="676" stroke="#f1f5f9"/>
  <text x="296" y="704" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">Kestrel Logistics Ltd.</text>
  <text x="530" y="704" fill="#475569" font-family="system-ui,-apple-system,sans-serif" font-size="13">finance@kestrellogistics.example</text>
  <text x="860" y="704" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="600">$2,480.00</text>
  <rect x="1038" y="687" width="74" height="24" rx="12" fill="#fef3c7"/>
  <text x="1050" y="703" fill="#b45309" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="700">Pending</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

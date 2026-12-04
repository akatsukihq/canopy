"use client";

import type { CompanionDisplayMode } from "./CanopyPetAvatar.tsx";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

export type { CompanionDisplayMode };
export type CompanionView = "collapsed" | "quick" | "expanded";
export type CompanionPoint = { x: number; y: number };
export type CompanionSize = { width: number; height: number };
export type CompanionQuadrant = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type CompanionDragDirection = "left" | "right" | null;

export const COMPANION_MODE_STORAGE_KEY = "smarttools.admin.companion.mode";
export const COMPANION_POS_STORAGE_KEY = "smarttools.admin.companion.pos";
export const COMPANION_DEFAULT_MARGIN = 20;
export const COMPANION_WINDOW_MARGIN = 12;
export const COMPANION_DRAG_THRESHOLD_PX = 5;

const DEFAULT_VIEWPORT: CompanionSize = { width: 1366, height: 768 };
const DEFAULT_PET_SIZE: CompanionSize = { width: 84, height: 76 };
const DEFAULT_MINI_SIZE: CompanionSize = { width: 124, height: 40 };
const COMPANION_MAX_DRAG_TILT_DEG = 14;
const COMPANION_DRAG_DIRECTION_THRESHOLD_PX = 1.5;
const COMPANION_JUST_DROPPED_MS = 360;

export type UseCompanionLayoutOptions = {
  /** Resting trigger dimensions in pet mode (default 64x62). */
  petSize?: CompanionSize;
  /** Resting trigger dimensions in mini mode (default 124x40). */
  miniSize?: CompanionSize;
  /** Expanded floating window dimensions for clamping (defaults to min(360, vw - 24) x min(560, vh - 64)). */
  windowSize?: CompanionSize;
  /** Viewport edge margin for the resting companion (default 20px). */
  margin?: number;
  /** Controlled display mode (pet or mini). When provided, acts as the single source of truth. */
  displayMode?: CompanionDisplayMode;
  /** Default anchor corner when no custom position is saved or after reset. */
  defaultCorner?: CompanionQuadrant;
  /** Disable global keyboard shortcuts when needed. */
  disableShortcuts?: boolean;
  /** Optional callback invoked when the global toggle shortcut triggers; return true to override default toggle. */
  onShortcutToggle?: () => boolean | void;
  /** Optional getter for transient visual offset (e.g. autonomous roam) so dragging starts from visual position. */
  getVisualOffset?: () => CompanionPoint;
  /** Optional callback invoked right when a drag or visual-offset commit starts so transient offsets can clear. */
  onDragStart?: () => void;
};

export type CompanionDragHandlers = {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => void;
  onClickCapture: (event: ReactMouseEvent<HTMLElement>) => void;
};

export type CompanionWindowDragHandlers = {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => void;
};

export type UseCompanionLayoutReturn = {
  view: CompanionView;
  setView: (next: CompanionView | ((prev: CompanionView) => CompanionView)) => void;
  toggleQuick: () => void;
  openQuick: () => void;
  openExpanded: () => void;
  collapse: () => void;
  displayMode: CompanionDisplayMode;
  setDisplayMode: (mode: CompanionDisplayMode) => void;
  toggleDisplayMode: () => void;
  position: CompanionPoint;
  setPosition: (point: CompanionPoint) => void;
  nudgePosition: (dx: number, dy: number) => void;
  resetPosition: () => void;
  windowPosition: CompanionPoint | null;
  setWindowPosition: (point: CompanionPoint | null) => void;
  resetWindowPosition: () => void;
  dragging: boolean;
  dragTilt: number;
  dragDirection: CompanionDragDirection;
  justDropped: boolean;
  consumeDidDrag: () => boolean;
  onPointerDown: CompanionDragHandlers["onPointerDown"];
  onPointerMove: CompanionDragHandlers["onPointerMove"];
  onPointerUp: CompanionDragHandlers["onPointerUp"];
  onPointerCancel: CompanionDragHandlers["onPointerCancel"];
  onClickCapture: CompanionDragHandlers["onClickCapture"];
  dragHandlers: CompanionDragHandlers;
  windowDragging: boolean;
  windowDragHandlers: CompanionWindowDragHandlers;
  quadrant: CompanionQuadrant;
  viewport: CompanionSize;
  hydrated: boolean;
};

type DragSession = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startPosX: number;
  startPosY: number;
  size: CompanionSize;
  moved: boolean;
};

type PetDragSession = DragSession & {
  lastClientX: number;
  tilt: number;
  direction: CompanionDragDirection;
};

export function clampCompanionPosition(
  point: CompanionPoint,
  viewport: { width: number; height: number },
  size: { width: number; height: number },
  margin = COMPANION_DEFAULT_MARGIN,
): CompanionPoint {
  const vw = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 0;
  const vh = Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 0;
  const w = Number.isFinite(size.width) && size.width > 0 ? size.width : 0;
  const h = Number.isFinite(size.height) && size.height > 0 ? size.height : 0;
  const safeMargin = Number.isFinite(margin) && margin >= 0 ? margin : COMPANION_DEFAULT_MARGIN;

  const availableX = vw - w;
  const marginX = availableX <= 0 ? 0 : Math.min(safeMargin, Math.floor(availableX / 2));
  const minX = marginX;
  const maxX = Math.max(minX, vw - w - marginX);

  const availableY = vh - h;
  const marginY = availableY <= 0 ? 0 : Math.min(safeMargin, Math.floor(availableY / 2));
  const minY = marginY;
  const maxY = Math.max(minY, vh - h - marginY);

  const rawX = Number.isFinite(point.x) ? point.x : maxX;
  const rawY = Number.isFinite(point.y) ? point.y : maxY;

  return {
    x: Math.round(Math.min(maxX, Math.max(minX, rawX))),
    y: Math.round(Math.min(maxY, Math.max(minY, rawY))),
  };
}

export function getCompanionQuadrant(
  point: CompanionPoint,
  viewport: { width: number; height: number },
  size: { width: number; height: number },
): CompanionQuadrant {
  const centerX = point.x + size.width / 2;
  const centerY = point.y + size.height / 2;
  const horizontal = centerX < viewport.width / 2 ? "left" : "right";
  const vertical = centerY < viewport.height / 2 ? "top" : "bottom";
  return `${vertical}-${horizontal}`;
}

const COMPANION_DEFAULT_RIGHT_INSET = 32;
const COMPANION_DEFAULT_BOTTOM_INSET = 148;

function defaultPosition(
  viewport: CompanionSize,
  size: CompanionSize,
  margin: number,
  corner: CompanionQuadrant = "bottom-right",
): CompanionPoint {
  const topInset = 80;
  const x =
    corner === "bottom-left" || corner === "top-left"
      ? COMPANION_DEFAULT_RIGHT_INSET
      : viewport.width - size.width - COMPANION_DEFAULT_RIGHT_INSET;
  const y =
    corner === "top-left" || corner === "top-right"
      ? topInset
      : viewport.height - size.height - COMPANION_DEFAULT_BOTTOM_INSET;
  return clampCompanionPosition({ x, y }, viewport, size, margin);
}

function getDefaultBottomRightPosition(viewport: CompanionSize, size: CompanionSize, margin: number): CompanionPoint {
  return clampCompanionPosition(
    {
      x: viewport.width - size.width - margin,
      y: viewport.height - size.height - margin,
    },
    viewport,
    size,
    margin,
  );
}

function getDefaultExpandedWindowSize(viewport: CompanionSize): CompanionSize {
  return {
    width: Math.max(280, Math.min(360, viewport.width - 24)),
    height: Math.max(320, Math.min(560, viewport.height - 64)),
  };
}

function readStoredDisplayMode(): CompanionDisplayMode | null {
  try {
    const raw = window.localStorage.getItem(COMPANION_MODE_STORAGE_KEY);
    if (raw === "pet" || raw === "mini") return raw;
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
  return null;
}

function readStoredPosition(): CompanionPoint | null {
  try {
    const raw = window.localStorage.getItem(COMPANION_POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      "x" in parsed &&
      "y" in parsed &&
      typeof parsed.x === "number" &&
      typeof parsed.y === "number" &&
      Number.isFinite(parsed.x) &&
      Number.isFinite(parsed.y)
    ) {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
    // Ignore malformed or inaccessible storage values.
  }
  return null;
}

function writeStoredPosition(point: CompanionPoint): void {
  try {
    window.localStorage.setItem(
      COMPANION_POS_STORAGE_KEY,
      JSON.stringify({ x: Math.round(point.x), y: Math.round(point.y) }),
    );
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

function clearStoredPosition(): void {
  try {
    window.localStorage.removeItem(COMPANION_POS_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'));
}

const OVERLAY_POPUP_SELECTOR = [
  '[role="menu"]',
  '[role="listbox"]',
  '[role="alertdialog"]',
  '[role="dialog"][aria-modal="true"]',
  "dialog[open]",
  "[data-radix-popper-content-wrapper]",
  "[data-radix-menu-content]",
  "[data-radix-dialog-content]",
  "[data-base-ui-portal]",
].join(", ");

function isFocusInsideBlockingOverlay(target: EventTarget | null): boolean {
  const candidates: Element[] = [];
  if (target instanceof Element) candidates.push(target);
  if (
    typeof document !== "undefined" &&
    document.activeElement instanceof Element &&
    document.activeElement !== target
  ) {
    candidates.push(document.activeElement);
  }

  return candidates.some((el) => Boolean(el.closest(OVERLAY_POPUP_SELECTOR)));
}

const INTERACTIVE_DRAG_EXCLUSION_SELECTOR = 'button, a, input, select, textarea, [role="button"], [data-no-drag]';

function isInteractiveDragExclusion(target: EventTarget | null, boundary?: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const match = target.closest(INTERACTIVE_DRAG_EXCLUSION_SELECTOR);
  if (!match) return false;
  if (boundary instanceof Element && (match === boundary || !boundary.contains(match))) {
    return false;
  }
  return true;
}

export function useCompanionLayout(options: UseCompanionLayoutOptions = {}): UseCompanionLayoutReturn {
  const petWidth = options.petSize?.width ?? DEFAULT_PET_SIZE.width;
  const petHeight = options.petSize?.height ?? DEFAULT_PET_SIZE.height;
  const miniWidth = options.miniSize?.width ?? DEFAULT_MINI_SIZE.width;
  const miniHeight = options.miniSize?.height ?? DEFAULT_MINI_SIZE.height;
  const customWindowWidth = options.windowSize?.width;
  const customWindowHeight = options.windowSize?.height;
  const margin = options.margin ?? COMPANION_DEFAULT_MARGIN;
  const defaultCorner = options.defaultCorner ?? "bottom-right";
  const disableShortcuts = options.disableShortcuts ?? false;
  const onShortcutToggleRef = useRef(options.onShortcutToggle);
  onShortcutToggleRef.current = options.onShortcutToggle;
  const getVisualOffsetRef = useRef(options.getVisualOffset);
  getVisualOffsetRef.current = options.getVisualOffset;
  const onDragStartRef = useRef(options.onDragStart);
  onDragStartRef.current = options.onDragStart;
  const defaultCornerRef = useRef(defaultCorner);
  defaultCornerRef.current = defaultCorner;

  const [view, setView] = useState<CompanionView>("collapsed");
  const [internalDisplayMode, setDisplayModeState] = useState<CompanionDisplayMode>(options.displayMode ?? "pet");
  const displayMode = options.displayMode ?? internalDisplayMode;
  const [viewport, setViewport] = useState<CompanionSize>(DEFAULT_VIEWPORT);
  const [hydrated, setHydrated] = useState(false);
  const [position, setPositionState] = useState<CompanionPoint>(() =>
    defaultPosition(DEFAULT_VIEWPORT, { width: petWidth, height: petHeight }, margin, defaultCorner),
  );
  const [windowPosition, setWindowPositionState] = useState<CompanionPoint | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dragTilt, setDragTilt] = useState(0);
  const [dragDirection, setDragDirection] = useState<CompanionDragDirection>(null);
  const [justDropped, setJustDropped] = useState(false);
  const [windowDragging, setWindowDragging] = useState(false);

  const hasCustomPositionRef = useRef(false);
  const positionRef = useRef(position);
  positionRef.current = position;

  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const activeSize = useMemo<CompanionSize>(
    () => (displayMode === "mini" ? { width: miniWidth, height: miniHeight } : { width: petWidth, height: petHeight }),
    [displayMode, miniWidth, miniHeight, petWidth, petHeight],
  );
  const activeSizeRef = useRef(activeSize);
  activeSizeRef.current = activeSize;

  const resolvedWindowSize = useMemo<CompanionSize>(() => {
    if (customWindowWidth !== undefined && customWindowHeight !== undefined) {
      return { width: customWindowWidth, height: customWindowHeight };
    }
    return getDefaultExpandedWindowSize(viewport);
  }, [customWindowWidth, customWindowHeight, viewport]);
  const windowSizeRef = useRef(resolvedWindowSize);
  windowSizeRef.current = resolvedWindowSize;

  const dragSessionRef = useRef<PetDragSession | null>(null);
  const suppressNextClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  const justDroppedTimerRef = useRef<number | null>(null);
  const windowDragSessionRef = useRef<DragSession | null>(null);
  const lastMeasuredWindowSizeRef = useRef<CompanionSize | null>(null);

  // Hydrate persisted mode & position on client mount and keep clamped on viewport resize.
  useEffect(() => {
    const currentViewport: CompanionSize = {
      width: window.innerWidth,
      height: window.innerHeight,
    };
    const storedMode = readStoredDisplayMode() ?? "pet";
    const initialSize: CompanionSize =
      storedMode === "mini" ? { width: miniWidth, height: miniHeight } : { width: petWidth, height: petHeight };
    const storedPos = readStoredPosition();

    viewportRef.current = currentViewport;
    activeSizeRef.current = initialSize;
    setViewport(currentViewport);
    setDisplayModeState(storedMode);

    if (storedPos) {
      hasCustomPositionRef.current = true;
      const clamped = clampCompanionPosition(storedPos, currentViewport, initialSize, margin);
      positionRef.current = clamped;
      setPositionState(clamped);
    } else {
      hasCustomPositionRef.current = false;
      const initial = defaultPosition(currentViewport, initialSize, margin, defaultCornerRef.current);
      positionRef.current = initial;
      setPositionState(initial);
    }

    setHydrated(true);

    const handleResize = () => {
      const nextViewport: CompanionSize = {
        width: window.innerWidth,
        height: window.innerHeight,
      };
      setViewport(nextViewport);

      const size = activeSizeRef.current;
      setPositionState((prev) =>
        hasCustomPositionRef.current
          ? clampCompanionPosition(prev, nextViewport, size, margin)
          : defaultPosition(nextViewport, size, margin, defaultCornerRef.current),
      );

      setWindowPositionState((prev) => {
        if (!prev) return null;
        const winSize =
          lastMeasuredWindowSizeRef.current ??
          (customWindowWidth !== undefined && customWindowHeight !== undefined
            ? { width: customWindowWidth, height: customWindowHeight }
            : getDefaultExpandedWindowSize(nextViewport));
        return clampCompanionPosition(prev, nextViewport, winSize, COMPANION_WINDOW_MARGIN);
      });
    };

    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
      if (justDroppedTimerRef.current !== null) {
        window.clearTimeout(justDroppedTimerRef.current);
        justDroppedTimerRef.current = null;
      }
    };
  }, [petWidth, petHeight, miniWidth, miniHeight, customWindowWidth, customWindowHeight, margin]);

  // Keep uncustomized anchor synced when defaultCorner hydrates/changes and re-clamp when activeSize changes.
  useEffect(() => {
    if (!hydrated) return;
    setPositionState((prev) => {
      const next = hasCustomPositionRef.current
        ? clampCompanionPosition(prev, viewportRef.current, activeSize, margin)
        : defaultPosition(viewportRef.current, activeSize, margin, defaultCorner);
      if (next.x === prev.x && next.y === prev.y) return prev;
      positionRef.current = next;
      return next;
    });
  }, [hydrated, defaultCorner, activeSize, margin]);

  // Global keyboard shortcuts: Alt+Space or (Meta|Ctrl)+. toggles quick <-> collapsed; Escape collapses.
  useEffect(() => {
    if (disableShortcuts) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const isAltSpace =
        event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        (event.code === "Space" || event.key === " " || event.key === "\u00a0");

      if (isAltSpace) {
        if (event.repeat || isEditableElement(event.target)) return;
        event.preventDefault();
        if (onShortcutToggleRef.current?.() === true) return;
        setView((current) => (current === "collapsed" ? "quick" : "collapsed"));
        return;
      }

      const isModPeriod =
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === "." || event.code === "Period");

      if (isModPeriod) {
        if (event.repeat) return;
        event.preventDefault();
        if (onShortcutToggleRef.current?.() === true) return;
        setView((current) => (current === "collapsed" ? "quick" : "collapsed"));
        return;
      }

      if (event.key === "Escape" && view !== "collapsed") {
        if (event.defaultPrevented) return;
        if (isFocusInsideBlockingOverlay(event.target)) return;
        event.preventDefault();
        setView("collapsed");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [disableShortcuts, view]);

  const toggleQuick = useCallback(() => {
    setView((current) => (current === "collapsed" ? "quick" : "collapsed"));
  }, []);

  const openQuick = useCallback(() => setView("quick"), []);
  const openExpanded = useCallback(() => setView("expanded"), []);
  const collapse = useCallback(() => setView("collapsed"), []);

  const setDisplayMode = useCallback(
    (mode: CompanionDisplayMode) => {
      setDisplayModeState(mode);

      const nextSize: CompanionSize =
        mode === "mini" ? { width: miniWidth, height: miniHeight } : { width: petWidth, height: petHeight };
      const currentViewport = viewportRef.current;

      setPositionState((prev) => {
        const next = hasCustomPositionRef.current
          ? clampCompanionPosition(prev, currentViewport, nextSize, margin)
          : defaultPosition(currentViewport, nextSize, margin, defaultCornerRef.current);
        positionRef.current = next;
        return next;
      });
    },
    [miniWidth, miniHeight, petWidth, petHeight, margin],
  );

  const toggleDisplayMode = useCallback(() => {
    setDisplayMode(displayMode === "pet" ? "mini" : "pet");
  }, [displayMode, setDisplayMode]);

  const setPosition = useCallback(
    (point: CompanionPoint) => {
      const clamped = clampCompanionPosition(point, viewportRef.current, activeSizeRef.current, margin);
      hasCustomPositionRef.current = true;
      positionRef.current = clamped;
      setPositionState(clamped);
      writeStoredPosition(clamped);
    },
    [margin],
  );

  const nudgePosition = useCallback(
    (dx: number, dy: number) => {
      const visualOffset = getVisualOffsetRef.current?.() ?? { x: 0, y: 0 };
      if (visualOffset.x !== 0 || visualOffset.y !== 0) {
        onDragStartRef.current?.();
      }
      const clamped = clampCompanionPosition(
        { x: positionRef.current.x + visualOffset.x + dx, y: positionRef.current.y + visualOffset.y + dy },
        viewportRef.current,
        activeSizeRef.current,
        margin,
      );
      hasCustomPositionRef.current = true;
      positionRef.current = clamped;
      setPositionState(clamped);
      writeStoredPosition(clamped);
    },
    [margin],
  );

  const resetPosition = useCallback(() => {
    hasCustomPositionRef.current = false;
    clearStoredPosition();
    const next = defaultPosition(viewportRef.current, activeSizeRef.current, margin, defaultCornerRef.current);
    positionRef.current = next;
    setPositionState(next);
  }, [margin]);

  const setWindowPosition = useCallback((point: CompanionPoint | null) => {
    if (point === null) {
      setWindowPositionState(null);
      return;
    }
    const winSize = lastMeasuredWindowSizeRef.current ?? windowSizeRef.current;
    setWindowPositionState(clampCompanionPosition(point, viewportRef.current, winSize, COMPANION_WINDOW_MARGIN));
  }, []);

  const resetWindowPosition = useCallback(() => {
    setWindowPositionState(null);
  }, []);

  const clearClickSuppression = useCallback(() => {
    suppressNextClickRef.current = false;
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
  }, []);

  const clearJustDroppedTimer = useCallback(() => {
    if (justDroppedTimerRef.current !== null) {
      window.clearTimeout(justDroppedTimerRef.current);
      justDroppedTimerRef.current = null;
    }
  }, []);

  const consumeDidDrag = useCallback(() => {
    if (!suppressNextClickRef.current) return false;
    clearClickSuppression();
    return true;
  }, [clearClickSuppression]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      if (isInteractiveDragExclusion(event.target, event.currentTarget)) return;
      clearClickSuppression();
      clearJustDroppedTimer();
      setJustDropped(false);
      setDragDirection(null);

      dragSessionRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        lastClientX: event.clientX,
        startPosX: positionRef.current.x,
        startPosY: positionRef.current.y,
        size: activeSizeRef.current,
        moved: false,
        tilt: 0,
        direction: null,
      };

      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore when synthetic events do not support pointer capture.
      }
    },
    [clearClickSuppression, clearJustDroppedTimer],
  );

  const endActiveDrag = useCallback(
    (cancelled: boolean) => {
      const session = dragSessionRef.current;
      if (!session) {
        setDragging(false);
        setDragTilt(0);
        setDragDirection(null);
        return;
      }

      dragSessionRef.current = null;
      setDragTilt(0);
      setDragDirection(null);
      setDragging(false);

      if (session.moved) {
        hasCustomPositionRef.current = true;
        writeStoredPosition(positionRef.current);
        if (!cancelled) {
          clearJustDroppedTimer();
          setJustDropped(true);
          justDroppedTimerRef.current = window.setTimeout(() => {
            justDroppedTimerRef.current = null;
            setJustDropped(false);
          }, COMPANION_JUST_DROPPED_MS);
        }
        suppressNextClickRef.current = true;
        if (suppressTimerRef.current !== null) {
          window.clearTimeout(suppressTimerRef.current);
        }
        suppressTimerRef.current = window.setTimeout(() => {
          suppressNextClickRef.current = false;
          suppressTimerRef.current = null;
        }, 0);
      }
    },
    [clearJustDroppedTimer],
  );

  const endActiveWindowDrag = useCallback(() => {
    windowDragSessionRef.current = null;
    setWindowDragging(false);
  }, []);

  // Global safety net: never allow drag state to stick if pointer capture is lost,
  // mouse is released outside the viewport, or the window loses focus.
  useEffect(() => {
    if (!dragging) return;
    const handleWindowEnd = () => endActiveDrag(false);
    const handleWindowCancel = () => endActiveDrag(true);
    window.addEventListener("pointerup", handleWindowEnd);
    window.addEventListener("pointercancel", handleWindowCancel);
    window.addEventListener("blur", handleWindowCancel);
    return () => {
      window.removeEventListener("pointerup", handleWindowEnd);
      window.removeEventListener("pointercancel", handleWindowCancel);
      window.removeEventListener("blur", handleWindowCancel);
    };
  }, [dragging, endActiveDrag]);

  useEffect(() => {
    if (!windowDragging) return;
    window.addEventListener("pointerup", endActiveWindowDrag);
    window.addEventListener("pointercancel", endActiveWindowDrag);
    window.addEventListener("blur", endActiveWindowDrag);
    return () => {
      window.removeEventListener("pointerup", endActiveWindowDrag);
      window.removeEventListener("pointercancel", endActiveWindowDrag);
      window.removeEventListener("blur", endActiveWindowDrag);
    };
  }, [windowDragging, endActiveWindowDrag]);

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
        endActiveDrag(false);
        return;
      }

      const dx = event.clientX - session.startClientX;
      const dy = event.clientY - session.startClientY;

      if (!session.moved) {
        if (Math.hypot(dx, dy) < COMPANION_DRAG_THRESHOLD_PX) return;
        const visualOffset = getVisualOffsetRef.current?.() ?? { x: 0, y: 0 };
        if (visualOffset.x !== 0 || visualOffset.y !== 0) {
          session.startPosX = positionRef.current.x + visualOffset.x;
          session.startPosY = positionRef.current.y + visualOffset.y;
        }
        onDragStartRef.current?.();
        session.moved = true;
        setDragging(true);
      }

      const stepDx = event.clientX - session.lastClientX;
      session.lastClientX = event.clientX;

      if (stepDx < -COMPANION_DRAG_DIRECTION_THRESHOLD_PX && session.direction !== "left") {
        session.direction = "left";
        setDragDirection("left");
      } else if (stepDx > COMPANION_DRAG_DIRECTION_THRESHOLD_PX && session.direction !== "right") {
        session.direction = "right";
        setDragDirection("right");
      }

      const targetTilt = Math.max(-COMPANION_MAX_DRAG_TILT_DEG, Math.min(COMPANION_MAX_DRAG_TILT_DEG, stepDx * 1.15));
      const blendedTilt = Math.round((session.tilt * 0.55 + targetTilt * 0.45) * 10) / 10;
      const nextTilt =
        Math.abs(blendedTilt) < 0.2
          ? 0
          : Math.max(-COMPANION_MAX_DRAG_TILT_DEG, Math.min(COMPANION_MAX_DRAG_TILT_DEG, blendedTilt));
      session.tilt = nextTilt;
      setDragTilt(nextTilt);

      const next = clampCompanionPosition(
        { x: session.startPosX + dx, y: session.startPosY + dy },
        viewportRef.current,
        session.size,
        margin,
      );
      positionRef.current = next;
      setPositionState(next);
    },
    [margin, endActiveDrag],
  );

  const finishDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;

      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release errors on synthetic events.
      }

      if (session.moved && event.currentTarget instanceof HTMLElement) {
        event.currentTarget.blur();
      }
      endActiveDrag(event.type === "pointercancel" || event.type === "lostpointercapture");
    },
    [endActiveDrag],
  );

  const onClickCapture = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (!suppressNextClickRef.current) return;
      clearClickSuppression();
      event.preventDefault();
      event.stopPropagation();
    },
    [clearClickSuppression],
  );

  const onWindowPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      if (isInteractiveDragExclusion(event.target, event.currentTarget)) return;

      const windowEl = event.currentTarget.closest("[data-companion-window]");
      const rect = windowEl?.getBoundingClientRect();
      const measuredSize: CompanionSize = rect
        ? { width: Math.round(rect.width), height: Math.round(rect.height) }
        : windowSizeRef.current;
      lastMeasuredWindowSizeRef.current = measuredSize;

      const startPoint: CompanionPoint = rect
        ? { x: Math.round(rect.left), y: Math.round(rect.top) }
        : (windowPosition ?? getDefaultBottomRightPosition(viewportRef.current, measuredSize, COMPANION_WINDOW_MARGIN));

      windowDragSessionRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPosX: startPoint.x,
        startPosY: startPoint.y,
        size: measuredSize,
        moved: false,
      };

      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore when synthetic events do not support pointer capture.
      }
    },
    [windowPosition],
  );

  const onWindowPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = windowDragSessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
        endActiveWindowDrag();
        return;
      }

      const dx = event.clientX - session.startClientX;
      const dy = event.clientY - session.startClientY;

      if (!session.moved) {
        if (Math.hypot(dx, dy) < COMPANION_DRAG_THRESHOLD_PX) return;
        session.moved = true;
        setWindowDragging(true);
      }

      const next = clampCompanionPosition(
        { x: session.startPosX + dx, y: session.startPosY + dy },
        viewportRef.current,
        session.size,
        COMPANION_WINDOW_MARGIN,
      );
      setWindowPositionState(next);
    },
    [endActiveWindowDrag],
  );

  const finishWindowDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = windowDragSessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;

      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release errors on synthetic events.
      }

      endActiveWindowDrag();
    },
    [endActiveWindowDrag],
  );

  const dragHandlers = useMemo<CompanionDragHandlers>(
    () => ({
      onPointerDown,
      onPointerMove,
      onPointerUp: finishDrag,
      onPointerCancel: finishDrag,
      onLostPointerCapture: finishDrag,
      onClickCapture,
    }),
    [onPointerDown, onPointerMove, finishDrag, onClickCapture],
  );

  const windowDragHandlers = useMemo<CompanionWindowDragHandlers>(
    () => ({
      onPointerDown: onWindowPointerDown,
      onPointerMove: onWindowPointerMove,
      onPointerUp: finishWindowDrag,
      onPointerCancel: finishWindowDrag,
      onLostPointerCapture: finishWindowDrag,
    }),
    [onWindowPointerDown, onWindowPointerMove, finishWindowDrag],
  );

  const quadrant = useMemo<CompanionQuadrant>(
    () => getCompanionQuadrant(position, viewport, activeSize),
    [position, viewport, activeSize],
  );

  return {
    view,
    setView,
    toggleQuick,
    openQuick,
    openExpanded,
    collapse,
    displayMode,
    setDisplayMode,
    toggleDisplayMode,
    position,
    setPosition,
    nudgePosition,
    resetPosition,
    windowPosition,
    setWindowPosition,
    resetWindowPosition,
    dragging,
    dragTilt,
    dragDirection,
    justDropped,
    consumeDidDrag,
    onPointerDown,
    onPointerMove,
    onPointerUp: finishDrag,
    onPointerCancel: finishDrag,
    onClickCapture,
    dragHandlers,
    windowDragging,
    windowDragHandlers,
    quadrant,
    viewport,
    hydrated,
  };
}

"use client";

import { useTranslations } from "next-intl";
import { Code, Columns2, Eye, Maximize2, Minimize2, Rows2 } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "./button.tsx";
import { ButtonGroup } from "./button-group.tsx";
import { Tabs, TabsList, TabsTrigger } from "./tabs.tsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip.tsx";

export type WorkbenchView = "input" | "split" | "preview";
export type WorkbenchLayout = "side-by-side" | "stacked";

type Presentation = {
  focused: boolean;
  setFocused: (focused: boolean) => void;
  view: WorkbenchView;
  setView: (view: WorkbenchView) => void;
  layout: WorkbenchLayout | null;
  setLayout: (layout: WorkbenchLayout) => void;
  defaultLayout: WorkbenchLayout | undefined;
  hasPanes: boolean;
  registerPanes: (id: string, layout?: WorkbenchLayout) => () => void;
  narrow: boolean;
};

const PresentationContext = createContext<Presentation | null>(null);

export function WorkbenchPresentationProvider({ children, storageKey }: { children: ReactNode; storageKey?: string }) {
  const [focused, setFocused] = useState(false);
  const [view, setView] = useState<WorkbenchView>("split");
  const [layout, setLayoutState] = useState<WorkbenchLayout | null>(null);
  const [panes, setPanes] = useState<ReadonlyMap<string, WorkbenchLayout | undefined>>(new Map());
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    let saved: string | null = null;
    try {
      if (storageKey) saved = window.localStorage.getItem(storageKey);
    } catch {
      // Storage may be blocked; keep the tool's default layout.
    }
    setLayoutState(saved === "stacked" || saved === "side-by-side" ? saved : null);
  }, [storageKey]);
  const setLayout = useCallback(
    (next: WorkbenchLayout) => {
      setLayoutState(next);
      try {
        if (storageKey) window.localStorage.setItem(storageKey, next);
      } catch {
        // The selected layout still works when persistence is unavailable.
      }
    },
    [storageKey],
  );
  useEffect(() => {
    const query = matchMedia("(max-width: 64rem)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const registerPanes = useCallback((id: string, layout?: WorkbenchLayout) => {
    setPanes((previous) => new Map(previous).set(id, layout));
    return () =>
      setPanes((previous) => {
        const next = new Map(previous);
        next.delete(id);
        return next;
      });
  }, []);
  const value = useMemo(
    () => ({
      focused,
      setFocused,
      view,
      setView,
      layout,
      setLayout,
      defaultLayout: Array.from(panes.values()).find((layout) => layout !== undefined),
      hasPanes: panes.size > 0,
      registerPanes,
      narrow,
    }),
    [focused, view, layout, setLayout, panes, registerPanes, narrow],
  );
  return <PresentationContext.Provider value={value}>{children}</PresentationContext.Provider>;
}

export function useWorkbenchPresentation() {
  return useContext(PresentationContext);
}

/** Only actual input/result pairs register; settings and two-input comparisons do not. */
export function useWorkbenchPaneView(enabled: boolean, defaultLayout?: WorkbenchLayout) {
  const context = useWorkbenchPresentation();
  const id = useId();
  const register = context?.registerPanes;
  useEffect(() => {
    if (enabled && register) return register(id, defaultLayout);
  }, [enabled, id, register, defaultLayout]);
  if (!enabled || !context?.focused) return "split";
  return context.narrow && context.view === "split" ? "input" : context.view;
}

export function WorkbenchViewControl() {
  const t = useTranslations("Workbench");
  const context = useWorkbenchPresentation();
  if (!context?.focused || !context.hasPanes) return null;
  const value = context.narrow && context.view === "split" ? "input" : context.view;
  return (
    <Tabs value={value} onValueChange={(next) => context.setView(next as WorkbenchView)}>
      <TabsList aria-label={t("workspaceView")} variant="line">
        <TabsTrigger className="h-8 py-0 text-[13px] data-[state=active]:text-primary" value="input">
          <Code aria-hidden="true" />
          {t("input")}
        </TabsTrigger>
        {!context.narrow && (
          <TabsTrigger className="h-8 py-0 text-[13px] data-[state=active]:text-primary" value="split">
            <Columns2 aria-hidden="true" />
            {t("split")}
          </TabsTrigger>
        )}
        <TabsTrigger className="h-8 py-0 text-[13px] data-[state=active]:text-primary" value="preview">
          <Eye aria-hidden="true" />
          {t("preview")}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

export function WorkbenchLayoutControl() {
  const t = useTranslations("Workbench");
  const context = useWorkbenchPresentation();
  if (!context?.defaultLayout || context.narrow) return null;
  const selected = context.layout ?? context.defaultLayout;
  return (
    <TooltipProvider>
      <ButtonGroup aria-label={t("workspaceLayout")}>
        {(
          [
            { value: "stacked", label: t("stackedLayout"), icon: Rows2 },
            { value: "side-by-side", label: t("sideBySideLayout"), icon: Columns2 },
          ] as const
        ).map(({ value, label, icon: Icon }) => (
          <Tooltip key={value}>
            <TooltipTrigger asChild>
              <Button
                aria-label={label}
                aria-pressed={selected === value}
                className="aria-pressed:bg-accent aria-pressed:text-primary"
                onClick={() => {
                  context.setLayout(value);
                  context.setView("split");
                }}
                size="icon-sm"
                variant="outline"
              >
                <Icon aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        ))}
      </ButtonGroup>
    </TooltipProvider>
  );
}

export function WorkbenchFocusButton() {
  const t = useTranslations("Workbench");
  const context = useWorkbenchPresentation();
  if (!context) return null;
  const Icon = context.focused ? Minimize2 : Maximize2;
  return (
    <Button
      aria-pressed={context.focused}
      data-workbench-focus-trigger
      onClick={() => context.setFocused(!context.focused)}
      size="sm"
      variant="outline"
    >
      <Icon aria-hidden="true" />
      {context.focused ? t("exitFocusMode") : t("expandWorkspace")}
    </Button>
  );
}

/** Animate layout changes without remounting content or delaying interaction. */
export function useWorkbenchMotion(container: RefObject<HTMLElement | null>, state: boolean | string) {
  const previous = useRef(state);
  const animation = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    if (previous.current === state) return;
    previous.current = state;
    animation.current?.cancel();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    animation.current = element.animate([{ opacity: 0.96 }, { opacity: 1 }], { duration: 180, easing: "ease-in-out" });
  }, [container, state]);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const cancel = () => {
      if (preference.matches) animation.current?.cancel();
    };
    preference.addEventListener("change", cancel);
    return () => {
      preference.removeEventListener("change", cancel);
      animation.current?.cancel();
    };
  }, [container]);
}

/** Expand the existing DOM, never portal or remount the editor. */
export function useWorkbenchFocus(container: RefObject<HTMLElement | null>) {
  const context = useWorkbenchPresentation();
  const requestedFocus = context?.focused ?? false;
  const [holdingFocus, setHoldingFocus] = useState(false);
  const focused = requestedFocus || holdingFocus;
  const setFocused = context?.setFocused;
  const normalBounds = useRef<DOMRect | null>(null);
  const focusAnimation = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    if (!requestedFocus && !holdingFocus) {
      focusAnimation.current?.cancel();
      normalBounds.current = element.getBoundingClientRect();
      return;
    }
    const current = element.getBoundingClientRect();
    const interrupted = focusAnimation.current?.playState === "running";
    focusAnimation.current?.cancel();
    const normal = normalBounds.current ?? current;
    const from = requestedFocus && !interrupted ? normal : current;
    const to = requestedFocus ? element.getBoundingClientRect() : normal;
    if (requestedFocus) setHoldingFocus(true);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (!requestedFocus) setHoldingFocus(false);
      return;
    }
    const geometry = (rect: DOMRect) => ({
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${Math.min(rect.height, innerHeight)}px`,
      right: "auto",
      bottom: "auto",
    });
    const animation = element.animate([geometry(from), geometry(to)], {
      duration: 320,
      easing: "cubic-bezier(0.4, 0, 0.2, 1)",
      fill: "both",
    });
    focusAnimation.current = animation;
    void animation.finished
      .then(() => {
        if (focusAnimation.current !== animation) return;
        if (requestedFocus) animation.cancel();
        else setHoldingFocus(false);
      })
      .catch(() => {});
    // holdingFocus keeps the fixed frame in place until the closing animation finishes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container, requestedFocus]);
  useLayoutEffect(() => {
    if (!focused) focusAnimation.current?.cancel();
  }, [focused]);
  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const cancel = () => {
      if (!preference.matches) return;
      focusAnimation.current?.cancel();
      setHoldingFocus(false);
    };
    preference.addEventListener("change", cancel);
    return () => {
      preference.removeEventListener("change", cancel);
      focusAnimation.current?.cancel();
    };
  }, []);
  const [placeholderHeight, setPlaceholderHeight] = useState<number>();
  const lastHeight = useRef<number>(0);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => {
      if (!focused) {
        lastHeight.current = element.offsetHeight;
        normalBounds.current = element.getBoundingClientRect();
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", measure);
    };
  }, [container, focused]);
  useEffect(() => {
    if (!focused || !setFocused || !container.current) return;
    const element = container.current;
    const scroll = { x: window.scrollX, y: window.scrollY };
    const overflow = document.body.style.overflow;
    setPlaceholderHeight(lastHeight.current);
    document.body.style.overflow = "hidden";
    const background: { element: HTMLElement; inert: boolean; visibility: string }[] = [];
    let ancestor: HTMLElement | null = element;
    while (ancestor && ancestor !== document.body) {
      for (const sibling of ancestor.parentElement?.children ?? []) {
        if (
          !(sibling instanceof HTMLElement) ||
          sibling === ancestor ||
          sibling.matches(
            'script, style, [role="dialog"], [role="alertdialog"], [data-slot*="toast"], [data-base-ui-portal]',
          )
        )
          continue;
        background.push({ element: sibling, inert: sibling.inert, visibility: sibling.style.visibility });
        sibling.inert = true;
        sibling.style.visibility = "hidden";
      }
      ancestor = ancestor.parentElement;
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Menus, dialogs and editor completions get first refusal.
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], dialog[open], .cm-tooltip-autocomplete',
        )
      )
        return;
      event.preventDefault();
      setFocused?.(false);
    }
    document.addEventListener("keydown", escape);
    const frameDocuments = new Set<Document>();
    const frames = new Set<HTMLIFrameElement>();
    const attachFrames = () => {
      for (const frame of element.querySelectorAll("iframe")) {
        if (!frames.has(frame)) {
          frames.add(frame);
          frame.addEventListener("load", attachFrames);
        }
        try {
          const childDocument = frame.contentDocument;
          if (childDocument && !frameDocuments.has(childDocument)) {
            frameDocuments.add(childDocument);
            childDocument.addEventListener("keydown", escape);
          }
        } catch {
          // Cross-origin previews retain their own keyboard boundary.
        }
      }
    };
    attachFrames();
    const frameObserver = new MutationObserver(attachFrames);
    frameObserver.observe(element, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("keydown", escape);
      frameObserver.disconnect();
      for (const frame of frames) frame.removeEventListener("load", attachFrames);
      for (const childDocument of frameDocuments) childDocument.removeEventListener("keydown", escape);
      document.body.style.overflow = overflow;
      for (const item of background) {
        item.element.inert = item.inert;
        item.element.style.visibility = item.visibility;
      }
      setPlaceholderHeight(undefined);
      window.scrollTo(scroll.x, scroll.y);
      element.querySelector<HTMLElement>("[data-workbench-focus-trigger]")?.focus({ preventScroll: true });
    };
  }, [container, focused, setFocused]);
  return { focused, placeholderHeight };
}

export type WorkbenchScrollExpandInput = {
  wrapperTop: number;
  wrapperLeft: number;
  wrapperRight: number;
  scrollY: number;
  viewportWidth: number;
  viewportHeight: number;
};

export type WorkbenchScrollExpandMetrics = {
  active: boolean;
  enterProgress: number;
  widthProgress: number;
  heightProgress: number;
  maxExpandLeft: number;
  maxExpandRight: number;
};

const SCROLL_EXPAND_MIN_WIDTH = 1024;
const SCROLL_EXPAND_MAX_WIDTH = 1536;
const SCROLL_EXPAND_MIN_HEIGHT = 600;
const SCROLL_EXPAND_TARGET_INSET_X = 12;
const SCROLL_EXPAND_TARGET_TOP = 12;
const SCROLL_EXPAND_EXIT_START_TOP = -40;
const SCROLL_EXPAND_EXIT_DISTANCE = 220;
const SCROLL_EXPAND_BASE_INSET_Y = 72;
const SCROLL_EXPAND_TARGET_INSET_Y = 24;
const SCROLL_EXPAND_BASE_RADIUS = 12;
const SCROLL_EXPAND_TARGET_RADIUS = 8;
const SCROLL_EXPAND_SMOOTH_SPEED = 14;
const SCROLL_EXPAND_SETTLE_EPSILON = 0.001;

function clamp01(value: number) {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function smootherstep(t: number) {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/** Pure scroll-linked viewport expansion math for desktop workbenches. */
export function computeWorkbenchScrollExpand({
  wrapperTop,
  wrapperLeft,
  wrapperRight,
  scrollY,
  viewportWidth,
  viewportHeight,
}: WorkbenchScrollExpandInput): WorkbenchScrollExpandMetrics {
  if (
    viewportWidth < SCROLL_EXPAND_MIN_WIDTH ||
    viewportWidth > SCROLL_EXPAND_MAX_WIDTH ||
    viewportHeight < SCROLL_EXPAND_MIN_HEIGHT
  ) {
    return {
      active: false,
      enterProgress: 0,
      widthProgress: 0,
      heightProgress: 0,
      maxExpandLeft: 0,
      maxExpandRight: 0,
    };
  }

  const docTop = wrapperTop + scrollY;
  const scrollRange = docTop - SCROLL_EXPAND_TARGET_TOP;
  if (scrollRange <= 1) {
    return {
      active: false,
      enterProgress: 0,
      widthProgress: 0,
      heightProgress: 0,
      maxExpandLeft: 0,
      maxExpandRight: 0,
    };
  }

  const enterProgress = smootherstep(scrollY / scrollRange);
  const exitRaw =
    wrapperTop < SCROLL_EXPAND_EXIT_START_TOP
      ? clamp01((SCROLL_EXPAND_EXIT_START_TOP - wrapperTop) / SCROLL_EXPAND_EXIT_DISTANCE)
      : 0;
  const exitFactor = 1 - smootherstep(exitRaw);

  const widthProgress = enterProgress * exitFactor;
  const heightProgress = enterProgress;

  // Floor to whole pixels so subpixel rounding never causes horizontal overflow.
  const maxExpandLeft = Math.max(0, Math.floor(wrapperLeft - SCROLL_EXPAND_TARGET_INSET_X));
  const maxExpandRight = Math.max(0, Math.floor(viewportWidth - wrapperRight - SCROLL_EXPAND_TARGET_INSET_X));

  return {
    active: true,
    enterProgress,
    widthProgress,
    heightProgress,
    maxExpandLeft,
    maxExpandRight,
  };
}

function clearWorkbenchScrollVars(element: HTMLElement) {
  element.style.removeProperty("--wb-scroll-left");
  element.style.removeProperty("--wb-scroll-right");
  element.style.removeProperty("--wb-scroll-inset-y");
  element.style.removeProperty("--wb-scroll-radius");
}

function applyWorkbenchScrollVars(
  element: HTMLElement,
  widthProgress: number,
  heightProgress: number,
  maxExpandLeft: number,
  maxExpandRight: number,
) {
  if (widthProgress <= 0 && heightProgress <= 0) {
    clearWorkbenchScrollVars(element);
    return;
  }
  const expandLeft = maxExpandLeft * widthProgress;
  const expandRight = maxExpandRight * widthProgress;
  const insetY =
    SCROLL_EXPAND_BASE_INSET_Y - (SCROLL_EXPAND_BASE_INSET_Y - SCROLL_EXPAND_TARGET_INSET_Y) * heightProgress;
  const radius = SCROLL_EXPAND_BASE_RADIUS - (SCROLL_EXPAND_BASE_RADIUS - SCROLL_EXPAND_TARGET_RADIUS) * widthProgress;

  element.style.setProperty("--wb-scroll-left", `${expandLeft.toFixed(2)}px`);
  element.style.setProperty("--wb-scroll-right", `${expandRight.toFixed(2)}px`);
  element.style.setProperty("--wb-scroll-inset-y", `${insetY.toFixed(2)}px`);
  element.style.setProperty("--wb-scroll-radius", `${radius.toFixed(2)}px`);
}

/** Smoothly expand desktop workbenches toward viewport width × height as the user scrolls into them. */
export function useWorkbenchScrollExpand(
  wrapperRef: RefObject<HTMLDivElement | null>,
  sectionRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  focused: boolean,
) {
  useEffect(() => {
    const wrapper = wrapperRef.current;
    const section = sectionRef.current;
    if (!enabled || !wrapper || !section) {
      if (section) clearWorkbenchScrollVars(section);
      return;
    }
    if (focused) return;

    let frame = 0;
    let lastTime = 0;
    let currentWidth = 0;
    let currentHeight = 0;
    let targetWidth = 0;
    let targetHeight = 0;
    let maxExpandLeft = 0;
    let maxExpandRight = 0;

    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

    function readTarget() {
      const rect = wrapper!.getBoundingClientRect();
      const metrics = computeWorkbenchScrollExpand({
        wrapperTop: rect.top,
        wrapperLeft: rect.left,
        wrapperRight: rect.right,
        scrollY: window.scrollY,
        viewportWidth: document.documentElement.clientWidth,
        viewportHeight: window.innerHeight,
      });
      targetWidth = metrics.widthProgress;
      targetHeight = metrics.heightProgress;
      maxExpandLeft = metrics.maxExpandLeft;
      maxExpandRight = metrics.maxExpandRight;
      return metrics;
    }

    function applyImmediate() {
      const metrics = readTarget();
      if (!metrics.active) {
        currentWidth = 0;
        currentHeight = 0;
        clearWorkbenchScrollVars(section!);
        return;
      }
      currentWidth = targetWidth;
      currentHeight = targetHeight;
      applyWorkbenchScrollVars(section!, currentWidth, currentHeight, maxExpandLeft, maxExpandRight);
    }

    function step(now: number) {
      frame = 0;
      const dt = lastTime ? Math.min(0.05, Math.max(0, (now - lastTime) / 1000)) : 1 / 60;
      lastTime = now;

      const alpha = 1 - Math.exp(-SCROLL_EXPAND_SMOOTH_SPEED * dt);
      currentWidth += (targetWidth - currentWidth) * alpha;
      currentHeight += (targetHeight - currentHeight) * alpha;

      const widthDone = Math.abs(targetWidth - currentWidth) < SCROLL_EXPAND_SETTLE_EPSILON;
      const heightDone = Math.abs(targetHeight - currentHeight) < SCROLL_EXPAND_SETTLE_EPSILON;

      if (widthDone) currentWidth = targetWidth;
      if (heightDone) currentHeight = targetHeight;

      applyWorkbenchScrollVars(section!, currentWidth, currentHeight, maxExpandLeft, maxExpandRight);

      if (!widthDone || !heightDone) {
        frame = requestAnimationFrame(step);
      } else {
        lastTime = 0;
      }
    }

    function onScroll() {
      const metrics = readTarget();
      if (!metrics.active || reducedMotion.matches) {
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
          lastTime = 0;
        }
        currentWidth = targetWidth;
        currentHeight = targetHeight;
        applyWorkbenchScrollVars(section!, currentWidth, currentHeight, maxExpandLeft, maxExpandRight);
        return;
      }
      if (!frame) {
        lastTime = 0;
        frame = requestAnimationFrame(step);
      }
    }

    function onResize() {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
        lastTime = 0;
      }
      applyImmediate();
    }

    applyImmediate();
    let lastWrapperWidth = wrapper.offsetWidth;
    const resizeObserver = new ResizeObserver(() => {
      const nextWidth = wrapper.offsetWidth;
      if (nextWidth === lastWrapperWidth) return;
      lastWrapperWidth = nextWidth;
      onResize();
    });
    resizeObserver.observe(wrapper);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    reducedMotion.addEventListener("change", onResize);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      reducedMotion.removeEventListener("change", onResize);
    };
  }, [wrapperRef, sectionRef, enabled, focused]);
}

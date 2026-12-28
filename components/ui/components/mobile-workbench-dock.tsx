"use client";

import {
  Check,
  ChevronUp,
  Copy,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  PanelLeft,
  Play,
  RefreshCw,
  Settings,
  Square,
} from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "./button.tsx";
import { useWorkbenchPresentation } from "./workbench-presentation.tsx";
import { cn } from "../lib/utils.ts";

export type MobileSheetTab = "settings" | "sidebar" | "more";
export type MobileWorkbenchView = "input" | "preview";
export type MobileOutputStatus = "idle" | "running" | "ready" | "error";

export interface MobileFabAction {
  readonly kind: "copy" | "download" | "run" | "cancel" | "regenerate";
  readonly label: string;
  readonly disabled?: boolean;
  readonly running?: boolean;
  readonly onAction: () => void;
}

export interface MobileSheetPanelRegistration {
  readonly id: string;
  readonly kind: "settings" | "sidebar";
  readonly label: string;
  readonly hasChanges?: boolean;
}

export interface MobilePresentationRegistration {
  readonly id: string;
  readonly inputLabel?: string;
  readonly outputLabel?: string;
}

interface MobileWorkbenchContextValue {
  readonly isMobile: boolean;
  readonly activeView: MobileWorkbenchView;
  readonly setActiveView: (view: MobileWorkbenchView) => void;
  readonly hasPresentationSplit: boolean;
  readonly inputLabel: string;
  readonly outputLabel: string;
  readonly outputStatus: MobileOutputStatus;
  readonly setOutputStatus: (status: MobileOutputStatus) => void;
  readonly activeSheet: MobileSheetTab | null;
  readonly openSheet: (tab: MobileSheetTab) => void;
  readonly closeSheet: () => void;
  readonly toggleSheet: (tab: MobileSheetTab) => void;
  readonly sheetExpanded: boolean;
  readonly setSheetExpanded: (expanded: boolean) => void;
  readonly registerPresentation: (registration: MobilePresentationRegistration) => () => void;
  readonly registerSheetPanel: (registration: MobileSheetPanelRegistration) => () => void;
  readonly settingsPanel: MobileSheetPanelRegistration | null;
  readonly sidebarPanel: MobileSheetPanelRegistration | null;
  readonly fabAction: MobileFabAction | null;
  readonly setFabAction: (action: MobileFabAction | null) => void;
  readonly morePortalHost: HTMLDivElement | null;
  readonly settingsPortalHost: HTMLDivElement | null;
  readonly sidebarPortalHost: HTMLDivElement | null;
  readonly setMorePortalHost: (node: HTMLDivElement | null) => void;
  readonly setInlineActionsHost: (node: HTMLDivElement | null) => void;
  readonly inlineActionsHost: HTMLDivElement | null;
  readonly setSettingsPortalHost: (node: HTMLDivElement | null) => void;
  readonly setSidebarPortalHost: (node: HTMLDivElement | null) => void;
  readonly hasMoreContent: boolean;
  readonly setHasMoreContent: (hasContent: boolean) => void;
  readonly setViewLabels: (labels: { input?: string; output?: string }) => void;
}

const MobileWorkbenchContext = createContext<MobileWorkbenchContextValue | null>(null);

export function useMobileWorkbench(): MobileWorkbenchContextValue | null {
  return useContext(MobileWorkbenchContext);
}

export function MobileWorkbenchProvider({
  children,
  defaultInputLabel = "Input",
  defaultOutputLabel = "Output",
}: {
  children: ReactNode;
  defaultInputLabel?: string;
  defaultOutputLabel?: string;
}) {
  const [isMobile, setIsMobile] = useState(false);
  const [activeView, setActiveViewState] = useState<MobileWorkbenchView>("input");
  const [outputStatus, setOutputStatus] = useState<MobileOutputStatus>("idle");
  const [activeSheet, setActiveSheet] = useState<MobileSheetTab | null>(null);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [presentations, setPresentations] = useState<readonly MobilePresentationRegistration[]>([]);
  const [sheetPanels, setSheetPanels] = useState<readonly MobileSheetPanelRegistration[]>([]);
  const [fabAction, setFabAction] = useState<MobileFabAction | null>(null);
  const [morePortalHost, setMorePortalHost] = useState<HTMLDivElement | null>(null);
  const [inlineActionsHost, setInlineActionsHost] = useState<HTMLDivElement | null>(null);
  const [settingsPortalHost, setSettingsPortalHost] = useState<HTMLDivElement | null>(null);
  const [sidebarPortalHost, setSidebarPortalHost] = useState<HTMLDivElement | null>(null);
  const [hasMoreContent, setHasMoreContent] = useState(false);
  const [customLabels, setCustomLabels] = useState<{ input?: string; output?: string }>({});

  useEffect(() => {
    const query = window.matchMedia("(max-width: 767.98px)");
    const update = () => {
      setIsMobile(query.matches);
      if (!query.matches) {
        setActiveSheet(null);
        setSheetExpanded(false);
      }
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const registerPresentation = useCallback((registration: MobilePresentationRegistration) => {
    setPresentations((prev) => [...prev.filter((item) => item.id !== registration.id), registration]);
    return () => setPresentations((prev) => prev.filter((item) => item.id !== registration.id));
  }, []);

  const registerSheetPanel = useCallback((registration: MobileSheetPanelRegistration) => {
    setSheetPanels((prev) => [...prev.filter((item) => item.id !== registration.id), registration]);
    return () => setSheetPanels((prev) => prev.filter((item) => item.id !== registration.id));
  }, []);

  const closeSheet = useCallback(() => {
    setActiveSheet(null);
    setSheetExpanded(false);
  }, []);

  const openSheet = useCallback((tab: MobileSheetTab) => {
    setActiveSheet(tab);
  }, []);

  const toggleSheet = useCallback((tab: MobileSheetTab) => {
    setActiveSheet((current) => {
      if (current === tab) {
        setSheetExpanded(false);
        return null;
      }
      return tab;
    });
  }, []);

  const setActiveView = useCallback((view: MobileWorkbenchView) => {
    setActiveViewState(view);
    setActiveSheet(null);
    setSheetExpanded(false);
  }, []);

  const setViewLabels = useCallback((labels: { input?: string; output?: string }) => {
    setCustomLabels((prev) => (prev.input === labels.input && prev.output === labels.output ? prev : labels));
  }, []);

  const settingsPanel = sheetPanels.find((panel) => panel.kind === "settings") ?? null;
  const sidebarPanel = sheetPanels.find((panel) => panel.kind === "sidebar") ?? null;
  const activePresentation = presentations[0] ?? null;

  const value = useMemo<MobileWorkbenchContextValue>(
    () => ({
      isMobile,
      activeView,
      setActiveView,
      hasPresentationSplit: presentations.length > 0,
      inputLabel: customLabels.input ?? activePresentation?.inputLabel ?? defaultInputLabel,
      outputLabel: customLabels.output ?? activePresentation?.outputLabel ?? defaultOutputLabel,
      outputStatus,
      setOutputStatus,
      activeSheet,
      openSheet,
      closeSheet,
      toggleSheet,
      sheetExpanded,
      setSheetExpanded,
      registerPresentation,
      registerSheetPanel,
      settingsPanel,
      sidebarPanel,
      fabAction,
      setFabAction,
      morePortalHost,
      settingsPortalHost,
      sidebarPortalHost,
      setMorePortalHost,
      inlineActionsHost,
      setInlineActionsHost,
      setSettingsPortalHost,
      setSidebarPortalHost,
      hasMoreContent,
      setHasMoreContent,
      setViewLabels,
    }),
    [
      isMobile,
      activeView,
      setActiveView,
      presentations.length,
      customLabels.input,
      customLabels.output,
      activePresentation?.inputLabel,
      activePresentation?.outputLabel,
      defaultInputLabel,
      defaultOutputLabel,
      outputStatus,
      activeSheet,
      openSheet,
      closeSheet,
      toggleSheet,
      sheetExpanded,
      registerPresentation,
      registerSheetPanel,
      settingsPanel,
      sidebarPanel,
      fabAction,
      morePortalHost,
      inlineActionsHost,
      settingsPortalHost,
      sidebarPortalHost,
      hasMoreContent,
      setViewLabels,
    ],
  );

  return <MobileWorkbenchContext.Provider value={value}>{children}</MobileWorkbenchContext.Provider>;
}

function isEditableElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  const tag = element.tagName;
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const type = (element as HTMLInputElement).type;
    return !["checkbox", "radio", "range", "button", "submit", "reset", "file", "color"].includes(type);
  }
  return Boolean(element.closest(".cm-editor, [role='textbox']"));
}

function useSoftKeyboardOpen(enabled: boolean): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      setOpen(false);
      return;
    }
    const viewport = window.visualViewport;
    if (!viewport) return;

    let baselineHeight = Math.max(window.innerHeight, viewport.height);
    const evaluate = () => {
      if (viewport.height > baselineHeight) baselineHeight = viewport.height;
      const heightRatio = viewport.height / Math.max(1, baselineHeight);
      const keyboardVisible = heightRatio < 0.78 && isEditableElement(document.activeElement);
      setOpen(keyboardVisible);
    };

    const onFocusChange = () => {
      window.setTimeout(evaluate, 120);
    };

    viewport.addEventListener("resize", evaluate);
    window.addEventListener("focusin", onFocusChange);
    window.addEventListener("focusout", onFocusChange);
    return () => {
      viewport.removeEventListener("resize", evaluate);
      window.removeEventListener("focusin", onFocusChange);
      window.removeEventListener("focusout", onFocusChange);
    };
  }, [enabled]);

  return open;
}

function useWorkspaceInView(containerRef: RefObject<HTMLElement | null>, enabled: boolean): boolean {
  const [inView, setInView] = useState(true);

  useEffect(() => {
    if (!enabled) {
      setInView(true);
      return;
    }
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setInView(entry.isIntersecting || entry.boundingClientRect.top > 0);
      },
      { threshold: 0.02 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [containerRef, enabled]);

  return inView;
}

function PrimaryActionIcon({ action, copied }: { action: MobileFabAction; copied: boolean }) {
  if (action.running) return <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />;
  if (copied && action.kind === "copy") return <Check aria-hidden="true" className="size-3.5" />;
  switch (action.kind) {
    case "copy":
      return <Copy aria-hidden="true" className="size-3.5" />;
    case "download":
      return <Download aria-hidden="true" className="size-3.5" />;
    case "cancel":
      return <Square aria-hidden="true" className="size-3 fill-current" />;
    case "regenerate":
      return <RefreshCw aria-hidden="true" className="size-3.5" />;
    case "run":
    default:
      return <Play aria-hidden="true" className="size-3 fill-current" />;
  }
}

export function MobileWorkbenchSheet({ workspaceRef }: { workspaceRef: RefObject<HTMLElement | null> }) {
  const dock = useMobileWorkbench();
  const presentation = useWorkbenchPresentation();
  const [justCopied, setJustCopied] = useState(false);
  const [lastActiveSheet, setLastActiveSheet] = useState<MobileSheetTab>("more");
  const [bodyHeight, setBodyHeight] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const sheetBodyRef = useRef<HTMLDivElement | null>(null);
  const suppressGrabClick = useRef(false);
  const copyTimer = useRef<number | undefined>(undefined);
  const enabled = Boolean(dock?.isMobile);
  const keyboardOpen = useSoftKeyboardOpen(enabled);
  const workspaceInView = useWorkspaceInView(workspaceRef, enabled && !presentation?.focused);

  useEffect(() => {
    if (dock?.activeSheet) {
      setLastActiveSheet(dock.activeSheet);
      setBodyHeight(null);
    } else {
      setBodyHeight(null);
    }
  }, [dock?.activeSheet]);

  useEffect(() => {
    return () => window.clearTimeout(copyTimer.current);
  }, []);

  useEffect(() => {
    if (!dock?.activeSheet) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dock.closeSheet();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dock]);

  if (!dock || !dock.isMobile) return null;

  const {
    activeSheet,
    activeView,
    closeSheet,
    fabAction,
    hasMoreContent,
    hasPresentationSplit,
    inputLabel,
    outputLabel,
    outputStatus,
    setActiveView,
    setInlineActionsHost,
    setMorePortalHost,
    setSettingsPortalHost,
    setSidebarPortalHost,
    settingsPanel,
    sidebarPanel,
    toggleSheet,
  } = dock;

  const isSheetOpen = activeSheet !== null;
  const hasSheet = Boolean(settingsPanel || sidebarPanel || hasMoreContent);
  const visibleHost = activeSheet ?? lastActiveSheet;
  const isFocused = Boolean(presentation?.focused);
  const hidden = !isSheetOpen && (keyboardOpen || (!isFocused && !workspaceInView));

  const statusDotClass =
    outputStatus === "error"
      ? "bg-destructive"
      : outputStatus === "ready"
        ? "bg-success"
        : outputStatus === "running"
          ? "bg-primary animate-pulse"
          : "bg-muted-foreground/40";

  const handlePrimaryAction = () => {
    if (!fabAction || fabAction.disabled) return;
    fabAction.onAction();
    if (fabAction.kind === "copy") {
      setJustCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setJustCopied(false), 1500);
    }
  };

  const handleGrabberClick = () => {
    if (suppressGrabClick.current) {
      suppressGrabClick.current = false;
      return;
    }
    if (isSheetOpen) {
      closeSheet();
      return;
    }
    if (settingsPanel) toggleSheet("settings");
    else if (sidebarPanel) toggleSheet("sidebar");
    else if (hasMoreContent) toggleSheet("more");
  };

  const handleGrabPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const startHeight = isSheetOpen ? Math.round(sheetBodyRef.current?.getBoundingClientRect().height ?? 260) : 0;
    const startY = event.clientY;
    const wasOpen = isSheetOpen;
    let moved = false;
    let openedDuringDrag = wasOpen;

    const onMove = (moveEvent: PointerEvent) => {
      const deltaY = moveEvent.clientY - startY;
      if (!moved && Math.abs(deltaY) < 6) return;
      moved = true;
      setDragging(true);

      if (!openedDuringDrag && deltaY < -18) {
        openedDuringDrag = true;
        if (settingsPanel) dock.openSheet("settings");
        else if (sidebarPanel) dock.openSheet("sidebar");
        else if (hasMoreContent) dock.openSheet("more");
      }

      const maxBodyHeight = Math.max(220, Math.round(window.innerHeight * 0.82));
      const nextHeight = Math.max(0, Math.min(maxBodyHeight, Math.round(startHeight - deltaY)));
      setBodyHeight(nextHeight);
    };

    const onEnd = (endEvent: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      setDragging(false);

      if (!moved) return;
      suppressGrabClick.current = true;

      const deltaY = endEvent.clientY - startY;
      const maxBodyHeight = Math.max(220, Math.round(window.innerHeight * 0.82));
      const finalHeight = Math.max(0, Math.min(maxBodyHeight, Math.round(startHeight - deltaY)));

      if (finalHeight < 96 || (wasOpen && deltaY > 90 && finalHeight < 160)) {
        setBodyHeight(null);
        closeSheet();
        return;
      }

      if (!openedDuringDrag) {
        if (settingsPanel) dock.openSheet("settings");
        else if (sidebarPanel) dock.openSheet("sidebar");
        else if (hasMoreContent) dock.openSheet("more");
      }
      setBodyHeight(Math.max(140, finalHeight));
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  };

  return (
    <div className="md:hidden" data-slot="mobile-workbench-dock">
      <div
        aria-hidden="true"
        className={cn(
          "fixed inset-0 z-40 bg-foreground/20 backdrop-blur-[1px] transition-opacity duration-250 ease-out motion-reduce:transition-none",
          isSheetOpen ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={closeSheet}
      />

      <section
        aria-label="Mobile tool controls"
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 flex flex-col overflow-hidden rounded-t-2xl border-t border-border bg-card shadow-[0_-8px_28px_rgba(15,23,42,0.10)] transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          hidden && "pointer-events-none translate-y-full",
        )}
        data-sheet-state={isSheetOpen ? "open" : "collapsed"}
      >
        {hasSheet ? (
          <Button
            aria-label={isSheetOpen ? "Resize or close panel" : "Drag up or tap to open panel"}
            className="h-auto w-full touch-none cursor-ns-resize rounded-none py-2 focus-visible:ring-inset focus-visible:ring-offset-0 active:scale-100"
            onClick={handleGrabberClick}
            onPointerDown={handleGrabPointerDown}
            type="button"
            variant="ghost"
          >
            <span aria-hidden="true" className="h-1 w-9 rounded-full bg-border" />
          </Button>
        ) : (
          <div className="h-2 shrink-0" />
        )}

        {/* Canopy Design-System Control Row */}
        <div
          className={cn(
            "flex shrink-0 items-center gap-1.5 px-3 pt-1 transition-[padding,border-color] duration-200",
            isSheetOpen
              ? "border-b border-border pb-2.5"
              : "border-b border-transparent pb-[max(0.5rem,env(safe-area-inset-bottom))]",
          )}
        >
          {hasPresentationSplit ? (
            <div className="flex h-8 min-w-0 flex-1 items-center gap-0.5 rounded-lg bg-muted p-0.5">
              <button
                aria-pressed={activeView === "input" && !isSheetOpen}
                className={cn(
                  "inline-flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  activeView === "input"
                    ? "bg-card font-semibold text-foreground shadow-xs ring-1 ring-border/70"
                    : "font-medium text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setActiveView("input")}
                type="button"
              >
                <span className="truncate">{inputLabel}</span>
              </button>
              <button
                aria-pressed={activeView === "preview" && !isSheetOpen}
                className={cn(
                  "inline-flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  activeView === "preview"
                    ? "bg-card font-semibold text-foreground shadow-xs ring-1 ring-border/70"
                    : "font-medium text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setActiveView("preview")}
                type="button"
              >
                <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", statusDotClass)} />
                <span className="truncate">{outputLabel}</span>
              </button>
            </div>
          ) : sidebarPanel ? (
            <Button
              aria-expanded={activeSheet === "sidebar"}
              className={cn(
                "h-8 min-w-0 flex-1 justify-center bg-muted/70 hover:bg-muted",
                activeSheet === "sidebar" && "bg-accent text-primary hover:bg-accent",
              )}
              onClick={() => toggleSheet("sidebar")}
              size="xs"
              type="button"
              variant="ghost"
            >
              <PanelLeft aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">{sidebarPanel.label}</span>
            </Button>
          ) : settingsPanel ? (
            <Button
              aria-expanded={activeSheet === "settings"}
              className={cn(
                "h-8 min-w-0 flex-1 justify-center bg-muted/70 hover:bg-muted",
                activeSheet === "settings" && "bg-accent text-primary hover:bg-accent",
              )}
              onClick={() => toggleSheet("settings")}
              size="xs"
              type="button"
              variant="ghost"
            >
              <Settings aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">{settingsPanel.label}</span>
            </Button>
          ) : !hasMoreContent ? (
            <div className="min-w-0 flex-1" />
          ) : (
            <Button
              aria-expanded={activeSheet === "more"}
              className={cn(
                "h-8 min-w-0 flex-1 justify-center bg-muted/70 hover:bg-muted",
                activeSheet === "more" && "bg-accent text-primary hover:bg-accent",
              )}
              onClick={() => toggleSheet("more")}
              size="xs"
              type="button"
              variant="ghost"
            >
              <ChevronUp
                aria-hidden="true"
                className={cn(
                  "size-3.5 shrink-0 transition-transform duration-200",
                  activeSheet === "more" && "rotate-180",
                )}
              />
              <span>Actions</span>
            </Button>
          )}

          <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border/80" />

          <div className="flex shrink-0 items-center gap-0.5">
            <div
              className="flex items-center gap-0.5 empty:hidden"
              data-mobile-inline-actions
              ref={setInlineActionsHost}
            />
            {hasPresentationSplit && sidebarPanel ? (
              <Button
                aria-expanded={activeSheet === "sidebar"}
                aria-label={sidebarPanel.label}
                className={cn(
                  "size-8 shrink-0 text-muted-foreground hover:text-foreground",
                  activeSheet === "sidebar" && "bg-accent text-primary hover:bg-accent hover:text-primary",
                )}
                onClick={() => toggleSheet("sidebar")}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <PanelLeft aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}

            {settingsPanel && (hasPresentationSplit || sidebarPanel) ? (
              <Button
                aria-expanded={activeSheet === "settings"}
                aria-label={settingsPanel.label}
                className={cn(
                  "relative size-8 shrink-0 text-muted-foreground hover:text-foreground",
                  activeSheet === "settings" && "bg-accent text-primary hover:bg-accent hover:text-primary",
                )}
                onClick={() => toggleSheet("settings")}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                {settingsPanel.hasChanges ? (
                  <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary" />
                ) : null}
                <Settings aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}

            {hasMoreContent && (hasPresentationSplit || sidebarPanel || settingsPanel) ? (
              <Button
                aria-expanded={activeSheet === "more"}
                aria-label="Examples and actions"
                className={cn(
                  "size-8 shrink-0 text-muted-foreground hover:text-foreground",
                  activeSheet === "more" && "bg-accent text-primary hover:bg-accent hover:text-primary",
                )}
                onClick={() => toggleSheet("more")}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <ChevronUp
                  aria-hidden="true"
                  className={cn("size-3.5 transition-transform duration-200", activeSheet === "more" && "rotate-180")}
                />
              </Button>
            ) : null}

            {presentation ? (
              <Button
                aria-label={isFocused ? "Exit focus mode" : "Expand workspace"}
                aria-pressed={isFocused}
                className={cn(
                  "size-8 shrink-0 text-muted-foreground hover:text-foreground",
                  isFocused && "bg-accent text-primary hover:bg-accent hover:text-primary",
                )}
                onClick={() => {
                  closeSheet();
                  presentation.setFocused(!isFocused);
                }}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                {isFocused ? (
                  <Minimize2 aria-hidden="true" className="size-3.5" />
                ) : (
                  <Maximize2 aria-hidden="true" className="size-3.5" />
                )}
              </Button>
            ) : null}
          </div>

          {fabAction ? (
            <Button
              aria-busy={fabAction.running || undefined}
              aria-label={fabAction.label}
              className="ml-0.5 size-8 shrink-0"
              disabled={fabAction.disabled}
              onClick={handlePrimaryAction}
              size="icon-xs"
              type="button"
              variant={fabAction.kind === "cancel" ? "destructive" : "default"}
            >
              <PrimaryActionIcon action={fabAction} copied={justCopied} />
            </Button>
          ) : null}
        </div>

        {/* Smoothly animated, drag-resizable sheet drawer (grid-rows 0fr <-> 1fr, or live dragged height) */}
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            dragging && "transition-none",
            isSheetOpen || (dragging && bodyHeight !== null && bodyHeight > 0)
              ? "grid-rows-[1fr] opacity-100"
              : "grid-rows-[0fr] opacity-0",
          )}
          inert={!isSheetOpen || undefined}
        >
          <div className="min-h-0 overflow-hidden">
            <div
              className="max-h-[82dvh] overflow-y-auto overscroll-contain pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              ref={sheetBodyRef}
              style={bodyHeight !== null ? { height: `${bodyHeight}px` } : undefined}
            >
              <div
                className={cn("min-h-0", visibleHost !== "settings" && "hidden")}
                data-mobile-sheet-host="settings"
                ref={setSettingsPortalHost}
              />
              <div
                className={cn("min-h-0", visibleHost !== "sidebar" && "hidden")}
                data-mobile-sheet-host="sidebar"
                ref={setSidebarPortalHost}
              />
              <div
                className={cn("min-h-0", visibleHost !== "more" && "hidden")}
                data-mobile-sheet-host="more"
                ref={setMorePortalHost}
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

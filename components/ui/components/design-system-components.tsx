"use client";

import { Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  cloneElement,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { defaultLocale, isLocale, localizeHref } from "@/lib/i18n/config";
import {
  WorkbenchPresentationProvider,
  WorkbenchFocusButton,
  WorkbenchLayoutControl,
  WorkbenchViewControl,
  useWorkbenchFocus,
  useWorkbenchPresentation,
} from "./workbench-presentation.tsx";
import {
  MobileWorkbenchProvider,
  MobileWorkbenchSheet,
  useMobileWorkbench,
  type MobileOutputStatus,
} from "./mobile-workbench-dock.tsx";

import { Badge } from "./badge.tsx";
import { Card, CardDescription, CardHeader, CardTitle } from "./card.tsx";
import { SmartToolsLogoMark } from "./SmartToolsLogoMark.tsx";
import { Toaster } from "./toast.tsx";
import { Tabs, TabsList, TabsTrigger } from "./tabs.tsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip.tsx";
import { Caption } from "./typography.tsx";
import { dispatchOpenGlobalSearch } from "../lib/global-search-event.ts";
import { cn } from "../lib/utils.ts";

const LEGACY_TOOLBAR_BUTTON_SIZE_CLASSES = new Set([
  "[&_button]:!h-11",
  "[&_button]:!gap-2",
  "[&_button]:!px-4",
  "[&_button]:!text-[15px]",
  "[&_button_svg]:!size-[18px]",
]);

function Tag({ className, ...props }: Omit<ComponentProps<typeof Badge>, "variant">) {
  return (
    <Badge
      data-slot="tag"
      className={cn("border-transparent bg-muted text-muted-foreground", className)}
      variant="secondary"
      {...props}
    />
  );
}

type SegmentedControlItem = {
  disabled?: boolean;
  label: ReactNode;
  value: string;
};

function SegmentedControl({
  className,
  items,
  size = "inline",
  ...props
}: Omit<ComponentProps<typeof Tabs>, "children"> & {
  items: readonly SegmentedControlItem[];
  size?: "inline" | "navigation" | "field";
}) {
  return (
    <Tabs
      className={cn(size === "inline" && "-my-1.5 py-1.5", className)}
      data-size={size}
      data-slot="segmented-control"
      {...props}
    >
      <TabsList
        className={size === "inline" ? "h-8 p-1" : size === "field" ? "w-full min-w-0 items-stretch p-1" : undefined}
        variant="segmented"
      >
        {items.map((item) => (
          <TabsTrigger
            className={
              size === "inline"
                ? "h-6 px-2.5! py-0! text-xs before:absolute before:inset-x-0 before:-inset-y-1.5"
                : size === "field"
                  ? "min-h-[37px] min-w-0 basis-0 whitespace-normal px-2! py-2.5! font-semibold leading-[17px]"
                  : undefined
            }
            disabled={item.disabled}
            key={item.value}
            value={item.value}
          >
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

function Toast(props: ComponentProps<typeof Toaster>) {
  return <Toaster data-slot="toast" {...props} />;
}

type WorkbenchShellProps = HTMLAttributes<HTMLElement> & {
  autoDock?: boolean;
  children: ReactNode;
  layoutStorageKey?: string;
  mobileOutputStatus?: MobileOutputStatus;
  options?: ReactNode;
  status?: ReactNode;
  statusMeta?: ReactNode;
  statusTrailing?: ReactNode;
  toolbar: ReactNode;
  toolbarActions?: ReactNode;
  workspaceTitle?: string;
  variant?: "json" | "conversion" | "media" | "utility";
};

function useHeaderScrolledPast(enabled: boolean) {
  const [scrolledPast, setScrolledPast] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setScrolledPast(false);
      return;
    }

    const header = document.querySelector<HTMLElement>("header[data-product-name]");

    if (header && typeof IntersectionObserver !== "undefined") {
      const observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          if (!entry) return;
          const past = !entry.isIntersecting && entry.boundingClientRect.bottom <= 0;
          setScrolledPast((prev) => (prev === past ? prev : past));
        },
        { threshold: 0 },
      );
      observer.observe(header);
      return () => observer.disconnect();
    }

    let frame = 0;
    const check = () => {
      frame = 0;
      const past = header ? header.getBoundingClientRect().bottom <= 0 : window.scrollY > 120;
      setScrolledPast((prev) => (prev === past ? prev : past));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };

    check();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [enabled]);

  return scrolledPast;
}

function WorkbenchAutoDock({ docked }: { docked: boolean }) {
  const common = useTranslations("Common");
  const search = useTranslations("Search");
  const requestedLocale = useLocale();
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;
  const [shortcut, setShortcut] = useState("⌘K");

  useEffect(() => {
    setShortcut(/Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘K" : "Ctrl K");
  }, []);

  return (
    <div
      aria-hidden={!docked || undefined}
      className={cn(
        "hidden shrink-0 transition-[grid-template-columns,opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none lg:grid print:hidden",
        docked
          ? "grid-cols-[1fr] translate-x-0 opacity-100"
          : "pointer-events-none grid-cols-[0fr] -translate-x-2 opacity-0 rtl:translate-x-2",
      )}
      data-docked={docked}
      data-slot="workbench-auto-dock"
      inert={!docked}
    >
      <div className="overflow-hidden">
        <TooltipProvider>
          <div className="flex items-center gap-1.5 pe-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <a
                  aria-label={common("home")}
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-md outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none"
                  data-slot="workbench-dock-home"
                  href={localizeHref("/", locale)}
                >
                  <SmartToolsLogoMark aria-hidden="true" className="size-6 shrink-0" />
                </a>
              </TooltipTrigger>
              <TooltipContent>{common("home")}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  aria-haspopup="dialog"
                  aria-keyshortcuts="Meta+K Control+K"
                  aria-label={search("searchTools")}
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-muted/70 px-2 text-xs text-muted-foreground outline-none transition-colors hover:border-input hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none"
                  data-slot="workbench-dock-search"
                  data-tool-search-trigger
                  onClick={(event) => dispatchOpenGlobalSearch({ trigger: event.currentTarget })}
                  type="button"
                >
                  <Search aria-hidden="true" className="size-3.5 shrink-0" />
                  <kbd
                    aria-hidden="true"
                    className="hidden rounded border border-border bg-card px-1 py-0.5 font-caption text-[10px] leading-none font-semibold text-muted-foreground sm:inline-flex"
                  >
                    {shortcut}
                  </kbd>
                </button>
              </TooltipTrigger>
              <TooltipContent>{search("placeholder")}</TooltipContent>
            </Tooltip>
            <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />
          </div>
        </TooltipProvider>
      </div>
    </div>
  );
}

function WorkbenchShell({ layoutStorageKey, ...props }: WorkbenchShellProps) {
  return (
    <WorkbenchPresentationProvider storageKey={layoutStorageKey}>
      <MobileWorkbenchProvider>
        <WorkbenchShellContent {...props} />
      </MobileWorkbenchProvider>
    </WorkbenchPresentationProvider>
  );
}

function WorkbenchShellContent({
  autoDock = false,
  children,
  className,
  mobileOutputStatus,
  options,
  status,
  statusMeta,
  statusTrailing,
  toolbar,
  toolbarActions,
  workspaceTitle,
  variant = "utility",
  ...props
}: WorkbenchShellProps & { mobileOutputStatus?: MobileOutputStatus }) {
  const containerRef = useRef<HTMLElement>(null);
  const { focused, placeholderHeight } = useWorkbenchFocus(containerRef);
  const presentation = useWorkbenchPresentation();
  const hasPaneView = Boolean(focused && presentation?.hasPanes);
  const mobileDock = useMobileWorkbench();
  const dockEnabled = Boolean(autoDock);
  const headerScrolledPast = useHeaderScrolledPast(dockEnabled);
  const docked = dockEnabled && (focused || headerScrolledPast);
  const setOutputStatus = mobileDock?.setOutputStatus;

  useEffect(() => {
    if (setOutputStatus && mobileOutputStatus) {
      setOutputStatus(mobileOutputStatus);
    }
  }, [mobileOutputStatus, setOutputStatus]);

  const compactToolbarActions = isValidElement<{ className?: string }>(toolbarActions)
    ? cloneElement(toolbarActions, {
        className: toolbarActions.props.className
          ?.split(" ")
          .filter((token) => !LEGACY_TOOLBAR_BUTTON_SIZE_CLASSES.has(token))
          .join(" "),
      })
    : toolbarActions;

  return (
    <div style={focused ? { height: placeholderHeight } : undefined}>
      <section
        ref={containerRef}
        data-focus-mode={focused}
        data-slot="workbench-shell"
        data-variant={variant}
        className={cn(
          "flex min-h-0 w-full flex-col rounded-xl border border-input bg-card print:h-auto",
          "max-md:h-auto max-md:min-h-[calc(100dvh-220px)] max-md:overflow-visible",
          "md:h-dvh md:overflow-hidden",
          "[&_[data-slot=button]:not([data-variant=card-action])]:h-8 [&_[data-slot=button]:not([data-variant=card-action])]:min-h-8 [&_[data-slot=button]:not([data-variant=card-action])]:gap-1.5 [&_[data-slot=button]:not([data-variant=card-action])]:px-2.5 [&_[data-slot=button][data-size^=icon]]:size-8 [&_[data-slot=button][data-size^=icon]]:px-0 [&_[data-slot=button]_svg:not([class*=size-])]:size-3.5",
          "[&_[data-slot=input]:not([data-variant=expression])]:h-8 [&_[data-slot=input]:not([data-variant=expression])]:min-h-8 [&_[data-slot=input]:not([type=range]):not([data-leading-icon])]:pl-2.5 [&_[data-slot=input]:not([type=range]):not([data-suffix])]:pr-2.5",
          "[&_[data-slot=select-trigger]]:h-8 [&_[data-slot=select-trigger]]:min-h-8 [&_[data-slot=select-trigger]]:px-2.5 [&_[data-slot=select-trigger]>svg]:size-3.5",
          "[&_[data-slot=workbench-status]_[role=status]>span.text-success]:text-foreground",
          variant === "media" ? "shadow-sm" : variant === "conversion" ? "shadow-md" : "shadow-lg",
          className,
          focused &&
            "fixed inset-0 z-40 !h-dvh !max-h-dvh !overflow-hidden !rounded-none !border-0 !shadow-none print:static print:h-auto print:max-h-none",
        )}
        {...props}
      >
        <div
          data-slot="workbench-toolbar"
          className={cn(
            "shrink-0 items-center gap-2 border-b border-border px-3 py-2 sm:px-5",
            hasPaneView
              ? "hidden md:grid md:grid-cols-[auto_minmax(0,1fr)] min-[64rem]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
              : "hidden md:flex md:flex-nowrap md:justify-between",
          )}
        >
          <div className="flex min-w-0 items-center">
            {dockEnabled ? <WorkbenchAutoDock docked={docked} /> : null}
            <div className="flex min-w-0 items-center gap-2">
              {toolbar}
              {focused && workspaceTitle ? (
                <span className="truncate font-sans text-sm font-semibold">{workspaceTitle}</span>
              ) : null}
            </div>
          </div>
          {hasPaneView ? (
            <div className="order-3 col-span-2 justify-self-center min-[64rem]:order-none min-[64rem]:col-span-1">
              <WorkbenchViewControl />
            </div>
          ) : null}
          <div
            data-slot="workbench-toolbar-actions"
            className="ml-auto flex min-w-0 items-center justify-end gap-1.5 sm:gap-2"
          >
            {compactToolbarActions}
            <WorkbenchLayoutControl />
            <WorkbenchFocusButton />
          </div>
        </div>
        {options ? (
          <div
            data-slot="workbench-options"
            className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-muted px-3 py-2 sm:gap-6 sm:px-5"
          >
            {options}
          </div>
        ) : null}
        <div
          data-slot="workbench-content"
          className={cn(
            "flex min-h-0 flex-1 flex-col max-md:overflow-hidden",
            focused ? "max-md:rounded-none max-md:pb-[64px]" : "max-md:rounded-xl",
          )}
        >
          {children}
        </div>
        {status || (statusMeta !== undefined && statusMeta !== null) || statusTrailing ? (
          <div
            data-slot="workbench-status"
            className="hidden min-h-[42px] shrink-0 items-center justify-between gap-2 border-t border-border px-3 sm:px-4 md:flex"
          >
            {status}
            {statusMeta !== undefined && statusMeta !== null ? (
              <Caption className="ml-auto shrink-0 text-right text-muted-foreground max-sm:hidden">
                {statusMeta}
              </Caption>
            ) : null}
            {statusTrailing ? <div className="ml-auto flex shrink-0 items-center sm:ml-3">{statusTrailing}</div> : null}
          </div>
        ) : null}
      </section>
      <MobileWorkbenchSheet workspaceRef={containerRef} />
    </div>
  );
}

function JsonFormatterWorkbench(props: Omit<WorkbenchShellProps, "variant">) {
  return <WorkbenchShell data-slot="json-formatter-workbench" variant="json" {...props} />;
}

function DataConversionWorkbench(props: Omit<WorkbenchShellProps, "variant">) {
  return <WorkbenchShell data-slot="data-conversion-workbench" variant="conversion" {...props} />;
}

function UtilityWorkbench(props: Omit<WorkbenchShellProps, "variant">) {
  return <WorkbenchShell data-slot="utility-workbench" variant="utility" {...props} />;
}

function ToolPageSystemControls({
  actions,
  children,
  className,
  description = "Shared inputs, preferences, status, and actions for this browser-local tool.",
  preferences,
  title = "Tool session controls",
  ...props
}: HTMLAttributes<HTMLElement> & {
  actions?: ReactNode;
  description?: ReactNode;
  preferences?: ReactNode;
  title?: ReactNode;
}) {
  return (
    <section data-slot="tool-page-system-controls" className={cn("flex w-full flex-col gap-4", className)} {...props}>
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
      </Card>
      <div
        data-slot="tool-system-inputs"
        className="grid w-full gap-4 lg:grid-cols-[minmax(0,1fr)_280px_minmax(0,1fr)]"
      >
        {children}
      </div>
      {preferences ? (
        <div data-slot="tool-system-preferences" className="flex w-full flex-wrap items-center gap-x-5 gap-y-3">
          {preferences}
        </div>
      ) : null}
      {actions ? (
        <div data-slot="tool-system-actions" className="flex w-full flex-wrap items-center justify-end gap-2.5">
          {actions}
        </div>
      ) : null}
    </section>
  );
}

export {
  DataConversionWorkbench,
  JsonFormatterWorkbench,
  SegmentedControl,
  Tag,
  Toast,
  ToolPageSystemControls,
  UtilityWorkbench,
  WorkbenchShell,
};
export type { SegmentedControlItem, WorkbenchShellProps };

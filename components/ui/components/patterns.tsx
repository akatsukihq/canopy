import { Caption, H1, H2, Metric, Muted, Overline, P, Strong } from "./typography.tsx";
import { CircleCheck, Lightbulb, LoaderCircle, Sparkles, TrendingUp, Upload, X } from "lucide-react";
import Link from "next/link.js";
import type { ButtonHTMLAttributes, ComponentProps, HTMLAttributes, ReactNode } from "react";

import { Button } from "./button.tsx";
import { cn } from "../lib/utils.ts";

function IconTile({
  children,
  className,
  size = "default",
  tone = "accent",
  ...props
}: HTMLAttributes<HTMLSpanElement> & {
  size?: "sm" | "default" | "lg";
  tone?: "accent" | "contrast" | "success" | "muted";
}) {
  const tones = {
    accent: "bg-accent text-primary",
    contrast: "bg-foreground text-background",
    success: "bg-success-soft text-success",
    muted: "bg-muted text-muted-foreground",
  };

  return (
    <span
      data-slot="icon-tile"
      data-size={size}
      className={cn(
        "grid size-11 shrink-0 place-items-center rounded-lg [&_svg]:size-[22px]",
        "data-[size=sm]:size-10 data-[size=sm]:[&_svg]:size-5",
        "data-[size=lg]:size-14 data-[size=lg]:rounded-xl data-[size=lg]:[&_svg]:size-[26px]",
        tones[tone],
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}

function MetricCard({
  className,
  delta,
  label,
  value,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  delta?: ReactNode;
  label: ReactNode;
  value: ReactNode;
}) {
  return (
    <div
      data-slot="metric-card"
      className={cn("flex flex-col gap-1.5 rounded-xl border border-border bg-card p-5", className)}
      {...props}
    >
      <Caption className="text-muted-foreground">{label}</Caption>
      <Metric className="text-foreground">{value}</Metric>
      {delta ? (
        <Caption className="inline-flex items-center gap-1 text-success [&_svg]:size-3.5">
          <TrendingUp aria-hidden="true" />
          {delta}
        </Caption>
      ) : null}
    </div>
  );
}

function SidebarNavItem({
  active = false,
  children,
  className,
  href,
  icon,
  ...props
}: ComponentProps<"a"> & {
  active?: boolean;
  icon?: ReactNode;
}) {
  const sharedProps = {
    "aria-current": active ? ("page" as const) : undefined,
    "data-active": active || undefined,
    "data-slot": "sidebar-nav-item",
    className: cn(
      "flex min-h-10 items-center gap-3 rounded-lg px-3 py-[11px] font-sans text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[active]:bg-accent data-[active]:font-semibold data-[active]:text-primary [&_svg]:size-[18px] [&_svg]:shrink-0 [&_svg]:text-muted-foreground data-[active]:[&_svg]:text-primary",
      className,
    ),
    ...props,
  };

  if (typeof href === "string" && !href.startsWith("#") && !props.target && !props.download) {
    return (
      <Link href={href} {...sharedProps}>
        {icon}
        {children}
      </Link>
    );
  }

  return (
    <a href={href} {...sharedProps}>
      {icon}
      {children}
    </a>
  );
}

function ToolPageIntro({
  badge,
  category,
  className,
  description,
  title,
  ...props
}: HTMLAttributes<HTMLElement> & {
  badge?: ReactNode;
  category: ReactNode;
  description: ReactNode;
  title: ReactNode;
}) {
  return (
    <header
      data-slot="tool-page-intro"
      className={cn("flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4", className)}
      {...props}
    >
      <div className="flex min-w-0 max-w-[880px] flex-1 flex-col gap-1 sm:gap-1.5">
        <Overline className="text-primary max-sm:text-[11px]">{category}</Overline>
        <H1 className="break-words text-foreground max-sm:text-[1.5rem] max-sm:leading-tight">{title}</H1>
        <Muted className="text-muted-foreground max-sm:text-xs max-sm:leading-snug">{description}</Muted>
      </div>
      {badge}
    </header>
  );
}

function FileUploadZone({
  children,
  className,
  description,
  hint = "Click to browse, or drop files here",
  icon,
  title,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  description?: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  title: ReactNode;
}) {
  return (
    <button
      data-slot="file-upload-zone"
      className={cn(
        "flex min-h-60 w-full min-w-0 flex-col items-center justify-center gap-3 rounded-xl border border-primary bg-accent p-6 text-center outline-none transition-[background-color,box-shadow] hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-70",
        className,
      )}
      type="button"
      {...props}
    >
      <span className="text-primary [&_svg]:size-7">{icon ?? <Upload aria-hidden="true" />}</span>
      <Strong className="w-full wrap-break-word font-heading text-heading-4 text-foreground">{title}</Strong>
      {description ? (
        <Caption className="w-full wrap-break-word font-semibold text-accent-text">{description}</Caption>
      ) : null}
      {hint ? <span className="w-full wrap-break-word font-sans text-sm text-muted-foreground">{hint}</span> : null}
      {children}
    </button>
  );
}

function FileQueueItem({
  action,
  className,
  icon,
  metadata,
  name,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  action?: ReactNode;
  icon?: ReactNode;
  metadata: ReactNode;
  name: ReactNode;
}) {
  return (
    <div
      data-slot="file-queue-item"
      className={cn("flex items-center gap-3 border-b border-border bg-card py-3", className)}
      {...props}
    >
      <IconTile size="sm">{icon}</IconTile>
      <div className="min-w-0 flex-1">
        <P className="truncate text-foreground">{name}</P>
        <Muted className="mt-0.5 truncate text-muted-foreground">{metadata}</Muted>
      </div>
      {action}
    </div>
  );
}

function ProcessingStatus({
  action,
  className,
  detail,
  progress,
  title,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  action?: ReactNode;
  detail: ReactNode;
  progress?: number;
  title: ReactNode;
}) {
  const clampedProgress =
    progress !== undefined && Number.isFinite(progress) ? Math.max(0, Math.min(100, Math.round(progress))) : undefined;
  const isDeterminate = clampedProgress !== undefined && clampedProgress > 0;

  return (
    <div
      aria-live="polite"
      data-slot="processing-status"
      className={cn(
        "flex flex-col rounded-2xl bg-surface-ink px-5 py-4 text-on-ink shadow-xl ring-1 ring-white/10",
        className,
      )}
      {...props}
    >
      <div className="flex items-center gap-3.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-white/8 text-blue-400">
          <LoaderCircle aria-hidden="true" className="size-4.5 animate-spin" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p className="truncate text-sm font-semibold text-on-ink">{title}</p>
            {isDeterminate ? (
              <span className="shrink-0 font-mono text-xs font-medium text-blue-300 tabular-nums">
                {clampedProgress}%
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-xs leading-snug text-on-ink-muted">{detail}</p>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/12">
        {isDeterminate ? (
          <div
            className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-400 transition-[width] duration-300 ease-out"
            style={{ width: `${clampedProgress}%` }}
          />
        ) : (
          <div className="animate-processing-indeterminate h-full w-2/5 rounded-full bg-gradient-to-r from-blue-500/80 via-blue-400 to-indigo-400/80" />
        )}
      </div>
    </div>
  );
}

function DownloadResult({
  action,
  className,
  metadata,
  title,
  variant = "card",
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  action?: ReactNode;
  metadata: ReactNode;
  title: ReactNode;
  variant?: "card" | "action";
}) {
  return (
    <div
      data-slot="download-result"
      className={cn(
        variant === "action"
          ? "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-t border-border pt-4"
          : "flex items-center gap-3.5 rounded-xl border border-border bg-card p-[18px]",
        className,
      )}
      {...props}
    >
      <IconTile tone="success">
        <CircleCheck aria-hidden="true" />
      </IconTile>
      <div className="min-w-0 flex-1">
        <P className="text-foreground">{title}</P>
        <Muted className="mt-[3px] text-muted-foreground">{metadata}</Muted>
      </div>
      {variant === "action" ? <div className="col-span-2 [&_button]:w-full">{action}</div> : action}
    </div>
  );
}

function ToolOptionsPanel({
  action,
  bodyClassName,
  children,
  className,
  headerAction,
  stickyAction = false,
  title = "Tool options",
  variant = "card",
  ...props
}: HTMLAttributes<HTMLElement> & {
  action?: ReactNode;
  bodyClassName?: string;
  headerAction?: ReactNode;
  stickyAction?: boolean;
  title?: ReactNode;
  variant?: "card" | "plain";
}) {
  const header = headerAction ? (
    <div className="flex items-center justify-between gap-2">
      <H2 className="text-heading-3 text-muted-foreground">{title}</H2>
      <div className="shrink-0">{headerAction}</div>
    </div>
  ) : (
    <H2 className="text-heading-3 text-muted-foreground">{title}</H2>
  );
  if (stickyAction && action) {
    return (
      <section
        data-slot="tool-options-panel"
        data-variant={variant}
        className={cn(
          "flex w-full flex-col",
          variant === "card" && "rounded-xl border border-border bg-card",
          className,
        )}
        {...props}
      >
        <div className={cn("flex flex-1 flex-col gap-4 p-5", bodyClassName)}>
          {header}
          {children}
        </div>
        <div
          data-slot="tool-options-sticky-action"
          className="sticky bottom-0 z-10 mt-auto shrink-0 bg-card/95 px-5 py-3.5 backdrop-blur-sm"
        >
          {action}
        </div>
      </section>
    );
  }
  return (
    <section
      data-slot="tool-options-panel"
      data-variant={variant}
      className={cn(
        "flex w-full flex-col gap-4",
        variant === "card" && "rounded-xl border border-border bg-card p-[22px]",
        className,
      )}
      {...props}
    >
      {header}
      {children}
      {action}
    </section>
  );
}

function HowItWorks({
  className,
  steps,
  ...props
}: HTMLAttributes<HTMLOListElement> & {
  steps: readonly { description: ReactNode; title: ReactNode }[];
}) {
  return (
    <ol
      data-slot="how-it-works"
      className={cn("grid overflow-hidden rounded-xl border border-border bg-card md:grid-cols-3", className)}
      {...props}
    >
      {steps.map((step, index) => (
        <li
          className="flex items-center gap-3 px-[22px] py-5 md:border-l md:border-border md:first:border-l-0"
          key={index}
        >
          <Caption className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-primary">
            {index + 1}
          </Caption>
          <span className="min-w-0">
            <Strong className="block text-foreground">{step.title}</Strong>
            <Caption className="mt-0.5 block text-muted-foreground">{step.description}</Caption>
          </span>
        </li>
      ))}
    </ol>
  );
}

function ToolSupportSections({
  action,
  className,
  result,
  source,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  action: string;
  result: string;
  source: string;
}) {
  return (
    <div data-slot="tool-support-sections" className={cn("mt-6 grid gap-6", className)} {...props}>
      <div className="flex items-start gap-3 rounded-xl bg-success-soft p-4 text-foreground" role="status">
        <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
        <div>
          <Strong className="">Your data stays on this device</Strong>
          <Muted className="mt-1 text-muted-foreground">
            Nothing is uploaded. Review the result before copying or downloading it.
          </Muted>
        </div>
      </div>
      <HowItWorks
        steps={[
          {
            title: `Add ${source}`,
            description: `Paste or load the ${source.toLowerCase()} you want to process.`,
          },
          { title: action, description: "Review the available options, then run the tool once." },
          {
            title: `Use ${result}`,
            description: `Check the ${result.toLowerCase()}, then copy or download it.`,
          },
        ]}
      />
    </div>
  );
}

function CompactAction({
  children,
  className,
  icon,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode }) {
  return (
    <Button
      className={cn("h-8 gap-1.5 rounded-lg px-2.5 [&_svg]:size-3.5 [&_svg]:text-muted-foreground", className)}
      size="sm"
      variant="outline"
      {...props}
    >
      {icon}
      {children}
    </Button>
  );
}

function InlineGuidance({
  children,
  className,
  icon,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { icon?: ReactNode }) {
  return (
    <Caption
      data-slot="inline-guidance"
      className={cn(
        "inline-flex items-center gap-[7px] text-muted-foreground [&_svg]:size-[15px] [&_svg]:text-primary",
        className,
      )}
      {...props}
    >
      {icon ?? <Lightbulb aria-hidden="true" />}
      {children}
    </Caption>
  );
}

function RightPanelProcessing({
  cancel,
  className,
  detail,
  progress,
  title,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  cancel?: ReactNode;
  detail: ReactNode;
  progress: number;
  title: ReactNode;
}) {
  return (
    <div className={cn("flex w-full flex-col gap-2.5", className)} {...props}>
      <ProcessingStatus
        className="flex-col items-stretch gap-[11px] rounded-lg p-4"
        detail={detail}
        progress={progress}
        title={title}
      />
      {cancel}
    </div>
  );
}

function RightPanelResult({
  action,
  className,
  metadata,
  title,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  action?: ReactNode;
  metadata: ReactNode;
  title: ReactNode;
}) {
  return (
    <div className={cn("flex w-full flex-col gap-3", className)} {...props}>
      <div className="flex items-center gap-3">
        <IconTile className="size-[34px] [&_svg]:size-[18px]" tone="success">
          <CircleCheck aria-hidden="true" />
        </IconTile>
        <div className="min-w-0 flex-1">
          <P className="text-foreground">{title}</P>
          <Muted className="mt-0.5 text-muted-foreground">{metadata}</Muted>
        </div>
      </div>
      {action}
    </div>
  );
}

function UniversalProductHeader({
  actions,
  category,
  className,
  description,
  icon,
  navigation,
  title,
  ...props
}: HTMLAttributes<HTMLElement> & {
  actions?: ReactNode;
  category: ReactNode;
  description: ReactNode;
  icon: ReactNode;
  navigation?: ReactNode;
  title: ReactNode;
}) {
  return (
    <header
      data-slot="universal-product-header"
      className={cn("flex items-center justify-between gap-7", className)}
      {...props}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        <IconTile className="size-12 rounded-xl">{icon}</IconTile>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <H1 className="text-foreground">{title}</H1>
            <Caption className="rounded-full bg-muted px-[9px] py-[5px] text-muted-foreground">{category}</Caption>
          </div>
          <Muted className="mt-1 text-muted-foreground">{description}</Muted>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {navigation}
        {actions}
      </div>
      <div className="w-[270px]">
        <div className="flex items-center gap-2">
          <span className="grid size-6 place-items-center rounded-full bg-primary text-primary-foreground">
            <Sparkles aria-hidden="true" className="size-[13px]" />
          </span>
          <Strong className="text-foreground">by SmartTools</Strong>
        </div>
        <Muted className="mt-1.5 text-muted-foreground">
          Free, focused tools for everyday work — private by default.
        </Muted>
      </div>
    </header>
  );
}

function InlineProductHeader({
  className,
  description,
  icon,
  title,
  ...props
}: HTMLAttributes<HTMLElement> & {
  description: ReactNode;
  icon: ReactNode;
  title: ReactNode;
}) {
  return (
    <header
      data-slot="inline-product-header"
      className={cn(
        "flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card px-[22px] py-4 shadow-sm",
        className,
      )}
      {...props}
    >
      <div className="flex items-center gap-3.5">
        <IconTile className="size-[54px] rounded-xl [&_svg]:size-[25px]">{icon}</IconTile>
        <div>
          <Caption className="inline-flex items-center gap-1.5 rounded-full bg-muted px-[9px] py-[3px] text-muted-foreground">
            <i className="size-1.5 rounded-full bg-primary" /> CURRENT TOOL
          </Caption>
          <H1 className="mt-1 text-foreground">{title}</H1>
          <Muted className="mt-1 text-muted-foreground">{description}</Muted>
        </div>
      </div>
      <div className="flex items-center gap-[18px]">
        <div className="h-12 w-px bg-border" />
        <div className="text-right">
          <div className="flex items-center justify-end gap-[7px]">
            <Sparkles aria-hidden="true" className="size-4 text-primary" />
            <span className="font-script -rotate-3 text-xl font-semibold text-muted-foreground">by</span>
            <Strong className="text-foreground">SmartTools</Strong>
          </div>
          <Muted className="mt-1.5 text-muted-foreground">Friendly tools for getting small jobs done.</Muted>
        </div>
      </div>
    </header>
  );
}

function ProductFooter({
  badge,
  brand,
  brandMark,
  className,
  columns,
  copyright,
  description,
  meta,
  ...props
}: HTMLAttributes<HTMLElement> & {
  badge?: ReactNode;
  brand: ReactNode;
  brandMark?: ReactNode;
  columns: readonly {
    links: readonly { href: string; label: ReactNode; rel?: string }[];
    title: ReactNode;
  }[];
  copyright: ReactNode;
  description: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <footer
      data-slot="product-footer"
      className={cn("@container/footer min-w-0 border-t border-white/[0.08] bg-surface-ink text-on-ink", className)}
      {...props}
    >
      <div className="mx-auto flex w-full min-w-0 max-w-[1560px] flex-col gap-10 px-5 pt-14 pb-8">
        <div className="grid min-w-0 gap-10 @min-[768px]/footer:grid-cols-[minmax(240px,340px)_minmax(0,1fr)] @min-[768px]/footer:items-start @min-[1024px]/footer:gap-16">
          <div className="flex min-w-0 flex-col items-start gap-3.5 break-words">
            <div className="flex items-center gap-2.5">
              <span className="grid size-[30px] shrink-0 place-items-center text-on-ink [&_img]:size-[30px] [&_svg]:size-[30px]">
                {brandMark}
              </span>
              <Strong className="text-[15px] tracking-tight">{brand}</Strong>
            </div>
            <P className="max-w-xs text-sm leading-relaxed text-on-ink-muted">{description}</P>
            {badge ? <div className="mt-1">{badge}</div> : null}
          </div>
          <nav
            aria-label="Footer"
            className={cn(
              "grid w-full min-w-0 grid-cols-2 gap-8 @min-[768px]/footer:ml-auto @min-[768px]/footer:max-w-[560px]",
              columns.length >= 3 && "@min-[640px]/footer:grid-cols-3",
            )}
          >
            {columns.map((column, index) => (
              <div className="flex min-w-0 flex-col gap-3 break-words" key={index}>
                <Caption className="text-on-ink">
                  <Strong className="text-xs tracking-wide uppercase">{column.title}</Strong>
                </Caption>
                <div className="flex flex-col gap-2.5">
                  {column.links.map((link) => (
                    <a
                      className="w-fit font-sans text-sm text-on-ink-muted transition-colors duration-150 outline-none hover:text-on-ink focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
                      href={link.href}
                      key={link.href}
                      rel={link.rel}
                    >
                      {link.label}
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </nav>
        </div>
        <div className="h-px bg-white/10" />
        <div className="flex flex-col gap-2.5 @min-[640px]/footer:flex-row @min-[640px]/footer:items-center @min-[640px]/footer:justify-between">
          <Caption className="text-on-ink-muted">{copyright}</Caption>
          {meta ? <Caption className="text-on-ink-muted">{meta}</Caption> : null}
        </div>
      </div>
    </footer>
  );
}

function RemoveFileAction(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Button aria-label="Remove file" size="icon-sm" variant="outline" {...props}>
      <X aria-hidden="true" className="text-muted-foreground" />
    </Button>
  );
}

export {
  CompactAction,
  DownloadResult,
  FileQueueItem,
  FileUploadZone,
  HowItWorks,
  IconTile,
  InlineGuidance,
  InlineProductHeader,
  MetricCard,
  ProcessingStatus,
  ProductFooter,
  RemoveFileAction,
  RightPanelProcessing,
  RightPanelResult,
  SidebarNavItem,
  ToolOptionsPanel,
  ToolPageIntro,
  ToolSupportSections,
  UniversalProductHeader,
};

"use client";

import { CanopyFooter } from "@/components/canopy/CanopyFooter";
import { useLocale, useTranslations } from "next-intl";
import { defaultLocale, isLocale, localizeHref } from "@/lib/i18n/config";
import {
  InlineCode,
  Overline,
  Caption,
  Strong,
  Muted,
  List,
  H2,
  AccountNavigation,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  IconTile,
  ToolPageShell,
  WorkbenchShell,
} from "@/components/ui/index.tsx";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Globe2,
  ListChecks,
  LockKeyhole,
  Undo2,
  Wrench,
} from "lucide-react";
import { type ComponentType, type ReactNode, useEffect, useId, useState, useSyncExternalStore } from "react";

import { ToolRuntimeProvider, useToolRuntime } from "@/lib/tool-runtime/useToolRuntime";
import type { CategoryKey } from "@/lib/tool-framework/categories";
import type { ToolContent, ToolWorkbenchMark } from "@/lib/tool-framework/spec";
import type {
  ToolLifecycle,
  ToolDefinition,
  ToolPageComponentProps,
  ToolRuntimeSpec,
  ToolSettings,
} from "@/lib/tool-runtime/types";

type UniversalWorkbenchProps<Input, Settings extends ToolSettings, Result> = Omit<
  ToolPageComponentProps,
  "definitionKey"
> & {
  categoryKey: CategoryKey;
  content: ToolContent;
  definition: ToolDefinition;
  runtimeSpec: ToolRuntimeSpec<Input, Settings, Result>;
  StatusMeta?: ComponentType;
  StatusTrailing?: ComponentType;
  completedStatus?: string;
  statusMeta?: ReactNode;
  validationReason?: string | null;
  BreadcrumbActions?: ComponentType;
  Toolbar: ComponentType;
  toolbarLeading?: ReactNode;
  workbenchIcon?: ReactNode;
  workbenchMark?: ToolWorkbenchMark;
  Workspace: ComponentType;
};

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

// Reactive `navigator.onLine`. Assumes online during SSR so the network dialog
// never flashes before hydration.
function useIsOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

// Shown for tools flagged `capabilities.network` while the browser is offline:
// they call a live service and cannot run without a connection.
function OfflineNoticeDialog({ toolName }: { toolName: string }) {
  const t = useTranslations("Workbench");
  const isOnline = useIsOnline();
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (isOnline) setDismissed(false);
  }, [isOnline]);

  return (
    <AlertDialog
      open={!isOnline && !dismissed}
      onOpenChange={(open) => {
        if (!open) setDismissed(true);
      }}
    >
      <AlertDialogContent className="max-w-md" data-testid="tool-offline-overlay">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("offlineTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("offlineDescription", { name: toolName })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction onClick={() => setDismissed(true)}>{t("gotIt")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ConfirmationDialog({
  changes,
  confirmLabel,
  description,
  onCancel,
  onConfirm,
  title,
}: {
  changes: readonly string[];
  confirmLabel: string;
  description: string;
  onCancel: () => void;
  onConfirm: () => void;
  title: string;
}) {
  const t = useTranslations("Workbench");
  return (
    <AlertDialog open>
      <AlertDialogContent
        className="max-w-md border-amber-500/40"
        data-testid="tool-confirmation-overlay"
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          onCancel();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {changes.length > 0 ? (
          <List className="max-h-32 space-y-1 overflow-auto rounded-md bg-muted p-3">
            {changes.map((change) => (
              <li key={change}>
                <InlineCode>{change}</InlineCode>
              </li>
            ))}
          </List>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function WorkbenchFrame<Input, Settings extends ToolSettings, Result>({
  account,
  category,
  categoryKey,
  content,
  definition,
  description,
  relatedTools = [],
  StatusMeta,
  StatusTrailing,
  completedStatus,
  statusMeta,
  validationReason,
  title,
  BreadcrumbActions,
  Toolbar,
  toolbarLeading,
  workbenchIcon,
  workbenchMark,
  Workspace,
}: Omit<UniversalWorkbenchProps<Input, Settings, Result>, "runtimeSpec">) {
  const t = useTranslations("Workbench");
  const common = useTranslations("Common");
  const messages = useTranslations();
  const requestedLocale = useLocale();
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;
  const runtime = useToolRuntime<Input, Settings, Result>();
  const workbenchMarkText = workbenchMark?.text.trim();
  const isBusy = runtime.lifecycle === "running";
  const resolvedFacts = runtime.facts.map((fact) => {
    const labelKey = fact.labelMessage ? `Tool.runtime.${fact.labelMessage.key}` : undefined;
    const valueKey = fact.valueMessage ? `Tool.runtime.${fact.valueMessage.key}` : undefined;
    const label = labelKey && messages.has(labelKey) ? messages(labelKey, fact.labelMessage?.values) : fact.label;
    const value = valueKey && messages.has(valueKey) ? messages(valueKey, fact.valueMessage?.values) : fact.value;
    return { label, value };
  });
  const hasCustomStatusMeta = statusMeta !== undefined && statusMeta !== null;
  const factsStatusMeta =
    runtime.lifecycle === "completed" && resolvedFacts.length > 0 ? (
      <span className="inline-flex flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5">
        {resolvedFacts.map((fact, index) => (
          <span
            className="inline-flex items-baseline gap-1 whitespace-nowrap"
            key={`${fact.label}-${fact.value}-${index}`}
          >
            {index > 0 ? (
              <span aria-hidden="true" className="me-1.5 text-border">
                ·
              </span>
            ) : null}
            <span>{fact.label}</span>
            <span className="font-semibold text-foreground tabular-nums">{fact.value}</span>
          </span>
        ))}
      </span>
    ) : undefined;
  const factSummary = resolvedFacts.map((fact) => `${fact.label}: ${fact.value}`).join(" · ");
  const status =
    runtime.lifecycle === "running"
      ? definition.labels.running
      : runtime.lifecycle === "completed"
        ? runtime.notice ||
          completedStatus ||
          (hasCustomStatusMeta || StatusMeta
            ? [definition.labels.ready.replace(/[.!?]+$/, ""), factSummary].filter(Boolean).join(" · ")
            : definition.labels.ready.replace(/[.!?]+$/, ""))
        : runtime.notice ||
          runtime.error ||
          runtime.issues[0]?.message ||
          validationReason ||
          lifecycleLabel(definition, runtime.lifecycle, t);
  const family =
    definition.app === "pdf"
      ? { href: "/pdf", commonKey: "pdf" as const, isFileSuite: true, eyebrowKey: "pdfTool" as const }
      : definition.app === "media"
        ? { href: "/media", commonKey: "media" as const, isFileSuite: true, eyebrowKey: "mediaTool" as const }
        : definition.app === "design"
          ? { href: "/design", commonKey: "design" as const, isFileSuite: false, eyebrowKey: "designTool" as const }
          : definition.app === "downloaders"
            ? {
                href: "/downloaders",
                commonKey: "downloaders" as const,
                isFileSuite: false,
                eyebrowKey: "downloadersTool" as const,
              }
            : {
                href: "/devtools",
                commonKey: "developer" as const,
                isFileSuite: false,
                eyebrowKey: "developerTool" as const,
              };
  const isMedia = family.isFileSuite;
  const usesNetwork = Boolean(definition.capabilities.network);
  const productHref = localizeHref(family.href, locale);
  const productName = common(family.commonKey);
  const privacyBadge = t(usesNetwork ? "onlineService" : isMedia ? "privateFiles" : "privateBrowser");
  const PrivacyIcon = usesNetwork ? Globe2 : LockKeyhole;
  const capabilityBadge = definition.labels.primaryAction?.toUpperCase() ?? t(isMedia ? "fileTool" : "browserTool");
  const supportItems = [
    ...(content.limitations?.length
      ? [
          {
            icon: AlertTriangle,
            eyebrow: t("limitations"),
            warning: true,
            items: content.limitations,
          },
        ]
      : []),
    ...(content.howToUse.length
      ? [{ icon: ListChecks, eyebrow: t("howToUse"), items: content.howToUse, warning: false }]
      : []),
  ];

  return (
    <>
      {usesNetwork ? <OfflineNoticeDialog toolName={title} /> : null}
      <ToolPageShell
        badge={
          <div className="flex flex-wrap items-center justify-start gap-1.5 sm:justify-end sm:gap-2">
            <Badge className="hidden border-0 bg-accent text-primary sm:inline-flex" variant="secondary">
              {capabilityBadge}
            </Badge>
            <Badge className="border-0 bg-accent text-primary" variant="secondary">
              <PrivacyIcon aria-hidden="true" className="size-3" />
              {privacyBadge}
            </Badge>
          </div>
        }
        breadcrumbActions={BreadcrumbActions ? <BreadcrumbActions /> : undefined}
        breadcrumbCurrent={title}
        category={category}
        categoryHref={`${productHref}?category=${encodeURIComponent(categoryKey)}`}
        description={description}
        eyebrow={t(family.eyebrowKey)}
        footer={<CanopyFooter />}
        account={account}
        headerActions={<AccountNavigation {...account} />}
        productHref={productHref}
        productName={productName}
        skipHref="#tool-workspace"
        skipLabel={common("skipWorkspace")}
        showCategoryInBreadcrumb
        title={title}
        workspaceClassName="pb-4"
        workspaceId="tool-page-content"
      >
        <WorkbenchShell
          layoutStorageKey={`canopy:workbench-layout:${definition.definitionKey}`}
          autoDock
          mobileOutputStatus={
            runtime.lifecycle === "running"
              ? "running"
              : runtime.lifecycle === "completed"
                ? "ready"
                : runtime.lifecycle === "invalid" || runtime.lifecycle === "failed"
                  ? "error"
                  : "idle"
          }
          workspaceTitle={toolbarLeading ? undefined : title}
          aria-busy={isBusy || undefined}
          data-definition-key={definition.definitionKey}
          data-testid="tool-workspace"
          id="tool-workspace"
          status={
            <footer
              aria-live="polite"
              className="flex min-w-0 flex-1 items-center justify-between gap-4 text-muted-foreground"
              data-testid="tool-status-line"
              role="status"
            >
              <Caption
                className={`inline-flex min-w-0 items-center gap-2 ${
                  runtime.lifecycle === "completed" ? "text-success" : ""
                }`}
              >
                <Strong className="contents">
                  {runtime.lifecycle === "completed" ? (
                    <CheckCircle2 aria-hidden="true" className="size-4 text-success" />
                  ) : runtime.lifecycle === "invalid" || runtime.lifecycle === "failed" ? (
                    <AlertCircle aria-hidden="true" className="size-4 text-destructive" />
                  ) : null}
                  <span className="truncate">{status}</span>
                  {runtime.canUndo && !runtime.pendingConfirmation ? (
                    <Button
                      className="relative h-7 px-2 after:absolute after:-inset-x-1 after:-inset-y-2"
                      onClick={runtime.undo}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      <Undo2 aria-hidden="true" className="size-3.5" />
                      {t("undo")}
                    </Button>
                  ) : null}
                </Strong>
              </Caption>
            </footer>
          }
          statusMeta={
            statusMeta ??
            (runtime.lifecycle === "completed" && StatusMeta ? <StatusMeta /> : undefined) ??
            factsStatusMeta
          }
          statusTrailing={StatusTrailing ? <StatusTrailing /> : undefined}
          tabIndex={-1}
          toolbar={
            <>
              <IconTile
                aria-hidden="true"
                className="size-[34px] bg-transparent text-foreground"
                tone={workbenchMarkText ? workbenchMark?.tone : undefined}
              >
                {workbenchIcon ??
                  (workbenchMarkText ? (
                    <Caption>
                      <Strong>{workbenchMarkText}</Strong>
                    </Caption>
                  ) : (
                    <Wrench />
                  ))}
              </IconTile>
              {toolbarLeading ? (
                <>
                  <span aria-hidden="true" className="h-5 w-px shrink-0 bg-border" />
                  {toolbarLeading}
                </>
              ) : null}
            </>
          }
          toolbarActions={
            <div
              aria-label={t("toolActions", { name: title })}
              className="flex min-w-0 items-center justify-end gap-1.5 sm:gap-2 [&_button]:min-w-0 [&_button[data-size=default]]:!h-11 [&_button[data-size=default]]:!gap-2 [&_button[data-size=default]]:!px-4 [&_button[data-size=default]_svg]:!size-[18px] [&_button[data-variant=default]:enabled]:!bg-primary [&_button[data-variant=default]:enabled]:!text-primary-foreground [&_button[data-variant=default]:enabled:hover]:!bg-primary/90"
              data-testid="tool-action-toolbar"
              role="toolbar"
            >
              <Toolbar />
            </div>
          }
          variant={isMedia ? "media" : "utility"}
        >
          <section
            aria-label={t("toolWorkspace", { name: title })}
            className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden [&>*]:min-h-0 [&>*]:flex-1"
            data-testid="tool-workspace-content"
          >
            <Workspace />
          </section>
        </WorkbenchShell>

        {runtime.pendingConfirmation ? (
          <ConfirmationDialog
            changes={runtime.lastChanges}
            confirmLabel={runtime.pendingConfirmation.confirmLabel}
            description={runtime.pendingConfirmation.description}
            onCancel={runtime.cancelPendingCommand}
            onConfirm={runtime.confirmPendingCommand}
            title={runtime.pendingConfirmation.title}
          />
        ) : null}

        <section aria-labelledby="before-you-continue-heading" className="mt-12" data-testid="tool-support">
          {/* Real headings for crawlers and assistive tech. */}
          <SectionDisplayHeader
            icon={BookOpen}
            id="before-you-continue-heading"
            text={t("beforeContinue", { tool: title })}
          />
          <div
            className={`grid gap-3 max-[52rem]:grid-cols-1 ${supportItems.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}
          >
            {supportItems.map((item) => {
              const Icon = item.icon;
              return (
                <article className="rounded-lg border border-border bg-muted/55 px-4 py-3" key={item.eyebrow}>
                  <h3>
                    <Overline className="flex items-center gap-2">
                      <Icon
                        aria-hidden="true"
                        className={`size-4 ${item.warning ? "text-amber-700" : "text-primary"}`}
                      />
                      {item.eyebrow}
                    </Overline>
                  </h3>
                  <List className="mt-1.5 list-disc space-y-1 ps-4 text-muted-foreground">
                    {item.items.map((text, index) => (
                      <li key={`${item.eyebrow}-${index}`}>{text}</li>
                    ))}
                  </List>
                </article>
              );
            })}
          </div>

          {content.faq?.length ? <ToolFaqSection faq={content.faq} faqLabel={t("faq", { tool: title })} /> : null}

          {relatedTools.length > 0 ? (
            <div className="mt-8 flex min-h-20 items-center justify-between gap-6 py-3 max-[52rem]:items-start max-[52rem]:flex-col">
              <div>
                <Overline className="flex items-center gap-2">
                  <ArrowLeftRight aria-hidden="true" className="size-4 text-primary" />
                  {t("relatedTools")}
                </Overline>
                <H2 className="mt-1">{t("continueRelated", { tool: title })}</H2>
                <Muted className="mt-1 text-muted-foreground">{t("relatedDescription")}</Muted>
              </div>
              <nav
                aria-label={t("relatedCategory", { category })}
                className="flex shrink-0 flex-wrap justify-end gap-2 max-[52rem]:justify-start"
              >
                {relatedTools.map((tool) => (
                  <Button className="h-9 rounded-lg" asChild key={tool.href} size="sm" variant="outline">
                    <a href={tool.href}>
                      {tool.label}
                      <ArrowUpRight aria-hidden="true" className="size-3.5 rtl:-scale-x-100" />
                    </a>
                  </Button>
                ))}
              </nav>
            </div>
          ) : null}
        </section>
      </ToolPageShell>
    </>
  );
}

function SectionDisplayHeader({
  icon: Icon,
  id,
  text,
}: {
  icon: ComponentType<{ className?: string; stroke?: string }>;
  id: string;
  text: string;
}) {
  const gradientId = `section-icon-grad-${useId().replaceAll(":", "")}`;
  return (
    <div className="mb-5 flex items-center justify-center gap-2.5 text-center">
      <svg aria-hidden="true" className="pointer-events-none absolute size-0 overflow-hidden" focusable="false">
        <defs>
          <linearGradient id={gradientId} x1="0%" x2="100%" y1="0%" y2="100%">
            <stop offset="0%" stopColor="#020617" />
            <stop offset="45%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#1d4ed8" />
          </linearGradient>
        </defs>
      </svg>
      <Icon aria-hidden="true" className="size-5 shrink-0" stroke={`url(#${gradientId})`} />
      <H2
        className="bg-gradient-to-r from-slate-950 via-slate-800 to-blue-700 bg-clip-text text-2xl leading-tight font-bold tracking-[-0.03em] text-transparent sm:text-[1.75rem]"
        id={id}
      >
        {text}
      </H2>
    </div>
  );
}

function ToolFaqSection({
  faq,
  faqLabel,
}: {
  faq: readonly { readonly q: string; readonly a: string }[];
  faqLabel: string;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <section aria-labelledby="tool-faq-heading" className="mx-auto mt-14 max-w-4xl" data-testid="tool-faq">
      <SectionDisplayHeader icon={CircleHelp} id="tool-faq-heading" text={faqLabel} />

      {/* All answers stay mounted in SSR HTML for crawlers while collapsing smoothly via CSS grid rows. */}
      <div className="divide-y divide-border border-y border-border">
        {faq.map((entry, index) => {
          const isOpen = openIndex === index;
          const panelId = `tool-faq-panel-${index}`;
          const triggerId = `tool-faq-trigger-${index}`;
          return (
            <div key={`faq-${index}`}>
              <h3>
                <Button
                  aria-controls={panelId}
                  aria-expanded={isOpen}
                  className="group h-auto w-full justify-between gap-4 py-4 text-start font-normal whitespace-normal"
                  id={triggerId}
                  onClick={() => setOpenIndex((current) => (current === index ? null : index))}
                  variant="card-action"
                >
                  <span className="text-[15px] font-medium leading-snug text-foreground transition-colors group-hover:text-primary">
                    {entry.q}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className={`size-4 shrink-0 text-muted-foreground transition-transform duration-200 ${
                      isOpen ? "rotate-180 text-foreground" : "group-hover:text-foreground"
                    }`}
                  />
                </Button>
              </h3>
              <div
                aria-hidden={!isOpen}
                aria-labelledby={triggerId}
                className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                  isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                }`}
                id={panelId}
                role="region"
              >
                <div className="overflow-hidden">
                  <p className="max-w-3xl pb-4 text-sm leading-relaxed text-muted-foreground">{entry.a}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function lifecycleLabel(definition: ToolDefinition, lifecycle: ToolLifecycle, t: ReturnType<typeof useTranslations>) {
  switch (lifecycle) {
    case "empty":
      return t("readyInput");
    case "running":
      return definition.labels.running;
    case "ready":
      return definition.labels.primaryAction
        ? t("readyAction", { action: definition.labels.primaryAction })
        : t("readyRun");
    case "completed":
      return definition.labels.ready;
    case "invalid":
      return t("inputAttention");
    case "failed":
      return t("actionFailed");
  }
}

export function UniversalWorkbench<Input, Settings extends ToolSettings, Result>({
  runtimeSpec,
  ...props
}: UniversalWorkbenchProps<Input, Settings, Result>) {
  return (
    <ToolRuntimeProvider analyticsToolKey={props.definition.definitionKey} spec={runtimeSpec}>
      <WorkbenchFrame {...props} />
    </ToolRuntimeProvider>
  );
}

"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { Dialog, Popover } from "radix-ui";
import { Check, Copy, Flag, FolderOpen, Globe, Link2, Loader2, Lock, Save, X } from "lucide-react";
import {
  Badge,
  Button,
  ButtonGroup,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import { AnimatedButtonLabel } from "@/components/ui/components/AnimatedButtonLabel.tsx";
import type { ToolSaveReportReason, ToolSaveVisibility } from "@/db/schema";
import publicConfig from "@/lib/config/public";
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_REPORT_NOTE_LENGTH,
  MAX_TAGS,
  MAX_TITLE_LENGTH,
  TOOL_SAVE_REPORT_REASONS,
} from "@/lib/tool-saves/constants";
import type { ToolSaveRecord } from "@/lib/tool-saves/repository";
import { normalizeTags } from "@/lib/tool-saves/validation";
import type { SaveMutationError, ToolSaveQuota } from "./useToolSave";

type SavePopoverProps = {
  activeSave: ToolSaveRecord | null;
  isDirty: boolean;
  shareUrl: string | null;
  quota: ToolSaveQuota;
  submitting: boolean;
  signInHref: string;
  onCreate: (params: {
    title: string;
    description: string;
    tags: string[];
    visibility: ToolSaveVisibility;
    turnstileToken?: string;
  }) => Promise<{ ok: true; save: ToolSaveRecord } | { ok: false; error: SaveMutationError }>;
  onUpdate: (params: {
    title?: string;
    description?: string;
    tags?: string[];
    visibility?: ToolSaveVisibility;
    includePayload?: boolean;
  }) => Promise<{ ok: true; save: ToolSaveRecord } | { ok: false; error: SaveMutationError }>;
  onReport: (slug: string, reason: ToolSaveReportReason, note: string) => Promise<{ ok: boolean; message?: string }>;
  onOpenMySaves: () => void;
  saveTriggerRef?: { current: (() => void) | null };
};

type ViewMode = "form" | "confirmed";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        },
      ) => string;
      remove?: (widgetId: string) => void;
    };
  }
}

export function SavePopover({
  activeSave,
  isDirty,
  shareUrl,
  quota,
  submitting,
  signInHref,
  onCreate,
  onUpdate,
  onReport,
  onOpenMySaves,
  saveTriggerRef,
}: SavePopoverProps) {
  const t = useTranslations("Workbench");
  const titleId = useId();
  const titleErrorId = useId();
  const descId = useId();
  const tagsId = useId();
  const tagsErrorId = useId();

  const [open, setOpen] = useState(false);
  const [forceDialog, setForceDialog] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [view, setView] = useState<ViewMode>("form");
  const [saveMode, setSaveMode] = useState<"create" | "edit">("create");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [visibility, setVisibility] = useState<ToolSaveVisibility>("public");
  const [fieldError, setFieldError] = useState<{ field?: string; message: string } | null>(null);
  const [quotaBlocked, setQuotaBlocked] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const turnstileRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetId = useRef<string | null>(null);
  const shareInputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const triggerSaveHandlerRef = useRef<() => void>(() => {});

  // Report abuse popover state (for non-owners viewing public/unlisted saves)
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<ToolSaveReportReason>("spam");
  const [reportNote, setReportNote] = useState("");
  const [reporting, setReporting] = useState(false);

  const isOwned = Boolean(activeSave?.isOwner);
  const needsTurnstile = Boolean(!quota.isAuthenticated && publicConfig.turnstileSiteKey && saveMode === "create");

  useEffect(() => {
    const query = window.matchMedia("(max-width: 639px)");
    const sync = () => setMobile(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  // Load Cloudflare Turnstile script lazily only when configured and anonymous user opens Create form.
  useEffect(() => {
    if (!open || view !== "form" || !needsTurnstile || !turnstileRef.current) return;
    const siteKey = publicConfig.turnstileSiteKey;
    if (!siteKey) return;

    const mountWidget = () => {
      if (!window.turnstile || !turnstileRef.current) return;
      if (turnstileWidgetId.current) window.turnstile.remove?.(turnstileWidgetId.current);
      turnstileWidgetId.current = window.turnstile.render(turnstileRef.current, {
        sitekey: siteKey,
        callback: (token) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(""),
        "error-callback": () => setTurnstileToken(""),
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>('script[data-turnstile="true"]');
      if (existingScript) {
        existingScript.addEventListener("load", mountWidget, { once: true });
      } else {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.dataset.turnstile = "true";
        script.addEventListener("load", mountWidget, { once: true });
        document.head.appendChild(script);
      }
    }

    return () => {
      if (turnstileWidgetId.current && window.turnstile?.remove) {
        window.turnstile.remove(turnstileWidgetId.current);
        turnstileWidgetId.current = null;
      }
    };
  }, [needsTurnstile, open, view]);

  const handleQuickSave = async () => {
    if (!activeSave || !isOwned || !isDirty || submitting) return;
    const result = await onUpdate({ includePayload: true });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(t("saveChangesSaved"));
  };

  const closePopover = () => {
    setOpen(false);
    setForceDialog(false);
  };

  const openPopover = (nextOpen: boolean) => {
    if (!nextOpen) {
      closePopover();
      return;
    }
    if (activeSave && isOwned && isDirty) {
      void handleQuickSave();
      return;
    }
    setFieldError(null);
    setQuotaBlocked(false);
    setTagDraft("");
    if (activeSave && isOwned && !isDirty) {
      setView("confirmed");
      setSaveMode("edit");
      setTitle(activeSave.title);
      setDescription(activeSave.description);
      setTags([...activeSave.tags]);
      setVisibility(activeSave.visibility);
    } else if (activeSave && !isOwned) {
      // Forking someone else's public/unlisted save always creates a new save.
      setView("form");
      setSaveMode("create");
      setTitle(activeSave.title.slice(0, MAX_TITLE_LENGTH));
      setDescription(activeSave.description.slice(0, MAX_DESCRIPTION_LENGTH));
      setTags([...activeSave.tags]);
      setVisibility("public");
    } else {
      setView("form");
      setSaveMode("create");
      setTitle("");
      setDescription("");
      setTags([]);
      setVisibility("public");
    }
    setOpen(true);
  };

  const triggerSave = () => {
    if (open) {
      if (view === "form" && !submitting) void handleSubmit(false);
      return;
    }
    if (activeSave && isOwned && isDirty) {
      void handleQuickSave();
      return;
    }
    if (activeSave && isOwned && !isDirty) {
      toast.success(t("saveConfirmedTitle"));
      return;
    }
    const trigger = triggerRef.current;
    const rect = trigger?.getBoundingClientRect();
    const triggerVisible =
      Boolean(trigger && rect && rect.width > 0 && rect.height > 0) &&
      rect!.top >= 0 &&
      rect!.bottom <= window.innerHeight &&
      getComputedStyle(trigger!).visibility !== "hidden" &&
      !trigger!.closest("[inert]");
    if (!mobile && !triggerVisible) {
      setForceDialog(true);
    }
    openPopover(true);
  };

  triggerSaveHandlerRef.current = triggerSave;

  useEffect(() => {
    if (!saveTriggerRef) return;
    const invoke = () => triggerSaveHandlerRef.current();
    saveTriggerRef.current = invoke;
    return () => {
      if (saveTriggerRef.current === invoke) saveTriggerRef.current = null;
    };
  }, [saveTriggerRef]);

  useEffect(() => {
    function handleSaveShortcut(event: globalThis.KeyboardEvent) {
      if (
        event.key.toLowerCase() !== "s" ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.repeat ||
        event.defaultPrevented
      ) {
        return;
      }
      if (!open && document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')) {
        return;
      }
      event.preventDefault();
      triggerSaveHandlerRef.current();
    }

    window.addEventListener("keydown", handleSaveShortcut);
    return () => window.removeEventListener("keydown", handleSaveShortcut);
  }, [open]);

  const commitTagDraft = (rawValue: string): string[] | null => {
    const pieces = rawValue
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (pieces.length === 0) return tags;
    const result = normalizeTags([...tags, ...pieces]);
    if ("error" in result) {
      setFieldError({ field: "tags", message: result.error });
      return null;
    }
    setFieldError((prev) => (prev?.field === "tags" ? null : prev));
    setTags(result.tags);
    setTagDraft("");
    return result.tags;
  };

  const onTagKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commitTagDraft(tagDraft);
    } else if (event.key === "Backspace" && tagDraft === "" && tags.length > 0) {
      setTags((prev) => prev.slice(0, -1));
    }
  };

  const handleSubmit = async (forceCreate = false) => {
    setFieldError(null);
    setQuotaBlocked(false);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFieldError({ field: "title", message: t("saveTitleRequired") });
      return;
    }
    if (trimmedTitle.length > MAX_TITLE_LENGTH) {
      setFieldError({ field: "title", message: t("saveTitleTooLong", { max: MAX_TITLE_LENGTH }) });
      return;
    }

    const finalTags = tagDraft.trim() ? commitTagDraft(tagDraft) : tags;
    if (finalTags === null) return;

    const creating = forceCreate || saveMode === "create" || !isOwned;
    const result = creating
      ? await onCreate({
          title: trimmedTitle,
          description: description.trim(),
          tags: finalTags,
          visibility,
          ...(turnstileToken ? { turnstileToken } : {}),
        })
      : await onUpdate({
          title: trimmedTitle,
          description: description.trim(),
          tags: finalTags,
          visibility,
          includePayload: isDirty,
        });

    if (!result.ok) {
      if (result.error.code === "quota-exceeded") {
        setQuotaBlocked(true);
        setFieldError({ message: result.error.message });
      } else if (result.error.field) {
        setFieldError({ field: result.error.field, message: result.error.message });
      } else {
        toast.error(result.error.message);
      }
      return;
    }

    setSaveMode("edit");
    setView("confirmed");
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const copyShareUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
      toast.success(t("saveLinkCopied"));
    } catch {
      shareInputRef.current?.focus();
      shareInputRef.current?.select();
      toast.error(t("shareCopyFailed"), { description: t("shareCopyHint") });
    }
  };

  const handleReportSubmit = async () => {
    if (!activeSave) return;
    setReporting(true);
    const res = await onReport(activeSave.slug, reportReason, reportNote.trim());
    setReporting(false);
    if (!res.ok) {
      toast.error(res.message ?? t("saveReportFailed"));
      return;
    }
    setReportNote("");
    setReportOpen(false);
  };

  const triggerLabel = !activeSave
    ? t("saveAction")
    : isOwned
      ? isDirty
        ? t("saveChangesAction")
        : t("savedAction")
      : t("saveCopyAction");

  const isCleanSaved = isOwned && !isDirty;
  const triggerButton = (
    <Button
      aria-keyshortcuts="Meta+S Control+S"
      className={
        isCleanSaved
          ? "max-sm:px-2.5 border-success/30 bg-success-soft text-success hover:bg-success-soft/80"
          : "max-sm:px-2.5"
      }
      disabled={submitting && isOwned && isDirty}
      ref={triggerRef}
      size="sm"
      type="button"
      variant="outline"
    >
      {submitting && isOwned && isDirty ? (
        <>
          <Loader2 aria-hidden="true" className="size-3.5 shrink-0 animate-spin" />
          <AnimatedButtonLabel text={triggerLabel} />
        </>
      ) : isCleanSaved ? (
        <>
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-success" />
          <AnimatedButtonLabel text={triggerLabel} />
        </>
      ) : (
        <>
          <Save aria-hidden="true" className="size-3.5 shrink-0" />
          <AnimatedButtonLabel text={triggerLabel} />
          {isOwned && isDirty ? (
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
          ) : null}
        </>
      )}
    </Button>
  );

  const visibilityBadgeClass = (vis: ToolSaveVisibility) =>
    vis === "private"
      ? "border-warning/30 bg-warning-soft text-warning"
      : vis === "unlisted"
        ? "border-primary/25 bg-accent text-primary"
        : "border-success/30 bg-success-soft text-success";

  const visibilityOptions: Array<{
    value: ToolSaveVisibility;
    label: string;
    icon: typeof Globe;
  }> = [
    { value: "public", label: t("saveVisibilityPublic"), icon: Globe },
    { value: "unlisted", label: t("saveVisibilityUnlisted"), icon: Link2 },
    { value: "private", label: t("saveVisibilityPrivate"), icon: Lock },
  ];

  const confirmedSummary =
    activeSave?.visibility === "private"
      ? quota.isAuthenticated
        ? t("saveConfirmedPrivateAccount")
        : t("saveConfirmedPrivateBrowser")
      : activeSave?.visibility === "unlisted"
        ? t("saveConfirmedUnlisted")
        : t("saveConfirmedPublic");

  const content = (
    <div className="flex max-h-[min(calc(100vh-4rem),var(--radix-popover-content-available-height,640px))] w-full flex-col">
      {view === "form" ? (
        <>
          <div className="flex shrink-0 items-start justify-between gap-3 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                {saveMode === "edit" && isOwned
                  ? t("saveEditDetailsTitle")
                  : activeSave && !isOwned
                    ? t("saveCopyModalTitle")
                    : t("saveModalTitle")}
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("saveModalSubtitle")}</p>
            </div>
            <Button
              aria-label={t("saveClose")}
              className="size-7 shrink-0"
              onClick={closePopover}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" className="size-4" />
            </Button>
          </div>

          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-medium" htmlFor={titleId}>
                  {t("saveTitleLabel")}
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  {title.trim().length}/{MAX_TITLE_LENGTH}
                </span>
              </div>
              <Input
                aria-describedby={fieldError?.field === "title" ? titleErrorId : undefined}
                aria-invalid={fieldError?.field === "title" || undefined}
                autoFocus
                id={titleId}
                maxLength={MAX_TITLE_LENGTH}
                onChange={(event) => {
                  setTitle(event.target.value);
                  if (fieldError?.field === "title") setFieldError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && !submitting) {
                    event.preventDefault();
                    void handleSubmit(false);
                  }
                }}
                placeholder={t("saveTitlePlaceholder")}
                value={title}
              />
              {fieldError?.field === "title" ? (
                <p className="text-xs text-destructive" id={titleErrorId} role="alert">
                  {fieldError.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-medium" htmlFor={descId}>
                  {t("saveDescriptionLabel")}
                </Label>
                <span className="text-[11px] text-muted-foreground">{t("saveOptional")}</span>
              </div>
              <Textarea
                className="min-h-[54px] resize-y text-sm"
                id={descId}
                maxLength={MAX_DESCRIPTION_LENGTH}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={t("saveDescriptionPlaceholder")}
                rows={2}
                value={description}
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-medium" htmlFor={tagsId}>
                  {t("saveTagsLabel")}
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  {tags.length}/{MAX_TAGS} · {t("saveOptional")}
                </span>
              </div>
              {tags.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pb-1">
                  {tags.map((tag) => (
                    <Badge className="gap-1 pr-1 text-xs font-normal" key={tag} variant="secondary">
                      <span>{tag}</span>
                      <button
                        aria-label={t("saveRemoveTag", { tag })}
                        className="rounded-sm p-0.5 hover:bg-muted"
                        onClick={() => setTags((prev) => prev.filter((item) => item !== tag))}
                        type="button"
                      >
                        <X aria-hidden="true" className="size-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              ) : null}
              <Input
                aria-describedby={fieldError?.field === "tags" ? tagsErrorId : undefined}
                aria-invalid={fieldError?.field === "tags" || undefined}
                disabled={tags.length >= MAX_TAGS}
                id={tagsId}
                onBlur={() => {
                  if (tagDraft.trim()) commitTagDraft(tagDraft);
                }}
                onChange={(event) => {
                  setTagDraft(event.target.value);
                  if (fieldError?.field === "tags") setFieldError(null);
                }}
                onKeyDown={onTagKeyDown}
                placeholder={t("saveTagsPlaceholder")}
                value={tagDraft}
              />
              {fieldError?.field === "tags" ? (
                <p className="text-xs text-destructive" id={tagsErrorId} role="alert">
                  {fieldError.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-foreground">{t("saveVisibilityLabel")}</span>
              <div
                aria-label={t("saveVisibilityLabel")}
                className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/40 p-1"
                role="radiogroup"
              >
                {visibilityOptions.map((option) => {
                  const Icon = option.icon;
                  const active = visibility === option.value;
                  return (
                    <button
                      aria-checked={active}
                      className={
                        active
                          ? "flex items-center justify-center gap-1.5 rounded-md bg-background px-2 py-1.5 text-xs font-medium text-foreground shadow-xs ring-1 ring-border"
                          : "flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                      }
                      key={option.value}
                      onClick={() => setVisibility(option.value)}
                      role="radio"
                      type="button"
                    >
                      <Icon aria-hidden="true" className="size-3.5" />
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>

              {!quota.isAuthenticated && visibility === "private" ? (
                <p className="rounded-md border border-warning/30 bg-warning-soft px-2.5 py-2 text-xs leading-relaxed text-foreground">
                  {t("saveAnonPrivateWarning")}{" "}
                  <a className="font-medium text-warning underline underline-offset-2" href={signInHref}>
                    {t("saveSignInCta")}
                  </a>
                </p>
              ) : null}
            </div>

            {needsTurnstile ? <div className="pt-1" ref={turnstileRef} /> : null}

            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span>
                {quota.isAuthenticated
                  ? t("saveQuotaSignedIn", { used: quota.used, limit: quota.limit })
                  : t("saveQuotaAnon", { used: quota.used, limit: quota.limit })}
              </span>
              <button
                className="font-medium text-primary hover:underline"
                onClick={() => {
                  closePopover();
                  onOpenMySaves();
                }}
                type="button"
              >
                {t("saveManageLink")}
              </button>
            </div>

            {quotaBlocked && fieldError ? (
              <div
                className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive"
                role="alert"
              >
                <p>{fieldError.message}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    onClick={() => {
                      closePopover();
                      onOpenMySaves();
                    }}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    {t("saveManageLink")}
                  </Button>
                  {!quota.isAuthenticated ? (
                    <Button asChild size="xs" variant="default">
                      <a href={signInHref}>{t("saveSignInForMore")}</a>
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>

          <div className="mt-3 flex shrink-0 items-center justify-between gap-2 border-t border-border pt-3">
            <Button onClick={closePopover} size="xs" type="button" variant="ghost">
              {t("cancel")}
            </Button>
            <div className="flex items-center gap-2">
              {isOwned && saveMode === "edit" && isDirty ? (
                <Button
                  disabled={submitting || !title.trim()}
                  onClick={() => void handleSubmit(true)}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  {t("saveAsNewAction")}
                </Button>
              ) : null}
              <Button
                disabled={submitting || !title.trim() || (needsTurnstile && !turnstileToken)}
                onClick={() => void handleSubmit(false)}
                size="xs"
                type="button"
              >
                {submitting ? <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> : null}
                {saveMode === "edit" && isOwned ? t("saveUpdateButton") : t("saveAction")}
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button
              aria-label={t("saveClose")}
              className="size-7"
              onClick={closePopover}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" className="size-4" />
            </Button>
          </div>

          <div className="flex flex-col items-center text-center">
            <div className="mb-2.5 flex size-10 items-center justify-center rounded-full bg-success-soft text-success">
              <Check aria-hidden="true" className="size-5" />
            </div>
            <h3 className="text-sm font-semibold text-foreground">{t("saveConfirmedTitle")}</h3>
            <p className="mt-1 text-xs text-muted-foreground">{confirmedSummary}</p>
          </div>

          {activeSave ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium text-foreground">{activeSave.title}</span>
                <Badge
                  className={`shrink-0 gap-1 capitalize ${visibilityBadgeClass(activeSave.visibility)}`}
                  variant="outline"
                >
                  {activeSave.visibility === "private" ? (
                    <Lock aria-hidden="true" className="size-3" />
                  ) : activeSave.visibility === "unlisted" ? (
                    <Link2 aria-hidden="true" className="size-3" />
                  ) : (
                    <Globe aria-hidden="true" className="size-3" />
                  )}
                  {activeSave.visibility === "private"
                    ? t("saveVisibilityPrivate")
                    : activeSave.visibility === "unlisted"
                      ? t("saveVisibilityUnlisted")
                      : t("saveVisibilityPublic")}
                </Badge>
              </div>

              {shareUrl ? (
                <div className="relative flex items-center">
                  <Input
                    aria-label={t("saveShareUrlLabel")}
                    className="h-9 pr-9 font-mono text-xs"
                    readOnly
                    ref={shareInputRef}
                    value={shareUrl}
                  />
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={copied ? t("copied") : t("saveCopyButton")}
                          className="absolute right-1 size-7 text-muted-foreground hover:text-foreground"
                          onClick={() => void copyShareUrl()}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          {copied ? (
                            <Check aria-hidden="true" className="size-3.5 text-success" />
                          ) : (
                            <Copy aria-hidden="true" className="size-3.5" />
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{copied ? t("copied") : t("saveCopyButton")}</TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </div>
              ) : null}

              {!quota.isAuthenticated ? (
                <p className="text-[11px] text-muted-foreground">
                  {t("saveAnonExpiryNote")}{" "}
                  <a className="font-medium text-primary underline underline-offset-2" href={signInHref}>
                    {t("saveSignInCta")}
                  </a>
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="mt-3 flex shrink-0 items-center justify-between gap-2 border-t border-border pt-3">
            <div className="flex items-center gap-3">
              {isOwned ? (
                <button
                  className="text-xs font-medium text-primary hover:underline"
                  onClick={() => {
                    setSaveMode("edit");
                    setView("form");
                  }}
                  type="button"
                >
                  {t("saveEditDetailsLink")}
                </button>
              ) : null}
              <button
                className="text-xs text-muted-foreground hover:text-foreground hover:underline"
                onClick={() => {
                  closePopover();
                  onOpenMySaves();
                }}
                type="button"
              >
                {t("saveMySavesCount", { used: quota.used, limit: quota.limit })}
              </button>
            </div>
            <Button onClick={closePopover} size="xs" type="button">
              {t("saveDoneButton")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );

  const saveControl =
    mobile || forceDialog ? (
      <Dialog.Root onOpenChange={openPopover} open={open}>
        <Dialog.Trigger asChild>{triggerButton}</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] data-[state=open]:animate-[canopy-fade-in_var(--duration-overlay)_var(--ease-out)] data-[state=closed]:animate-[canopy-fade-out_var(--duration-overlay-exit)_var(--ease-out)] motion-reduce:animate-none" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(92vw,380px)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl data-[state=open]:animate-[canopy-dialog-in_var(--duration-overlay)_var(--ease-out)] data-[state=closed]:animate-[canopy-dialog-out_var(--duration-overlay-exit)_var(--ease-out)] motion-reduce:animate-none">
            <Dialog.Title className="sr-only">{t("saveModalTitle")}</Dialog.Title>
            <Dialog.Description className="sr-only">{t("saveModalSubtitle")}</Dialog.Description>
            {content}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    ) : (
      <Popover.Root onOpenChange={openPopover} open={open}>
        <Popover.Trigger asChild>{triggerButton}</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="end"
            className="z-50 w-[360px] origin-[var(--radix-popover-content-transform-origin)] rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-xl outline-none data-[state=open]:animate-[canopy-pop-in_var(--duration-ui)_var(--ease-out)] data-[state=closed]:animate-[canopy-pop-out_var(--duration-ui-exit)_var(--ease-out)] motion-reduce:animate-none"
            collisionPadding={16}
            sideOffset={8}
          >
            {content}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    );

  return (
    <div className="inline-flex items-center gap-1.5">
      {quota.used > 0 ? (
        <ButtonGroup>
          {saveControl}
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={t("saveMySavesCount", { used: quota.used, limit: quota.limit })}
                  className={
                    isCleanSaved
                      ? "gap-1.5 border-success/30 bg-success-soft/60 px-2.5 text-success hover:bg-success-soft"
                      : "gap-1.5 px-2.5 text-muted-foreground hover:text-foreground"
                  }
                  onClick={onOpenMySaves}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <FolderOpen aria-hidden="true" className="size-3.5" />
                  <span className="text-xs font-semibold tabular-nums">{quota.used}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("saveMySavesCount", { used: quota.used, limit: quota.limit })}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </ButtonGroup>
      ) : (
        saveControl
      )}

      {activeSave && !isOwned && activeSave.visibility !== "private" ? (
        <Popover.Root onOpenChange={setReportOpen} open={reportOpen}>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Popover.Trigger asChild>
                  <Button aria-label={t("saveReportAction")} size="icon-sm" type="button" variant="outline">
                    <Flag aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  </Button>
                </Popover.Trigger>
              </TooltipTrigger>
              <TooltipContent>{t("saveReportAction")}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <Popover.Portal>
            <Popover.Content
              align="end"
              className="z-50 w-[300px] max-w-[calc(100vw-24px)] origin-[var(--radix-popover-content-transform-origin)] space-y-3 rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-xl data-[state=open]:animate-[canopy-pop-in_var(--duration-ui)_var(--ease-out)] data-[state=closed]:animate-[canopy-pop-out_var(--duration-ui-exit)_var(--ease-out)] motion-reduce:animate-none"
              collisionPadding={12}
              sideOffset={8}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">{t("saveReportTitle")}</span>
                <Button
                  aria-label={t("saveClose")}
                  onClick={() => setReportOpen(false)}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <X aria-hidden="true" className="size-3.5" />
                </Button>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t("saveReportReasonLabel")}</Label>
                <Select onValueChange={(value) => setReportReason(value as ToolSaveReportReason)} value={reportReason}>
                  <SelectTrigger className="text-xs" size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="z-[60]">
                    {TOOL_SAVE_REPORT_REASONS.map((reason) => (
                      <SelectItem key={reason} value={reason}>
                        {t(`saveReportReason_${reason}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Textarea
                className="min-h-[60px] text-xs"
                maxLength={MAX_REPORT_NOTE_LENGTH}
                onChange={(event) => setReportNote(event.target.value)}
                placeholder={t("saveReportNotePlaceholder")}
                rows={2}
                value={reportNote}
              />
              <div className="flex justify-end gap-2">
                <Button onClick={() => setReportOpen(false)} size="xs" type="button" variant="ghost">
                  {t("cancel")}
                </Button>
                <Button disabled={reporting} onClick={() => void handleReportSubmit()} size="xs" type="button">
                  {reporting ? <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> : null}
                  {t("saveReportSubmit")}
                </Button>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ) : null}
    </div>
  );
}

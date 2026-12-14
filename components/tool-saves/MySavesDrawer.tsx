"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Dialog } from "radix-ui";
import { Copy, ExternalLink, Globe, Link2, Loader2, Lock, Trash2, X } from "lucide-react";
import { Badge, Button, toast } from "@/components/ui/index.tsx";
import type { OwnedToolSaveSummary } from "@/lib/tool-saves/repository";
import type { ToolSaveQuota } from "./useToolSave";

type MySavesDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saves: readonly OwnedToolSaveSummary[];
  loading: boolean;
  quota: ToolSaveQuota;
  signInHref: string;
  buildShareUrl: (saveSlug: string, toolSlug?: string | null, toolApp?: string | null) => string;
  onDelete: (slug: string) => Promise<boolean>;
};

function daysRemaining(expiresAt: string | null): number | null {
  if (!expiresAt) return null;
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  return Math.max(1, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
}

export function MySavesDrawer({
  open,
  onOpenChange,
  saves,
  loading,
  quota,
  signInHref,
  buildShareUrl,
  onDelete,
}: MySavesDrawerProps) {
  const t = useTranslations("Workbench");
  const [confirmingSlug, setConfirmingSlug] = useState<string | null>(null);
  const [deletingSlug, setDeletingSlug] = useState<string | null>(null);

  const handleDelete = async (slug: string) => {
    setDeletingSlug(slug);
    await onDelete(slug);
    setDeletingSlug(null);
    setConfirmingSlug(null);
  };

  const handleCopy = async (save: OwnedToolSaveSummary) => {
    const toolApp = save.toolId.split(".")[0] || "devtools";
    const url = buildShareUrl(save.slug, save.toolSlug, toolApp);
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("saveLinkCopied"));
    } catch {
      toast.error(t("shareCopyFailed"));
    }
  };

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] data-[state=open]:animate-[canopy-fade-in_var(--duration-overlay)_var(--ease-out)] data-[state=closed]:animate-[canopy-fade-out_var(--duration-overlay-exit)_var(--ease-out)] motion-reduce:animate-none" />
        <Dialog.Content className="fixed right-0 top-0 z-50 flex h-full w-[min(94vw,420px)] flex-col border-l border-border bg-popover text-popover-foreground shadow-2xl data-[state=open]:animate-[canopy-sheet-right-in_var(--duration-overlay)_var(--ease-out)] data-[state=closed]:animate-[canopy-sheet-right-out_var(--duration-overlay-exit)_var(--ease-out)] motion-reduce:animate-none">
          <div className="flex items-center justify-between border-b border-border px-4 py-3.5">
            <div className="flex items-center gap-2">
              <Dialog.Title className="text-sm font-semibold text-foreground">{t("saveMySavesTitle")}</Dialog.Title>
              <Dialog.Description className="sr-only">{t("saveAnonDrawerNotice")}</Dialog.Description>
              <Badge variant="secondary">
                {quota.used}/{quota.limit}
              </Badge>
            </div>
            <Button
              aria-label={t("saveClose")}
              onClick={() => onOpenChange(false)}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" className="size-4" />
            </Button>
          </div>

          {!quota.isAuthenticated ? (
            <div className="border-b border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              {t("saveAnonDrawerNotice")}{" "}
              <a className="font-medium text-primary underline underline-offset-2" href={signInHref}>
                {t("saveSignInForMore")}
              </a>
            </div>
          ) : null}

          <div className="flex-1 overflow-y-auto p-4">
            {loading && saves.length === 0 ? (
              <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
                <Loader2 aria-hidden="true" className="mr-2 size-4 animate-spin" />
                {t("loading")}
              </div>
            ) : saves.length === 0 ? (
              <p className="py-12 text-center text-xs text-muted-foreground">{t("saveMySavesEmpty")}</p>
            ) : (
              <ul className="space-y-2.5">
                {saves.map((save) => {
                  const toolApp = save.toolId.split(".")[0] || "devtools";
                  const url = buildShareUrl(save.slug, save.toolSlug, toolApp);
                  const days = daysRemaining(save.expiresAt);
                  const isConfirming = confirmingSlug === save.slug;
                  const isDeleting = deletingSlug === save.slug;
                  return (
                    <li className="rounded-lg border border-border bg-card p-3 shadow-2xs" key={save.id}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <a
                            className="block truncate text-sm font-medium text-foreground hover:text-primary hover:underline"
                            href={url}
                          >
                            {save.title}
                          </a>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span>{save.toolName ?? save.definitionKey}</span>
                            {days !== null ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{t("saveExpiresInDays", { days })}</span>
                              </>
                            ) : null}
                          </div>
                        </div>
                        <Badge
                          className={`shrink-0 gap-1 text-[10px] ${
                            save.visibility === "private"
                              ? "border-warning/30 bg-warning-soft text-warning"
                              : save.visibility === "unlisted"
                                ? "border-primary/25 bg-accent text-primary"
                                : "border-success/30 bg-success-soft text-success"
                          }`}
                          variant="outline"
                        >
                          {save.visibility === "private" ? (
                            <Lock aria-hidden="true" className="size-2.5" />
                          ) : save.visibility === "unlisted" ? (
                            <Link2 aria-hidden="true" className="size-2.5" />
                          ) : (
                            <Globe aria-hidden="true" className="size-2.5" />
                          )}
                          {save.visibility === "private"
                            ? t("saveVisibilityPrivate")
                            : save.visibility === "unlisted"
                              ? t("saveVisibilityUnlisted")
                              : t("saveVisibilityPublic")}
                        </Badge>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Button asChild size="xs" variant="outline">
                            <a href={url}>
                              <ExternalLink aria-hidden="true" className="size-3" />
                              {t("saveOpenAction")}
                            </a>
                          </Button>
                          <Button onClick={() => void handleCopy(save)} size="xs" type="button" variant="ghost">
                            <Copy aria-hidden="true" className="size-3" />
                            {t("saveCopyButton")}
                          </Button>
                        </div>

                        {isConfirming ? (
                          <div className="flex items-center gap-1">
                            <Button
                              disabled={isDeleting}
                              onClick={() => void handleDelete(save.slug)}
                              size="xs"
                              type="button"
                              variant="destructive"
                            >
                              {isDeleting ? <Loader2 aria-hidden="true" className="size-3 animate-spin" /> : null}
                              {t("saveConfirmDelete")}
                            </Button>
                            <Button
                              disabled={isDeleting}
                              onClick={() => setConfirmingSlug(null)}
                              size="xs"
                              type="button"
                              variant="ghost"
                            >
                              {t("cancel")}
                            </Button>
                          </div>
                        ) : (
                          <Button
                            aria-label={t("saveDeleteAction")}
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => setConfirmingSlug(save.slug)}
                            size="icon-xs"
                            type="button"
                            variant="ghost"
                          >
                            <Trash2 aria-hidden="true" className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

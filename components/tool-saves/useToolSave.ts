"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "@/components/ui/index.tsx";
import type { ToolSavePayload, ToolSaveReportReason, ToolSaveVisibility } from "@/db/schema";
import { localizeHref, type Locale } from "@/lib/i18n/config";
import type { ToolSpec } from "@/lib/tool-framework/spec";
import { ANON_SAVE_LIMIT, SIGNED_IN_SAVE_LIMIT } from "@/lib/tool-saves/constants";
import type { OwnedToolSaveSummary, ToolSaveRecord } from "@/lib/tool-saves/repository";
import { isToolSaveEligible } from "@/lib/tool-saves/validation";
import type { WorkspaceInputState } from "@/components/ToolWorkspace";

export type ToolSaveQuota = {
  used: number;
  limit: number;
  isAuthenticated: boolean;
  unclaimedAnonCount: number;
};

export type SaveMutationError = {
  code: string;
  message: string;
  field?: string;
  used?: number;
  limit?: number;
  isAuthenticated?: boolean;
  retryAfterSeconds?: number;
};

type UseToolSaveOptions = {
  spec: ToolSpec;
  toolSlug?: string;
  isAuthenticated: boolean;
  initialSave?: ToolSaveRecord | null;
  input: WorkspaceInputState;
  settings: Readonly<Record<string, unknown>>;
  onSaved?: (payload: ToolSavePayload, save: ToolSaveRecord) => void;
  onDeletedActiveSave?: () => void;
};

function payloadMatches(
  saved: ToolSavePayload,
  input: WorkspaceInputState,
  settings: Readonly<Record<string, unknown>>,
): boolean {
  if (input.files.length > 0) return false;
  if (saved.input.text !== input.text) return false;
  if ((saved.input.secondary ?? "") !== (input.secondary ?? "")) return false;
  const savedKeys = Object.keys(saved.settings);
  const currentKeys = Object.keys(settings);
  if (savedKeys.length !== currentKeys.length) return false;
  return savedKeys.every((key) => JSON.stringify(saved.settings[key]) === JSON.stringify(settings[key]));
}

export function useToolSave({
  spec,
  toolSlug,
  isAuthenticated,
  initialSave = null,
  input,
  settings,
  onSaved,
  onDeletedActiveSave,
}: UseToolSaveOptions) {
  const t = useTranslations("Workbench");
  const locale = useLocale() as Locale;
  const eligible = isToolSaveEligible(spec);

  const [activeSave, setActiveSave] = useState<ToolSaveRecord | null>(initialSave);
  const [mySaves, setMySaves] = useState<OwnedToolSaveSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [quota, setQuota] = useState<ToolSaveQuota>({
    used: 0,
    limit: isAuthenticated ? SIGNED_IN_SAVE_LIMIT : ANON_SAVE_LIMIT,
    isAuthenticated,
    unclaimedAnonCount: 0,
  });

  const claimedAttempted = useRef(false);
  const tRef = useRef(t);
  tRef.current = t;

  function buildShareUrl(saveSlug: string, overrideToolSlug?: string | null, overrideToolApp?: string | null) {
    const slugSegment = overrideToolSlug ?? toolSlug ?? spec.toolId.split(".")[1] ?? "";
    const appSegment = overrideToolApp ?? spec.app;
    const localizedPath = localizeHref(`/${appSegment}/${slugSegment}/${saveSlug}`, locale);
    if (typeof window === "undefined") return localizedPath;
    return `${window.location.origin}${localizedPath}`;
  }

  function replaceBrowserPath(saveSlug: string | null) {
    if (typeof window === "undefined" || !toolSlug) return;
    const basePath = saveSlug ? `/${spec.app}/${toolSlug}/${saveSlug}` : `/${spec.app}/${toolSlug}`;
    const localized = localizeHref(basePath, locale);
    try {
      if (window.location.pathname !== localized) {
        window.history.replaceState(window.history.state, "", localized);
      }
    } catch {
      // Ignore history errors in restricted browser contexts.
    }
  }

  async function refreshSaves() {
    if (!eligible) return;
    setLoadingList(true);
    try {
      const response = await fetch("/api/saves", { method: "GET", credentials: "same-origin" });
      if (!response.ok) return;
      const data = (await response.json()) as {
        saves: OwnedToolSaveSummary[];
        used: number;
        limit: number;
        isAuthenticated: boolean;
        unclaimedAnonCount: number;
      };
      setMySaves(data.saves);
      setQuota({
        used: data.used,
        limit: data.limit,
        isAuthenticated: data.isAuthenticated,
        unclaimedAnonCount: data.unclaimedAnonCount,
      });

      if (data.isAuthenticated && data.unclaimedAnonCount > 0 && !claimedAttempted.current) {
        claimedAttempted.current = true;
        const claimRes = await fetch("/api/saves/claim", { method: "POST", credentials: "same-origin" });
        if (claimRes.ok) {
          const claim = (await claimRes.json()) as {
            claimedCount: number;
            overflowCount: number;
            used: number;
            limit: number;
          };
          if (claim.claimedCount > 0 && claim.overflowCount === 0) {
            toast.success(tRef.current("saveClaimedSuccess", { count: claim.claimedCount }));
          } else if (claim.overflowCount > 0) {
            toast.warning(
              tRef.current("saveClaimedOverflow", {
                claimed: claim.claimedCount,
                overflow: claim.overflowCount,
                limit: claim.limit,
              }),
            );
          }
          const refreshed = await fetch("/api/saves", { method: "GET", credentials: "same-origin" });
          if (refreshed.ok) {
            const refreshedData = (await refreshed.json()) as typeof data;
            setMySaves(refreshedData.saves);
            setQuota({
              used: refreshedData.used,
              limit: refreshedData.limit,
              isAuthenticated: refreshedData.isAuthenticated,
              unclaimedAnonCount: refreshedData.unclaimedAnonCount,
            });
          }
        }
      }
    } catch {
      // Non-fatal: save button remains functional even if prefetch fails.
    } finally {
      setLoadingList(false);
    }
  }

  useEffect(() => {
    if (!eligible) return;
    void refreshSaves();
    // Initial fetch runs once when the eligible tool mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligible]);

  function currentPayload(): ToolSavePayload {
    return {
      v: 1,
      input: {
        text: input.text,
        ...(input.secondary ? { secondary: input.secondary } : {}),
      },
      settings: { ...settings },
    };
  }

  const isDirty = activeSave ? !payloadMatches(activeSave.payload, input, settings) : false;

  async function createSave(params: {
    title: string;
    description: string;
    tags: string[];
    visibility: ToolSaveVisibility;
    turnstileToken?: string;
  }): Promise<{ ok: true; save: ToolSaveRecord } | { ok: false; error: SaveMutationError }> {
    setSubmitting(true);
    try {
      const response = await fetch("/api/saves", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolId: spec.toolId,
          title: params.title,
          description: params.description,
          tags: params.tags,
          visibility: params.visibility,
          payload: currentPayload(),
          ...(params.turnstileToken ? { turnstileToken: params.turnstileToken } : {}),
        }),
      });
      const data = (await response.json()) as {
        save?: ToolSaveRecord;
        used?: number;
        limit?: number;
        error?: SaveMutationError;
      };
      if (!response.ok || !data.save) {
        const err: SaveMutationError = data.error ?? {
          code: "save-failed",
          message: t("saveFailedGeneric"),
        };
        if (err.code === "quota-exceeded" && typeof err.used === "number" && typeof err.limit === "number") {
          setQuota((prev) => ({ ...prev, used: err.used!, limit: err.limit! }));
        }
        return { ok: false, error: err };
      }

      const saved = data.save;
      setActiveSave(saved);
      setQuota((prev) => ({
        ...prev,
        used: data.used ?? prev.used + 1,
        limit: data.limit ?? prev.limit,
      }));
      const { payload: _payload, ...summary } = saved;
      setMySaves((prev) => [summary, ...prev.filter((item) => item.slug !== saved.slug)]);
      replaceBrowserPath(saved.slug);
      onSaved?.(saved.payload, saved);
      return { ok: true, save: saved };
    } catch {
      return { ok: false, error: { code: "network-error", message: t("saveFailedGeneric") } };
    } finally {
      setSubmitting(false);
    }
  }

  async function updateSave(params: {
    title?: string;
    description?: string;
    tags?: string[];
    visibility?: ToolSaveVisibility;
    includePayload?: boolean;
  }): Promise<{ ok: true; save: ToolSaveRecord } | { ok: false; error: SaveMutationError }> {
    if (!activeSave) {
      return { ok: false, error: { code: "not-found", message: t("saveFailedGeneric") } };
    }
    setSubmitting(true);
    try {
      const response = await fetch(`/api/saves/${encodeURIComponent(activeSave.slug)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(params.title !== undefined ? { title: params.title } : {}),
          ...(params.description !== undefined ? { description: params.description } : {}),
          ...(params.tags !== undefined ? { tags: params.tags } : {}),
          ...(params.visibility !== undefined ? { visibility: params.visibility } : {}),
          ...(params.includePayload ? { payload: currentPayload() } : {}),
        }),
      });
      const data = (await response.json()) as { save?: ToolSaveRecord; error?: SaveMutationError };
      if (!response.ok || !data.save) {
        return { ok: false, error: data.error ?? { code: "update-failed", message: t("saveFailedGeneric") } };
      }
      const saved = data.save;
      setActiveSave(saved);
      const { payload: _payload, ...summary } = saved;
      setMySaves((prev) => [summary, ...prev.filter((item) => item.slug !== saved.slug)]);
      onSaved?.(saved.payload, saved);
      return { ok: true, save: saved };
    } catch {
      return { ok: false, error: { code: "network-error", message: t("saveFailedGeneric") } };
    } finally {
      setSubmitting(false);
    }
  }

  async function deleteSave(slug: string): Promise<boolean> {
    try {
      const response = await fetch(`/api/saves/${encodeURIComponent(slug)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        toast.error(t("saveDeleteFailed"));
        return false;
      }
      setMySaves((prev) => prev.filter((item) => item.slug !== slug));
      setQuota((prev) => ({ ...prev, used: Math.max(0, prev.used - 1) }));
      if (activeSave?.slug === slug) {
        setActiveSave(null);
        replaceBrowserPath(null);
        onDeletedActiveSave?.();
      }
      toast.success(t("saveDeleted"));
      return true;
    } catch {
      toast.error(t("saveDeleteFailed"));
      return false;
    }
  }

  async function reportSave(
    slug: string,
    reason: ToolSaveReportReason,
    note: string,
  ): Promise<{ ok: boolean; message?: string }> {
    try {
      const response = await fetch(`/api/saves/${encodeURIComponent(slug)}/report`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, note }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
        return { ok: false, message: data.error?.message ?? t("saveReportFailed") };
      }
      toast.success(t("saveReportSubmitted"));
      return { ok: true };
    } catch {
      return { ok: false, message: t("saveReportFailed") };
    }
  }

  const shareUrl = activeSave ? buildShareUrl(activeSave.slug, activeSave.toolSlug) : null;

  return {
    eligible,
    activeSave,
    isDirty,
    shareUrl,
    quota,
    mySaves,
    loadingList,
    submitting,
    buildShareUrl,
    refreshSaves,
    createSave,
    updateSave,
    deleteSave,
    reportSave,
  };
}

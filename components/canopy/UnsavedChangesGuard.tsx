"use client";

import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/components/alert-dialog";

export type WorkspaceUnsavedState = "clean" | "dirty" | "running";

type PendingAction =
  | {
      kind: "navigate";
      href: string;
      sameOrigin: boolean;
      fullReload: boolean;
      state: "dirty" | "running";
    }
  | {
      kind: "reload";
      state: "dirty" | "running";
    }
  | {
      kind: "back";
      state: "dirty" | "running";
    }
  | {
      kind: "custom";
      state: "dirty" | "running";
      onConfirm: () => void;
    };

type UnsavedChangesGuardContextValue = {
  confirmDiscard: (onConfirm: () => void) => void;
};

const UnsavedChangesGuardContext = createContext<UnsavedChangesGuardContextValue>({
  confirmDiscard: (onConfirm) => onConfirm(),
});

export function useUnsavedChangesGuard(): UnsavedChangesGuardContextValue {
  return useContext(UnsavedChangesGuardContext);
}

export function readWorkspaceUnsavedState(): WorkspaceUnsavedState {
  if (typeof document === "undefined") return "clean";
  if (document.querySelector('[data-language-switch-state="running"]')) return "running";
  if (document.querySelector('[data-language-switch-state="dirty"]')) return "dirty";
  return "clean";
}

function pushDirtySentinel(): string | null {
  try {
    const currentState =
      window.history.state && typeof window.history.state === "object"
        ? (window.history.state as Record<string, unknown>)
        : {};
    if (!currentState.__canopyDirtyGuard) {
      window.history.pushState({ ...currentState, __canopyDirtyGuard: true }, "", window.location.href);
    }
    return window.location.href;
  } catch {
    return null;
  }
}

export function UnsavedChangesGuardProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Common");
  const router = useRouter();
  const pathname = usePathname();
  const [workspaceState, setWorkspaceState] = useState<WorkspaceUnsavedState>("clean");
  const [pending, setPending] = useState<PendingAction | null>(null);

  const pendingRef = useRef<PendingAction | null>(null);
  pendingRef.current = pending;
  const routerRef = useRef(router);
  routerRef.current = router;
  const bypassUnloadRef = useRef(false);
  const sentinelActiveRef = useRef(false);
  const sentinelHrefRef = useRef("");
  const skipNextPopRef = useRef(false);

  // Reset transient confirmation/bypass state after every route change.
  useEffect(() => {
    bypassUnloadRef.current = false;
    setPending(null);
    setWorkspaceState(readWorkspaceUnsavedState());
  }, [pathname]);

  // Observe `[data-language-switch-state]` across ToolPage and Paperwork workspaces.
  useEffect(() => {
    const sync = () => {
      const next = readWorkspaceUnsavedState();
      setWorkspaceState((current) => (current === next ? current : next));
    };
    sync();

    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-language-switch-state"],
    });
    return () => observer.disconnect();
  }, []);

  // Attach `beforeunload` and a same-URL history sentinel ONLY while dirty/running
  // so clean pages keep full browser bfcache eligibility and normal history.
  useEffect(() => {
    if (workspaceState === "clean") {
      if (sentinelActiveRef.current && window.location.href === sentinelHrefRef.current && !bypassUnloadRef.current) {
        skipNextPopRef.current = true;
        sentinelActiveRef.current = false;
        sentinelHrefRef.current = "";
        window.history.back();
      }
      return;
    }

    if (!sentinelActiveRef.current && !pendingRef.current) {
      const href = pushDirtySentinel();
      if (href) {
        sentinelActiveRef.current = true;
        sentinelHrefRef.current = href;
      }
    }

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (bypassUnloadRef.current) return;
      if (readWorkspaceUnsavedState() === "clean") return;
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [workspaceState]);

  // Intercept in-app link clicks, keyboard reloads (Cmd/Ctrl+R, F5), and Back button.
  useEffect(() => {
    const onDocumentClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target = event.target instanceof Element ? event.target : null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.hasAttribute("download") || anchor.hasAttribute("data-bypass-dirty-guard")) return;
      const anchorTarget = anchor.getAttribute("target");
      if (anchorTarget && anchorTarget.toLowerCase() !== "_self") return;

      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#")) return;

      let targetUrl: URL;
      let currentUrl: URL;
      try {
        currentUrl = new URL(window.location.href);
        targetUrl = new URL(anchor.href, currentUrl);
      } catch {
        return;
      }

      if (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:") return;

      const sameOrigin = targetUrl.origin === currentUrl.origin;
      const samePathAndQuery =
        sameOrigin && targetUrl.pathname === currentUrl.pathname && targetUrl.search === currentUrl.search;
      if (samePathAndQuery && targetUrl.hash !== currentUrl.hash) return;

      const state = readWorkspaceUnsavedState();
      if (state === "clean") return;

      event.preventDefault();
      event.stopPropagation();

      setPending({
        kind: "navigate",
        href: sameOrigin ? `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}` : targetUrl.href,
        sameOrigin,
        fullReload: samePathAndQuery,
        state,
      });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const isF5 = event.key === "F5" && !event.altKey;
      const isModR = (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "r";
      if (!isF5 && !isModR) return;

      const state = readWorkspaceUnsavedState();
      if (state === "clean") return;

      event.preventDefault();
      event.stopPropagation();

      if (!pendingRef.current) {
        setPending({ kind: "reload", state });
      }
    };

    const onPopState = () => {
      if (skipNextPopRef.current) {
        skipNextPopRef.current = false;
        return;
      }
      if (bypassUnloadRef.current) return;
      if (!sentinelActiveRef.current) return;

      sentinelActiveRef.current = false;
      sentinelHrefRef.current = "";

      const state = readWorkspaceUnsavedState();
      if (state === "clean") {
        window.history.back();
        return;
      }

      setPending({ kind: "back", state });
    };

    document.addEventListener("click", onDocumentClick, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("popstate", onPopState);
    return () => {
      document.removeEventListener("click", onDocumentClick, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  function confirmDiscard(onConfirm: () => void) {
    const state = readWorkspaceUnsavedState();
    if (state === "clean") {
      onConfirm();
      return;
    }
    setPending({ kind: "custom", state, onConfirm });
  }

  function handleStay() {
    const current = pendingRef.current;
    if (!current) return;
    pendingRef.current = null;
    setPending(null);
    if (current.kind === "back" && readWorkspaceUnsavedState() !== "clean" && !sentinelActiveRef.current) {
      const href = pushDirtySentinel();
      if (href) {
        sentinelActiveRef.current = true;
        sentinelHrefRef.current = href;
      }
    }
  }

  function handleConfirm() {
    const action = pendingRef.current;
    if (!action) return;
    pendingRef.current = null;
    setPending(null);
    bypassUnloadRef.current = true;
    const hadSentinel = sentinelActiveRef.current;
    sentinelActiveRef.current = false;
    sentinelHrefRef.current = "";

    if (action.kind === "reload") {
      window.location.reload();
      return;
    }

    if (action.kind === "back") {
      window.history.back();
      return;
    }

    if (action.kind === "custom") {
      action.onConfirm();
      return;
    }

    if (!action.sameOrigin || action.fullReload) {
      if (hadSentinel) {
        window.location.replace(action.href);
      } else {
        window.location.assign(action.href);
      }
      return;
    }

    if (hadSentinel) {
      routerRef.current.replace(action.href);
    } else {
      routerRef.current.push(action.href);
    }
  }

  const isReload = pending?.kind === "reload";
  const isRunning = pending?.state === "running";
  const title = isReload
    ? isRunning
      ? t("unsavedReloadRunningTitle")
      : t("unsavedReloadTitle")
    : isRunning
      ? t("unsavedLeaveRunningTitle")
      : t("unsavedLeaveTitle");
  const description = isReload
    ? isRunning
      ? t("unsavedReloadRunningDescription")
      : t("unsavedReloadDescription")
    : isRunning
      ? t("unsavedLeaveRunningDescription")
      : t("unsavedLeaveDescription");
  const confirmLabel = isReload ? t("unsavedDiscardReload") : t("unsavedDiscardLeave");

  return (
    <UnsavedChangesGuardContext.Provider value={{ confirmDiscard }}>
      {children}
      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && pendingRef.current) handleStay();
        }}
      >
        <AlertDialogContent
          className="z-[120] max-w-md rounded-xl border-border/80 bg-background p-5 shadow-2xl sm:p-6"
          data-testid="unsaved-changes-dialog"
          overlayClassName="z-[120] bg-black/45 backdrop-blur-[1px]"
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            handleStay();
          }}
        >
          <AlertDialogHeader className="text-start">
            <div className="mb-1 flex items-center gap-3">
              <span
                aria-hidden="true"
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-warning/30 bg-warning-soft text-warning"
              >
                <AlertTriangle className="size-4" />
              </span>
              <AlertDialogTitle className="text-base font-semibold text-foreground">{title}</AlertDialogTitle>
            </div>
            <AlertDialogDescription className="text-sm leading-relaxed text-muted-foreground">
              {description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-2">
            <AlertDialogCancel onClick={handleStay}>{t("unsavedStay")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirm} variant="destructive">
              {confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </UnsavedChangesGuardContext.Provider>
  );
}

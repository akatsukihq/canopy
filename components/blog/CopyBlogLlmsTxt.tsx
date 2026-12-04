"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, ExternalLink, FileText, Loader2 } from "lucide-react";
import {
  Button,
  Label,
  Popover,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";

export function CopyBlogLlmsTxt({ slug }: { slug: string }) {
  const t = useTranslations("Blog");
  const [status, setStatus] = useState<"idle" | "loading" | "copied" | "manual">("idle");
  const [open, setOpen] = useState(false);
  const [manualText, setManualText] = useState("");
  const cachedText = useRef<string | null>(null);
  const inflight = useRef<Promise<string> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const llmsUrl = `/blog/${encodeURIComponent(slug)}/llms.txt`;

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  function loadText(): Promise<string> {
    if (cachedText.current !== null) return Promise.resolve(cachedText.current);
    if (inflight.current) return inflight.current;
    const request = fetch(llmsUrl, { headers: { Accept: "text/plain, text/markdown" } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = await response.text();
        cachedText.current = text;
        return text;
      })
      .finally(() => {
        inflight.current = null;
      });
    inflight.current = request;
    return request;
  }

  async function copy() {
    if (timer.current) clearTimeout(timer.current);
    setStatus("loading");
    let fetched: string | null = cachedText.current;
    const textPromise = loadText().then((value) => {
      fetched = value;
      return value;
    });
    textPromise.catch(() => {});

    try {
      if (
        cachedText.current === null &&
        typeof ClipboardItem !== "undefined" &&
        typeof navigator.clipboard?.write === "function"
      ) {
        try {
          const item = new ClipboardItem({
            "text/plain": textPromise.then((value) => new Blob([value], { type: "text/plain" })),
          });
          await navigator.clipboard.write([item]);
          await textPromise;
        } catch {
          const value = await textPromise;
          await navigator.clipboard.writeText(value);
        }
      } else {
        const value = await textPromise;
        await navigator.clipboard.writeText(value);
      }
      setManualText("");
      setStatus("copied");
      setOpen(false);
      timer.current = setTimeout(() => setStatus("idle"), 2000);
    } catch {
      if (fetched !== null) {
        setManualText(fetched);
        setStatus("manual");
        setOpen(true);
        toast.error(t("llmsTxtCopyError"));
      } else {
        setStatus("idle");
        toast.error(t("llmsTxtLoadError"));
      }
    }
  }

  const primaryLabel =
    status === "copied" ? t("llmsTxtCopied") : status === "loading" ? t("copyingLlmsTxt") : t("copyAsLlmsTxt");

  return (
    <div className="flex shrink-0 items-center" role="group" aria-label={t("copyAsLlmsTxtTooltip")}>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              disabled={status === "loading"}
              className="h-10 gap-2 rounded-e-none bg-muted px-3 text-[13px] font-medium text-foreground"
              onClick={() => {
                void copy();
              }}
            >
              {status === "copied" ? (
                <Check aria-hidden="true" className="size-4 text-primary" />
              ) : status === "loading" ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin text-muted-foreground" />
              ) : (
                <FileText aria-hidden="true" className="size-4 text-muted-foreground" />
              )}
              <span>{primaryLabel}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>{status === "copied" ? t("llmsTxtCopied") : t("copyAsLlmsTxtTooltip")}</TooltipContent>
        </Tooltip>
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Popover.Trigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("llmsTxtMenu")}
                  className="h-10 w-8 rounded-s-none border-s border-border bg-muted text-muted-foreground"
                >
                  <ChevronDown aria-hidden="true" className="size-4" />
                </Button>
              </Popover.Trigger>
            </TooltipTrigger>
            <TooltipContent>{t("llmsTxtMenu")}</TooltipContent>
          </Tooltip>
          <Popover.Portal>
            <Popover.Content
              align="end"
              sideOffset={8}
              aria-label={t("llmsTxtMenu")}
              className="z-50 w-80 max-w-[calc(100vw-32px)] rounded-lg border border-input bg-popover p-3 text-popover-foreground shadow-md"
            >
              {status === "manual" && manualText && (
                <div className="mb-3 space-y-2">
                  <Label htmlFor="article-llms-txt">{t("selectCopyLlmsTxt")}</Label>
                  <Textarea
                    id="article-llms-txt"
                    readOnly
                    rows={6}
                    value={manualText}
                    className="font-mono text-xs"
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </div>
              )}
              <Button
                variant="ghost"
                disabled={status === "loading"}
                className="w-full justify-start text-foreground"
                onClick={() => {
                  void copy();
                }}
              >
                <FileText aria-hidden="true" /> {status === "manual" ? t("retryCopy") : t("copyAsLlmsTxt")}
              </Button>
              <Button asChild variant="ghost" className="w-full justify-start text-foreground">
                <a href={llmsUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink aria-hidden="true" /> {t("viewLlmsTxt")}
                </a>
              </Button>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </TooltipProvider>
      <span role="status" className="sr-only">
        {status === "copied"
          ? t("llmsTxtCopiedAnnouncement")
          : status === "manual"
            ? t("llmsTxtManualAnnouncement")
            : ""}
      </span>
    </div>
  );
}

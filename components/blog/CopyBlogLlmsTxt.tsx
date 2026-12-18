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

  const isManual = status === "manual" && Boolean(manualText);

  return (
    <div className="inline-flex shrink-0 items-center" role="group" aria-label={t("copyAsLlmsTxtTooltip")}>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              disabled={status === "loading"}
              className="rounded-e-none border-e-0 text-xs font-medium text-foreground max-sm:hidden"
              onClick={() => {
                void copy();
              }}
            >
              {status === "copied" ? (
                <Check aria-hidden="true" className="text-primary" />
              ) : status === "loading" ? (
                <Loader2 aria-hidden="true" className="animate-spin text-muted-foreground" />
              ) : (
                <FileText aria-hidden="true" className="text-muted-foreground" />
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
                  variant="outline"
                  size="icon-sm"
                  disabled={status === "loading"}
                  aria-label={status === "copied" ? t("llmsTxtCopied") : t("llmsTxtMenu")}
                  className="text-muted-foreground hover:text-foreground max-sm:border-0 max-sm:bg-transparent sm:w-7 sm:rounded-s-none"
                >
                  {status === "copied" ? (
                    <Check aria-hidden="true" className="text-primary sm:hidden" />
                  ) : status === "loading" ? (
                    <Loader2 aria-hidden="true" className="animate-spin sm:hidden" />
                  ) : (
                    <FileText aria-hidden="true" className="sm:hidden" />
                  )}
                  <ChevronDown
                    aria-hidden="true"
                    className={
                      open
                        ? "rotate-180 transition-transform duration-150 max-sm:hidden"
                        : "transition-transform duration-150 max-sm:hidden"
                    }
                  />
                </Button>
              </Popover.Trigger>
            </TooltipTrigger>
            <TooltipContent>{status === "copied" ? t("llmsTxtCopied") : t("llmsTxtMenu")}</TooltipContent>
          </Tooltip>
          <Popover.Portal>
            <Popover.Content
              align="end"
              sideOffset={6}
              aria-label={t("llmsTxtMenu")}
              className={`z-50 max-w-[calc(100vw-32px)] rounded-lg border border-input bg-popover text-popover-foreground shadow-md data-[state=open]:animate-[canopy-pop-in_var(--duration-ui)_var(--ease-out)] data-[state=closed]:animate-[canopy-pop-out_var(--duration-ui-exit)_var(--ease-out)] ${
                isManual ? "w-72 p-2.5" : "w-auto p-1"
              }`}
            >
              {isManual && (
                <div className="mb-2 space-y-1.5">
                  <Label htmlFor="article-llms-txt" className="text-xs">
                    {t("selectCopyLlmsTxt")}
                  </Label>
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
              <div className="flex flex-col gap-0.5">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={status === "loading"}
                  className="w-full justify-start gap-2 rounded-md px-2.5 text-[13px] font-normal text-foreground hover:bg-accent hover:text-accent-foreground [&_svg]:text-muted-foreground"
                  onClick={() => {
                    void copy();
                  }}
                >
                  <FileText aria-hidden="true" />
                  {status === "manual" ? t("retryCopy") : t("copyAsLlmsTxt")}
                </Button>
                <Button
                  asChild
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start gap-2 rounded-md px-2.5 text-[13px] font-normal text-foreground hover:bg-accent hover:text-accent-foreground [&_svg]:text-muted-foreground"
                >
                  <a href={llmsUrl} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
                    <ExternalLink aria-hidden="true" />
                    {t("viewLlmsTxt")}
                  </a>
                </Button>
              </div>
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

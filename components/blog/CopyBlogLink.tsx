"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Link as LinkIcon, Mail, Share2 } from "lucide-react";
import {
  Button,
  Input,
  Label,
  Popover,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";

export function CopyBlogLink({ url, title }: { url: string; title: string }) {
  const t = useTranslations("Blog");
  const [status, setStatus] = useState<"idle" | "copied" | "manual">("idle");
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    if (timer.current) clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(url);
      setStatus("copied");
      setOpen(false);
      timer.current = setTimeout(() => setStatus("idle"), 2000);
    } catch {
      setStatus("manual");
      setOpen(true);
      toast.error(t("copyError"));
    }
  }

  async function share() {
    setSharing(true);
    try {
      await navigator.share({ title, url });
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        setOpen(true);
        toast.error(t("shareError"));
      }
    } finally {
      setSharing(false);
    }
  }

  const isManual = status === "manual";

  return (
    <div className="inline-flex shrink-0 items-center gap-1.5" role="group" aria-label={t("shareArticle")}>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground max-sm:hidden"
              aria-label={status === "copied" ? t("linkCopied") : t("copyArticleLink")}
              onClick={() => {
                void copy();
              }}
            >
              {status === "copied" ? (
                <Check aria-hidden="true" className="text-primary" />
              ) : (
                <LinkIcon aria-hidden="true" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{status === "copied" ? t("linkCopied") : t("copyArticleLink")}</TooltipContent>
        </Tooltip>
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Popover.Trigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={t("shareArticle")}
                  className="text-xs font-medium text-foreground max-sm:size-8 max-sm:border-0 max-sm:bg-transparent max-sm:px-0"
                  disabled={sharing}
                  onClick={(event) => {
                    if (typeof navigator.share === "function") {
                      event.preventDefault();
                      void share();
                    }
                  }}
                >
                  {status === "copied" ? <Check aria-hidden="true" className="text-primary sm:hidden" /> : null}
                  <Share2
                    aria-hidden="true"
                    className={status === "copied" ? "text-muted-foreground max-sm:hidden" : "text-muted-foreground"}
                  />
                  <span className="max-sm:hidden">{t("share")}</span>
                </Button>
              </Popover.Trigger>
            </TooltipTrigger>
            <TooltipContent>{status === "copied" ? t("linkCopied") : t("shareArticle")}</TooltipContent>
          </Tooltip>
          <Popover.Portal>
            <Popover.Content
              align="end"
              sideOffset={6}
              aria-label={t("shareArticle")}
              className={`z-50 max-w-[calc(100vw-32px)] rounded-lg border border-input bg-popover text-popover-foreground shadow-md data-[state=open]:animate-[canopy-pop-in_var(--duration-ui)_var(--ease-out)] data-[state=closed]:animate-[canopy-pop-out_var(--duration-ui-exit)_var(--ease-out)] ${
                isManual ? "w-72 p-2.5" : "w-auto p-1"
              }`}
            >
              {isManual && (
                <div className="mb-2 space-y-1.5">
                  <Label htmlFor="article-share-url" className="text-xs">
                    {t("selectCopyLink")}
                  </Label>
                  <Input
                    id="article-share-url"
                    readOnly
                    value={url}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </div>
              )}
              <div className="flex flex-col gap-0.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start gap-2 rounded-md px-2.5 text-[13px] font-normal text-foreground hover:bg-accent hover:text-accent-foreground [&_svg]:text-muted-foreground"
                  onClick={() => {
                    void copy();
                  }}
                >
                  <LinkIcon aria-hidden="true" />
                  {status === "manual" ? t("retryCopy") : t("copyLink")}
                </Button>
                <Button
                  asChild
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start gap-2 rounded-md px-2.5 text-[13px] font-normal text-foreground hover:bg-accent hover:text-accent-foreground [&_svg]:text-muted-foreground"
                >
                  <a
                    href={`mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(url)}`}
                    onClick={() => setOpen(false)}
                  >
                    <Mail aria-hidden="true" />
                    {t("shareEmail")}
                  </a>
                </Button>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </TooltipProvider>
      <span role="status" className="sr-only">
        {status === "copied" ? t("copiedAnnouncement") : status === "manual" ? t("manualAnnouncement") : ""}
      </span>
    </div>
  );
}

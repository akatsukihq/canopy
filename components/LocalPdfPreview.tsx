"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { workspaceFileId } from "@/components/FileInput";
import { PdfPreviewPage, usePdfPageImages } from "@/components/PdfPagesSurface";
import { WorkspaceSurface } from "@/components/Surfaces";
import { Button, MediaPreview, Muted, PdfViewer } from "@/components/ui/index.tsx";
import { ToolError, translateToolError } from "@/lib/tool-framework/run";
import { useToolRun } from "@/lib/tool-framework/useToolRun";
import { createToolRunFile } from "@/lib/tool-framework/workerProtocol";

export function LocalPdfPreview({
  file,
  definitionKey,
  fill = true,
}: {
  file: File;
  definitionKey: string;
  fill?: boolean;
}) {
  const t = useTranslations("Workbench");
  const toolText = useTranslations("Tool.runtime");
  const { inspect, previews, requestThumbnails, state } = useToolRun();
  const pages = usePdfPageImages(previews);
  const [currentPage, setCurrentPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);

  const fileId = workspaceFileId(file);

  useEffect(() => {
    setCurrentPage(1);
    inspect({
      key: definitionKey,
      source: "output",
      file: createToolRunFile(fileId, file),
      thumbnailWidth: 1200,
    });
  }, [file, fileId, definitionKey, inspect, attempt]);

  const error = state.error
    ? translateToolError(
        new ToolError(state.error.code, state.error.message, state.error.recovery, state.error.details),
        (message) => (toolText.has(message.key) ? toolText(message.key, message.values) : undefined),
        (message) => (t.has(message.key) ? t(message.key, message.values) : undefined),
      ).message
    : undefined;

  const viewer = (onExpand?: () => void) => (
    <PdfViewer
      className={`min-w-0 w-full ${onExpand && !fill ? "h-[40rem]" : "h-full"}`}
      currentPage={currentPage}
      fit={fill ? "page" : "width"}
      fileName={file.name}
      onClose={onExpand ? undefined : () => setExpanded(false)}
      onExpand={onExpand}
      onPageChange={setCurrentPage}
      outline={pages.map((entry) => ({
        id: `page-${entry.pageNumber}`,
        title: t("mediaPageNumber", { page: entry.pageNumber }),
        page: entry.pageNumber,
      }))}
      pageCount={pages.length}
      pages={pages.map((page) => ({
        pageNumber: page.pageNumber,
        width: page.pageWidth,
        height: page.pageHeight,
        content: (
          <PdfPreviewPage
            alt={t("mediaSourcePdfPage", { page: page.pageNumber })}
            page={page}
            requestThumbnails={requestThumbnails}
            active={!onExpand || !expanded}
          />
        ),
      }))}
      pagePreviewDetail={file.name}
      renderPagePreview={(pageNumber) => (
        <PagePreview pageNumber={pageNumber} previews={pages} requestThumbnails={requestThumbnails} />
      )}
    />
  );

  return (
    <WorkspaceSurface
      className={fill ? "min-h-0 flex-1" : undefined}
      contentClassName={fill ? "min-h-0 flex-1 gap-0" : undefined}
      scroll={fill ? "none" : "content"}
      header="sr-only"
      purpose="preview"
      state={error ? "error" : pages.length ? "ready" : "loading"}
      stateAction={
        error ? (
          <Button onClick={() => setAttempt((value) => value + 1)} variant="outline">
            {t("mediaRetryPreview")}
          </Button>
        ) : undefined
      }
      stateDescription={error ? t("mediaGeneratedPreviewRetry", { error }) : undefined}
      stateTitle={error ? t("mediaPreviewUnavailable") : t("mediaPreparingDocument")}
      title={t("mediaSourcePdfPreview")}
    >
      {viewer(() => setExpanded(true))}
      <MediaPreview
        open={expanded}
        onOpenChange={setExpanded}
        hideHeader
        title={file.name}
        description={t("mediaSourcePdfPosition", { page: currentPage, count: pages.length })}
        viewportClassName="bg-card p-0 text-foreground sm:p-0"
      >
        {viewer()}
      </MediaPreview>
    </WorkspaceSurface>
  );
}

function PagePreview({
  pageNumber,
  previews,
  requestThumbnails,
}: {
  pageNumber: number;
  previews: ReturnType<typeof usePdfPageImages>;
  requestThumbnails: (pages: readonly number[]) => void;
}) {
  const t = useTranslations("Workbench");
  useEffect(() => {
    requestThumbnails([pageNumber]);
  }, [pageNumber, requestThumbnails]);
  const page = previews.find((entry) => entry.pageNumber === pageNumber);
  return page?.url ? (
    <img
      alt={t("mediaPageNumber", { page: pageNumber })}
      className="h-full w-full object-contain"
      decoding="async"
      src={page.url}
    />
  ) : (
    <Muted role="status">{t("mediaRenderingPageNumber", { page: pageNumber })}</Muted>
  );
}

"use client";

import { useTranslations as useToolTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { ArtifactDownloadButton } from "@/components/ArtifactDownloadButton";
import { GeneratedPdfPreview } from "@/components/GeneratedPdfPreview";
import { ResultView } from "@/components/ResultView";
import { ToolWorkspace, type WorkspaceProps } from "@/components/ToolWorkspace";
import type { ToolResult } from "@/lib/tool-framework/result";

export default function MarkdownToPdfWorkspace(props: WorkspaceProps) {
  const toolText = useToolTranslations("Tool.runtime");
  const [retainedResult, setRetainedResult] = useState<ToolResult | null>(null);

  useEffect(() => {
    if (props.result) setRetainedResult(props.result);
    else if (!props.input.text.trim()) setRetainedResult(null);
  }, [props.result, props.input.text]);

  return (
    <ToolWorkspace
      {...props}
      retainedResult={props.input.text.trim() ? retainedResult : null}
      renderResultActions={(result) => {
        const pdfFile =
          result.render === "files" ? result.files.find((item) => item.mime === "application/pdf") : undefined;
        if (!pdfFile) return null;
        return <ArtifactDownloadButton file={pdfFile} label={toolText("workspace.downloadPdf")} variant="toolbar" />;
      }}
      renderResult={(result) => {
        const pdfFile =
          result.render === "files" ? result.files.find((item) => item.mime === "application/pdf") : undefined;
        if (!pdfFile) return <ResultView result={result} />;
        return (
          <div className="h-full min-h-0">
            <GeneratedPdfPreview definitionKey="markdown-to-pdf" file={pdfFile} fill />
          </div>
        );
      }}
    />
  );
}

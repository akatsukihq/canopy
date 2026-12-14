"use client";

import { useTranslations as useToolTranslations } from "next-intl";
import { AlertCircle, Eraser, FileText, Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { workspaceFileId } from "@/components/FileInput";
import { GeneratedPdfPreview } from "@/components/GeneratedPdfPreview";
import { PdfFileWorkspace } from "@/components/PdfFileWorkspace";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  FieldDescription,
  FieldLabel,
  Input,
  Separator,
  Switch,
} from "@/components/ui/index.tsx";
import {
  EMPTY_METADATA,
  formatKeywordsList,
  formatPdfDateToInput,
  METADATA_KEYS,
  normalizeMetadataFields,
  summarizeMetadataDiff,
  type MetadataFields,
} from "./metadata";

export default function PdfMetadataEditorWorkspace(props: WorkspaceProps) {
  const toolText = useToolTranslations("Tool.runtime");
  const id = useId();
  const [originalMetadata, setOriginalMetadata] = useState<MetadataFields>(EMPTY_METADATA);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState("");
  const [dismissedResult, setDismissedResult] = useState<WorkspaceProps["result"]>(null);

  const file = props.input.files[0];
  const fileKey = file ? workspaceFileId(file) : "empty";
  const lastInspectedKeyRef = useRef<string>("empty");
  const onSettingChangeRef = useRef(props.onSettingChange);
  onSettingChangeRef.current = props.onSettingChange;

  useEffect(() => {
    if (lastInspectedKeyRef.current === fileKey) return;
    lastInspectedKeyRef.current = fileKey;
    setDismissedResult(null);
    setInspectError("");

    if (!file) {
      setOriginalMetadata(EMPTY_METADATA);
      setInspecting(false);
      for (const key of METADATA_KEYS) {
        onSettingChangeRef.current(key, "");
      }
      onSettingChangeRef.current("stripAll", false);
      return;
    }

    let cancelled = false;
    setInspecting(true);

    void (async () => {
      try {
        const [{ PDFDocument }, buffer] = await Promise.all([import("pdf-lib"), file.arrayBuffer()]);
        if (cancelled) return;
        const pdf = await PDFDocument.load(buffer, {
          ignoreEncryption: true,
          updateMetadata: false,
        });
        if (cancelled) return;
        const extracted: MetadataFields = {
          title: (pdf.getTitle() ?? "").trim(),
          author: (pdf.getAuthor() ?? "").trim(),
          subject: (pdf.getSubject() ?? "").trim(),
          keywords: formatKeywordsList(pdf.getKeywords()),
          creator: (pdf.getCreator() ?? "").trim(),
          producer: (pdf.getProducer() ?? "").trim(),
          creationDate: formatPdfDateToInput(pdf.getCreationDate()),
          modificationDate: formatPdfDateToInput(pdf.getModificationDate()),
        };
        setOriginalMetadata(extracted);
        for (const key of METADATA_KEYS) {
          onSettingChangeRef.current(key, extracted[key]);
        }
      } catch {
        if (!cancelled) {
          setOriginalMetadata(EMPTY_METADATA);
          setInspectError(toolText("workspace.inspectError"));
        }
      } finally {
        if (!cancelled) setInspecting(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [file, fileKey, toolText]);

  const stripAll = props.settings.stripAll === true;
  const currentFields = normalizeMetadataFields(props.settings);
  const diff = summarizeMetadataDiff(originalMetadata, currentFields, stripAll);
  const hasChanges = stripAll || diff.updated > 0 || diff.cleared > 0;

  const completed = Boolean(props.result && props.result !== dismissedResult);
  const output =
    completed && props.result?.render === "files"
      ? props.result.files.find((item) => item.mime === "application/pdf")
      : undefined;

  function resetToOriginal() {
    props.onSettingChange("stripAll", false);
    for (const key of METADATA_KEYS) {
      props.onSettingChange(key, originalMetadata[key]);
    }
  }

  return (
    <PdfFileWorkspace
      {...props}
      definitionKey="pdf-metadata-editor"
      optionsTitle={toolText("workspace.optionsTitle")}
      resultVariant="card"
      getPlan={(_settings, pageCount) => {
        if (stripAll) {
          return {
            title: toolText("workspace.planStripTitle", { count: pageCount }),
            detail: toolText("workspace.planStripDetail", { populated: diff.populatedBefore }),
          };
        }
        return {
          title: toolText("workspace.planUpdateTitle", {
            updated: diff.updated,
            cleared: diff.cleared,
          }),
          detail: toolText("workspace.planUpdateDetail", { count: pageCount }),
        };
      }}
      primaryAction={
        props.primaryAction
          ? {
              ...props.primaryAction,
              label: stripAll ? toolText("workspace.stripAndDownload") : toolText("workspace.saveMetadata"),
              disabled: props.primaryAction.disabled || inspecting,
            }
          : null
      }
      renderOptions={() => (
        <div className="grid gap-4">
          {inspecting && (
            <div
              className="flex items-center gap-2 rounded-lg border border-border bg-muted/60 px-2.5 py-2 text-xs text-muted-foreground"
              role="status"
            >
              <Loader2 aria-hidden="true" className="size-3.5 shrink-0 animate-spin text-primary" />
              <span>{toolText("workspace.inspectingMetadata")}</span>
            </div>
          )}

          {inspectError && (
            <div
              className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning-soft px-2.5 py-2 text-xs text-foreground"
              role="status"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
              <span className="leading-snug">{inspectError}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
            <div className="min-w-0">
              <FieldLabel className="text-foreground" htmlFor={`${id}-strip-all`}>
                {toolText("workspace.stripAllLabel")}
              </FieldLabel>
              <FieldDescription className="mt-0.5 text-muted-foreground" id={`${id}-strip-all-help`}>
                {toolText("workspace.stripAllHelp")}
              </FieldDescription>
            </div>
            <Switch
              aria-describedby={`${id}-strip-all-help`}
              checked={stripAll}
              className="shrink-0"
              disabled={props.disabled || inspecting}
              id={`${id}-strip-all`}
              onCheckedChange={(checked) => props.onSettingChange("stripAll", checked)}
            />
          </div>

          {stripAll ? (
            <div className="flex items-start gap-2 rounded-lg border border-primary/25 bg-accent/50 px-3 py-2.5 text-xs text-foreground">
              <Eraser aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span>{toolText("workspace.stripNotice")}</span>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <FieldLabel>{toolText("workspace.documentProperties")}</FieldLabel>
                  {file && !inspecting && (
                    <Badge variant="tag">
                      {toolText("workspace.fieldsPopulated", { count: diff.populatedBefore })}
                    </Badge>
                  )}
                </div>
                {hasChanges && file && (
                  <Button disabled={props.disabled} size="xs" variant="ghost" onClick={resetToOriginal}>
                    <RotateCcw aria-hidden="true" />
                    {toolText("workspace.resetFields")}
                  </Button>
                )}
              </div>

              <div className="grid gap-3">
                <div className="grid gap-1.5">
                  <FieldLabel htmlFor={`${id}-title`}>{toolText("workspace.fieldTitle")}</FieldLabel>
                  <Input
                    id={`${id}-title`}
                    disabled={props.disabled || inspecting}
                    maxLength={256}
                    placeholder={toolText("workspace.placeholderTitle")}
                    size="sm"
                    value={typeof props.settings.title === "string" ? props.settings.title : ""}
                    onChange={(event) => props.onSettingChange("title", event.target.value)}
                  />
                </div>

                <div className="grid gap-1.5">
                  <FieldLabel htmlFor={`${id}-author`}>{toolText("workspace.fieldAuthor")}</FieldLabel>
                  <Input
                    id={`${id}-author`}
                    disabled={props.disabled || inspecting}
                    maxLength={256}
                    placeholder={toolText("workspace.placeholderAuthor")}
                    size="sm"
                    value={typeof props.settings.author === "string" ? props.settings.author : ""}
                    onChange={(event) => props.onSettingChange("author", event.target.value)}
                  />
                </div>

                <div className="grid gap-1.5">
                  <FieldLabel htmlFor={`${id}-subject`}>{toolText("workspace.fieldSubject")}</FieldLabel>
                  <Input
                    id={`${id}-subject`}
                    disabled={props.disabled || inspecting}
                    maxLength={512}
                    placeholder={toolText("workspace.placeholderSubject")}
                    size="sm"
                    value={typeof props.settings.subject === "string" ? props.settings.subject : ""}
                    onChange={(event) => props.onSettingChange("subject", event.target.value)}
                  />
                </div>

                <div className="grid gap-1.5">
                  <FieldLabel htmlFor={`${id}-keywords`}>{toolText("workspace.fieldKeywords")}</FieldLabel>
                  <Input
                    id={`${id}-keywords`}
                    disabled={props.disabled || inspecting}
                    maxLength={512}
                    placeholder={toolText("workspace.placeholderKeywords")}
                    size="sm"
                    value={typeof props.settings.keywords === "string" ? props.settings.keywords : ""}
                    onChange={(event) => props.onSettingChange("keywords", event.target.value)}
                  />
                </div>

                <Separator />

                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <FieldLabel htmlFor={`${id}-creator`}>{toolText("workspace.fieldCreator")}</FieldLabel>
                    <Input
                      id={`${id}-creator`}
                      disabled={props.disabled || inspecting}
                      maxLength={256}
                      placeholder={toolText("workspace.placeholderCreator")}
                      size="sm"
                      value={typeof props.settings.creator === "string" ? props.settings.creator : ""}
                      onChange={(event) => props.onSettingChange("creator", event.target.value)}
                    />
                  </div>

                  <div className="grid gap-1.5">
                    <FieldLabel htmlFor={`${id}-producer`}>{toolText("workspace.fieldProducer")}</FieldLabel>
                    <Input
                      id={`${id}-producer`}
                      disabled={props.disabled || inspecting}
                      maxLength={256}
                      placeholder={toolText("workspace.placeholderProducer")}
                      size="sm"
                      value={typeof props.settings.producer === "string" ? props.settings.producer : ""}
                      onChange={(event) => props.onSettingChange("producer", event.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <FieldLabel htmlFor={`${id}-creation-date`}>{toolText("workspace.fieldCreationDate")}</FieldLabel>
                    <Input
                      id={`${id}-creation-date`}
                      disabled={props.disabled || inspecting}
                      size="sm"
                      type="date"
                      value={typeof props.settings.creationDate === "string" ? props.settings.creationDate : ""}
                      onChange={(event) => props.onSettingChange("creationDate", event.target.value)}
                    />
                  </div>

                  <div className="grid gap-1.5">
                    <FieldLabel htmlFor={`${id}-mod-date`}>{toolText("workspace.fieldModificationDate")}</FieldLabel>
                    <Input
                      id={`${id}-mod-date`}
                      disabled={props.disabled || inspecting}
                      size="sm"
                      type="date"
                      value={typeof props.settings.modificationDate === "string" ? props.settings.modificationDate : ""}
                      onChange={(event) => props.onSettingChange("modificationDate", event.target.value)}
                    />
                  </div>
                </div>
              </div>
            </>
          )}

          {completed && props.result?.stats && props.result.stats.length > 0 && (
            <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-card p-2.5">
              {props.result.stats.map((stat) => (
                <div key={stat.label} className="grid gap-0.5 text-center">
                  <span className="text-sm font-semibold text-foreground">{stat.value}</span>
                  <Caption className="text-muted-foreground">
                    {stat.labelMessage ? toolText(stat.labelMessage.key) : stat.label}
                  </Caption>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-start gap-2 pt-0.5 text-muted-foreground">
            {stripAll ? (
              <ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
            ) : (
              <FileText aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
            )}
            <Caption className="text-muted-foreground">{toolText("workspace.localPrivacyNote")}</Caption>
          </div>
        </div>
      )}
      completedPreview={
        output ? <GeneratedPdfPreview fill file={output} definitionKey="pdf-metadata-editor" /> : undefined
      }
      completionActions={
        <div className="grid w-full grid-cols-2 gap-2">
          <Button className="w-full" variant="outline" onClick={() => setDismissedResult(props.result)}>
            {toolText("workspace.editAgain")}
          </Button>
          <Button
            className="w-full"
            variant="outline"
            onClick={() => props.onInputChange({ ...props.input, files: [] })}
          >
            {toolText("workspace.editAnotherPdf")}
          </Button>
        </div>
      }
    />
  );
}

"use client";

import { useTranslations } from "next-intl";
import { ArrowLeftRight, Columns2, FileText, Rows3, ShieldCheck, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { DiffView } from "@/components/DiffView";
import { validateFileSelection, workspaceFileId } from "@/components/FileInput";
import { LocalPdfPreview } from "@/components/LocalPdfPreview";
import { ResultActions } from "@/components/ResultView";
import { SettingsPanel } from "@/components/SettingsPanel";
import { SettingsStack, SplitStack, Stack } from "@/components/Stacks";
import { FileIntakeSurface, WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  ButtonGroup,
  Caption,
  ContentState,
  Muted,
  ProcessingStatus,
  ToolActionButton,
  ToolOptionsPanel,
  WorkspacePanelHeader,
} from "@/components/ui/index.tsx";
import { parseSettings } from "@/lib/tool-framework/settings";
import { createToolRunFile } from "@/lib/tool-framework/workerProtocol";
import { validate, type ComparePdfSettings } from "./hooks";

export default function ComparePdfWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Workbench");
  const toolText = useTranslations("Tool.runtime");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [inputIssue, setInputIssue] = useState("");
  const [diffLayout, setDiffLayout] = useState<"split" | "unified">("split");
  const [previewIndex, setPreviewIndex] = useState<0 | 1>(0);

  const fileInputSpec = props.spec.input.kind === "files" ? props.spec.input : null;
  const settings = parseSettings(props.spec.settings, props.settings) as ComparePdfSettings;
  const files = props.input.files;

  const runFiles = files.map((file) => createToolRunFile(workspaceFileId(file), file));
  const issue = validate(settings, runFiles);
  const validationReason =
    typeof issue === "string"
      ? issue
      : issue
        ? toolText.has(issue.messageRef.key)
          ? toolText(issue.messageRef.key, issue.messageRef.values)
          : issue.message
        : null;

  const onValidationChange = props.onValidationChange;
  useEffect(() => {
    onValidationChange?.(validationReason);
  }, [onValidationChange, validationReason]);

  const addFiles = (incoming: File[]) => {
    if (!fileInputSpec || props.disabled) return;
    const selection = validateFileSelection(props.input.files, incoming, fileInputSpec, (key, values) =>
      t(key, values),
    );
    setInputIssue(selection.issue);
    props.onInputChange({ ...props.input, files: selection.files });
  };

  const swapFiles = () => {
    if (files.length !== 2 || props.disabled) return;
    props.onInputChange({ ...props.input, files: [files[1], files[0]] });
  };

  const progress =
    props.progress &&
    Number.isFinite(props.progress.completed) &&
    Number.isFinite(props.progress.total) &&
    props.progress.total > 0
      ? props.progress
      : null;
  const progressPercent = progress
    ? Math.max(0, Math.min(100, Math.round((progress.completed / progress.total) * 100)))
    : undefined;

  const diffResult = props.result?.render === "diff" ? props.result : null;
  const addedCount = diffResult ? diffResult.lines.filter((line) => line.kind === "added").length : 0;
  const removedCount = diffResult ? diffResult.lines.filter((line) => line.kind === "removed").length : 0;

  const fileActions = (
    <>
      <input
        accept={fileInputSpec?.accept}
        aria-label={t("upload")}
        className="sr-only"
        disabled={props.disabled}
        multiple
        onChange={(event) => {
          if (event.currentTarget.files) addFiles(Array.from(event.currentTarget.files));
          event.currentTarget.value = "";
        }}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />
      {files.length === 2 ? (
        <Button disabled={props.disabled} onClick={swapFiles} size="xs" type="button" variant="outline">
          <ArrowLeftRight aria-hidden="true" className="size-3.5" />
          {toolText("workspace.swap")}
        </Button>
      ) : null}
      {files.length < 2 ? (
        <ToolActionButton action="upload" disabled={props.disabled} onClick={() => fileInputRef.current?.click()}>
          {files.length === 1 ? toolText("workspace.addSecondPdf") : t("upload")}
        </ToolActionButton>
      ) : null}
    </>
  );

  const sourcePane = (
    <Stack
      className="h-full min-h-0"
      onDragOver={(event) => {
        if (
          files.length > 0 &&
          files.length < 2 &&
          !props.disabled &&
          Array.from(event.dataTransfer.types).includes("Files")
        ) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(event) => {
        if (files.length === 0 || files.length >= 2 || props.disabled || !event.dataTransfer.files.length) return;
        event.preventDefault();
        addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {files.length === 0 && fileInputSpec ? (
        <FileIntakeSurface
          accept={fileInputSpec.accept}
          className="min-h-64 flex-1"
          disabled={props.disabled}
          intakeDescription={fileInputSpec.dropzoneDescription}
          intakeIcon={<Upload aria-hidden="true" />}
          intakeTitle={fileInputSpec.label}
          maxFiles={2}
          multiple
          onFiles={addFiles}
          title={toolText("workspace.sourceTitle")}
        />
      ) : (
        <>
          <WorkspacePanelHeader aria-label={toolText("workspace.sourceTitle")} actions={fileActions}>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {files.map((file, index) => {
                const active = (files[previewIndex] ? previewIndex : 0) === index;
                const roleLabel =
                  index === 0 ? toolText("workspace.originalBadge") : toolText("workspace.revisedBadge");
                return (
                  <div
                    className={`inline-flex max-w-48 items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors ${
                      active
                        ? "border-primary/40 bg-accent text-accent-foreground"
                        : "border-border bg-card text-muted-foreground hover:text-foreground"
                    }`}
                    key={workspaceFileId(file)}
                  >
                    <button
                      aria-pressed={active}
                      className="inline-flex min-w-0 items-center gap-1.5 truncate text-left font-medium outline-none"
                      onClick={() => setPreviewIndex(index === 1 ? 1 : 0)}
                      type="button"
                    >
                      <FileText aria-hidden="true" className="size-3.5 shrink-0" />
                      <span className="truncate">
                        {roleLabel}: {file.name}
                      </span>
                    </button>
                    <button
                      aria-label={t("removeFile", { name: file.name })}
                      className="ml-0.5 rounded p-0.5 text-muted-foreground hover:bg-background/80 hover:text-foreground disabled:opacity-50"
                      disabled={props.disabled}
                      onClick={() => {
                        if (props.disabled) return;
                        setInputIssue("");
                        const next = files.filter((entry) => entry !== file);
                        setPreviewIndex(0);
                        props.onInputChange({ ...props.input, files: next });
                      }}
                      type="button"
                    >
                      <X aria-hidden="true" className="size-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </WorkspacePanelHeader>
          <LocalPdfPreview definitionKey="compare-pdf" file={files[previewIndex] ?? files[0]} fill />
        </>
      )}
      {inputIssue ? (
        <Alert className="m-3 shrink-0" variant="destructive">
          <AlertTitle>{t("filesNotAdded")}</AlertTitle>
          <AlertDescription>{inputIssue}</AlertDescription>
        </Alert>
      ) : null}
      {validationReason && files.length > 0 ? (
        <Alert className="m-3 shrink-0">
          <AlertTitle>{toolText("workspace.secondPdfTitle")}</AlertTitle>
          <AlertDescription>{validationReason}</AlertDescription>
        </Alert>
      ) : null}
    </Stack>
  );

  const resultPane = (
    <WorkspaceSurface
      actions={
        diffResult ? (
          <>
            <ButtonGroup aria-label={toolText("workspace.viewModeLabel")} className="mr-2">
              <Button
                aria-pressed={diffLayout === "split"}
                className={diffLayout === "split" ? "bg-accent text-primary" : undefined}
                onClick={() => setDiffLayout("split")}
                size="xs"
                type="button"
                variant="outline"
              >
                <Columns2 aria-hidden="true" className="size-3.5" />
                {toolText("workspace.splitView")}
              </Button>
              <Button
                aria-pressed={diffLayout === "unified"}
                className={diffLayout === "unified" ? "bg-accent text-primary" : undefined}
                onClick={() => setDiffLayout("unified")}
                size="xs"
                type="button"
                variant="outline"
              >
                <Rows3 aria-hidden="true" className="size-3.5" />
                {toolText("workspace.unifiedView")}
              </Button>
            </ButtonGroup>
            <ResultActions canCopy canDownload result={diffResult} />
          </>
        ) : undefined
      }
      className="h-full"
      contentClassName={diffResult ? "min-h-0 flex-1 gap-0 overflow-hidden" : "justify-center p-4"}
      purpose="result"
      state={props.error && !diffResult && !props.running ? "error" : "ready"}
      stateDescription={props.error}
      stateTitle={t("resultFailed")}
      title={props.spec.labels.result ?? t("comparison")}
    >
      {props.running ? (
        <div className="p-4">
          <ProcessingStatus
            action={
              props.primaryAction?.onCancel ? (
                <Button onClick={props.primaryAction.onCancel} type="button" variant="secondary">
                  {t("cancel")}
                </Button>
              ) : undefined
            }
            aria-label={props.spec.labels.running}
            detail={progress?.stage ?? toolText("workspace.runningDetail")}
            progress={progressPercent}
            title={
              progressPercent === undefined
                ? props.spec.labels.running
                : t("mediaProcessingPercent", { percent: progressPercent })
            }
          />
        </div>
      ) : diffResult ? (
        <>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2" role="status">
              <Badge className="bg-success/15 text-success border-0" variant="secondary">
                +{addedCount.toLocaleString()} {toolText("workspace.addedLabel")}
              </Badge>
              <Badge className="bg-destructive/15 text-destructive border-0" variant="secondary">
                −{removedCount.toLocaleString()} {toolText("workspace.removedLabel")}
              </Badge>
              {addedCount === 0 && removedCount === 0 ? (
                <Caption className="text-muted-foreground">{toolText("verdict.identical")}</Caption>
              ) : null}
            </div>
            {diffResult.verdict?.detail ? (
              <Caption className="text-muted-foreground">{diffResult.verdict.detail}</Caption>
            ) : null}
          </div>
          {diffResult.issues && diffResult.issues.length > 0 ? (
            <div className="shrink-0 border-b border-border px-4 py-2.5">
              {diffResult.issues.map((entry, index) => (
                <Alert key={`${index}-${entry.message}`}>
                  <AlertDescription>{entry.message}</AlertDescription>
                </Alert>
              ))}
            </div>
          ) : null}
          <DiffView layout={diffLayout} result={diffResult} />
        </>
      ) : (
        <ContentState
          className="rounded-none border-0 bg-transparent"
          description={props.spec.labels.empty}
          headingLevel="p"
          icon={<FileText aria-hidden="true" />}
          state="waiting"
          title={t("resultEmpty")}
        />
      )}
    </WorkspaceSurface>
  );

  return (
    <SettingsStack className="h-full" defaultSize={76} minSize={68}>
      <SplitStack className="h-full" defaultSize={diffResult ? 28 : 42} minSize={24} presentation>
        {sourcePane}
        {resultPane}
      </SplitStack>
      <ToolOptionsPanel
        aria-label={t("options")}
        className="h-full overflow-y-auto bg-card p-[22px]"
        title={toolText("workspace.options")}
        variant="plain"
      >
        <SettingsPanel
          disabled={props.disabled}
          onChange={props.onSettingChange}
          pane="side"
          spec={props.spec.settings}
          values={props.settings}
        />
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3">
          <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <Muted className="text-xs leading-relaxed">{toolText("workspace.localPrivacyNote")}</Muted>
        </div>
      </ToolOptionsPanel>
    </SettingsStack>
  );
}

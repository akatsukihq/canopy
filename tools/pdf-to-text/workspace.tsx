"use client";

import { useTranslations } from "next-intl";
import { ShieldCheck, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { validateFileSelection } from "@/components/FileInput";
import { LocalPdfPreview } from "@/components/LocalPdfPreview";
import { ResultSurface } from "@/components/ResultSurface";
import { SettingsPanel } from "@/components/SettingsPanel";
import { SettingsStack, SplitStack, Stack } from "@/components/Stacks";
import { FileIntakeSurface, WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  FileChip,
  Muted,
  ProcessingStatus,
  ToolActionButton,
  ToolOptionsPanel,
  WorkspacePanelHeader,
} from "@/components/ui/index.tsx";
import { parseSettings } from "@/lib/tool-framework/settings";
import type { ToolSpec } from "@/lib/tool-framework/spec";
import { validate, type PdfToTextSettings } from "./hooks";

export default function PdfToTextWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Workbench");
  const toolText = useTranslations("Tool.runtime");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [inputIssue, setInputIssue] = useState("");

  const fileInputSpec = props.spec.input.kind === "files" ? props.spec.input : null;
  const settings = parseSettings(props.spec.settings, props.settings) as PdfToTextSettings;
  const file = props.input.files[0];

  const issue = validate(settings, []);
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

  const resultSpec: ToolSpec =
    settings.outputFormat === "markdown"
      ? {
          ...props.spec,
          outputLanguage: "markdown",
          resultView: { default: "raw", previewLabel: toolText("workspace.previewLabel") },
        }
      : {
          ...props.spec,
          outputLanguage: undefined,
          resultView: undefined,
        };

  const fileActions = (
    <>
      <input
        accept={fileInputSpec?.accept}
        aria-label={t("upload")}
        className="sr-only"
        disabled={props.disabled}
        onChange={(event) => {
          if (event.currentTarget.files) addFiles(Array.from(event.currentTarget.files));
          event.currentTarget.value = "";
        }}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />
      <ToolActionButton action="upload" disabled={props.disabled} onClick={() => fileInputRef.current?.click()}>
        {t("upload")}
      </ToolActionButton>
    </>
  );

  const sourcePane = (
    <Stack
      className="h-full min-h-0"
      onDragOver={(event) => {
        if (file && !props.disabled && Array.from(event.dataTransfer.types).includes("Files")) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(event) => {
        if (!file || props.disabled || !event.dataTransfer.files.length) return;
        event.preventDefault();
        addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {!file && fileInputSpec ? (
        <FileIntakeSurface
          accept={fileInputSpec.accept}
          className="min-h-64 flex-1"
          disabled={props.disabled}
          intakeDescription={fileInputSpec.dropzoneDescription}
          intakeIcon={<Upload aria-hidden="true" />}
          intakeTitle={fileInputSpec.label}
          maxFiles={1}
          multiple={false}
          onFiles={addFiles}
          title={toolText("workspace.sourceTitle")}
        />
      ) : file ? (
        <>
          <WorkspacePanelHeader aria-label={toolText("workspace.sourceTitle")} actions={fileActions}>
            <FileChip
              disabled={props.disabled}
              file={file}
              onRemove={() => {
                if (props.disabled) return;
                setInputIssue("");
                props.onInputChange({ ...props.input, files: [] });
              }}
            />
          </WorkspacePanelHeader>
          <LocalPdfPreview definitionKey="pdf-to-text" file={file} fill />
        </>
      ) : null}
      {inputIssue ? (
        <Alert className="m-3 shrink-0" variant="destructive">
          <AlertTitle>{t("filesNotAdded")}</AlertTitle>
          <AlertDescription>{inputIssue}</AlertDescription>
        </Alert>
      ) : null}
      {validationReason && file ? (
        <Alert className="m-3 shrink-0" variant="destructive">
          <AlertTitle>{t("mediaThisToolCannotRunYet")}</AlertTitle>
          <AlertDescription>{validationReason}</AlertDescription>
        </Alert>
      ) : null}
    </Stack>
  );

  const resultPane = props.running ? (
    <WorkspaceSurface
      className="h-full"
      contentClassName="justify-center p-4"
      purpose="result"
      title={props.spec.labels.result ?? t("result")}
    >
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
    </WorkspaceSurface>
  ) : (
    <ResultSurface
      error={props.error}
      result={props.result}
      running={props.running}
      spec={resultSpec}
      title={props.spec.labels.result ?? t("result")}
    />
  );

  return (
    <SettingsStack className="h-full" defaultSize={74} minSize={68}>
      <SplitStack className="h-full" defaultSize={38} minSize={26} presentation>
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

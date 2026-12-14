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

type OcrSettings = {
  readonly language: string;
  readonly outputFormat: string;
  readonly maxPages: number;
};

function ImagePreview({ file }: { readonly file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!file.type.startsWith("image/")) {
      setUrl(null);
      return;
    }
    const nextUrl = URL.createObjectURL(file);
    setUrl(nextUrl);
    setFailed(false);
    return () => URL.revokeObjectURL(nextUrl);
  }, [file]);

  if (!url || failed) return null;

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/40 p-4">
      <img
        alt={file.name}
        className="max-h-full max-w-full rounded-md border border-border object-contain shadow-xs"
        decoding="async"
        onError={() => setFailed(true)}
        src={url}
      />
    </div>
  );
}

export default function PdfOcrWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Workbench");
  const toolText = useTranslations("Tool.runtime");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [inputIssue, setInputIssue] = useState("");

  const fileInputSpec = props.spec.input.kind === "files" ? props.spec.input : null;
  const settings = parseSettings(props.spec.settings, props.settings) as OcrSettings;
  const file = props.input.files[0];
  const isImage = Boolean(file && file.type.startsWith("image/"));

  const addFiles = (incoming: File[]) => {
    if (!fileInputSpec || props.disabled) return;
    const selection = validateFileSelection(props.input.files, incoming, fileInputSpec, (key, values) =>
      t(key, values),
    );
    setInputIssue(selection.issue);
    props.onInputChange({ ...props.input, files: selection.files });
  };

  const resultSpec: ToolSpec =
    settings.outputFormat === "markdown"
      ? {
          ...props.spec,
          outputLanguage: "markdown",
          resultView: { default: "preview", previewLabel: toolText("workspace.previewLabel") },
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
          {isImage ? (
            <WorkspaceSurface
              className="min-h-0 flex-1"
              contentClassName="min-h-0 flex-1"
              header="sr-only"
              purpose="preview"
              title={toolText("workspace.sourcePreview")}
            >
              <ImagePreview file={file} />
            </WorkspaceSurface>
          ) : (
            <LocalPdfPreview definitionKey="pdf-ocr" file={file} fill />
          )}
        </>
      ) : null}
      {inputIssue ? (
        <Alert className="m-3 shrink-0" variant="destructive">
          <AlertTitle>{t("filesNotAdded")}</AlertTitle>
          <AlertDescription>{inputIssue}</AlertDescription>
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
        detail={toolText("workspace.runningDetail")}
        title={props.spec.labels.running}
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

  const mainContent = (
    <SplitStack className="h-full" defaultSize={42} minSize={28} presentation>
      {sourcePane}
      {resultPane}
    </SplitStack>
  );

  return (
    <SettingsStack className="h-full" defaultSize={74} minSize={68}>
      {mainContent}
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

"use client";

import { useTranslations } from "next-intl";
import { Eye, EyeOff, Lock, LockOpen, ShieldAlert, ShieldCheck, Upload, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { ArtifactDownloadButton } from "@/components/ArtifactDownloadButton";
import { validateFileSelection, workspaceFileId } from "@/components/FileInput";
import { GeneratedPdfPreview } from "@/components/GeneratedPdfPreview";
import { PdfPreviewPage, usePdfPageImages } from "@/components/PdfPagesSurface";
import { FileIntakeSurface, WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Caption,
  FieldDescription,
  FieldLabel,
  FileChip,
  H3,
  Input,
  MediaPreview,
  Muted,
  P,
  PdfViewer,
  ToolActionButton,
  ToolOptionsPanel,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkspacePanelHeader,
} from "@/components/ui/index.tsx";
import { detectPdfEncryptionHint } from "@/lib/tool-framework/media/qpdf";
import { ToolError, translateToolError } from "@/lib/tool-framework/run";
import { parseSettings } from "@/lib/tool-framework/settings";
import { useToolRun } from "@/lib/tool-framework/useToolRun";
import { createToolRunFile } from "@/lib/tool-framework/workerProtocol";
import { validate, type UnlockPdfSettings } from "./hooks";

type LockStatus = "unknown" | "password-required" | "permissions-only" | "unencrypted";

function formatBytes(size: number): string {
  return size < 1_048_576 ? `${(size / 1024).toFixed(1)} KiB` : `${(size / 1_048_576).toFixed(2)} MiB`;
}

async function sniffEncryptionHint(file: File): Promise<boolean> {
  const windowSize = 262_144;
  if (file.size <= windowSize * 2) {
    const buffer = await file.arrayBuffer();
    return detectPdfEncryptionHint(new Uint8Array(buffer));
  }
  const [head, tail] = await Promise.all([
    file.slice(0, windowSize).arrayBuffer(),
    file.slice(file.size - windowSize).arrayBuffer(),
  ]);
  return detectPdfEncryptionHint(new Uint8Array(head)) || detectPdfEncryptionHint(new Uint8Array(tail));
}

export default function UnlockPdfWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Workbench");
  const toolText = useTranslations("Tool.runtime");
  const idPrefix = useId();
  const actionLabel = props.primaryAction?.label ?? toolText("workspace.action");
  const file = props.input.files[0];
  const inputSpec = props.spec.input;
  const settings = parseSettings(props.spec.settings, props.settings) as UnlockPdfSettings;
  const { inspect, previews, requestThumbnails, reset, state } = useToolRun(props.spec);
  const inspectedPages = usePdfPageImages(previews);
  const [inspectedFile, setInspectedFile] = useState<File>();
  const pages = inspectedFile === file ? inspectedPages : [];
  const [currentPage, setCurrentPage] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [inputIssue, setInputIssue] = useState("");
  const [inspectionFailure, setInspectionFailure] = useState("");
  const [hasEncryptMarker, setHasEncryptMarker] = useState<boolean | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setInspectedFile(file);
    setCurrentPage(1);
    setExpanded(false);
    setInputIssue("");
    setInspectionFailure("");
    setHasEncryptMarker(null);
    reset();
    if (!file)
      return () => {
        active = false;
      };

    try {
      inspect({
        key: "unlock-pdf",
        file: createToolRunFile(workspaceFileId(file), file),
        thumbnailWidth: 1200,
      });
    } catch {
      setInspectionFailure(t("mediaFilePdfOpenFailed"));
    }

    void sniffEncryptionHint(file)
      .then((detected) => {
        if (active) setHasEncryptMarker(detected);
      })
      .catch(() => {
        if (active) setHasEncryptMarker(null);
      });

    return () => {
      active = false;
    };
  }, [file, inspect, reset, t]);

  useEffect(() => {
    setCancelled(false);
  }, [file, props.settings]);

  useEffect(() => {
    if (props.running) setCancelled(false);
  }, [props.running]);

  const isPasswordProtectedError = state.error?.code === "encrypted-pdf";
  const otherInspectionError =
    !isPasswordProtectedError && (inspectionFailure || state.error)
      ? inspectionFailure ||
        (state.error
          ? translateToolError(
              new ToolError(state.error.code, state.error.message, state.error.recovery, state.error.details),
              (message) => (toolText.has(message.key) ? toolText(message.key, message.values) : undefined),
              (message) => (t.has(message.key) ? t(message.key, message.values) : undefined),
            ).message
          : undefined)
      : undefined;

  const lockStatus: LockStatus = !file
    ? "unknown"
    : isPasswordProtectedError
      ? "password-required"
      : pages.length > 0
        ? hasEncryptMarker === true
          ? "permissions-only"
          : hasEncryptMarker === false
            ? "unencrypted"
            : "unknown"
        : "unknown";

  useEffect(() => {
    if (lockStatus === "password-required") {
      passwordInputRef.current?.focus();
    }
  }, [lockStatus]);

  const hookIssue = validate(settings, []);
  const hookError = hookIssue
    ? typeof hookIssue === "string"
      ? hookIssue
      : toolText.has(hookIssue.messageRef.key)
        ? toolText(hookIssue.messageRef.key, hookIssue.messageRef.values)
        : hookIssue.message
    : "";

  const needsPasswordInput = lockStatus === "password-required" && settings.password.length === 0;
  const reason = !file
    ? t("mediaAddPdf")
    : otherInspectionError
      ? t("mediaReplacePdfHint")
      : hookError
        ? hookError
        : needsPasswordInput
          ? toolText("workspace.enterPasswordHint")
          : null;

  useEffect(() => {
    props.onValidationChange?.(reason);
  }, [reason, props.onValidationChange]);

  useEffect(() => {
    const statusDetail = !file
      ? t("mediaAddOnePdf")
      : lockStatus === "password-required"
        ? `${file.name} · ${toolText("workspace.statusLocked")}`
        : lockStatus === "permissions-only"
          ? `${file.name} · ${toolText("workspace.statusRestricted")}`
          : otherInspectionError
            ? `${file.name} · ${t("mediaOpenPdfFailed")}`
            : pages.length
              ? `${file.name} · ${t("mediaPageCount", { count: pages.length })}`
              : `${file.name} · ${t("mediaOpeningPdfShort")}`;
    props.onToolbarActionsChange?.({
      primaryActionInWorkspace: true,
      statusMeta: statusDetail,
    });
    return () => props.onToolbarActionsChange?.(null);
  }, [file, lockStatus, otherInspectionError, pages.length, props.onToolbarActionsChange, t, toolText]);

  if (inputSpec.kind !== "files") return null;

  const addFiles = (files: File[]) => {
    if (props.disabled) return;
    if (files.length !== 1) {
      setInputIssue(t("mediaOnePdfOnly"));
      return;
    }
    const selection = validateFileSelection([], files, inputSpec, (key, values) => t(key, values));
    setInputIssue(selection.issue);
    if (selection.files.length) {
      props.onSettingChange("password", "");
      props.onInputChange({ ...props.input, files: selection.files });
    }
  };

  const removeFile = () => {
    if (props.disabled) return;
    setExpanded(false);
    props.onSettingChange("password", "");
    props.onInputChange({ ...props.input, files: [] });
  };

  const trySubmit = () => {
    if (props.running || Boolean(reason) || props.primaryAction?.disabled) return;
    props.primaryAction?.onRun();
  };

  const outputs = props.result?.render === "files" ? props.result.files : [];
  const primaryOutput = outputs.length === 1 ? outputs[0] : undefined;
  const canDownload = outputs.length > 0 && !props.running;
  const outputReady = canDownload && !props.error && !cancelled;

  const fileControls = (
    <ToolActionButton
      action="upload"
      disabled={props.disabled}
      onClick={() => {
        setExpanded(false);
        fileInput.current?.click();
      }}
    >
      {t("upload")}
    </ToolActionButton>
  );

  const removeFileControl = (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={props.disabled ? 0 : undefined}
            aria-label={props.disabled ? t("mediaRemovePdfWait") : undefined}
            className="rounded-lg focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Button
              aria-label={t("removeFile", { name: file?.name ?? "" })}
              className="size-[30px]"
              disabled={props.disabled}
              onClick={removeFile}
              size="icon-xs"
              variant="outline"
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{props.disabled ? t("mediaWaitProcessing") : t("mediaRemovePdf")}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );

  const fileChip = file ? (
    <FileChip
      file={file}
      disabled={props.disabled}
      details={
        lockStatus === "password-required"
          ? toolText("workspace.statusLocked")
          : pages.length
            ? t("mediaPageCount", { count: pages.length })
            : undefined
      }
      onRemove={removeFile}
    />
  ) : undefined;

  const viewer = (fullScreen: boolean) => (
    <PdfViewer
      className="h-full min-h-0 w-full"
      currentPage={currentPage}
      fileName={file?.name ?? t("mediaSourcePdf")}
      fileSize={file ? formatBytes(file.size) : undefined}
      fit="page"
      onClose={fullScreen ? () => setExpanded(false) : undefined}
      onExpand={fullScreen ? undefined : () => setExpanded(true)}
      onPageChange={setCurrentPage}
      outline={pages.map((page) => ({
        id: `page-${page.pageNumber}`,
        title: t("mediaPageNumber", { page: page.pageNumber }),
        page: page.pageNumber,
      }))}
      pageCount={pages.length}
      pages={pages.map((page) => ({
        pageNumber: page.pageNumber,
        width: page.pageWidth,
        height: page.pageHeight,
        content: (
          <div className="relative h-full w-full overflow-hidden">
            <PdfPreviewPage page={page} requestThumbnails={requestThumbnails} active={fullScreen || !expanded} />
          </div>
        ),
      }))}
      pagePreviewDetail={t("mediaOriginalPdfUnchanged")}
      rightChildren={
        <>
          {fullScreen ? (
            <Button
              className="h-[30px] px-2.5"
              disabled={props.disabled}
              onClick={() => {
                setExpanded(false);
                fileInput.current?.click();
              }}
              size="xs"
              type="button"
              variant="outline"
            >
              <Upload aria-hidden="true" />
              <span>{t("mediaReplacePdf")}</span>
            </Button>
          ) : (
            <Button
              className="h-[30px] px-2.5"
              disabled={props.disabled}
              onClick={() => {
                setExpanded(false);
                fileInput.current?.click();
              }}
              size="xs"
              type="button"
              variant="outline"
            >
              <Upload aria-hidden="true" />
              <span>{t("upload")}</span>
            </Button>
          )}
          {removeFileControl}
        </>
      }
      renderPagePreview={(number) => {
        const page = pages[number - 1];
        return page ? (
          <div className="relative h-full w-full">
            <PdfPreviewPage page={page} requestThumbnails={requestThumbnails} active />
          </div>
        ) : null;
      }}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(20rem,32%)] lg:overflow-hidden">
      <div
        className="flex min-h-0 min-w-0 shrink-0 flex-col border-b border-border lg:border-r lg:border-b-0"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          event.preventDefault();
          if (file) addFiles(Array.from(event.dataTransfer.files));
        }}
      >
        {file ? (
          <WorkspaceSurface
            title={t("mediaSourcePdf")}
            header="sr-only"
            className="h-[28rem] flex-none lg:h-auto lg:flex-1"
            contentClassName="gap-0"
            scroll="none"
          >
            <input
              accept={inputSpec.accept}
              aria-label={t("mediaSourcePdf")}
              className="sr-only"
              disabled={props.disabled}
              onChange={(event) => {
                if (event.target.files?.length) addFiles(Array.from(event.target.files));
                event.target.value = "";
              }}
              ref={fileInput}
              tabIndex={-1}
              type="file"
            />
            {outputReady && primaryOutput ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <WorkspacePanelHeader
                  aria-label={toolText("workspace.unlockedPreview")}
                  actions={
                    <div className="flex items-center gap-2">
                      <Badge className="gap-1 bg-success-soft text-success" variant="secondary">
                        <LockOpen aria-hidden="true" className="size-3" />
                        {toolText("workspace.unlockedBadge")}
                      </Badge>
                      {fileControls}
                    </div>
                  }
                >
                  {fileChip}
                </WorkspacePanelHeader>
                <div className="min-h-0 flex-1">
                  <GeneratedPdfPreview definitionKey="unlock-pdf" file={primaryOutput} fill key={primaryOutput.id} />
                </div>
              </div>
            ) : lockStatus === "password-required" ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <WorkspacePanelHeader aria-label={t("mediaSourcePdf")} actions={fileControls}>
                  {fileChip}
                </WorkspacePanelHeader>
                <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-10 text-center">
                  <div className="flex size-14 items-center justify-center rounded-2xl border border-border bg-muted/60 text-primary">
                    <Lock aria-hidden="true" className="size-6" />
                  </div>
                  <div className="grid max-w-sm gap-2">
                    <div className="flex items-center justify-center gap-2">
                      <Badge className="gap-1" variant="secondary">
                        <Lock aria-hidden="true" className="size-3" />
                        {toolText("workspace.lockedBadge")}
                      </Badge>
                    </div>
                    <H3 className="break-words">{file.name}</H3>
                    <Muted>
                      {formatBytes(file.size)} · {toolText("workspace.lockedDescription")}
                    </Muted>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {(otherInspectionError || !pages.length) && (
                  <WorkspacePanelHeader aria-label={t("mediaSourcePdf")} actions={fileControls}>
                    {fileChip}
                  </WorkspacePanelHeader>
                )}
                {pages.length > 0 && lockStatus === "permissions-only" ? (
                  <div className="flex items-center gap-2 border-b border-border bg-accent/50 px-4 py-2 text-xs text-foreground">
                    <ShieldAlert aria-hidden="true" className="size-4 shrink-0 text-primary" />
                    <span>{toolText("workspace.permissionsOnlyBanner")}</span>
                  </div>
                ) : pages.length > 0 && lockStatus === "unencrypted" ? (
                  <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
                    <ShieldCheck aria-hidden="true" className="size-4 shrink-0" />
                    <span>{toolText("workspace.unencryptedBanner")}</span>
                  </div>
                ) : null}
                <WorkspaceSurface
                  title={t("mediaPdfPreview")}
                  header="sr-only"
                  className="min-h-0 flex-1"
                  scroll="none"
                  contentClassName="gap-0"
                  state={otherInspectionError ? "error" : pages.length ? "ready" : "loading"}
                  stateTitle={otherInspectionError ? t("mediaOpenPdfFailed") : t("mediaOpeningYourPdf")}
                  stateDescription={
                    otherInspectionError ? t("mediaPdfRetryError", { error: otherInspectionError }) : undefined
                  }
                >
                  {viewer(false)}
                </WorkspaceSurface>
              </>
            )}
          </WorkspaceSurface>
        ) : (
          <FileIntakeSurface
            accept={inputSpec.accept}
            className="min-h-72 flex-1"
            disabled={props.disabled}
            intakeDescription={t("mediaPdfLimits", { limit: (inputSpec.maxBytes ?? 104_857_600) / 1_048_576 })}
            intakeIcon={<Upload aria-hidden="true" />}
            intakeHint={t("mediaClickToBrowseOrDropAPdf")}
            intakeTitle={inputSpec.label}
            maxFiles={Number.MAX_SAFE_INTEGER}
            onFiles={addFiles}
            title={t("mediaSourcePdf")}
          />
        )}
        {inputIssue ? (
          <Alert className="mx-4 mb-3 w-auto" variant="destructive">
            <AlertTitle>{t("mediaPdfNotAdded")}</AlertTitle>
            <AlertDescription>{inputIssue}</AlertDescription>
          </Alert>
        ) : null}
        {!file ? (
          <Caption className="shrink-0 px-4 pb-4 text-muted-foreground">
            {toolText("workspace.localPrivacyNote")}
          </Caption>
        ) : null}
      </div>

      <ToolOptionsPanel
        aria-label={toolText("workspace.options")}
        className="min-h-0 shrink-0 bg-card lg:overflow-y-auto max-sm:[&_[data-slot=button]]:!min-h-11 [@media(pointer:coarse)]:[&_[data-slot=button]]:!min-h-11"
        stickyAction
        title={toolText("workspace.options")}
        variant="plain"
        action={
          <Button
            className="w-full"
            disabled={props.running || Boolean(reason) || props.primaryAction?.disabled}
            loading={props.running}
            onClick={props.primaryAction?.onRun}
          >
            {actionLabel}
          </Button>
        }
      >
        <TooltipProvider>
          <div className="grid gap-4">
            <div className="grid gap-1.5">
              <FieldLabel className="text-muted-foreground" htmlFor={`${idPrefix}-password`}>
                {lockStatus === "permissions-only"
                  ? toolText("workspace.passwordOptionalLabel")
                  : toolText("workspace.passwordLabel")}
              </FieldLabel>
              <div className="relative">
                <Input
                  aria-describedby={`${idPrefix}-password-help`}
                  aria-invalid={Boolean(hookError) || undefined}
                  autoComplete="current-password"
                  className="pr-10"
                  disabled={props.disabled}
                  id={`${idPrefix}-password`}
                  onChange={(event) => props.onSettingChange("password", event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      trySubmit();
                    }
                  }}
                  placeholder={
                    lockStatus === "permissions-only"
                      ? toolText("workspace.passwordOptionalPlaceholder")
                      : toolText("workspace.passwordPlaceholder")
                  }
                  ref={passwordInputRef}
                  type={revealed ? "text" : "password"}
                  value={settings.password}
                />
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={revealed ? toolText("workspace.hidePassword") : toolText("workspace.showPassword")}
                      aria-pressed={revealed}
                      className="absolute top-1/2 right-1 -translate-y-1/2"
                      disabled={props.disabled}
                      onClick={() => setRevealed((prev) => !prev)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      {revealed ? (
                        <EyeOff aria-hidden="true" className="size-3.5" />
                      ) : (
                        <Eye aria-hidden="true" className="size-3.5" />
                      )}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {revealed ? toolText("workspace.hidePassword") : toolText("workspace.showPassword")}
                  </TooltipContent>
                </Tooltip>
              </div>
              {hookError ? (
                <Caption className="text-destructive" role="alert">
                  {hookError}
                </Caption>
              ) : null}
              <FieldDescription className="text-muted-foreground" id={`${idPrefix}-password-help`}>
                {lockStatus === "permissions-only"
                  ? toolText("workspace.passwordOptionalHelp")
                  : toolText("workspace.passwordHelp")}
              </FieldDescription>
            </div>

            <div className="flex items-start gap-2 pt-1 text-muted-foreground">
              <LockOpen aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <Caption className="text-muted-foreground">{toolText("workspace.localPrivacyNote")}</Caption>
            </div>
          </div>
        </TooltipProvider>

        <WorkspaceSurface
          title={t("mediaProcessedOutput")}
          purpose="result"
          variant="card"
          className="shrink-0"
          contentClassName="gap-3 px-4 pb-4 pt-2"
          aria-busy={props.running}
          actions={
            primaryOutput ? (
              <ArtifactDownloadButton file={primaryOutput} disabled={!canDownload} variant="toolbar" />
            ) : (
              <ToolActionButton action="download" disabled />
            )
          }
        >
          <div className="flex min-h-24 flex-col justify-center gap-2" role={props.error ? "alert" : "status"}>
            {props.running ? (
              <>
                <P>{props.spec.labels.running}</P>
                <Muted>{props.progress?.stage ?? t("mediaPreparingDocument")}</Muted>
                {props.primaryAction?.onCancel ? (
                  <Button
                    className="self-start"
                    onClick={() => {
                      setCancelled(true);
                      props.primaryAction?.onCancel?.();
                    }}
                    variant="secondary"
                  >
                    {t("cancel")}
                  </Button>
                ) : null}
              </>
            ) : props.error ? (
              <>
                <P className="text-destructive">{t("mediaActionFailed", { action: actionLabel })}</P>
                <Muted>{props.error}</Muted>
              </>
            ) : cancelled ? (
              <>
                <P>{t("mediaProcessingCancelled")}</P>
                <Muted>{t("mediaPdfKeptRetry", { action: actionLabel })}</Muted>
              </>
            ) : outputReady ? (
              <>
                <P>{t("mediaDownloadReady")}</P>
                {primaryOutput ? (
                  <Muted className="break-words">
                    {primaryOutput.name} · {formatBytes(primaryOutput.size)}
                  </Muted>
                ) : null}
                <Muted>{toolText("workspace.unlockedOutcome")}</Muted>
              </>
            ) : file && !reason ? (
              <>
                <P>
                  {lockStatus === "permissions-only"
                    ? toolText("workspace.planPermissionsTitle")
                    : toolText("workspace.planPasswordTitle")}
                </P>
                <Muted>{t("mediaCreateProcessed", { action: actionLabel })}</Muted>
              </>
            ) : (
              <Muted>{t("mediaProcessedHint", { reason: reason ?? "" })}</Muted>
            )}
          </div>
        </WorkspaceSurface>
      </ToolOptionsPanel>

      <MediaPreview
        open={expanded}
        onOpenChange={setExpanded}
        hideHeader
        title={file?.name ?? t("mediaSourcePdf")}
        description={t("mediaOriginalPdfPosition", { page: currentPage, count: pages.length })}
        viewportClassName="bg-card p-0 text-foreground sm:p-0"
      >
        {viewer(true)}
      </MediaPreview>
    </div>
  );
}

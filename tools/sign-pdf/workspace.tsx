"use client";

import { useTranslations as useToolTranslations } from "next-intl";
import { Calendar, Check, CopyPlus, PenLine, Plus, Trash2, Type } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { workspaceFileId } from "@/components/FileInput";
import { GeneratedPdfPreview } from "@/components/GeneratedPdfPreview";
import { PdfFileWorkspace, type PdfWorkspaceHelpers } from "@/components/PdfFileWorkspace";
import type { PdfPageImage } from "@/components/PdfPagesSurface";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  FieldLabel,
  Input,
  Separator,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import {
  clampPlacement,
  DEFAULT_INK_COLOR,
  formatTodayDate,
  parsePlacements,
  repeatPlacementAcrossPages,
  serializePlacements,
  summarizePlacements,
  type PlacementKind,
  type SignPlacement,
} from "./plan";
import { InkColorPicker, SignaturePad, type SignatureAsset } from "./SignaturePad";
import { SignOverlay } from "./SignOverlay";

function kindLabelKey(kind: PlacementKind): string {
  switch (kind) {
    case "signature":
      return "workspace.kindSignature";
    case "text":
      return "workspace.kindText";
    case "date":
      return "workspace.kindDate";
    case "checkmark":
      return "workspace.kindCheckmark";
  }
}

function getPlan(
  settings: WorkspaceProps["settings"],
  pageCount: number,
  toolText: ReturnType<typeof useToolTranslations>,
) {
  const placements = parsePlacements(settings.placementsJson);
  const summary = summarizePlacements(placements, pageCount);
  if (summary.total === 0) {
    return {
      title: toolText("workspace.noPlacementsTitle"),
      detail: toolText("workspace.noPlacementsDetail"),
    };
  }
  return {
    title: toolText("workspace.planTitle", {
      items: summary.total,
      pages: summary.affectedPages.length,
      count: pageCount,
    }),
    detail: toolText("workspace.planDetail"),
  };
}

function SignSettings({
  pages,
  helpers,
  placements,
  selectedId,
  activeSignature,
  activeTool,
  inkColor,
  stampText,
  props,
  onSelect,
  onInkColorChange,
  onStampTextChange,
  onSignatureReady,
  onActiveToolChange,
  onQuickAdd,
  onUpdatePlacement,
  onDeletePlacement,
  onRepeatPlacement,
  onClearAll,
}: {
  pages: readonly PdfPageImage[];
  helpers: PdfWorkspaceHelpers;
  placements: readonly SignPlacement[];
  selectedId: string | null;
  activeSignature: SignatureAsset | null;
  activeTool: PlacementKind | null;
  inkColor: string;
  stampText: string;
  props: WorkspaceProps;
  onSelect: (id: string | null) => void;
  onInkColorChange: (color: string) => void;
  onStampTextChange: (text: string) => void;
  onSignatureReady: (asset: SignatureAsset) => void;
  onActiveToolChange: (tool: PlacementKind | null) => void;
  onQuickAdd: (kind: PlacementKind, pageIndex: number) => void;
  onUpdatePlacement: (placement: SignPlacement) => void;
  onDeletePlacement: (id: string) => void;
  onRepeatPlacement: (placement: SignPlacement) => void;
  onClearAll: () => void;
}) {
  const toolText = useToolTranslations("Tool.runtime");
  const id = useId();
  const summary = summarizePlacements(placements, pages.length);
  const selectedPlacement = placements.find((item) => item.id === selectedId) ?? null;
  const sortedPlacements = [...placements].sort((a, b) => a.pageIndex - b.pageIndex);
  const pageIndex = Math.max(0, helpers.currentPage - 1);
  const hasPages = pages.length > 0;

  return (
    <TooltipProvider>
      <div className="grid gap-4">
        <div className="grid gap-2">
          <FieldLabel>{toolText("workspace.createSignature")}</FieldLabel>
          <SignaturePad
            disabled={props.disabled}
            inkColor={inkColor}
            onInkColorChange={onInkColorChange}
            onSignatureReady={onSignatureReady}
          />
          {activeSignature && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-accent/50 px-2.5 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <img
                  alt={activeSignature.label}
                  className="h-7 max-w-[96px] shrink-0 rounded bg-card object-contain px-1"
                  src={activeSignature.dataUrl}
                />
                <Caption className="truncate text-foreground">{toolText("workspace.signatureReady")}</Caption>
              </div>
              <Button
                disabled={props.disabled || !hasPages}
                size="xs"
                onClick={() => onQuickAdd("signature", pageIndex)}
              >
                <Plus aria-hidden="true" />
                {toolText("workspace.placeOnPage")}
              </Button>
            </div>
          )}
        </div>

        <Separator />

        <div className="grid gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel>{toolText("workspace.addStamps")}</FieldLabel>
            {activeTool && <Badge variant="tag">{toolText("workspace.clickPageToPlace")}</Badge>}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <Button
              aria-pressed={activeTool === "text"}
              className={activeTool === "text" ? "border-primary bg-accent text-primary" : undefined}
              disabled={props.disabled || !hasPages}
              size="xs"
              variant="outline"
              onClick={() => {
                onQuickAdd("text", pageIndex);
              }}
            >
              <Type aria-hidden="true" />
              {toolText("workspace.kindText")}
            </Button>
            <Button
              aria-pressed={activeTool === "date"}
              className={activeTool === "date" ? "border-primary bg-accent text-primary" : undefined}
              disabled={props.disabled || !hasPages}
              size="xs"
              variant="outline"
              onClick={() => {
                onQuickAdd("date", pageIndex);
              }}
            >
              <Calendar aria-hidden="true" />
              {toolText("workspace.kindDate")}
            </Button>
            <Button
              aria-pressed={activeTool === "checkmark"}
              className={activeTool === "checkmark" ? "border-primary bg-accent text-primary" : undefined}
              disabled={props.disabled || !hasPages}
              size="xs"
              variant="outline"
              onClick={() => {
                onQuickAdd("checkmark", pageIndex);
              }}
            >
              <Check aria-hidden="true" />
              {toolText("workspace.kindCheckmark")}
            </Button>
          </div>

          <div className="grid gap-1.5">
            <FieldLabel htmlFor={`${id}-stamp-text`}>{toolText("workspace.defaultTextLabel")}</FieldLabel>
            <Input
              id={`${id}-stamp-text`}
              disabled={props.disabled}
              maxLength={200}
              placeholder={toolText("workspace.defaultTextPlaceholder")}
              size="sm"
              value={stampText}
              onChange={(event) => onStampTextChange(event.target.value)}
            />
          </div>

          {activeTool && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-accent/40 px-2.5 py-1.5">
              <Caption className="text-foreground">
                {toolText("workspace.activePlacementHint", { item: toolText(kindLabelKey(activeTool)) })}
              </Caption>
              <Button size="xs" variant="ghost" onClick={() => onActiveToolChange(null)}>
                {toolText("workspace.donePlacing")}
              </Button>
            </div>
          )}
        </div>

        {selectedPlacement && selectedPlacement.kind !== "signature" && (
          <>
            <Separator />
            <div className="grid gap-2.5">
              <FieldLabel>{toolText("workspace.selectedItem")}</FieldLabel>
              {(selectedPlacement.kind === "text" || selectedPlacement.kind === "date") && (
                <div className="grid gap-1.5">
                  <FieldLabel htmlFor={`${id}-selected-text`}>{toolText("workspace.editTextLabel")}</FieldLabel>
                  <Input
                    id={`${id}-selected-text`}
                    disabled={props.disabled}
                    maxLength={200}
                    size="sm"
                    value={selectedPlacement.text ?? ""}
                    onChange={(event) =>
                      onUpdatePlacement({
                        ...selectedPlacement,
                        text: event.target.value,
                      })
                    }
                  />
                </div>
              )}
              <InkColorPicker
                disabled={props.disabled}
                label={toolText("workspace.inkColor")}
                value={selectedPlacement.color ?? DEFAULT_INK_COLOR}
                onChange={(color) => onUpdatePlacement({ ...selectedPlacement, color })}
              />
            </div>
          </>
        )}

        <Separator />

        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <FieldLabel>{toolText("workspace.placedItems")}</FieldLabel>
              {placements.length > 0 && (
                <Badge variant="tag">
                  {toolText("workspace.placedSummary", {
                    items: summary.total,
                    pages: summary.affectedPages.length,
                  })}
                </Badge>
              )}
            </div>
            {placements.length > 0 && (
              <Button disabled={props.disabled} size="xs" variant="ghost" onClick={onClearAll}>
                {toolText("workspace.clearAll")}
              </Button>
            )}
          </div>

          {placements.length === 0 ? (
            <Caption className="text-muted-foreground">{toolText("workspace.emptyPlacementsHint")}</Caption>
          ) : (
            <div className="max-h-44 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-card">
              {sortedPlacements.map((item) => {
                const isSelected = item.id === selectedId;
                const snippet =
                  item.kind === "signature"
                    ? item.label || toolText("workspace.kindSignature")
                    : item.kind === "checkmark"
                      ? "✓"
                      : item.text || toolText(kindLabelKey(item.kind));
                return (
                  <div
                    key={item.id}
                    className={`flex items-center gap-1.5 px-2 py-1.5 transition-colors ${
                      isSelected ? "bg-accent" : "hover:bg-muted/50"
                    }`}
                  >
                    <button
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      type="button"
                      onClick={() => {
                        helpers.goToPage(item.pageIndex + 1);
                        onSelect(item.id);
                      }}
                    >
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground">
                        {toolText("workspace.pageBadge", { page: item.pageIndex + 1 })}
                      </span>
                      <span className="shrink-0 text-xs font-medium text-foreground">
                        {toolText(kindLabelKey(item.kind))}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{snippet}</span>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {pages.length > 1 && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              aria-label={toolText("workspace.repeatAllPages")}
                              disabled={props.disabled}
                              size="icon-xs"
                              variant="ghost"
                              onClick={() => onRepeatPlacement(item)}
                            >
                              <CopyPlus aria-hidden="true" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{toolText("workspace.repeatAllPages")}</TooltipContent>
                        </Tooltip>
                      )}
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            aria-label={toolText("workspace.removePlacement")}
                            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            disabled={props.disabled}
                            size="icon-xs"
                            variant="ghost"
                            onClick={() => onDeletePlacement(item.id)}
                          >
                            <Trash2 aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{toolText("workspace.removePlacement")}</TooltipContent>
                      </Tooltip>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-start gap-2 pt-0.5 text-muted-foreground">
          <PenLine aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <Caption className="text-muted-foreground">{toolText("workspace.localPrivacyNote")}</Caption>
        </div>
      </div>
    </TooltipProvider>
  );
}

export default function SignPdfWorkspace(props: WorkspaceProps) {
  const toolText = useToolTranslations("Tool.runtime");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeSignature, setActiveSignature] = useState<SignatureAsset | null>(null);
  const [activeTool, setActiveTool] = useState<PlacementKind | null>(null);
  const [inkColor, setInkColor] = useState<string>(DEFAULT_INK_COLOR);
  const [stampText, setStampText] = useState<string>("");
  const [dismissedResult, setDismissedResult] = useState<WorkspaceProps["result"]>(null);

  const file = props.input.files[0];
  const fileKey = file ? workspaceFileId(file) : "empty";
  const prevFileKeyRef = useRef(fileKey);

  useEffect(() => {
    if (prevFileKeyRef.current === fileKey) return;
    prevFileKeyRef.current = fileKey;
    setSelectedId(null);
    setActiveTool(null);
    setDismissedResult(null);
    if (parsePlacements(props.settings.placementsJson).length > 0) {
      props.onSettingChange("placementsJson", serializePlacements([]));
    }
  }, [fileKey, props.onSettingChange, props.settings.placementsJson]);

  const placements = parsePlacements(props.settings.placementsJson);
  const completed = Boolean(props.result && props.result !== dismissedResult);
  const output =
    completed && props.result?.render === "files"
      ? props.result.files.find((item) => item.mime === "application/pdf")
      : undefined;

  function replacePlacements(next: readonly SignPlacement[]) {
    props.onSettingChange("placementsJson", serializePlacements(next));
  }

  function buildPlacement(
    kind: PlacementKind,
    pageIndex: number,
    centerX: number,
    centerY: number,
  ): SignPlacement | null {
    if (kind === "signature") {
      if (!activeSignature) return null;
      const width = 0.28;
      const height = Math.max(0.05, Math.min(0.22, width / Math.max(0.8, activeSignature.aspectRatio)));
      return clampPlacement({
        id: crypto.randomUUID(),
        kind: "signature",
        pageIndex,
        x: centerX - width / 2,
        y: centerY - height / 2,
        width,
        height,
        dataUrl: activeSignature.dataUrl,
        label: activeSignature.label,
      });
    }
    if (kind === "checkmark") {
      const width = 0.055;
      const height = 0.045;
      return clampPlacement({
        id: crypto.randomUUID(),
        kind: "checkmark",
        pageIndex,
        x: centerX - width / 2,
        y: centerY - height / 2,
        width,
        height,
        color: inkColor,
      });
    }
    if (kind === "date") {
      const width = 0.22;
      const height = 0.045;
      return clampPlacement({
        id: crypto.randomUUID(),
        kind: "date",
        pageIndex,
        x: centerX - width / 2,
        y: centerY - height / 2,
        width,
        height,
        text: formatTodayDate(),
        color: inkColor,
      });
    }
    const width = 0.28;
    const height = 0.045;
    return clampPlacement({
      id: crypto.randomUUID(),
      kind: "text",
      pageIndex,
      x: centerX - width / 2,
      y: centerY - height / 2,
      width,
      height,
      text: stampText.trim() || toolText("workspace.defaultStampValue"),
      color: inkColor,
    });
  }

  function addPlacement(placement: SignPlacement) {
    replacePlacements([...placements, placement]);
    setSelectedId(placement.id);
  }

  function handlePlaceAt(pageIndex: number, normX: number, normY: number) {
    if (!activeTool) return;
    const created = buildPlacement(activeTool, pageIndex, normX, normY);
    if (!created) return;
    addPlacement(created);
    setActiveTool(null);
  }

  function handleQuickAdd(kind: PlacementKind, pageIndex: number) {
    const offset = (placements.filter((item) => item.pageIndex === pageIndex).length % 5) * 0.035;
    const created = buildPlacement(kind, pageIndex, 0.5 + offset * 0.4, 0.75 - offset);
    if (!created) return;
    addPlacement(created);
    setActiveTool(kind);
  }

  function handleUpdatePlacement(updated: SignPlacement) {
    replacePlacements(placements.map((item) => (item.id === updated.id ? updated : item)));
  }

  function handleDeletePlacement(id: string) {
    replacePlacements(placements.filter((item) => item.id !== id));
    if (selectedId === id) setSelectedId(null);
  }

  function handleRepeatPlacement(placement: SignPlacement, pageCount: number) {
    replacePlacements(repeatPlacementAcrossPages(placement, pageCount, placements));
  }

  function handleSignatureReady(asset: SignatureAsset) {
    setActiveSignature(asset);
    setActiveTool("signature");
  }

  return (
    <PdfFileWorkspace
      {...props}
      definitionKey="sign-pdf"
      optionsTitle={toolText("workspace.signingStudio")}
      resultVariant="card"
      getPlan={(settings, count) => getPlan(settings, count, toolText)}
      primaryAction={
        props.primaryAction
          ? {
              ...props.primaryAction,
              label: toolText("workspace.signAndDownload"),
              disabled: props.primaryAction.disabled || placements.length === 0,
            }
          : null
      }
      renderOptions={(pages, helpers) => (
        <SignSettings
          key={fileKey}
          activeSignature={activeSignature}
          activeTool={activeTool}
          helpers={helpers}
          inkColor={inkColor}
          pages={pages}
          placements={placements}
          props={props}
          selectedId={selectedId}
          stampText={stampText}
          onActiveToolChange={setActiveTool}
          onClearAll={() => {
            replacePlacements([]);
            setSelectedId(null);
          }}
          onDeletePlacement={handleDeletePlacement}
          onInkColorChange={setInkColor}
          onQuickAdd={handleQuickAdd}
          onRepeatPlacement={(item) => handleRepeatPlacement(item, pages.length)}
          onSelect={setSelectedId}
          onSignatureReady={handleSignatureReady}
          onStampTextChange={setStampText}
          onUpdatePlacement={handleUpdatePlacement}
        />
      )}
      renderPageOverlay={(page, pages) => {
        if (!page.url) return null;
        return (
          <SignOverlay
            activeTool={activeTool}
            disabled={props.disabled}
            pageCount={pages.length}
            pageNumber={page.pageNumber}
            placements={placements}
            selectedId={selectedId}
            onDeletePlacement={handleDeletePlacement}
            onPlaceAt={handlePlaceAt}
            onRepeatPlacement={(item) => handleRepeatPlacement(item, pages.length)}
            onSelect={setSelectedId}
            onUpdatePlacement={handleUpdatePlacement}
          />
        );
      }}
      completedPreview={output ? <GeneratedPdfPreview fill file={output} definitionKey="sign-pdf" /> : undefined}
      completionActions={
        <div className="grid w-full grid-cols-2 gap-2">
          <Button className="w-full" variant="outline" onClick={() => setDismissedResult(props.result)}>
            {toolText("workspace.editSignatures")}
          </Button>
          <Button
            className="w-full"
            variant="outline"
            onClick={() => props.onInputChange({ ...props.input, files: [] })}
          >
            {toolText("workspace.signAnotherPdf")}
          </Button>
        </div>
      }
    />
  );
}

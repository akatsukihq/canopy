"use client";

import { useTranslations as useToolTranslations } from "next-intl";
import {
  AlertCircle,
  CheckCircle2,
  CopyPlus,
  Loader2,
  ScanText,
  Search,
  SearchX,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { workspaceFileId } from "@/components/FileInput";
import { GeneratedPdfPreview } from "@/components/GeneratedPdfPreview";
import { PdfFileWorkspace, type PdfWorkspaceHelpers } from "@/components/PdfFileWorkspace";
import type { PdfPageImage } from "@/components/PdfPagesSurface";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  CheckboxControl,
  ColorSwatch,
  FieldLabel,
  Input,
  Select,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import type { ToolPageText } from "@/lib/tool-framework/workerProtocol";
import {
  detectPiiMatches,
  findTextMatches,
  mergeUniqueRedactions,
  normalizeDpi,
  normalizeFillColor,
  normalizeFlattenScope,
  normalizeStyle,
  parseRedactions,
  PII_CATEGORIES,
  redactSummary,
  repeatBoxAcrossPages,
  serializeRedactions,
  type PiiCategory,
  type RedactionBox,
  type RedactionSource,
} from "./plan";
import { RedactionOverlay } from "./RedactionOverlay";

const PII_CHIP_ORDER: readonly PiiCategory[] = ["email", "phone", "card", "ssn", "ip", "iban"];

const FILL_SWATCHES = [
  { value: "#000000", label: "Black (#000000)" },
  { value: "#ffffff", label: "White (#ffffff)" },
  { value: "#b91c1c", label: "Dark red (#b91c1c)" },
] as const;

type PendingSearchMatches = {
  readonly boxes: readonly RedactionBox[];
  readonly matchCount: number;
  readonly pageCount: number;
};

type ScanFeedback = {
  readonly kind: "empty" | "added";
  readonly title: string;
  readonly detail?: string;
};

function isValidHexColor(value: string): boolean {
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value.trim());
}

function sourceLabelKey(source: RedactionSource | undefined): string {
  switch (source) {
    case "search":
      return "workspace.source.search";
    case "email":
      return "workspace.source.email";
    case "phone":
      return "workspace.source.phone";
    case "card":
      return "workspace.source.card";
    case "ssn":
      return "workspace.source.ssn";
    case "ip":
      return "workspace.source.ip";
    case "iban":
      return "workspace.source.iban";
    default:
      return "workspace.source.manual";
  }
}

function piiChipLabelKey(category: PiiCategory): string {
  switch (category) {
    case "email":
      return "workspace.pii.email";
    case "phone":
      return "workspace.pii.phone";
    case "card":
      return "workspace.pii.card";
    case "ssn":
      return "workspace.pii.ssn";
    case "ip":
      return "workspace.pii.ip";
    case "iban":
      return "workspace.pii.iban";
  }
}

function getPlan(
  settings: WorkspaceProps["settings"],
  count: number,
  toolText: ReturnType<typeof useToolTranslations>,
) {
  const boxes = parseRedactions(settings.redactions);
  const summary = redactSummary(boxes, count);
  if (summary.boxCount === 0) {
    return {
      title: toolText("workspace.noAreasMarked"),
      detail: toolText("workspace.drawOrSearchHint"),
    };
  }
  const dpi = normalizeDpi(settings.dpi);
  const scope = normalizeFlattenScope(settings.flattenScope);
  return {
    title: toolText("workspace.planTitle", {
      boxes: summary.boxCount,
      pages: summary.affectedPages.length,
      count,
    }),
    detail: toolText(scope === "all" ? "workspace.planDetailAll" : "workspace.planDetailRedacted", {
      dpi,
    }),
  };
}

function RedactSettings({
  pages,
  helpers,
  boxes,
  selectedId,
  props,
  onSelect,
  onReplaceBoxes,
  onDeleteBox,
  onRepeatBox,
}: {
  pages: readonly PdfPageImage[];
  helpers: PdfWorkspaceHelpers;
  boxes: readonly RedactionBox[];
  selectedId: string | null;
  props: WorkspaceProps;
  onSelect: (id: string | null) => void;
  onReplaceBoxes: (next: readonly RedactionBox[]) => void;
  onDeleteBox: (id: string) => void;
  onRepeatBox: (box: RedactionBox) => void;
}) {
  const toolText = useToolTranslations("Tool.runtime");
  const id = useId();
  const pageTextsRef = useRef<readonly ToolPageText[] | null>(null);

  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regexMode, setRegexMode] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanKind, setScanKind] = useState<string | null>(null);
  const [noTextLayer, setNoTextLayer] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchFeedback, setSearchFeedback] = useState<ScanFeedback | null>(null);
  const [pendingMatches, setPendingMatches] = useState<PendingSearchMatches | null>(null);
  const [piiFeedback, setPiiFeedback] = useState<ScanFeedback | null>(null);

  const style = normalizeStyle(props.settings.style);
  const fillColor = normalizeFillColor(props.settings.fillColor);
  const overlayLabel = typeof props.settings.overlayLabel === "string" ? props.settings.overlayLabel : "";
  const dpi = normalizeDpi(props.settings.dpi);
  const flattenScope = normalizeFlattenScope(props.settings.flattenScope);
  const stripMetadata = props.settings.stripMetadata !== false;

  const [colorDraft, setColorDraft] = useState(fillColor);
  useEffect(() => {
    setColorDraft(fillColor);
  }, [fillColor]);

  const summary = redactSummary(boxes, pages.length);
  const scanDisabled = Boolean(props.disabled) || pages.length === 0 || scanning;
  const sortedBoxes = [...boxes].sort((a, b) => a.page - b.page);

  async function ensurePageTexts(kind: string): Promise<readonly ToolPageText[] | null> {
    if (pageTextsRef.current !== null) return pageTextsRef.current;
    setScanning(true);
    setScanKind(kind);
    setSearchError("");
    try {
      const extracted = await helpers.requestText();
      pageTextsRef.current = extracted;
      const hasAnyText = extracted.some((page) => page.items.length > 0);
      setNoTextLayer(!hasAnyText);
      return extracted;
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : "Could not scan PDF text.");
      return null;
    } finally {
      setScanning(false);
      setScanKind(null);
    }
  }

  function clearSearchFeedback() {
    setPendingMatches(null);
    setSearchError("");
    setSearchFeedback(null);
  }

  async function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (scanDisabled || !query.trim()) return;
    setSearchError("");
    setSearchFeedback(null);
    setPendingMatches(null);

    const extracted = await ensurePageTexts("search");
    if (!extracted) return;
    if (!extracted.some((page) => page.items.length > 0)) return;

    const result = findTextMatches(extracted, query, {
      caseSensitive,
      regex: regexMode,
      wholeWord,
    });
    if (result.error) {
      setSearchError(result.error);
      return;
    }
    if (result.boxes.length === 0) {
      setSearchFeedback({
        kind: "empty",
        title: toolText("workspace.noMatchesFound"),
        detail: `Scanned ${pages.length} ${pages.length === 1 ? "page" : "pages"} · Text inside logos or images can be redacted by dragging a box on the page.`,
      });
      return;
    }
    const matchedPages = new Set(result.boxes.map((box) => box.page));
    setPendingMatches({
      boxes: result.boxes,
      matchCount: result.matchCount,
      pageCount: matchedPages.size,
    });
  }

  function applyPendingMatches() {
    if (!pendingMatches || pendingMatches.boxes.length === 0) return;
    const merged = mergeUniqueRedactions(boxes, pendingMatches.boxes);
    onReplaceBoxes(merged.next);
    const firstBox = merged.next[boxes.length] ?? pendingMatches.boxes[0];
    helpers.goToPage(firstBox.page);
    onSelect(firstBox.id);
    setPendingMatches(null);
    setSearchFeedback({
      kind: "added",
      title: toolText("workspace.piiAdded", { count: merged.added }),
    });
  }

  async function handlePiiScan(categories: readonly PiiCategory[], kind: string) {
    if (scanDisabled) return;
    setPiiFeedback(null);
    setSearchError("");

    const extracted = await ensurePageTexts(kind);
    if (!extracted) return;
    if (!extracted.some((page) => page.items.length > 0)) return;

    const detected = detectPiiMatches(extracted, categories);
    if (detected.boxes.length === 0) {
      const checkedLabel =
        categories.length === PII_CATEGORIES.length
          ? "emails, phones, cards, SSNs, IPs, and IBANs"
          : categories.map((category) => toolText(piiChipLabelKey(category)).toLowerCase()).join(", ");
      setPiiFeedback({
        kind: "empty",
        title: toolText("workspace.piiNoneFound"),
        detail: `Checked ${checkedLabel} across ${pages.length} ${pages.length === 1 ? "page" : "pages"}.`,
      });
      return;
    }

    const merged = mergeUniqueRedactions(boxes, detected.boxes);
    if (merged.added > 0) {
      onReplaceBoxes(merged.next);
      const firstAdded = merged.next[boxes.length] ?? detected.boxes[0];
      helpers.goToPage(firstAdded.page);
      onSelect(firstAdded.id);
    } else {
      helpers.goToPage(detected.boxes[0].page);
    }
    setPiiFeedback({
      kind: "added",
      title: toolText("workspace.piiAdded", { count: merged.added }),
    });
  }

  function handleColorDraftChange(nextValue: string) {
    setColorDraft(nextValue);
    if (isValidHexColor(nextValue)) {
      props.onSettingChange("fillColor", normalizeFillColor(nextValue));
    }
  }

  function handleColorSelect(hex: string) {
    const normalized = normalizeFillColor(hex);
    setColorDraft(normalized);
    props.onSettingChange("fillColor", normalized);
  }

  return (
    <TooltipProvider>
      <div className="grid gap-4">
        <div className="grid gap-2">
          <FieldLabel htmlFor={`${id}-search`}>{toolText("workspace.findAndRedact")}</FieldLabel>
          <form className="flex items-center gap-1.5" onSubmit={handleSearchSubmit}>
            <div
              className={`flex h-8 min-w-0 flex-1 items-center gap-1 rounded-lg border border-input bg-card pl-2.5 pr-1 transition-[border-color,box-shadow] focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 ${
                scanDisabled ? "cursor-not-allowed border-border bg-muted opacity-70" : ""
              }`}
            >
              <Search aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                id={`${id}-search`}
                aria-label={toolText("workspace.findAndRedact")}
                className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
                disabled={scanDisabled}
                placeholder={toolText("workspace.searchPlaceholder")}
                type="text"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  clearSearchFeedback();
                }}
              />
              <div className="flex shrink-0 items-center gap-0.5 border-l border-border/70 pl-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      aria-label={toolText("workspace.caseSensitive")}
                      aria-pressed={caseSensitive}
                      className={`inline-flex h-6 min-w-6 items-center justify-center rounded px-1 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none ${
                        caseSensitive
                          ? "bg-accent font-semibold text-primary ring-1 ring-primary/35"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                      disabled={scanDisabled}
                      type="button"
                      onClick={() => {
                        setCaseSensitive((value) => !value);
                        clearSearchFeedback();
                      }}
                    >
                      Aa
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{toolText("workspace.caseSensitive")}</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      aria-label={toolText("workspace.regexMode")}
                      aria-pressed={regexMode}
                      className={`inline-flex h-6 min-w-6 items-center justify-center rounded px-1 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none ${
                        regexMode
                          ? "bg-accent font-semibold text-primary ring-1 ring-primary/35"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                      disabled={scanDisabled}
                      type="button"
                      onClick={() => {
                        setRegexMode((value) => !value);
                        clearSearchFeedback();
                      }}
                    >
                      .*
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{toolText("workspace.regexMode")}</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      aria-label={toolText("workspace.wholeWord")}
                      aria-pressed={wholeWord}
                      className={`inline-flex h-6 min-w-6 items-center justify-center rounded px-1 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none ${
                        wholeWord
                          ? "bg-accent font-semibold text-primary ring-1 ring-primary/35"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                      disabled={scanDisabled}
                      type="button"
                      onClick={() => {
                        setWholeWord((value) => !value);
                        clearSearchFeedback();
                      }}
                    >
                      \b
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{toolText("workspace.wholeWord")}</TooltipContent>
                </Tooltip>
              </div>
            </div>
            <Button
              disabled={scanDisabled || !query.trim()}
              loading={scanning && scanKind === "search"}
              size="sm"
              type="submit"
              variant="outline"
            >
              {toolText("workspace.findButton")}
            </Button>
          </form>

          {scanning && (
            <div
              className="flex items-center gap-2 rounded-lg border border-border bg-muted/60 px-2.5 py-2 text-xs text-muted-foreground"
              role="status"
            >
              <Loader2 aria-hidden="true" className="size-3.5 shrink-0 animate-spin text-primary" />
              <span>{toolText("workspace.scanningText")}</span>
            </div>
          )}
          {!scanning && noTextLayer && (
            <div
              className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning-soft px-2.5 py-2 text-xs text-foreground"
              role="status"
            >
              <ScanText aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
              <span className="leading-snug">{toolText("workspace.noTextLayer")}</span>
            </div>
          )}
          {!scanning && searchError && (
            <div
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-status-danger-soft px-2.5 py-2 text-xs text-destructive"
              role="alert"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span className="leading-snug">{searchError}</span>
            </div>
          )}
          {!scanning && pendingMatches && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-accent/60 px-2.5 py-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground" role="status">
                <Search aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                <span>
                  {toolText("workspace.matchesFound", {
                    count: pendingMatches.matchCount,
                    pages: pendingMatches.pageCount,
                  })}
                </span>
              </div>
              <Button disabled={props.disabled} size="sm" onClick={applyPendingMatches}>
                {toolText("workspace.redactMatches")}
              </Button>
            </div>
          )}
          {!scanning && !pendingMatches && searchFeedback && (
            <div
              className={
                searchFeedback.kind === "added"
                  ? "flex items-start gap-2 rounded-lg border border-success/30 bg-success-soft px-2.5 py-2 text-xs text-foreground"
                  : "flex items-start gap-2 rounded-lg border border-border bg-muted/60 px-2.5 py-2 text-xs text-foreground"
              }
              role="status"
            >
              {searchFeedback.kind === "added" ? (
                <CheckCircle2 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-success" />
              ) : (
                <SearchX aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              )}
              <div className="grid gap-0.5">
                <span className="font-medium leading-snug">{searchFeedback.title}</span>
                {searchFeedback.detail && (
                  <span className="text-[11px] leading-snug text-muted-foreground">{searchFeedback.detail}</span>
                )}
              </div>
            </div>
          )}

          <div className="grid gap-1.5 pt-1">
            <FieldLabel>{toolText("workspace.autoDetectPii")}</FieldLabel>
            <div className="flex flex-wrap gap-1.5">
              {PII_CHIP_ORDER.map((category) => (
                <Button
                  key={category}
                  disabled={scanDisabled}
                  loading={scanning && scanKind === category}
                  size="xs"
                  variant="outline"
                  onClick={() => handlePiiScan([category], category)}
                >
                  {toolText(piiChipLabelKey(category))}
                </Button>
              ))}
              <Button
                className="border-primary/35 text-primary"
                disabled={scanDisabled}
                loading={scanning && scanKind === "all"}
                size="xs"
                variant="outline"
                onClick={() => handlePiiScan(PII_CATEGORIES, "all")}
              >
                {toolText("workspace.scanAllPii")}
              </Button>
            </div>
            {!scanning && piiFeedback && (
              <div
                className={
                  piiFeedback.kind === "added"
                    ? "flex items-start gap-2 rounded-lg border border-success/30 bg-success-soft px-2.5 py-2 text-xs text-foreground"
                    : "flex items-start gap-2 rounded-lg border border-border bg-muted/60 px-2.5 py-2 text-xs text-foreground"
                }
                role="status"
              >
                {piiFeedback.kind === "added" ? (
                  <CheckCircle2 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-success" />
                ) : (
                  <ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                )}
                <div className="grid gap-0.5">
                  <span className="font-medium leading-snug">{piiFeedback.title}</span>
                  {piiFeedback.detail && (
                    <span className="text-[11px] leading-snug text-muted-foreground">{piiFeedback.detail}</span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="grid gap-2 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <FieldLabel>{toolText("workspace.markedRedactions")}</FieldLabel>
              {boxes.length > 0 && (
                <Badge variant="tag">
                  {toolText("workspace.markedSummary", {
                    boxes: summary.boxCount,
                    pages: summary.affectedPages.length,
                  })}
                </Badge>
              )}
            </div>
            {boxes.length > 0 && (
              <Button
                disabled={props.disabled}
                size="xs"
                variant="ghost"
                onClick={() => {
                  onReplaceBoxes([]);
                  onSelect(null);
                }}
              >
                {toolText("workspace.clearAll")}
              </Button>
            )}
          </div>

          {boxes.length === 0 ? (
            <Caption>{toolText("workspace.emptyMarkedHint")}</Caption>
          ) : (
            <div className="max-h-44 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-card">
              {sortedBoxes.map((box) => {
                const isSelected = box.id === selectedId;
                const snippet = box.matchedText || `${Math.round(box.width * 100)}% × ${Math.round(box.height * 100)}%`;
                return (
                  <div
                    key={box.id}
                    className={`flex items-center gap-1.5 px-2 py-1.5 transition-colors ${
                      isSelected ? "bg-accent" : "hover:bg-muted/50"
                    }`}
                  >
                    <button
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      type="button"
                      onClick={() => {
                        helpers.goToPage(box.page);
                        onSelect(box.id);
                      }}
                    >
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground">
                        {toolText("workspace.pageBadge", { page: box.page })}
                      </span>
                      <span className="shrink-0 text-xs font-medium text-foreground">
                        {toolText(sourceLabelKey(box.source))}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                        {snippet}
                      </span>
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
                              onClick={() => onRepeatBox(box)}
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
                            aria-label={toolText("workspace.removeRedaction")}
                            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            disabled={props.disabled}
                            size="icon-xs"
                            variant="ghost"
                            onClick={() => onDeleteBox(box.id)}
                          >
                            <Trash2 aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{toolText("workspace.removeRedaction")}</TooltipContent>
                      </Tooltip>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid gap-3 border-t border-border pt-3">
          <FieldLabel>{toolText("workspace.outputOptions")}</FieldLabel>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <FieldLabel htmlFor={`${id}-style`}>{toolText("workspace.style")}</FieldLabel>
              <Select
                disabled={props.disabled}
                id={`${id}-style`}
                size="sm"
                value={style}
                onChange={(event) => props.onSettingChange("style", event.target.value)}
              >
                <option value="solid">{toolText("workspace.styleSolid")}</option>
                <option value="pixelate">{toolText("workspace.stylePixelate")}</option>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <FieldLabel htmlFor={`${id}-dpi`}>{toolText("workspace.quality")}</FieldLabel>
              <Select
                disabled={props.disabled}
                id={`${id}-dpi`}
                size="sm"
                value={String(dpi)}
                onChange={(event) => props.onSettingChange("dpi", event.target.value)}
              >
                <option value="150">{toolText("workspace.dpi150")}</option>
                <option value="200">{toolText("workspace.dpi200")}</option>
                <option value="300">{toolText("workspace.dpi300")}</option>
              </Select>
            </div>
          </div>

          {style === "pixelate" ? (
            <Caption>{toolText("workspace.pixelateNote")}</Caption>
          ) : (
            <>
              <div className="grid gap-1.5">
                <FieldLabel htmlFor={`${id}-fill-color`}>{toolText("workspace.fillColor")}</FieldLabel>
                <div className="flex items-center gap-1.5">
                  {FILL_SWATCHES.map((swatch) => {
                    const active = fillColor === swatch.value;
                    return (
                      <Tooltip key={swatch.value}>
                        <TooltipTrigger asChild>
                          <button
                            aria-label={swatch.label}
                            aria-pressed={active}
                            className={`relative flex size-8 shrink-0 items-center justify-center rounded-lg border transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 ${
                              active ? "border-primary ring-2 ring-primary/30" : "border-border hover:border-primary/50"
                            }`}
                            disabled={props.disabled}
                            type="button"
                            onClick={() => handleColorSelect(swatch.value)}
                          >
                            <ColorSwatch className="size-5 rounded-sm" color={swatch.value} label={swatch.label} />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>{swatch.label}</TooltipContent>
                      </Tooltip>
                    );
                  })}

                  <div className="relative min-w-0 flex-1">
                    <span className="group/fill-picker absolute inset-y-0 left-2 z-10 flex w-5 items-center justify-center">
                      <span aria-hidden="true">
                        <ColorSwatch
                          className="size-4 rounded-full group-focus-within/fill-picker:ring-2 group-focus-within/fill-picker:ring-ring"
                          color={fillColor}
                        />
                      </span>
                      <input
                        aria-label={toolText("workspace.fillColor")}
                        className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                        disabled={props.disabled}
                        type="color"
                        value={fillColor}
                        onChange={(event) => handleColorSelect(event.target.value)}
                      />
                    </span>
                    <Input
                      id={`${id}-fill-color`}
                      aria-invalid={colorDraft.trim().length > 0 && !isValidHexColor(colorDraft)}
                      autoComplete="off"
                      code
                      disabled={props.disabled}
                      leadingIcon={<span className="size-4" />}
                      maxLength={7}
                      placeholder="#000000"
                      size="sm"
                      spellCheck={false}
                      value={colorDraft}
                      onBlur={() => {
                        if (!isValidHexColor(colorDraft)) setColorDraft(fillColor);
                      }}
                      onChange={(event) => handleColorDraftChange(event.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="grid gap-1.5">
                <FieldLabel htmlFor={`${id}-overlay-label`}>{toolText("workspace.overlayLabel")}</FieldLabel>
                <Input
                  id={`${id}-overlay-label`}
                  disabled={props.disabled}
                  maxLength={48}
                  placeholder={toolText("workspace.overlayLabelPlaceholder")}
                  size="sm"
                  value={overlayLabel}
                  onChange={(event) => props.onSettingChange("overlayLabel", event.target.value)}
                />
              </div>
            </>
          )}

          <div className="grid gap-1.5">
            <FieldLabel htmlFor={`${id}-flatten-scope`}>{toolText("workspace.flattenScope")}</FieldLabel>
            <Select
              disabled={props.disabled}
              id={`${id}-flatten-scope`}
              size="sm"
              value={flattenScope}
              onChange={(event) => props.onSettingChange("flattenScope", event.target.value)}
            >
              <option value="redacted">{toolText("workspace.scopeRedacted")}</option>
              <option value="all">{toolText("workspace.scopeAll")}</option>
            </Select>
          </div>

          <div className="flex items-start gap-2.5 pt-0.5">
            <CheckboxControl
              checked={stripMetadata}
              className="mt-0.5"
              disabled={props.disabled}
              id={`${id}-strip-metadata`}
              onCheckedChange={(checked) => props.onSettingChange("stripMetadata", checked === true)}
            />
            <div className="grid gap-0.5">
              <FieldLabel className="cursor-pointer" htmlFor={`${id}-strip-metadata`}>
                {toolText("workspace.stripMetadata")}
              </FieldLabel>
              <Caption>{toolText("workspace.stripMetadataHelp")}</Caption>
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}

export default function RedactPdfWorkspace(props: WorkspaceProps) {
  const toolText = useToolTranslations("Tool.runtime");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dismissedResult, setDismissedResult] = useState<WorkspaceProps["result"]>(null);

  const file = props.input.files[0];
  const fileKey = file ? workspaceFileId(file) : "empty";
  const prevFileKeyRef = useRef(fileKey);

  useEffect(() => {
    if (prevFileKeyRef.current === fileKey) return;
    prevFileKeyRef.current = fileKey;
    setSelectedId(null);
    setDismissedResult(null);
    if (parseRedactions(props.settings.redactions).length > 0) {
      props.onSettingChange("redactions", serializeRedactions([]));
    }
  }, [fileKey, props.onSettingChange, props.settings.redactions]);

  const boxes = parseRedactions(props.settings.redactions);
  const style = normalizeStyle(props.settings.style);
  const fillColor = normalizeFillColor(props.settings.fillColor);
  const overlayLabel = typeof props.settings.overlayLabel === "string" ? props.settings.overlayLabel : "";

  const completed = Boolean(props.result && props.result !== dismissedResult);
  const output =
    completed && props.result?.render === "files"
      ? props.result.files.find((item) => item.mime === "application/pdf")
      : undefined;

  function replaceBoxes(next: readonly RedactionBox[]) {
    props.onSettingChange("redactions", serializeRedactions(next));
  }

  function addBox(box: RedactionBox) {
    replaceBoxes([...boxes, box]);
  }

  function updateBox(updated: RedactionBox) {
    replaceBoxes(boxes.map((box) => (box.id === updated.id ? updated : box)));
  }

  function deleteBox(id: string) {
    replaceBoxes(boxes.filter((box) => box.id !== id));
    if (selectedId === id) setSelectedId(null);
  }

  function repeatBox(box: RedactionBox, pageCount: number) {
    replaceBoxes(repeatBoxAcrossPages(box, pageCount, boxes));
  }

  const edit = () => setDismissedResult(props.result);

  return (
    <PdfFileWorkspace
      {...props}
      definitionKey="redact-pdf"
      optionsTitle={toolText("workspace.redactionSettings")}
      resultVariant="card"
      getPlan={(settings, count) => getPlan(settings, count, toolText)}
      primaryAction={
        props.primaryAction
          ? {
              ...props.primaryAction,
              label: toolText("workspace.redactPdf"),
              disabled: props.primaryAction.disabled || boxes.length === 0,
            }
          : null
      }
      renderOptions={(pages, helpers) => (
        <RedactSettings
          key={fileKey}
          boxes={boxes}
          helpers={helpers}
          pages={pages}
          props={props}
          selectedId={selectedId}
          onDeleteBox={deleteBox}
          onRepeatBox={(box) => repeatBox(box, pages.length)}
          onReplaceBoxes={replaceBoxes}
          onSelect={setSelectedId}
        />
      )}
      renderPageOverlay={(page, pages) => {
        if (!page.url) return null;
        return (
          <RedactionOverlay
            boxes={boxes}
            disabled={props.disabled}
            fillColor={fillColor}
            overlayLabel={overlayLabel}
            pageCount={pages.length}
            pageNumber={page.pageNumber}
            selectedId={selectedId}
            styleMode={style}
            onAddBox={addBox}
            onDeleteBox={deleteBox}
            onRepeatBox={(box) => repeatBox(box, pages.length)}
            onSelect={setSelectedId}
            onUpdateBox={updateBox}
          />
        );
      }}
      completedPreview={output ? <GeneratedPdfPreview fill file={output} definitionKey="redact-pdf" /> : undefined}
      completionActions={
        <div className="grid w-full grid-cols-2 gap-2">
          <Button className="w-full" variant="outline" onClick={edit}>
            {toolText("workspace.editRedactions")}
          </Button>
          <Button
            className="w-full"
            variant="outline"
            onClick={() => props.onInputChange({ ...props.input, files: [] })}
          >
            {toolText("workspace.redactAnotherPdf")}
          </Button>
        </div>
      }
    />
  );
}

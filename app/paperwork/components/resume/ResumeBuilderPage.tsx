"use client";

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useRef, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FileJson,
  FileText,
  FileUp,
  GripVertical,
  Palette,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { WorkbenchPanes } from "@/components/tool-workbench/WorkbenchPanes";
import {
  Badge,
  Button,
  Caption,
  CheckboxControl,
  ColorControl,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  H3,
  H4,
  Input,
  Label,
  Muted,
  Overline,
  Select,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  ToolActionButton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkspacePanelHeader,
} from "@/components/ui/index.tsx";
import type { DocumentTemplate } from "@/lib/invoice-templates/index.ts";
import {
  DEFAULT_RESUME_DATA,
  RESUME_SECTION_LABELS,
  RESUME_STORAGE_KEY,
  SAMPLE_RESUME_DATA,
  analyzeJobMatch,
  auditResumeAts,
  formatDateRange,
  getContactParts,
  getVisibleSections,
  moveSectionById,
  normalizeResumeData,
  renderResumeAtsText,
  type ResumeCertification,
  type ResumeData,
  type ResumeEducation,
  type ResumeExperience,
  type ResumeFontFamily,
  type ResumePageSize,
  type ResumeProject,
  type ResumeSectionKey,
  type ResumeSkillGroup,
  type ResumeTemplate,
} from "@/lib/paperwork/resumeRules";
import { DataBridge } from "@/lib/paperwork/shared/dataBridge";
import { usePaperworkFeedback } from "../PaperworkFeedback";
import { PaperworkMobileTabs, PaperworkToolHeader } from "../PaperworkWorkspace";

const TEMPLATE_OPTIONS: readonly { id: ResumeTemplate; name: string; summary: string }[] = [
  { id: "classic", name: "Classic", summary: "Centered header, crisp full-width rules, timeless rhythm." },
  { id: "modern", name: "Modern", summary: "Left accent bar, colored headings, sharp scanability." },
  { id: "compact", name: "Compact", summary: "Tight vertical density built to fit cleanly on 1 page." },
  { id: "executive", name: "Executive", summary: "Top accent rule, uppercase nameplate, leadership tone." },
];

const ACCENT_PRESETS: readonly { label: string; value: string }[] = [
  { label: "Cobalt", value: "#1d4ed8" },
  { label: "Slate Ink", value: "#0f172a" },
  { label: "Forest", value: "#166534" },
  { label: "Burgundy", value: "#881337" },
  { label: "Teal", value: "#0f766e" },
  { label: "Indigo", value: "#4338ca" },
];

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function moveArrayItem<T>(items: readonly T[], index: number, delta: -1 | 1): T[] {
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= items.length) return [...items];
  const copy = [...items];
  const [moved] = copy.splice(index, 1);
  copy.splice(nextIndex, 0, moved);
  return copy;
}

function previewFontStack(fontFamily: ResumeFontFamily): string {
  switch (fontFamily) {
    case "Times-Roman":
      return 'Georgia, "Times New Roman", Times, serif';
    case "Courier":
      return '"Courier New", Courier, ui-monospace, monospace';
    case "Helvetica":
    default:
      return '"Helvetica Neue", Helvetica, Arial, system-ui, sans-serif';
  }
}

function IconTooltipButton({
  label,
  onClick,
  disabled,
  variant = "ghost",
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  variant?: "ghost" | "secondary" | "danger-subtle";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          className={className}
          disabled={disabled}
          onClick={onClick}
          size="icon-xs"
          type="button"
          variant={variant}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function SortableSectionRow({
  section,
  hidden,
  expanded,
  countLabel,
  onToggleExpand,
  onToggleVisibility,
  children,
}: {
  section: ResumeSectionKey;
  hidden: boolean;
  expanded: boolean;
  countLabel?: string;
  onToggleExpand: () => void;
  onToggleVisibility: () => void;
  children: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: section });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 20 : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`border-b border-border last:border-b-0 transition-colors ${
        isDragging
          ? "relative rounded-md border border-primary/40 bg-card opacity-95 shadow-md"
          : hidden
            ? "bg-muted/30"
            : "bg-card"
      }`}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                aria-label={`Drag to reorder ${RESUME_SECTION_LABELS[section]}`}
                className="grid size-7 shrink-0 cursor-grab place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
                type="button"
                {...attributes}
                {...listeners}
              >
                <GripVertical aria-hidden="true" className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Drag to reorder section</TooltipContent>
          </Tooltip>

          <button
            aria-expanded={expanded}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-1 text-left font-sans text-[13px] font-semibold text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onToggleExpand}
            type="button"
          >
            {expanded ? (
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className={`truncate ${hidden ? "text-muted-foreground line-through" : ""}`}>
              {RESUME_SECTION_LABELS[section]}
            </span>
          </button>

          {countLabel ? (
            <Badge className="shrink-0 rounded-md px-1.5 py-0 text-[11px] tabular-nums" variant="secondary">
              {countLabel}
            </Badge>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center">
          <IconTooltipButton
            label={hidden ? `Show ${RESUME_SECTION_LABELS[section]}` : `Hide ${RESUME_SECTION_LABELS[section]}`}
            onClick={onToggleVisibility}
          >
            {hidden ? (
              <EyeOff aria-hidden="true" className="size-3.5" />
            ) : (
              <Eye aria-hidden="true" className="size-3.5" />
            )}
          </IconTooltipButton>
        </div>
      </div>

      {expanded ? <div className="border-t border-border/70 bg-muted/15 px-3.5 py-3">{children}</div> : null}
    </div>
  );
}

function ResumeVisualPreview({ data, fillPercent }: { data: ResumeData; fillPercent: number }) {
  const { basics, style } = data;
  const contacts = getContactParts(basics);
  const visibleSections = getVisibleSections(data);
  const accent = style.accentColor || "#1d4ed8";
  const isClassic = style.template === "classic";
  const isModern = style.template === "modern";
  const isCompact = style.template === "compact";
  const isExecutive = style.template === "executive";

  // Scale points to readable screen pixels while preserving Letter/A4 proportion
  const pxScale = 1.12;
  const padPx = Math.round(style.margin * pxScale * 0.85);
  const fontPx = Number((style.fontSize * pxScale).toFixed(2));
  const aspectClass = style.pageSize === "A4" ? "aspect-[210/297]" : "aspect-[8.5/11]";

  const sectionHeadingStyle: React.CSSProperties = {
    fontSize: `${(isCompact ? fontPx * 0.96 : fontPx * 1.04).toFixed(2)}px`,
    color: isClassic ? "#111827" : accent,
    borderBottom: `${isModern ? 1.5 : 1}px solid ${isModern ? accent : "#cbd5e1"}`,
    letterSpacing: isExecutive ? "0.1em" : "0.06em",
    paddingBottom: "2px",
    marginBottom: isCompact ? "4px" : "6px",
    fontWeight: 700,
    textTransform: "uppercase",
  };

  return (
    <div className="relative mx-auto w-full max-w-[780px]">
      <div
        className={`relative w-full ${aspectClass} rounded-md border border-border bg-white text-[#111827] shadow-sm`}
        style={{
          fontFamily: previewFontStack(style.fontFamily),
          fontSize: `${fontPx}px`,
          lineHeight: style.lineHeight,
          padding: `${padPx}px`,
        }}
      >
        {isExecutive ? (
          <div aria-hidden="true" className="mb-3 h-[3px] w-full" style={{ backgroundColor: accent }} />
        ) : null}

        <header
          style={{
            marginBottom: isCompact ? "8px" : "12px",
            paddingBottom: isCompact ? "6px" : "10px",
            borderBottom: isClassic || isExecutive ? `1px solid ${isExecutive ? "#d1d5db" : accent}` : undefined,
            borderLeft: isModern ? `3px solid ${accent}` : undefined,
            paddingLeft: isModern ? "10px" : undefined,
            textAlign: isClassic ? "center" : "left",
          }}
        >
          <div
            style={{
              fontWeight: 700,
              fontSize: `${(fontPx * (isCompact ? 1.8 : isExecutive ? 2.15 : 2)).toFixed(2)}px`,
              lineHeight: 1.15,
              letterSpacing: isExecutive ? "0.09em" : "0.01em",
              textTransform: isExecutive ? "uppercase" : "none",
              color: "#0f172a",
              marginBottom: "3px",
            }}
          >
            {basics.fullName.trim() || "Your Name"}
          </div>
          {basics.headline.trim() ? (
            <div
              style={{
                fontSize: `${(fontPx * 1.08).toFixed(2)}px`,
                fontStyle: isClassic ? "italic" : "normal",
                color: isModern ? accent : "#374151",
                marginBottom: "4px",
              }}
            >
              {basics.headline}
            </div>
          ) : null}
          {contacts.length > 0 ? (
            <div
              style={{
                fontSize: `${Math.max(9.5, fontPx - 1).toFixed(2)}px`,
                color: "#4b5563",
                wordBreak: "break-word",
              }}
            >
              {contacts.join("  |  ")}
            </div>
          ) : null}
        </header>

        <div
          style={{ display: "flex", flexDirection: "column", gap: isCompact ? "8px" : isExecutive ? "14px" : "11px" }}
        >
          {visibleSections.map((section) => {
            if (section === "summary") {
              if (!basics.summary.trim()) return null;
              return (
                <section key="summary">
                  <div style={sectionHeadingStyle}>{RESUME_SECTION_LABELS.summary}</div>
                  <p style={{ margin: 0, color: "#1f2937" }}>{basics.summary}</p>
                </section>
              );
            }

            if (section === "experience") {
              const entries = data.experience.filter(
                (exp) => exp.company.trim() || exp.role.trim() || exp.bullets.some((b) => b.trim()),
              );
              if (entries.length === 0) return null;
              return (
                <section key="experience">
                  <div style={sectionHeadingStyle}>{RESUME_SECTION_LABELS.experience}</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: isCompact ? "6px" : "9px" }}>
                    {entries.map((exp) => {
                      const dates = formatDateRange(exp.startDate, exp.endDate, exp.current);
                      const bullets = exp.bullets.map((b) => b.trim()).filter(Boolean);
                      return (
                        <div key={exp.id}>
                          <div className="flex items-baseline justify-between gap-2">
                            <strong style={{ color: "#111827" }}>{exp.role.trim() || exp.company.trim()}</strong>
                            {dates ? (
                              <span className="shrink-0" style={{ fontSize: "0.92em", color: "#4b5563" }}>
                                {dates}
                              </span>
                            ) : null}
                          </div>
                          {exp.role.trim() && (exp.company.trim() || exp.location.trim()) ? (
                            <div className="flex items-baseline justify-between gap-2" style={{ color: "#374151" }}>
                              <span style={{ fontStyle: "italic" }}>{exp.company.trim()}</span>
                              {exp.location.trim() ? (
                                <span className="shrink-0" style={{ fontSize: "0.92em", color: "#4b5563" }}>
                                  {exp.location.trim()}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                          {bullets.length > 0 ? (
                            <ul
                              style={{
                                margin: `${isCompact ? 2 : 3}px 0 0 0`,
                                paddingLeft: "16px",
                                listStyleType: "disc",
                                color: "#1f2937",
                              }}
                            >
                              {bullets.map((bullet, idx) => (
                                <li key={`${exp.id}-pb-${idx}`} style={{ marginBottom: isCompact ? "1.5px" : "2.5px" }}>
                                  {bullet}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            }

            if (section === "projects") {
              const entries = data.projects.filter(
                (proj) => proj.name.trim() || proj.role.trim() || proj.bullets.some((b) => b.trim()),
              );
              if (entries.length === 0) return null;
              return (
                <section key="projects">
                  <div style={sectionHeadingStyle}>{RESUME_SECTION_LABELS.projects}</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: isCompact ? "6px" : "8px" }}>
                    {entries.map((proj) => {
                      const bullets = proj.bullets.map((b) => b.trim()).filter(Boolean);
                      return (
                        <div key={proj.id}>
                          <div className="flex items-baseline justify-between gap-2">
                            <strong style={{ color: "#111827" }}>
                              {[proj.name.trim(), proj.role.trim()].filter(Boolean).join(" — ")}
                            </strong>
                            {proj.dates.trim() ? (
                              <span className="shrink-0" style={{ fontSize: "0.92em", color: "#4b5563" }}>
                                {proj.dates.trim()}
                              </span>
                            ) : null}
                          </div>
                          {proj.link.trim() ? (
                            <div style={{ fontSize: "0.92em", fontStyle: "italic", color: "#4b5563" }}>
                              {proj.link.trim()}
                            </div>
                          ) : null}
                          {bullets.length > 0 ? (
                            <ul
                              style={{
                                margin: `${isCompact ? 2 : 3}px 0 0 0`,
                                paddingLeft: "16px",
                                listStyleType: "disc",
                                color: "#1f2937",
                              }}
                            >
                              {bullets.map((bullet, idx) => (
                                <li
                                  key={`${proj.id}-pb-${idx}`}
                                  style={{ marginBottom: isCompact ? "1.5px" : "2.5px" }}
                                >
                                  {bullet}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            }

            if (section === "education") {
              const entries = data.education.filter(
                (edu) => edu.school.trim() || edu.degree.trim() || edu.field.trim(),
              );
              if (entries.length === 0) return null;
              return (
                <section key="education">
                  <div style={sectionHeadingStyle}>{RESUME_SECTION_LABELS.education}</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: isCompact ? "5px" : "7px" }}>
                    {entries.map((edu) => {
                      const degreeText = [edu.degree.trim(), edu.field.trim()].filter(Boolean).join(" in ");
                      const dates = formatDateRange(edu.startDate, edu.endDate);
                      return (
                        <div key={edu.id}>
                          <div className="flex items-baseline justify-between gap-2">
                            <strong style={{ color: "#111827" }}>{edu.school.trim() || degreeText}</strong>
                            {dates ? (
                              <span className="shrink-0" style={{ fontSize: "0.92em", color: "#4b5563" }}>
                                {dates}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex items-baseline justify-between gap-2" style={{ color: "#374151" }}>
                            <span style={{ fontStyle: "italic" }}>
                              {[edu.school.trim() ? degreeText : "", edu.gpa.trim() ? `GPA: ${edu.gpa.trim()}` : ""]
                                .filter(Boolean)
                                .join(" • ")}
                            </span>
                            {edu.location.trim() ? (
                              <span className="shrink-0" style={{ fontSize: "0.92em", color: "#4b5563" }}>
                                {edu.location.trim()}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            }

            if (section === "skills") {
              const groups = data.skillGroups
                .map((g) => ({ id: g.id, label: g.label.trim(), items: g.items.map((i) => i.trim()).filter(Boolean) }))
                .filter((g) => g.items.length > 0);
              if (groups.length === 0) return null;
              return (
                <section key="skills">
                  <div style={sectionHeadingStyle}>{RESUME_SECTION_LABELS.skills}</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: isCompact ? "2px" : "3px" }}>
                    {groups.map((group) => (
                      <div key={group.id}>
                        {group.label ? <strong>{group.label}: </strong> : null}
                        <span>{group.items.join(", ")}</span>
                      </div>
                    ))}
                  </div>
                </section>
              );
            }

            if (section === "certifications") {
              const entries = data.certifications.filter((c) => c.name.trim() || c.issuer.trim());
              if (entries.length === 0) return null;
              return (
                <section key="certifications">
                  <div style={sectionHeadingStyle}>{RESUME_SECTION_LABELS.certifications}</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: isCompact ? "2px" : "3px" }}>
                    {entries.map((cert) => (
                      <div key={cert.id} className="flex items-baseline justify-between gap-2">
                        <span>
                          <strong>{cert.name.trim()}</strong>
                          {cert.issuer.trim() ? ` — ${cert.issuer.trim()}` : ""}
                        </span>
                        {cert.date.trim() ? (
                          <span className="shrink-0" style={{ fontSize: "0.92em", color: "#4b5563" }}>
                            {cert.date.trim()}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </section>
              );
            }

            return null;
          })}
        </div>

        {fillPercent > 100 ? (
          <div
            aria-label="Estimated page 1 break"
            className="pointer-events-none mt-4 flex items-center gap-2 border-t border-dashed border-amber-500/80 pt-1 text-[11px] font-medium text-amber-700"
          >
            <span>Estimated page break — exported PDF flows cleanly onto page 2</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function ResumeBuilderPage({
  onTrackClick,
  embedded = false,
}: {
  onTrackClick: (item: string) => void;
  templates?: readonly DocumentTemplate[];
  embedded?: boolean;
}) {
  const { notify, confirm: confirmAction } = usePaperworkFeedback();
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const baseId = useId();

  const [data, setData] = useState<ResumeData>(() => {
    const saved = DataBridge.get<Partial<ResumeData> | null>(RESUME_STORAGE_KEY, null);
    return saved ? normalizeResumeData(saved) : structuredClone(SAMPLE_RESUME_DATA);
  });

  const [leftTab, setLeftTab] = useState<"content" | "design" | "ats">("content");
  const [previewMode, setPreviewMode] = useState<"visual" | "ats-text">("visual");
  const [mobilePane, setMobilePane] = useState<"edit" | "preview">("edit");
  const [jobDescription, setJobDescription] = useState("");
  const [expandedSections, setExpandedSections] = useState<Record<ResumeSectionKey, boolean>>({
    summary: true,
    experience: true,
    projects: false,
    education: false,
    skills: true,
    certifications: false,
  });
  const [importingPdf, setImportingPdf] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [copiedAts, setCopiedAts] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Debounced auto-save to Paperwork DataBridge (localStorage + synced storage)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      DataBridge.set(RESUME_STORAGE_KEY, data);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [data]);

  const atsAudit = auditResumeAts(data);
  const atsText = renderResumeAtsText(data);
  const jobMatch = analyzeJobMatch(data, jobDescription);
  const allExpanded = data.sectionOrder.every((section) => expandedSections[section]);

  function updateBasics<K extends keyof ResumeData["basics"]>(key: K, value: ResumeData["basics"][K]) {
    setData((prev) => ({ ...prev, basics: { ...prev.basics, [key]: value } }));
  }

  function updateStyle<K extends keyof ResumeData["style"]>(key: K, value: ResumeData["style"][K]) {
    setData((prev) => ({ ...prev, style: { ...prev.style, [key]: value } }));
  }

  function handleSectionDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setData((prev) => ({
      ...prev,
      sectionOrder: moveSectionById(prev.sectionOrder, active.id as ResumeSectionKey, over.id as ResumeSectionKey),
    }));
  }

  function toggleSectionVisibility(section: ResumeSectionKey) {
    setData((prev) => {
      const hidden = new Set(prev.hiddenSections);
      if (hidden.has(section)) hidden.delete(section);
      else hidden.add(section);
      return { ...prev, hiddenSections: [...hidden] };
    });
  }

  function toggleSectionExpand(section: ResumeSectionKey) {
    setExpandedSections((prev) => ({ ...prev, [section]: !prev[section] }));
  }

  function toggleAllSections() {
    const next = !allExpanded;
    setExpandedSections({
      summary: next,
      experience: next,
      projects: next,
      education: next,
      skills: next,
      certifications: next,
    });
  }

  async function handleImportPdfFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setImportingPdf(true);
    try {
      const { importResumeFromPdf } = await import("@/lib/paperwork/resumePdfImport");
      const result = await importResumeFromPdf(file);
      setData(result.data);
      setLeftTab("content");
      onTrackClick("resume_pdf_imported");
      const summary =
        result.importedSections.length > 0
          ? `Imported ${result.importedSections.join(", ")} from ${result.pageCount} page(s).`
          : `Extracted ${result.lineCount} line(s) from PDF — review and organize fields.`;
      notify(summary, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not read this PDF locally.";
      notify(message, "error");
    } finally {
      setImportingPdf(false);
    }
  }

  function handleExportJson() {
    const slug = (data.basics.fullName.trim() || "resume")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${slug || "resume"}-draft.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    onTrackClick("resume_json_exported");
    notify("Resume JSON draft exported.", "success");
  }

  async function handleImportJsonFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("JSON file does not contain a resume object.");
      }
      setData(normalizeResumeData(parsed));
      onTrackClick("resume_json_imported");
      notify("Resume JSON draft restored.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid resume JSON file.";
      notify(message, "error");
    }
  }

  async function handleLoadSample() {
    const ok = await confirmAction(
      "Load sample resume? This replaces your current resume draft with a realistic software engineer sample.",
    );
    if (!ok) return;
    setData(structuredClone(SAMPLE_RESUME_DATA));
    onTrackClick("resume_sample_loaded");
    notify("Sample resume loaded.", "success");
  }

  async function handleClearDraft() {
    const ok = await confirmAction(
      "Start from a blank resume? This clears all current fields in this browser draft. Export JSON first if you want a backup.",
    );
    if (!ok) return;
    setData(structuredClone(DEFAULT_RESUME_DATA));
    onTrackClick("resume_draft_cleared");
    notify("Started a blank resume draft.", "success");
  }

  async function handleDownloadPdf() {
    setDownloadingPdf(true);
    try {
      const [{ pdf }, { default: ResumePdfDocument }] = await Promise.all([
        import("@react-pdf/renderer"),
        import("./ResumePdfDocument"),
      ]);
      const blob = await pdf(<ResumePdfDocument data={data} />).toBlob();
      const url = URL.createObjectURL(blob);
      const slug = (data.basics.fullName.trim() || "resume")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const link = document.createElement("a");
      link.href = url;
      link.download = `${slug || "resume"}-ats.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      onTrackClick("resume_pdf_downloaded");
      notify("Selectable-text ATS PDF downloaded.", "success");
    } catch (error) {
      console.error("Failed to generate resume PDF", error);
      notify("Could not generate the PDF. Please try again.", "error");
    } finally {
      setDownloadingPdf(false);
    }
  }

  async function handleCopyAtsText() {
    try {
      await navigator.clipboard.writeText(atsText);
      setCopiedAts(true);
      notify("ATS plain-text stream copied to clipboard.", "success");
      window.setTimeout(() => setCopiedAts(false), 2000);
    } catch {
      notify("Clipboard copy was blocked by the browser.", "error");
    }
  }

  // Section item helpers
  function updateExperience(index: number, patch: Partial<ResumeExperience>) {
    setData((prev) => ({
      ...prev,
      experience: prev.experience.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  }

  function updateProject(index: number, patch: Partial<ResumeProject>) {
    setData((prev) => ({
      ...prev,
      projects: prev.projects.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  }

  function updateEducation(index: number, patch: Partial<ResumeEducation>) {
    setData((prev) => ({
      ...prev,
      education: prev.education.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  }

  function updateSkillGroup(index: number, patch: Partial<ResumeSkillGroup>) {
    setData((prev) => ({
      ...prev,
      skillGroups: prev.skillGroups.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  }

  function updateCertification(index: number, patch: Partial<ResumeCertification>) {
    setData((prev) => ({
      ...prev,
      certifications: prev.certifications.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  }

  function sectionCountLabel(section: ResumeSectionKey): string | undefined {
    switch (section) {
      case "summary":
        return data.basics.summary.trim() ? `${data.basics.summary.trim().split(/\s+/).length}w` : "Empty";
      case "experience":
        return `${data.experience.length}`;
      case "projects":
        return `${data.projects.length}`;
      case "education":
        return `${data.education.length}`;
      case "skills":
        return `${data.skillGroups.reduce((sum, g) => sum + g.items.filter(Boolean).length, 0)}`;
      case "certifications":
        return `${data.certifications.length}`;
    }
  }

  function renderSectionEditor(section: ResumeSectionKey) {
    if (section === "summary") {
      const words = data.basics.summary.trim() ? data.basics.summary.trim().split(/\s+/).length : 0;
      return (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`${baseId}-summary`}>Summary paragraph</Label>
            <Caption className="text-muted-foreground tabular-nums">{words} words · target 25–75</Caption>
          </div>
          <Textarea
            className="min-h-[72px] py-2 text-xs leading-relaxed"
            id={`${baseId}-summary`}
            onChange={(e) => updateBasics("summary", e.target.value)}
            placeholder="Summarize your years of experience, core domain, and 1–2 headline outcomes."
            rows={3}
            value={data.basics.summary}
          />
        </div>
      );
    }

    if (section === "experience") {
      return (
        <div className="space-y-2.5">
          <div className="divide-y divide-border/80">
            {data.experience.map((exp, idx) => (
              <div key={exp.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <Caption className="truncate font-semibold text-foreground">
                    {exp.role.trim() || exp.company.trim() || `Role ${idx + 1}`}
                  </Caption>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconTooltipButton
                      disabled={idx === 0}
                      label="Move role up"
                      onClick={() =>
                        setData((prev) => ({ ...prev, experience: moveArrayItem(prev.experience, idx, -1) }))
                      }
                    >
                      <ArrowUp aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                    <IconTooltipButton
                      disabled={idx === data.experience.length - 1}
                      label="Move role down"
                      onClick={() =>
                        setData((prev) => ({ ...prev, experience: moveArrayItem(prev.experience, idx, 1) }))
                      }
                    >
                      <ArrowDown aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                    <IconTooltipButton
                      label="Remove role"
                      onClick={() =>
                        setData((prev) => ({
                          ...prev,
                          experience: prev.experience.filter((_, i) => i !== idx),
                        }))
                      }
                      variant="danger-subtle"
                    >
                      <Trash2 aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-exp-role-${exp.id}`}>Job title</Label>
                    <Input
                      id={`${baseId}-exp-role-${exp.id}`}
                      onChange={(e) => updateExperience(idx, { role: e.target.value })}
                      placeholder="Senior Software Engineer"
                      size="sm"
                      value={exp.role}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-exp-company-${exp.id}`}>Company</Label>
                    <Input
                      id={`${baseId}-exp-company-${exp.id}`}
                      onChange={(e) => updateExperience(idx, { company: e.target.value })}
                      placeholder="Acme Corp"
                      size="sm"
                      value={exp.company}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-exp-loc-${exp.id}`}>Location</Label>
                    <Input
                      id={`${baseId}-exp-loc-${exp.id}`}
                      onChange={(e) => updateExperience(idx, { location: e.target.value })}
                      placeholder="San Francisco, CA"
                      size="sm"
                      value={exp.location}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-exp-start-${exp.id}`}>Start</Label>
                    <Input
                      id={`${baseId}-exp-start-${exp.id}`}
                      onChange={(e) => updateExperience(idx, { startDate: e.target.value })}
                      placeholder="Mar 2022"
                      size="sm"
                      value={exp.startDate}
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <Label htmlFor={`${baseId}-exp-end-${exp.id}`}>End</Label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                        <CheckboxControl
                          checked={exp.current}
                          onCheckedChange={(checked) =>
                            updateExperience(idx, { current: Boolean(checked), endDate: checked ? "Present" : "" })
                          }
                        />
                        <span>Current</span>
                      </label>
                    </div>
                    <Input
                      disabled={exp.current}
                      id={`${baseId}-exp-end-${exp.id}`}
                      onChange={(e) => updateExperience(idx, { endDate: e.target.value })}
                      placeholder={exp.current ? "Present" : "Feb 2024"}
                      size="sm"
                      value={exp.current ? "Present" : exp.endDate}
                    />
                  </div>
                </div>

                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center justify-between">
                    <Label>Impact bullets</Label>
                    <Button
                      onClick={() => updateExperience(idx, { bullets: [...exp.bullets, ""] })}
                      size="xs"
                      type="button"
                      variant="secondary"
                    >
                      <Plus aria-hidden="true" className="size-3" />
                      Add bullet
                    </Button>
                  </div>
                  {exp.bullets.map((bullet, bIdx) => (
                    <div key={`${exp.id}-b-${bIdx}`} className="flex items-start gap-1.5">
                      <Textarea
                        aria-label={`Experience ${idx + 1} bullet ${bIdx + 1}`}
                        className="min-h-[46px] py-1.5 text-xs leading-snug"
                        onChange={(e) => {
                          const next = [...exp.bullets];
                          next[bIdx] = e.target.value;
                          updateExperience(idx, { bullets: next });
                        }}
                        placeholder="Led X using Y, resulting in Z% measurable improvement..."
                        rows={2}
                        value={bullet}
                      />
                      <IconTooltipButton
                        disabled={exp.bullets.length <= 1 && !bullet}
                        label="Delete bullet"
                        onClick={() => {
                          const next = exp.bullets.filter((_, i) => i !== bIdx);
                          updateExperience(idx, { bullets: next.length ? next : [""] });
                        }}
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                      </IconTooltipButton>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <Button
            className="w-full"
            onClick={() =>
              setData((prev) => ({
                ...prev,
                experience: [
                  ...prev.experience,
                  {
                    id: makeId("exp"),
                    company: "",
                    role: "",
                    location: "",
                    startDate: "",
                    endDate: "",
                    current: false,
                    bullets: [""],
                  },
                ],
              }))
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add work experience
          </Button>
        </div>
      );
    }

    if (section === "projects") {
      return (
        <div className="space-y-2.5">
          <div className="divide-y divide-border/80">
            {data.projects.map((proj, idx) => (
              <div key={proj.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <Caption className="truncate font-semibold text-foreground">
                    {proj.name.trim() || `Project ${idx + 1}`}
                  </Caption>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconTooltipButton
                      disabled={idx === 0}
                      label="Move project up"
                      onClick={() => setData((prev) => ({ ...prev, projects: moveArrayItem(prev.projects, idx, -1) }))}
                    >
                      <ArrowUp aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                    <IconTooltipButton
                      disabled={idx === data.projects.length - 1}
                      label="Move project down"
                      onClick={() => setData((prev) => ({ ...prev, projects: moveArrayItem(prev.projects, idx, 1) }))}
                    >
                      <ArrowDown aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                    <IconTooltipButton
                      label="Remove project"
                      onClick={() =>
                        setData((prev) => ({ ...prev, projects: prev.projects.filter((_, i) => i !== idx) }))
                      }
                      variant="danger-subtle"
                    >
                      <Trash2 aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-proj-name-${proj.id}`}>Project name</Label>
                    <Input
                      id={`${baseId}-proj-name-${proj.id}`}
                      onChange={(e) => updateProject(idx, { name: e.target.value })}
                      placeholder="QueryLens SQL Profiler"
                      size="sm"
                      value={proj.name}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-proj-role-${proj.id}`}>Role</Label>
                    <Input
                      id={`${baseId}-proj-role-${proj.id}`}
                      onChange={(e) => updateProject(idx, { role: e.target.value })}
                      placeholder="Creator & Maintainer"
                      size="sm"
                      value={proj.role}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-3">
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor={`${baseId}-proj-link-${proj.id}`}>URL / Repo</Label>
                    <Input
                      id={`${baseId}-proj-link-${proj.id}`}
                      onChange={(e) => updateProject(idx, { link: e.target.value })}
                      placeholder="github.com/you/project"
                      size="sm"
                      value={proj.link}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-proj-dates-${proj.id}`}>Dates</Label>
                    <Input
                      id={`${baseId}-proj-dates-${proj.id}`}
                      onChange={(e) => updateProject(idx, { dates: e.target.value })}
                      placeholder="2024 – Present"
                      size="sm"
                      value={proj.dates}
                    />
                  </div>
                </div>

                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center justify-between">
                    <Label>Highlights</Label>
                    <Button
                      onClick={() => updateProject(idx, { bullets: [...proj.bullets, ""] })}
                      size="xs"
                      type="button"
                      variant="secondary"
                    >
                      <Plus aria-hidden="true" className="size-3" />
                      Add bullet
                    </Button>
                  </div>
                  {proj.bullets.map((bullet, bIdx) => (
                    <div key={`${proj.id}-b-${bIdx}`} className="flex items-start gap-1.5">
                      <Textarea
                        aria-label={`Project ${idx + 1} bullet ${bIdx + 1}`}
                        className="min-h-[46px] py-1.5 text-xs leading-snug"
                        onChange={(e) => {
                          const next = [...proj.bullets];
                          next[bIdx] = e.target.value;
                          updateProject(idx, { bullets: next });
                        }}
                        placeholder="Built feature or tool and quantified adoption or performance..."
                        rows={2}
                        value={bullet}
                      />
                      <IconTooltipButton
                        label="Delete project bullet"
                        onClick={() => {
                          const next = proj.bullets.filter((_, i) => i !== bIdx);
                          updateProject(idx, { bullets: next.length ? next : [""] });
                        }}
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                      </IconTooltipButton>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <Button
            className="w-full"
            onClick={() =>
              setData((prev) => ({
                ...prev,
                projects: [
                  ...prev.projects,
                  { id: makeId("proj"), name: "", role: "", link: "", dates: "", bullets: [""] },
                ],
              }))
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add project
          </Button>
        </div>
      );
    }

    if (section === "education") {
      return (
        <div className="space-y-2.5">
          <div className="divide-y divide-border/80">
            {data.education.map((edu, idx) => (
              <div key={edu.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <Caption className="truncate font-semibold text-foreground">
                    {edu.school.trim() || `Education ${idx + 1}`}
                  </Caption>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconTooltipButton
                      disabled={idx === 0}
                      label="Move education up"
                      onClick={() =>
                        setData((prev) => ({ ...prev, education: moveArrayItem(prev.education, idx, -1) }))
                      }
                    >
                      <ArrowUp aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                    <IconTooltipButton
                      disabled={idx === data.education.length - 1}
                      label="Move education down"
                      onClick={() => setData((prev) => ({ ...prev, education: moveArrayItem(prev.education, idx, 1) }))}
                    >
                      <ArrowDown aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                    <IconTooltipButton
                      label="Remove education"
                      onClick={() =>
                        setData((prev) => ({ ...prev, education: prev.education.filter((_, i) => i !== idx) }))
                      }
                      variant="danger-subtle"
                    >
                      <Trash2 aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                  </div>
                </div>

                <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-3">
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor={`${baseId}-edu-school-${edu.id}`}>Institution</Label>
                    <Input
                      id={`${baseId}-edu-school-${edu.id}`}
                      onChange={(e) => updateEducation(idx, { school: e.target.value })}
                      placeholder="University of Washington"
                      size="sm"
                      value={edu.school}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-edu-loc-${edu.id}`}>Location</Label>
                    <Input
                      id={`${baseId}-edu-loc-${edu.id}`}
                      onChange={(e) => updateEducation(idx, { location: e.target.value })}
                      placeholder="Seattle, WA"
                      size="sm"
                      value={edu.location}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-edu-degree-${edu.id}`}>Degree</Label>
                    <Input
                      id={`${baseId}-edu-degree-${edu.id}`}
                      onChange={(e) => updateEducation(idx, { degree: e.target.value })}
                      placeholder="B.S."
                      size="sm"
                      value={edu.degree}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-edu-field-${edu.id}`}>Field of study</Label>
                    <Input
                      id={`${baseId}-edu-field-${edu.id}`}
                      onChange={(e) => updateEducation(idx, { field: e.target.value })}
                      placeholder="Computer Science"
                      size="sm"
                      value={edu.field}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-edu-gpa-${edu.id}`}>GPA (optional)</Label>
                    <Input
                      id={`${baseId}-edu-gpa-${edu.id}`}
                      onChange={(e) => updateEducation(idx, { gpa: e.target.value })}
                      placeholder="3.85 / 4.0"
                      size="sm"
                      value={edu.gpa}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-edu-start-${edu.id}`}>Start</Label>
                    <Input
                      id={`${baseId}-edu-start-${edu.id}`}
                      onChange={(e) => updateEducation(idx, { startDate: e.target.value })}
                      placeholder="Sep 2015"
                      size="sm"
                      value={edu.startDate}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-edu-end-${edu.id}`}>Graduation / End</Label>
                    <Input
                      id={`${baseId}-edu-end-${edu.id}`}
                      onChange={(e) => updateEducation(idx, { endDate: e.target.value })}
                      placeholder="Jun 2019"
                      size="sm"
                      value={edu.endDate}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <Button
            className="w-full"
            onClick={() =>
              setData((prev) => ({
                ...prev,
                education: [
                  ...prev.education,
                  {
                    id: makeId("edu"),
                    school: "",
                    degree: "",
                    field: "",
                    location: "",
                    startDate: "",
                    endDate: "",
                    gpa: "",
                  },
                ],
              }))
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add education
          </Button>
        </div>
      );
    }

    if (section === "skills") {
      return (
        <div className="space-y-2.5">
          <div className="divide-y divide-border/80">
            {data.skillGroups.map((group, idx) => (
              <div
                key={group.id}
                className="grid grid-cols-1 items-end gap-2 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,148px)_minmax(0,1fr)_auto]"
              >
                <div className="space-y-1">
                  <Label className={idx > 0 ? "sm:sr-only" : undefined} htmlFor={`${baseId}-skill-label-${group.id}`}>
                    Category
                  </Label>
                  <Input
                    id={`${baseId}-skill-label-${group.id}`}
                    onChange={(e) => updateSkillGroup(idx, { label: e.target.value })}
                    placeholder="Languages"
                    size="sm"
                    value={group.label}
                  />
                </div>
                <div className="space-y-1">
                  <Label className={idx > 0 ? "sm:sr-only" : undefined} htmlFor={`${baseId}-skill-items-${group.id}`}>
                    Skills (comma-separated)
                  </Label>
                  <Input
                    id={`${baseId}-skill-items-${group.id}`}
                    onChange={(e) =>
                      updateSkillGroup(idx, {
                        items: e.target.value
                          .split(",")
                          .map((item) => item.trim())
                          .filter((item, index, arr) => item.length > 0 || index === arr.length - 1),
                      })
                    }
                    placeholder="TypeScript, React, PostgreSQL, AWS"
                    size="sm"
                    value={group.items.join(", ")}
                  />
                </div>
                <div className="flex items-center justify-end gap-0.5">
                  <IconTooltipButton
                    disabled={idx === 0}
                    label="Move skill group up"
                    onClick={() =>
                      setData((prev) => ({ ...prev, skillGroups: moveArrayItem(prev.skillGroups, idx, -1) }))
                    }
                  >
                    <ArrowUp aria-hidden="true" className="size-3.5" />
                  </IconTooltipButton>
                  <IconTooltipButton
                    disabled={idx === data.skillGroups.length - 1}
                    label="Move skill group down"
                    onClick={() =>
                      setData((prev) => ({ ...prev, skillGroups: moveArrayItem(prev.skillGroups, idx, 1) }))
                    }
                  >
                    <ArrowDown aria-hidden="true" className="size-3.5" />
                  </IconTooltipButton>
                  <IconTooltipButton
                    label="Remove skill group"
                    onClick={() =>
                      setData((prev) => ({ ...prev, skillGroups: prev.skillGroups.filter((_, i) => i !== idx) }))
                    }
                    variant="danger-subtle"
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                  </IconTooltipButton>
                </div>
              </div>
            ))}
          </div>

          <Button
            className="w-full"
            onClick={() =>
              setData((prev) => ({
                ...prev,
                skillGroups: [...prev.skillGroups, { id: makeId("skill"), label: "", items: [] }],
              }))
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add skill group
          </Button>
        </div>
      );
    }

    if (section === "certifications") {
      return (
        <div className="space-y-2.5">
          <div className="divide-y divide-border/80">
            {data.certifications.map((cert, idx) => (
              <div key={cert.id} className="space-y-2 py-2.5 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <Caption className="truncate font-semibold text-foreground">
                    {cert.name.trim() || `Certification ${idx + 1}`}
                  </Caption>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconTooltipButton
                      disabled={idx === 0}
                      label="Move certification up"
                      onClick={() =>
                        setData((prev) => ({
                          ...prev,
                          certifications: moveArrayItem(prev.certifications, idx, -1),
                        }))
                      }
                    >
                      <ArrowUp aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                    <IconTooltipButton
                      disabled={idx === data.certifications.length - 1}
                      label="Move certification down"
                      onClick={() =>
                        setData((prev) => ({
                          ...prev,
                          certifications: moveArrayItem(prev.certifications, idx, 1),
                        }))
                      }
                    >
                      <ArrowDown aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                    <IconTooltipButton
                      label="Remove certification"
                      onClick={() =>
                        setData((prev) => ({
                          ...prev,
                          certifications: prev.certifications.filter((_, i) => i !== idx),
                        }))
                      }
                      variant="danger-subtle"
                    >
                      <Trash2 aria-hidden="true" className="size-3.5" />
                    </IconTooltipButton>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_88px]">
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-cert-name-${cert.id}`}>Certification name</Label>
                    <Input
                      id={`${baseId}-cert-name-${cert.id}`}
                      onChange={(e) => updateCertification(idx, { name: e.target.value })}
                      placeholder="AWS Solutions Architect"
                      size="sm"
                      value={cert.name}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-cert-issuer-${cert.id}`}>Issuer</Label>
                    <Input
                      id={`${baseId}-cert-issuer-${cert.id}`}
                      onChange={(e) => updateCertification(idx, { issuer: e.target.value })}
                      placeholder="Amazon Web Services"
                      size="sm"
                      value={cert.issuer}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${baseId}-cert-date-${cert.id}`}>Year</Label>
                    <Input
                      id={`${baseId}-cert-date-${cert.id}`}
                      onChange={(e) => updateCertification(idx, { date: e.target.value })}
                      placeholder="2024"
                      size="sm"
                      value={cert.date}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <Button
            className="w-full"
            onClick={() =>
              setData((prev) => ({
                ...prev,
                certifications: [...prev.certifications, { id: makeId("cert"), name: "", issuer: "", date: "" }],
              }))
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add certification
          </Button>
        </div>
      );
    }

    return null;
  }

  const toolbarActions = (
    <TooltipProvider>
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          ref={pdfInputRef}
          accept=".pdf,application/pdf"
          className="sr-only"
          onChange={(e) => void handleImportPdfFile(e)}
          type="file"
        />
        <input
          ref={jsonInputRef}
          accept=".json,application/json"
          className="sr-only"
          onChange={(e) => void handleImportJsonFile(e)}
          type="file"
        />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              loading={importingPdf}
              onClick={() => pdfInputRef.current?.click()}
              size="sm"
              type="button"
              variant="secondary"
            >
              <FileUp aria-hidden="true" className="size-3.5" />
              {importingPdf ? "Reading PDF…" : "Import PDF"}
            </Button>
          </TooltipTrigger>
          <TooltipContent>Extract sections locally from an existing PDF resume</TooltipContent>
        </Tooltip>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" type="button" variant="secondary">
              <FileJson aria-hidden="true" className="size-3.5" />
              Draft
              <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" size="sm">
            <DropdownMenuItem onSelect={() => void handleLoadSample()}>
              <Sparkles aria-hidden="true" />
              Load sample resume
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={handleExportJson}>
              <FileJson aria-hidden="true" />
              Export JSON backup
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => jsonInputRef.current?.click()}>
              <Upload aria-hidden="true" />
              Import JSON draft
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive"
              onSelect={() => void handleClearDraft()}
            >
              <RotateCcw aria-hidden="true" />
              Start blank resume
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <ToolActionButton action="download" disabled={downloadingPdf} onClick={() => void handleDownloadPdf()}>
          {downloadingPdf ? "Generating PDF…" : "Download PDF"}
        </ToolActionButton>
      </div>
    </TooltipProvider>
  );

  const scoreVariant = atsAudit.score >= 80 ? "success" : atsAudit.score >= 55 ? "warning" : "danger";
  const pageFitVariant =
    atsAudit.pageFit.status === "fits-one-page"
      ? "success"
      : atsAudit.pageFit.status === "near-overflow"
        ? "warning"
        : "info";

  return (
    <TooltipProvider>
      <div
        className={
          embedded
            ? "flex min-w-0 flex-col lg:h-full lg:overflow-hidden"
            : "mx-auto flex w-full max-w-7xl flex-col px-4 py-6 sm:px-6 lg:px-8"
        }
        id="resume-builder-wrapper"
      >
        <PaperworkToolHeader
          actions={toolbarActions}
          description="Build an ATS-friendly single-column resume with live checks, offline job-description matching, and selectable-text PDF export."
          embedded={embedded}
          title="ATS Resume & CV Builder"
        />

        <div className="border-b border-border bg-card px-3 py-2 lg:hidden">
          <PaperworkMobileTabs onValueChange={(value) => setMobilePane(value as "edit" | "preview")} value={mobilePane}>
            <TabsList className="grid w-full grid-cols-2" variant="segmented">
              <TabsTrigger className="py-1.5 text-xs" value="edit">
                Editor & ATS
              </TabsTrigger>
              <TabsTrigger className="py-1.5 text-xs" value="preview">
                Preview ({atsAudit.score}/100)
              </TabsTrigger>
            </TabsList>
          </PaperworkMobileTabs>
        </div>

        <WorkbenchPanes
          className={`grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] xl:grid-cols-[minmax(0,580px)_minmax(0,1fr)] lg:divide-x lg:divide-border ${
            embedded ? "" : "overflow-hidden rounded-xl border border-border bg-card"
          }`}
          singlePaneDisplay="flex"
        >
          {/* Left Pane: Content / Design / ATS & JD Match */}
          <div className={`min-h-0 min-w-0 flex-col bg-card ${mobilePane === "preview" ? "hidden lg:flex" : "flex"}`}>
            <Tabs
              className="flex min-h-0 flex-1 flex-col gap-0"
              onValueChange={(value) => setLeftTab(value as "content" | "design" | "ats")}
              value={leftTab}
            >
              <WorkspacePanelHeader className="bg-card px-2">
                <TabsList className="grid h-[50px] w-full grid-cols-3 border-b-0 bg-transparent" variant="line">
                  <TabsTrigger className="h-[50px] px-2 py-0 text-xs sm:text-[13px]" value="content">
                    <FileText aria-hidden="true" className="size-3.5" />
                    Content
                  </TabsTrigger>
                  <TabsTrigger className="h-[50px] px-2 py-0 text-xs sm:text-[13px]" value="design">
                    <Palette aria-hidden="true" className="size-3.5" />
                    Design
                  </TabsTrigger>
                  <TabsTrigger className="h-[50px] px-2 py-0 text-xs sm:text-[13px]" value="ats">
                    <ShieldCheck aria-hidden="true" className="size-3.5" />
                    <span>ATS</span>
                    <Badge className="ml-0.5 rounded-md px-1.5 py-0 text-[10px] tabular-nums" variant="secondary">
                      {atsAudit.score}
                    </Badge>
                  </TabsTrigger>
                </TabsList>
              </WorkspacePanelHeader>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {/* Tab 1: Content */}
                <TabsContent className="m-0" value="content">
                  <section className="space-y-2.5 border-b border-border px-3.5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <H3 className="text-[13px] font-semibold">Contact & Header</H3>
                      <Caption className="text-muted-foreground">Parsed first by ATS</Caption>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor={`${baseId}-fullName`}>Full name</Label>
                        <Input
                          id={`${baseId}-fullName`}
                          onChange={(e) => updateBasics("fullName", e.target.value)}
                          placeholder="Maya Chen"
                          size="sm"
                          value={data.basics.fullName}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${baseId}-headline`}>Target headline</Label>
                        <Input
                          id={`${baseId}-headline`}
                          onChange={(e) => updateBasics("headline", e.target.value)}
                          placeholder="Senior Full-Stack Engineer"
                          size="sm"
                          value={data.basics.headline}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor={`${baseId}-email`}>Email</Label>
                        <Input
                          id={`${baseId}-email`}
                          onChange={(e) => updateBasics("email", e.target.value)}
                          placeholder="you@example.com"
                          size="sm"
                          type="email"
                          value={data.basics.email}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${baseId}-phone`}>Phone</Label>
                        <Input
                          id={`${baseId}-phone`}
                          onChange={(e) => updateBasics("phone", e.target.value)}
                          placeholder="(415) 555-0194"
                          size="sm"
                          value={data.basics.phone}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${baseId}-location`}>Location</Label>
                        <Input
                          id={`${baseId}-location`}
                          onChange={(e) => updateBasics("location", e.target.value)}
                          placeholder="San Francisco, CA"
                          size="sm"
                          value={data.basics.location}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor={`${baseId}-website`}>Website</Label>
                        <Input
                          id={`${baseId}-website`}
                          onChange={(e) => updateBasics("website", e.target.value)}
                          placeholder="yourname.dev"
                          size="sm"
                          value={data.basics.website}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${baseId}-linkedin`}>LinkedIn</Label>
                        <Input
                          id={`${baseId}-linkedin`}
                          onChange={(e) => updateBasics("linkedin", e.target.value)}
                          placeholder="linkedin.com/in/yourname"
                          size="sm"
                          value={data.basics.linkedin}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${baseId}-github`}>GitHub</Label>
                        <Input
                          id={`${baseId}-github`}
                          onChange={(e) => updateBasics("github", e.target.value)}
                          placeholder="github.com/yourname"
                          size="sm"
                          value={data.basics.github}
                        />
                      </div>
                    </div>
                  </section>

                  <div>
                    <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/35 px-3.5 py-1.5">
                      <Overline>Sections · Drag to reorder</Overline>
                      <div className="flex items-center gap-2.5">
                        <Caption className="text-muted-foreground tabular-nums">
                          {data.sectionOrder.length - data.hiddenSections.length}/{data.sectionOrder.length} visible
                        </Caption>
                        <button
                          className="rounded-sm font-sans text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={toggleAllSections}
                          type="button"
                        >
                          {allExpanded ? "Collapse all" : "Expand all"}
                        </button>
                      </div>
                    </div>

                    <DndContext
                      collisionDetection={closestCenter}
                      id={`${baseId}-sections-dnd`}
                      onDragEnd={handleSectionDragEnd}
                      sensors={sensors}
                    >
                      <SortableContext items={data.sectionOrder} strategy={verticalListSortingStrategy}>
                        <div>
                          {data.sectionOrder.map((section) => (
                            <SortableSectionRow
                              countLabel={sectionCountLabel(section)}
                              expanded={expandedSections[section]}
                              hidden={data.hiddenSections.includes(section)}
                              key={section}
                              onToggleExpand={() => toggleSectionExpand(section)}
                              onToggleVisibility={() => toggleSectionVisibility(section)}
                              section={section}
                            >
                              {renderSectionEditor(section)}
                            </SortableSectionRow>
                          ))}
                        </div>
                      </SortableContext>
                    </DndContext>
                  </div>
                </TabsContent>

                {/* Tab 2: Design */}
                <TabsContent className="m-0 divide-y divide-border" value="design">
                  <section className="space-y-2.5 px-3.5 py-3">
                    <div>
                      <H3 className="text-[13px] font-semibold">ATS-Safe Template</H3>
                      <Caption className="text-muted-foreground">
                        Single-column layouts with selectable vector text so ATS parsers read top-to-bottom cleanly.
                      </Caption>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {TEMPLATE_OPTIONS.map((tpl) => {
                        const active = data.style.template === tpl.id;
                        return (
                          <button
                            aria-pressed={active}
                            className={`rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              active
                                ? "border-primary bg-accent/60 ring-1 ring-primary/25"
                                : "border-border bg-card hover:border-primary/40 hover:bg-muted/30"
                            }`}
                            key={tpl.id}
                            onClick={() => updateStyle("template", tpl.id)}
                            type="button"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-semibold text-foreground">{tpl.name}</span>
                              {active ? <Check aria-hidden="true" className="size-3.5 text-primary" /> : null}
                            </div>
                            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{tpl.summary}</p>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <section className="space-y-3 px-3.5 py-3">
                    <H3 className="text-[13px] font-semibold">Page & Typography</H3>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor={`${baseId}-pageSize`}>Paper size</Label>
                        <Select
                          id={`${baseId}-pageSize`}
                          onChange={(e) => updateStyle("pageSize", e.target.value as ResumePageSize)}
                          size="sm"
                          value={data.style.pageSize}
                        >
                          <option value="LETTER">US Letter (8.5 × 11 in)</option>
                          <option value="A4">A4 (210 × 297 mm)</option>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${baseId}-fontFamily`}>Standard PDF font</Label>
                        <Select
                          id={`${baseId}-fontFamily`}
                          onChange={(e) => updateStyle("fontFamily", e.target.value as ResumeFontFamily)}
                          size="sm"
                          value={data.style.fontFamily}
                        >
                          <option value="Helvetica">Helvetica (Sans-serif)</option>
                          <option value="Times-Roman">Times New Roman (Serif)</option>
                          <option value="Courier">Courier (Monospace)</option>
                        </Select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 pt-0.5 sm:grid-cols-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <Label htmlFor={`${baseId}-fontSize`}>Font size</Label>
                          <Caption className="font-mono text-foreground tabular-nums">
                            {data.style.fontSize.toFixed(1)}pt
                          </Caption>
                        </div>
                        <input
                          className="h-2 w-full cursor-pointer accent-primary"
                          id={`${baseId}-fontSize`}
                          max={12}
                          min={8.5}
                          onChange={(e) => updateStyle("fontSize", Number(e.target.value))}
                          step={0.5}
                          type="range"
                          value={data.style.fontSize}
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <Label htmlFor={`${baseId}-lineHeight`}>Line height</Label>
                          <Caption className="font-mono text-foreground tabular-nums">
                            {data.style.lineHeight.toFixed(2)}×
                          </Caption>
                        </div>
                        <input
                          className="h-2 w-full cursor-pointer accent-primary"
                          id={`${baseId}-lineHeight`}
                          max={1.6}
                          min={1.15}
                          onChange={(e) => updateStyle("lineHeight", Number(e.target.value))}
                          step={0.05}
                          type="range"
                          value={data.style.lineHeight}
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <Label htmlFor={`${baseId}-margin`}>Margins</Label>
                          <Caption className="font-mono text-foreground tabular-nums">{data.style.margin}pt</Caption>
                        </div>
                        <input
                          className="h-2 w-full cursor-pointer accent-primary"
                          id={`${baseId}-margin`}
                          max={60}
                          min={24}
                          onChange={(e) => updateStyle("margin", Number(e.target.value))}
                          step={2}
                          type="range"
                          value={data.style.margin}
                        />
                      </div>
                    </div>
                  </section>

                  <section className="space-y-2.5 px-3.5 py-3">
                    <ColorControl
                      compact
                      label="Accent color"
                      layout="inline"
                      onChange={(next) => updateStyle("accentColor", next)}
                      value={data.style.accentColor}
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {ACCENT_PRESETS.map((preset) => (
                        <Button
                          key={preset.value}
                          onClick={() => updateStyle("accentColor", preset.value)}
                          size="xs"
                          type="button"
                          variant={data.style.accentColor.toLowerCase() === preset.value ? "default" : "secondary"}
                        >
                          <span
                            aria-hidden="true"
                            className="size-2.5 rounded-[3px] border border-black/15"
                            style={{ backgroundColor: preset.value }}
                          />
                          {preset.label}
                        </Button>
                      ))}
                    </div>
                  </section>

                  <section className="space-y-2 px-3.5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <H4 className="text-xs font-semibold">Live Page-Fit Estimate</H4>
                      <StatusBadge variant={pageFitVariant}>
                        {atsAudit.pageFit.estimatedPages} page{atsAudit.pageFit.estimatedPages === 1 ? "" : "s"} ·{" "}
                        {atsAudit.pageFit.fillPercent}%
                      </StatusBadge>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-sm bg-muted">
                      <div
                        className={`h-full transition-all ${
                          atsAudit.pageFit.status === "fits-one-page"
                            ? "bg-emerald-600"
                            : atsAudit.pageFit.status === "near-overflow"
                              ? "bg-amber-500"
                              : "bg-primary"
                        }`}
                        style={{ width: `${Math.min(100, atsAudit.pageFit.fillPercent)}%` }}
                      />
                    </div>
                    <Caption className="text-muted-foreground">{atsAudit.pageFit.summary}</Caption>
                  </section>
                </TabsContent>

                {/* Tab 3: ATS & JD Match */}
                <TabsContent className="m-0 divide-y divide-border" value="ats">
                  <section className="px-3.5 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Overline>Structural ATS Score</Overline>
                        <div className="mt-0.5 flex items-baseline gap-2">
                          <span className="text-xl font-bold text-foreground tabular-nums">{atsAudit.score}</span>
                          <span className="text-xs text-muted-foreground">/ 100</span>
                          <StatusBadge variant={scoreVariant}>{atsAudit.grade}</StatusBadge>
                        </div>
                      </div>
                      <StatusBadge variant={pageFitVariant}>
                        {atsAudit.pageFit.estimatedPages}p ({atsAudit.pageFit.fillPercent}%)
                      </StatusBadge>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{atsAudit.summary}</p>

                    <div className="mt-2.5 divide-y divide-border/70 border-t border-border">
                      {atsAudit.checks.map((check) => (
                        <div className="flex items-start justify-between gap-2 py-2 last:pb-0" key={check.id}>
                          <div className="flex min-w-0 items-start gap-2">
                            {check.status === "pass" ? (
                              <CheckCircle2 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                            ) : check.status === "warning" ? (
                              <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
                            ) : (
                              <XCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-foreground">{check.label}</div>
                              <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{check.detail}</p>
                              {check.suggestion ? (
                                <p className="mt-0.5 text-[11px] font-medium leading-snug text-foreground">
                                  Tip: {check.suggestion}
                                </p>
                              ) : null}
                            </div>
                          </div>
                          <Caption className="shrink-0 font-mono text-muted-foreground tabular-nums">
                            {check.points}/{check.maxPoints}
                          </Caption>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="space-y-2.5 px-3.5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <H3 className="text-[13px] font-semibold">Offline Job Description Matcher</H3>
                        <Caption className="text-muted-foreground">
                          Paste a job posting to compare role keywords locally.
                        </Caption>
                      </div>
                      {jobMatch.totalKeywords > 0 ? (
                        <StatusBadge
                          variant={
                            jobMatch.matchPercent >= 70 ? "success" : jobMatch.matchPercent >= 40 ? "warning" : "danger"
                          }
                        >
                          {jobMatch.matchPercent}% match
                        </StatusBadge>
                      ) : null}
                    </div>

                    <Textarea
                      aria-label="Target job description"
                      className="min-h-[84px] py-2 text-xs leading-relaxed"
                      onChange={(e) => setJobDescription(e.target.value)}
                      placeholder="Paste a job description here (e.g., 'Seeking a Senior TypeScript & React engineer with PostgreSQL, Redis, GraphQL, AWS, Terraform, and Playwright experience...')"
                      rows={4}
                      value={jobDescription}
                    />

                    {jobMatch.totalKeywords > 0 ? (
                      <div className="space-y-2.5">
                        <div className="space-y-1">
                          <Caption className="font-semibold text-emerald-700">
                            Matched ({jobMatch.matchedKeywords.length}/{jobMatch.totalKeywords})
                          </Caption>
                          {jobMatch.matchedKeywords.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {jobMatch.matchedKeywords.map((kw) => (
                                <Badge
                                  className="rounded-md border-emerald-200 bg-emerald-50 text-emerald-800"
                                  key={kw}
                                  variant="outline"
                                >
                                  {kw}
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <Caption className="text-muted-foreground">No extracted keywords matched yet.</Caption>
                          )}
                        </div>

                        <div className="space-y-1">
                          <Caption className="font-semibold text-amber-800">
                            Missing ({jobMatch.missingKeywords.length})
                          </Caption>
                          {jobMatch.missingKeywords.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {jobMatch.missingKeywords.map((kw) => (
                                <Badge
                                  className="rounded-md border-amber-200 bg-amber-50 text-amber-900"
                                  key={kw}
                                  variant="outline"
                                >
                                  {kw}
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <Caption className="text-emerald-700">
                              Every top posting keyword appears in your resume.
                            </Caption>
                          )}
                        </div>

                        {jobMatch.topSuggestions.length > 0 ? (
                          <div className="rounded-md border border-border bg-muted/35 px-2.5 py-2 text-xs text-muted-foreground">
                            {jobMatch.topSuggestions.map((tip, idx) => (
                              <p key={idx} className={idx > 0 ? "mt-1" : undefined}>
                                {tip}
                              </p>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </section>
                </TabsContent>
              </div>
            </Tabs>
          </div>

          {/* Right Pane: Visual Preview & ATS Plain-Text View */}
          <div className={`min-h-0 min-w-0 flex-col bg-muted/35 ${mobilePane === "edit" ? "hidden lg:flex" : "flex"}`}>
            <WorkspacePanelHeader
              actions={
                <div className="flex shrink-0 items-center gap-1.5">
                  <StatusBadge variant={scoreVariant}>ATS {atsAudit.score}/100</StatusBadge>
                  <StatusBadge variant={pageFitVariant}>
                    {atsAudit.pageFit.estimatedPages}p · {atsAudit.pageFit.fillPercent}%
                  </StatusBadge>
                  {previewMode === "ats-text" ? (
                    <Button onClick={() => void handleCopyAtsText()} size="xs" type="button" variant="secondary">
                      {copiedAts ? (
                        <Check aria-hidden="true" className="size-3" />
                      ) : (
                        <Copy aria-hidden="true" className="size-3" />
                      )}
                      {copiedAts ? "Copied" : "Copy text"}
                    </Button>
                  ) : null}
                </div>
              }
              className="bg-card px-3"
            >
              <Tabs onValueChange={(value) => setPreviewMode(value as "visual" | "ats-text")} value={previewMode}>
                <TabsList className="h-8 p-0.5" variant="segmented">
                  <TabsTrigger className="h-7 px-2.5 py-0 text-xs" value="visual">
                    Visual Preview
                  </TabsTrigger>
                  <TabsTrigger className="h-7 px-2.5 py-0 text-xs" value="ats-text">
                    ATS Plain-Text
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </WorkspacePanelHeader>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4">
              {previewMode === "visual" ? (
                <div className="space-y-2">
                  <ResumeVisualPreview data={data} fillPercent={atsAudit.pageFit.fillPercent} />
                  <Caption className="mx-auto block max-w-[780px] text-center text-muted-foreground">
                    {data.style.pageSize === "A4" ? "A4 (210 × 297 mm)" : "US Letter (8.5 × 11 in)"} ·{" "}
                    {data.style.fontFamily} {data.style.fontSize}pt · Selectable vector PDF · Zero watermark
                  </Caption>
                </div>
              ) : (
                <div className="flex min-h-full flex-col overflow-hidden rounded-lg border border-border bg-card">
                  <div className="border-b border-border bg-muted/30 px-3.5 py-2">
                    <H4 className="text-xs font-semibold">Exact ATS Linear Reading Order</H4>
                    <Muted className="text-xs">
                      Top-to-bottom plain-text stream read by applicant tracking systems. Verify section order, contact
                      info, and dates read cleanly without columns or scrambled text.
                    </Muted>
                  </div>
                  <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-3.5 font-mono text-xs leading-relaxed text-foreground">
                    {atsText || "Add your contact details and sections to inspect the ATS plain-text stream."}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </WorkbenchPanes>
      </div>
    </TooltipProvider>
  );
}

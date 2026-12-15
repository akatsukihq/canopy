/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type ResumeSectionKey = "summary" | "experience" | "projects" | "education" | "skills" | "certifications";

export const ALL_RESUME_SECTIONS: readonly ResumeSectionKey[] = [
  "summary",
  "experience",
  "projects",
  "education",
  "skills",
  "certifications",
] as const;

export const RESUME_SECTION_LABELS: Readonly<Record<ResumeSectionKey, string>> = {
  summary: "Professional Summary",
  experience: "Work Experience",
  projects: "Projects",
  education: "Education",
  skills: "Skills",
  certifications: "Certifications",
};

export type ResumeTemplate = "classic" | "modern" | "compact" | "executive";
export type ResumePageSize = "LETTER" | "A4";
export type ResumeFontFamily = "Helvetica" | "Times-Roman" | "Courier";

export const RESUME_TEMPLATES: readonly ResumeTemplate[] = ["classic", "modern", "compact", "executive"] as const;

export const RESUME_PAGE_SIZES: readonly ResumePageSize[] = ["LETTER", "A4"] as const;

export const RESUME_FONT_FAMILIES: readonly ResumeFontFamily[] = ["Helvetica", "Times-Roman", "Courier"] as const;

export const RESUME_STORAGE_KEY = "paperworkkit.resumeBuilder.draft";

export interface ResumeBasics {
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  website: string;
  linkedin: string;
  github: string;
  summary: string;
}

export interface ResumeExperience {
  id: string;
  company: string;
  role: string;
  location: string;
  startDate: string;
  endDate: string;
  current: boolean;
  bullets: string[];
}

export interface ResumeProject {
  id: string;
  name: string;
  role: string;
  link: string;
  dates: string;
  bullets: string[];
}

export interface ResumeEducation {
  id: string;
  school: string;
  degree: string;
  field: string;
  location: string;
  startDate: string;
  endDate: string;
  gpa: string;
}

export interface ResumeSkillGroup {
  id: string;
  label: string;
  items: string[];
}

export interface ResumeCertification {
  id: string;
  name: string;
  issuer: string;
  date: string;
}

export interface ResumeStyle {
  template: ResumeTemplate;
  pageSize: ResumePageSize;
  fontFamily: ResumeFontFamily;
  fontSize: number;
  accentColor: string;
  lineHeight: number;
  margin: number;
}

export interface ResumeData {
  basics: ResumeBasics;
  experience: ResumeExperience[];
  projects: ResumeProject[];
  education: ResumeEducation[];
  skillGroups: ResumeSkillGroup[];
  certifications: ResumeCertification[];
  sectionOrder: ResumeSectionKey[];
  hiddenSections: ResumeSectionKey[];
  style: ResumeStyle;
}

export interface ResumePageFit {
  estimatedPages: number;
  fillPercent: number;
  status: "fits-one-page" | "near-overflow" | "multi-page";
  summary: string;
}

export interface ResumeAtsCheck {
  id: string;
  label: string;
  status: "pass" | "warning" | "fail";
  detail: string;
  suggestion?: string;
  points: number;
  maxPoints: number;
}

export interface ResumeAtsAudit {
  score: number;
  grade: "Strong" | "Good" | "Needs work";
  summary: string;
  checks: ResumeAtsCheck[];
  pageFit: ResumePageFit;
}

export interface JobMatchAnalysis {
  matchPercent: number;
  totalKeywords: number;
  matchedKeywords: string[];
  missingKeywords: string[];
  topSuggestions: string[];
}

export const DEFAULT_RESUME_STYLE: ResumeStyle = {
  template: "classic",
  pageSize: "LETTER",
  fontFamily: "Helvetica",
  fontSize: 10,
  accentColor: "#1d4ed8",
  lineHeight: 1.35,
  margin: 36,
};

export const DEFAULT_RESUME_DATA: ResumeData = {
  basics: {
    fullName: "",
    headline: "",
    email: "",
    phone: "",
    location: "",
    website: "",
    linkedin: "",
    github: "",
    summary: "",
  },
  experience: [
    {
      id: "exp-1",
      company: "",
      role: "",
      location: "",
      startDate: "",
      endDate: "",
      current: false,
      bullets: [""],
    },
  ],
  projects: [],
  education: [
    {
      id: "edu-1",
      school: "",
      degree: "",
      field: "",
      location: "",
      startDate: "",
      endDate: "",
      gpa: "",
    },
  ],
  skillGroups: [
    {
      id: "skill-1",
      label: "Core Skills",
      items: [],
    },
  ],
  certifications: [],
  sectionOrder: [...ALL_RESUME_SECTIONS],
  hiddenSections: [],
  style: { ...DEFAULT_RESUME_STYLE },
};

export const SAMPLE_RESUME_DATA: ResumeData = {
  basics: {
    fullName: "Maya Chen",
    headline: "Senior Full-Stack Software Engineer",
    email: "maya.chen@example.com",
    phone: "(415) 555-0194",
    location: "San Francisco, CA",
    website: "mayachen.dev",
    linkedin: "linkedin.com/in/mayachen-dev",
    github: "github.com/mayachen",
    summary:
      "Full-stack software engineer with 7+ years building high-throughput TypeScript, React, and Go web platforms. Led checkout reliability, search indexing, and design-system migrations that improved conversion by 14% and cut p95 API latency by 48%.",
  },
  experience: [
    {
      id: "exp-sample-1",
      company: "Northstar Commerce",
      role: "Senior Software Engineer",
      location: "San Francisco, CA",
      startDate: "Mar 2022",
      endDate: "Present",
      current: true,
      bullets: [
        "Architected a Next.js and Node.js checkout pipeline serving 1.8M monthly shoppers, increasing payment completion by 14% and generating $3.2M in incremental annual revenue.",
        "Reduced p95 catalog search latency from 420ms to 215ms (48% faster) by introducing PostgreSQL composite indexes and Redis query caching.",
        "Mentored 5 engineers across two product squads and standardized automated Playwright E2E checks, cutting production regressions by 62%.",
      ],
    },
    {
      id: "exp-sample-2",
      company: "Harborline Analytics",
      role: "Software Engineer",
      location: "Seattle, WA",
      startDate: "Jul 2019",
      endDate: "Feb 2022",
      current: false,
      bullets: [
        "Built real-time telemetry dashboards in React, TypeScript, and GraphQL used daily by 240+ enterprise operations teams.",
        "Automated multi-region AWS ECS deployments with Terraform and GitHub Actions, shrinking release cycles from 45 minutes to 9 minutes (5x faster).",
        "Migrated 68 legacy REST endpoints to typed OpenAPI contracts, eliminating 90% of client-server schema drift defects.",
      ],
    },
  ],
  projects: [
    {
      id: "proj-sample-1",
      name: "QueryLens SQL Profiler",
      role: "Creator & Maintainer",
      link: "github.com/mayachen/querylens",
      dates: "2024 – Present",
      bullets: [
        "Developed an open-source PostgreSQL EXPLAIN plan visualizer in TypeScript with 2,400+ GitHub stars and zero runtime dependencies.",
        "Implemented offline query cost heuristics that helped teams cut average report execution time by 35%.",
      ],
    },
  ],
  education: [
    {
      id: "edu-sample-1",
      school: "University of Washington",
      degree: "B.S.",
      field: "Computer Science",
      location: "Seattle, WA",
      startDate: "Sep 2015",
      endDate: "Jun 2019",
      gpa: "3.85 / 4.0",
    },
  ],
  skillGroups: [
    {
      id: "skill-sample-1",
      label: "Languages",
      items: ["TypeScript", "JavaScript", "Go", "Python", "SQL", "HTML/CSS"],
    },
    {
      id: "skill-sample-2",
      label: "Frameworks & UI",
      items: ["React", "Next.js", "Node.js", "GraphQL", "Tailwind CSS", "Playwright"],
    },
    {
      id: "skill-sample-3",
      label: "Cloud & Data",
      items: ["PostgreSQL", "Redis", "AWS", "Docker", "Kubernetes", "Terraform", "CI/CD"],
    },
  ],
  certifications: [
    {
      id: "cert-sample-1",
      name: "AWS Certified Solutions Architect – Associate",
      issuer: "Amazon Web Services",
      date: "2024",
    },
  ],
  sectionOrder: [...ALL_RESUME_SECTIONS],
  hiddenSections: [],
  style: { ...DEFAULT_RESUME_STYLE },
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function isSectionKey(value: unknown): value is ResumeSectionKey {
  return typeof value === "string" && (ALL_RESUME_SECTIONS as readonly string[]).includes(value);
}

export function normalizeSectionOrder(order: unknown): ResumeSectionKey[] {
  const seen = new Set<ResumeSectionKey>();
  const result: ResumeSectionKey[] = [];
  if (Array.isArray(order)) {
    for (const key of order) {
      if (isSectionKey(key) && !seen.has(key)) {
        seen.add(key);
        result.push(key);
      }
    }
  }
  for (const key of ALL_RESUME_SECTIONS) {
    if (!seen.has(key)) {
      seen.add(key);
      result.push(key);
    }
  }
  return result;
}

export function reorderResumeSections(
  order: readonly ResumeSectionKey[],
  fromIndex: number,
  toIndex: number,
): ResumeSectionKey[] {
  const normalized = normalizeSectionOrder(order);
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= normalized.length ||
    toIndex >= normalized.length ||
    fromIndex === toIndex
  ) {
    return normalized;
  }
  const next = [...normalized];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function moveSectionById(
  order: readonly ResumeSectionKey[],
  activeId: ResumeSectionKey,
  overId: ResumeSectionKey,
): ResumeSectionKey[] {
  const normalized = normalizeSectionOrder(order);
  const fromIndex = normalized.indexOf(activeId);
  const toIndex = normalized.indexOf(overId);
  return reorderResumeSections(normalized, fromIndex, toIndex);
}

export function normalizeResumeData(raw: unknown): ResumeData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return structuredClone(DEFAULT_RESUME_DATA);
  }
  const record = raw as Record<string, unknown>;
  const rawBasics =
    record.basics && typeof record.basics === "object" && !Array.isArray(record.basics)
      ? (record.basics as Record<string, unknown>)
      : {};
  const rawStyle =
    record.style && typeof record.style === "object" && !Array.isArray(record.style)
      ? (record.style as Record<string, unknown>)
      : {};

  const experience: ResumeExperience[] = Array.isArray(record.experience)
    ? record.experience
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item, idx) => ({
          id: asString(item.id, `exp-${idx + 1}`),
          company: asString(item.company),
          role: asString(item.role),
          location: asString(item.location),
          startDate: asString(item.startDate),
          endDate: asString(item.endDate),
          current: Boolean(item.current),
          bullets: asStringArray(item.bullets),
        }))
    : structuredClone(DEFAULT_RESUME_DATA.experience);

  const projects: ResumeProject[] = Array.isArray(record.projects)
    ? record.projects
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item, idx) => ({
          id: asString(item.id, `proj-${idx + 1}`),
          name: asString(item.name),
          role: asString(item.role),
          link: asString(item.link),
          dates: asString(item.dates),
          bullets: asStringArray(item.bullets),
        }))
    : [];

  const education: ResumeEducation[] = Array.isArray(record.education)
    ? record.education
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item, idx) => ({
          id: asString(item.id, `edu-${idx + 1}`),
          school: asString(item.school),
          degree: asString(item.degree),
          field: asString(item.field),
          location: asString(item.location),
          startDate: asString(item.startDate),
          endDate: asString(item.endDate),
          gpa: asString(item.gpa),
        }))
    : structuredClone(DEFAULT_RESUME_DATA.education);

  const skillGroups: ResumeSkillGroup[] = Array.isArray(record.skillGroups)
    ? record.skillGroups
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item, idx) => ({
          id: asString(item.id, `skill-${idx + 1}`),
          label: asString(item.label),
          items: asStringArray(item.items),
        }))
    : structuredClone(DEFAULT_RESUME_DATA.skillGroups);

  const certifications: ResumeCertification[] = Array.isArray(record.certifications)
    ? record.certifications
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item, idx) => ({
          id: asString(item.id, `cert-${idx + 1}`),
          name: asString(item.name),
          issuer: asString(item.issuer),
          date: asString(item.date),
        }))
    : [];

  const hiddenSections: ResumeSectionKey[] = Array.isArray(record.hiddenSections)
    ? [...new Set(record.hiddenSections.filter(isSectionKey))]
    : [];

  const template = RESUME_TEMPLATES.includes(rawStyle.template as ResumeTemplate)
    ? (rawStyle.template as ResumeTemplate)
    : DEFAULT_RESUME_STYLE.template;
  const pageSize = RESUME_PAGE_SIZES.includes(rawStyle.pageSize as ResumePageSize)
    ? (rawStyle.pageSize as ResumePageSize)
    : DEFAULT_RESUME_STYLE.pageSize;
  const fontFamily = RESUME_FONT_FAMILIES.includes(rawStyle.fontFamily as ResumeFontFamily)
    ? (rawStyle.fontFamily as ResumeFontFamily)
    : DEFAULT_RESUME_STYLE.fontFamily;
  const accentColor =
    asString(rawStyle.accentColor, DEFAULT_RESUME_STYLE.accentColor).trim() || DEFAULT_RESUME_STYLE.accentColor;

  return {
    basics: {
      fullName: asString(rawBasics.fullName),
      headline: asString(rawBasics.headline),
      email: asString(rawBasics.email),
      phone: asString(rawBasics.phone),
      location: asString(rawBasics.location),
      website: asString(rawBasics.website),
      linkedin: asString(rawBasics.linkedin),
      github: asString(rawBasics.github),
      summary: asString(rawBasics.summary),
    },
    experience,
    projects,
    education,
    skillGroups,
    certifications,
    sectionOrder: normalizeSectionOrder(record.sectionOrder),
    hiddenSections,
    style: {
      template,
      pageSize,
      fontFamily,
      fontSize: clampNumber(rawStyle.fontSize, 8.5, 12.5, DEFAULT_RESUME_STYLE.fontSize),
      accentColor,
      lineHeight: clampNumber(rawStyle.lineHeight, 1.15, 1.65, DEFAULT_RESUME_STYLE.lineHeight),
      margin: clampNumber(rawStyle.margin, 24, 64, DEFAULT_RESUME_STYLE.margin),
    },
  };
}

export function getVisibleSections(data: ResumeData): ResumeSectionKey[] {
  const hidden = new Set(data.hiddenSections);
  return normalizeSectionOrder(data.sectionOrder).filter((section) => !hidden.has(section));
}

export function formatDateRange(startDate: string, endDate: string, current?: boolean): string {
  const start = startDate.trim();
  const end = current ? "Present" : endDate.trim();
  if (start && end) return `${start} – ${end}`;
  if (start) return start;
  if (end) return end;
  return "";
}

export function getContactParts(basics: ResumeBasics): string[] {
  return [
    basics.email.trim(),
    basics.phone.trim(),
    basics.location.trim(),
    basics.website.trim(),
    basics.linkedin.trim(),
    basics.github.trim(),
  ].filter(Boolean);
}

/**
 * Produces the exact linear plain-text stream an ATS parser reads from a
 * clean single-column resume, following sectionOrder and hiddenSections.
 */
export function renderResumeAtsText(data: ResumeData): string {
  const lines: string[] = [];
  const { basics } = data;

  if (basics.fullName.trim()) {
    lines.push(basics.fullName.trim());
  }
  if (basics.headline.trim()) {
    lines.push(basics.headline.trim());
  }
  const contacts = getContactParts(basics);
  if (contacts.length > 0) {
    lines.push(contacts.join(" | "));
  }

  const visibleSections = getVisibleSections(data);

  for (const section of visibleSections) {
    if (section === "summary") {
      const summary = basics.summary.trim();
      if (!summary) continue;
      lines.push("", "PROFESSIONAL SUMMARY", summary);
      continue;
    }

    if (section === "experience") {
      const entries = data.experience.filter(
        (exp) => exp.company.trim() || exp.role.trim() || exp.bullets.some((b) => b.trim()),
      );
      if (entries.length === 0) continue;
      lines.push("", "WORK EXPERIENCE");
      for (const exp of entries) {
        const headerLeft = [exp.role.trim(), exp.company.trim()].filter(Boolean).join(" — ");
        const dateRange = formatDateRange(exp.startDate, exp.endDate, exp.current);
        const meta = [exp.location.trim(), dateRange].filter(Boolean).join(" | ");
        if (headerLeft && meta) {
          lines.push(`${headerLeft} (${meta})`);
        } else if (headerLeft || meta) {
          lines.push(headerLeft || meta);
        }
        for (const bullet of exp.bullets) {
          const clean = bullet.trim();
          if (clean) lines.push(`- ${clean}`);
        }
      }
      continue;
    }

    if (section === "projects") {
      const entries = data.projects.filter(
        (proj) => proj.name.trim() || proj.role.trim() || proj.bullets.some((b) => b.trim()),
      );
      if (entries.length === 0) continue;
      lines.push("", "PROJECTS");
      for (const proj of entries) {
        const title = [proj.name.trim(), proj.role.trim()].filter(Boolean).join(" — ");
        const meta = [proj.dates.trim(), proj.link.trim()].filter(Boolean).join(" | ");
        if (title && meta) {
          lines.push(`${title} (${meta})`);
        } else if (title || meta) {
          lines.push(title || meta);
        }
        for (const bullet of proj.bullets) {
          const clean = bullet.trim();
          if (clean) lines.push(`- ${clean}`);
        }
      }
      continue;
    }

    if (section === "education") {
      const entries = data.education.filter((edu) => edu.school.trim() || edu.degree.trim() || edu.field.trim());
      if (entries.length === 0) continue;
      lines.push("", "EDUCATION");
      for (const edu of entries) {
        const degreeLine = [edu.degree.trim(), edu.field.trim()].filter(Boolean).join(" in ");
        const main = [degreeLine, edu.school.trim()].filter(Boolean).join(" — ");
        const dateRange = formatDateRange(edu.startDate, edu.endDate);
        const extras = [edu.location.trim(), dateRange, edu.gpa.trim() ? `GPA: ${edu.gpa.trim()}` : ""]
          .filter(Boolean)
          .join(" | ");
        if (main && extras) {
          lines.push(`${main} (${extras})`);
        } else if (main || extras) {
          lines.push(main || extras);
        }
      }
      continue;
    }

    if (section === "skills") {
      const groups = data.skillGroups
        .map((group) => ({
          label: group.label.trim(),
          items: group.items.map((item) => item.trim()).filter(Boolean),
        }))
        .filter((group) => group.items.length > 0);
      if (groups.length === 0) continue;
      lines.push("", "SKILLS");
      for (const group of groups) {
        lines.push(group.label ? `${group.label}: ${group.items.join(", ")}` : group.items.join(", "));
      }
      continue;
    }

    if (section === "certifications") {
      const entries = data.certifications.filter((cert) => cert.name.trim() || cert.issuer.trim());
      if (entries.length === 0) continue;
      lines.push("", "CERTIFICATIONS");
      for (const cert of entries) {
        const parts = [cert.name.trim(), cert.issuer.trim(), cert.date.trim()].filter(Boolean);
        if (parts.length > 0) lines.push(`- ${parts.join(" — ")}`);
      }
    }
  }

  return lines.join("\n").replace(/^\n+/, "").trim();
}

export function estimateResumePageFit(data: ResumeData): ResumePageFit {
  const pageWidthPt = data.style.pageSize === "A4" ? 595.28 : 612;
  const pageHeightPt = data.style.pageSize === "A4" ? 841.89 : 792;
  const usableWidth = Math.max(240, pageWidthPt - data.style.margin * 2);
  const usableHeight = Math.max(360, pageHeightPt - data.style.margin * 2);

  const densityMultiplier = data.style.template === "compact" ? 0.86 : data.style.template === "executive" ? 1.08 : 1;
  const lineHeightPt = data.style.fontSize * data.style.lineHeight;
  const charWidthPt =
    data.style.fontFamily === "Courier"
      ? data.style.fontSize * 0.6
      : data.style.fontFamily === "Times-Roman"
        ? data.style.fontSize * 0.48
        : data.style.fontSize * 0.52;
  const charsPerLine = Math.max(35, Math.floor(usableWidth / charWidthPt));

  const wrappedLines = (text: string, indentChars = 0) => {
    const clean = text.trim();
    if (!clean) return 0;
    const width = Math.max(25, charsPerLine - indentChars);
    return Math.max(1, Math.ceil(clean.length / width));
  };

  let heightPt = 0;
  // Header
  if (data.basics.fullName.trim()) heightPt += data.style.fontSize * 2.1 * densityMultiplier;
  if (data.basics.headline.trim()) heightPt += lineHeightPt * 1.25 * densityMultiplier;
  const contacts = getContactParts(data.basics);
  if (contacts.length > 0) {
    heightPt += wrappedLines(contacts.join(" | ")) * lineHeightPt + 10 * densityMultiplier;
  }

  const sectionGapPt = (data.style.template === "compact" ? 11 : 16) * densityMultiplier;
  const headingHeightPt = (data.style.fontSize * 1.15 + 7) * densityMultiplier;
  const itemGapPt = (data.style.template === "compact" ? 6 : 9) * densityMultiplier;

  for (const section of getVisibleSections(data)) {
    if (section === "summary" && data.basics.summary.trim()) {
      heightPt += sectionGapPt + headingHeightPt + wrappedLines(data.basics.summary) * lineHeightPt;
    } else if (section === "experience") {
      const entries = data.experience.filter(
        (exp) => exp.company.trim() || exp.role.trim() || exp.bullets.some((b) => b.trim()),
      );
      if (entries.length > 0) {
        heightPt += sectionGapPt + headingHeightPt;
        for (const exp of entries) {
          heightPt += lineHeightPt * 1.3;
          for (const bullet of exp.bullets) {
            if (bullet.trim()) heightPt += wrappedLines(bullet, 4) * lineHeightPt + 2 * densityMultiplier;
          }
          heightPt += itemGapPt;
        }
      }
    } else if (section === "projects") {
      const entries = data.projects.filter(
        (proj) => proj.name.trim() || proj.role.trim() || proj.bullets.some((b) => b.trim()),
      );
      if (entries.length > 0) {
        heightPt += sectionGapPt + headingHeightPt;
        for (const proj of entries) {
          heightPt += lineHeightPt * 1.25;
          for (const bullet of proj.bullets) {
            if (bullet.trim()) heightPt += wrappedLines(bullet, 4) * lineHeightPt + 2 * densityMultiplier;
          }
          heightPt += itemGapPt;
        }
      }
    } else if (section === "education") {
      const entries = data.education.filter((edu) => edu.school.trim() || edu.degree.trim() || edu.field.trim());
      if (entries.length > 0) {
        heightPt += sectionGapPt + headingHeightPt;
        for (const edu of entries) {
          heightPt += lineHeightPt * (edu.gpa.trim() ? 2.1 : 1.5) + itemGapPt * 0.6;
        }
      }
    } else if (section === "skills") {
      const groups = data.skillGroups.filter((g) => g.items.some((i) => i.trim()));
      if (groups.length > 0) {
        heightPt += sectionGapPt + headingHeightPt;
        for (const group of groups) {
          const text = `${group.label}: ${group.items.filter((i) => i.trim()).join(", ")}`;
          heightPt += wrappedLines(text) * lineHeightPt + 3 * densityMultiplier;
        }
      }
    } else if (section === "certifications") {
      const entries = data.certifications.filter((c) => c.name.trim() || c.issuer.trim());
      if (entries.length > 0) {
        heightPt += sectionGapPt + headingHeightPt;
        for (const cert of entries) {
          heightPt += wrappedLines(`${cert.name} ${cert.issuer} ${cert.date}`) * lineHeightPt + 3 * densityMultiplier;
        }
      }
    }
  }

  const ratio = heightPt / usableHeight;
  const estimatedPages = Math.max(1, Math.ceil(ratio));
  const fillPercent = Math.round(ratio * 100);

  if (ratio <= 1.0) {
    return {
      estimatedPages: 1,
      fillPercent,
      status: "fits-one-page",
      summary:
        fillPercent < 45
          ? `Uses about ${fillPercent}% of page 1 — plenty of room to add concrete projects or impact bullets.`
          : `Fits cleanly on 1 page (~${fillPercent}% filled).`,
    };
  }
  if (ratio <= 1.22) {
    return {
      estimatedPages: 2,
      fillPercent,
      status: "near-overflow",
      summary: `Spills slightly onto page 2 (~${fillPercent}% of 1 page). Tighten margins, switch to Compact, or trim 2–3 lines to fit cleanly on 1 page.`,
    };
  }
  return {
    estimatedPages,
    fillPercent,
    status: "multi-page",
    summary: `Estimated ${estimatedPages} pages (~${fillPercent}% of 1 page). Multi-page resumes are fine for senior roles, provided page 1 leads with your strongest impact.`,
  };
}

const STRONG_ACTION_VERBS = new Set([
  "accelerated",
  "achieved",
  "architected",
  "automated",
  "built",
  "championed",
  "collaborated",
  "consolidated",
  "converted",
  "created",
  "cut",
  "decreased",
  "delivered",
  "deployed",
  "designed",
  "developed",
  "directed",
  "drove",
  "eliminated",
  "enabled",
  "engineered",
  "established",
  "expanded",
  "generated",
  "grew",
  "implemented",
  "improved",
  "increased",
  "initiated",
  "integrated",
  "introduced",
  "launched",
  "led",
  "managed",
  "mentored",
  "migrated",
  "modernized",
  "negotiated",
  "optimized",
  "orchestrated",
  "owned",
  "partnered",
  "pioneered",
  "produced",
  "published",
  "rebuilt",
  "reduced",
  "refactored",
  "redesigned",
  "resolved",
  "revamped",
  "scaled",
  "secured",
  "shipped",
  "simplified",
  "spearheaded",
  "standardized",
  "streamlined",
  "strengthened",
  "transformed",
  "unified",
  "upgraded",
]);

const WEAK_BULLET_PREFIX =
  /^(responsible for|helped|assisted|worked on|tasked with|duties included|participated in)\b/i;

const IMPACT_METRIC_REGEX =
  /(?:[$€£]\s?\d[\d,.]*(?:\s?[kmb])?|\b\d[\d,.]*\s?%|\b\d+(?:\.\d+)?\s?x\b|\b\d[\d,.]*\s?(?:ms|sec|seconds|minutes|hours|days|users|customers|shoppers|teams|engineers|stars|endpoints|services|requests|transactions|clients|accounts|k|m|b)\b|\b\d+\+)/i;

function classifyDateStyle(dateText: string): "month-year" | "iso" | "year-only" | "slash" | "present" | "other" {
  const clean = dateText.trim();
  if (!clean) return "other";
  if (/^(present|current|now)$/i.test(clean)) return "present";
  if (/^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4}$/i.test(clean)) return "month-year";
  if (/^\d{4}-\d{2}(?:-\d{2})?$/.test(clean)) return "iso";
  if (/^\d{4}$/.test(clean)) return "year-only";
  if (/^\d{1,2}\/\d{4}$/.test(clean)) return "slash";
  return "other";
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function auditResumeAts(data: ResumeData): ResumeAtsAudit {
  const checks: ResumeAtsCheck[] = [];
  const pageFit = estimateResumePageFit(data);
  const visible = new Set(getVisibleSections(data));

  // 1. Contact info completeness (20 pts)
  const hasName = data.basics.fullName.trim().length >= 2;
  const hasEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.basics.email.trim());
  const hasPhone = data.basics.phone.trim().replace(/\D/g, "").length >= 7;
  const hasLocation = data.basics.location.trim().length >= 2;
  const hasProfileLink = Boolean(
    data.basics.linkedin.trim() || data.basics.github.trim() || data.basics.website.trim(),
  );
  const missingContact: string[] = [];
  if (!hasName) missingContact.push("full name");
  if (!hasEmail) missingContact.push("valid email");
  if (!hasPhone) missingContact.push("phone number");
  if (!hasLocation) missingContact.push("location");

  const contactPoints =
    (hasName ? 6 : 0) + (hasEmail ? 6 : 0) + (hasPhone ? 4 : 0) + (hasLocation ? 2 : 0) + (hasProfileLink ? 2 : 0);
  checks.push({
    id: "contact-info",
    label: "Contact & Header Completeness",
    status: missingContact.length === 0 ? "pass" : missingContact.length <= 1 ? "warning" : "fail",
    detail:
      missingContact.length === 0
        ? hasProfileLink
          ? "Name, email, phone, location, and profile link are all parseable in the header."
          : "Core contact details are complete; adding LinkedIn, GitHub, or a portfolio URL strengthens screening."
        : `Missing ${missingContact.join(", ")} in the resume header.`,
    suggestion:
      missingContact.length > 0
        ? `Fill in ${missingContact.join(", ")} in the Basics section so recruiters and ATS parsers can contact you.`
        : !hasProfileLink
          ? "Add a LinkedIn, GitHub, or portfolio URL."
          : undefined,
    points: contactPoints,
    maxPoints: 20,
  });

  // Collect all active bullets from visible experience & projects
  const activeBullets: string[] = [];
  if (visible.has("experience")) {
    for (const exp of data.experience) {
      for (const b of exp.bullets) {
        if (b.trim()) activeBullets.push(b.trim());
      }
    }
  }
  if (visible.has("projects")) {
    for (const proj of data.projects) {
      for (const b of proj.bullets) {
        if (b.trim()) activeBullets.push(b.trim());
      }
    }
  }

  // 2. Measurable impact metrics (20 pts)
  const metricBullets = activeBullets.filter((b) => IMPACT_METRIC_REGEX.test(b));
  const metricRatio = activeBullets.length > 0 ? metricBullets.length / activeBullets.length : 0;
  let metricPoints = 0;
  if (activeBullets.length > 0) {
    if (metricRatio >= 0.6 && metricBullets.length >= 3) metricPoints = 20;
    else if (metricRatio >= 0.35 && metricBullets.length >= 2) metricPoints = 14;
    else if (metricBullets.length >= 1) metricPoints = 8;
  }
  checks.push({
    id: "impact-metrics",
    label: "Measurable Impact Metrics",
    status: metricPoints >= 18 ? "pass" : metricPoints >= 8 ? "warning" : "fail",
    detail:
      activeBullets.length === 0
        ? "No experience or project bullets found yet."
        : `${metricBullets.length} of ${activeBullets.length} bullets include numbers, percentages, dollar figures, or scale metrics.`,
    suggestion:
      metricPoints < 18
        ? "Quantify outcomes with %, $, latency/time saved, or user scale (e.g., 'cut latency by 40%' or 'served 50k users')."
        : undefined,
    points: metricPoints,
    maxPoints: 20,
  });

  // 3. Strong action verbs (15 pts)
  const strongVerbBullets = activeBullets.filter((b) => {
    const firstWord =
      b
        .replace(/^[^a-zA-Z]+/, "")
        .split(/\s+/)[0]
        ?.toLowerCase() ?? "";
    return STRONG_ACTION_VERBS.has(firstWord) && !WEAK_BULLET_PREFIX.test(b);
  });
  const weakVerbBullets = activeBullets.filter((b) => WEAK_BULLET_PREFIX.test(b));
  const verbRatio = activeBullets.length > 0 ? strongVerbBullets.length / activeBullets.length : 0;
  const verbPoints =
    activeBullets.length === 0
      ? 0
      : verbRatio >= 0.75 && weakVerbBullets.length === 0
        ? 15
        : verbRatio >= 0.45
          ? 10
          : strongVerbBullets.length > 0
            ? 5
            : 2;
  checks.push({
    id: "action-verbs",
    label: "Strong Action Verbs",
    status: verbPoints >= 14 ? "pass" : verbPoints >= 8 ? "warning" : "fail",
    detail:
      activeBullets.length === 0
        ? "Add experience bullets that start with specific action verbs."
        : weakVerbBullets.length > 0
          ? `${weakVerbBullets.length} bullet(s) start with passive phrasing (e.g. 'Responsible for' or 'Worked on').`
          : `${strongVerbBullets.length} of ${activeBullets.length} bullets open with strong action verbs.`,
    suggestion:
      verbPoints < 14
        ? "Start bullets with direct past-tense verbs like Architected, Built, Reduced, Automated, or Led."
        : undefined,
    points: verbPoints,
    maxPoints: 15,
  });

  // 4. Bullet length & scanability (10 pts)
  const tooShort = activeBullets.filter((b) => wordCount(b) < 7);
  const tooLong = activeBullets.filter((b) => wordCount(b) > 36);
  const lengthPoints =
    activeBullets.length === 0
      ? 0
      : tooShort.length === 0 && tooLong.length === 0
        ? 10
        : tooShort.length + tooLong.length <= 2
          ? 6
          : 3;
  checks.push({
    id: "bullet-length",
    label: "Bullet Length & Scanability",
    status: lengthPoints === 10 ? "pass" : lengthPoints >= 6 ? "warning" : "fail",
    detail:
      activeBullets.length === 0
        ? "No bullets to evaluate yet."
        : tooShort.length === 0 && tooLong.length === 0
          ? "All bullets are concise and scannable (7–36 words each)."
          : `${tooShort.length} short (<7 words) and ${tooLong.length} long (>36 words) bullet(s) detected.`,
    suggestion:
      lengthPoints < 10
        ? "Keep each bullet to 1–2 crisp lines (roughly 12–28 words) focused on action + result."
        : undefined,
    points: lengthPoints,
    maxPoints: 10,
  });

  // 5. Date consistency (10 pts)
  const datedItems = [
    ...(visible.has("experience")
      ? data.experience
          .filter((e) => e.company.trim() || e.role.trim())
          .map((e) => ({ start: e.startDate, end: e.current ? "Present" : e.endDate }))
      : []),
    ...(visible.has("education")
      ? data.education
          .filter((e) => e.school.trim() || e.degree.trim())
          .map((e) => ({ start: e.startDate, end: e.endDate }))
      : []),
  ];
  const dateStyles = new Set<string>();
  let missingDates = 0;
  for (const item of datedItems) {
    if (!item.start.trim() && !item.end.trim()) {
      missingDates += 1;
      continue;
    }
    if (item.start.trim()) {
      const style = classifyDateStyle(item.start);
      if (style !== "present") dateStyles.add(style);
    } else {
      missingDates += 1;
    }
    if (item.end.trim()) {
      const style = classifyDateStyle(item.end);
      if (style !== "present") dateStyles.add(style);
    }
  }
  const hasConsistentDates =
    datedItems.length > 0 && missingDates === 0 && dateStyles.size <= 1 && !dateStyles.has("other");
  const datePoints =
    datedItems.length === 0 ? 4 : hasConsistentDates ? 10 : missingDates === 0 && dateStyles.size <= 2 ? 7 : 3;
  checks.push({
    id: "date-consistency",
    label: "Timeline & Date Consistency",
    status: datePoints >= 9 ? "pass" : datePoints >= 6 ? "warning" : "fail",
    detail:
      datedItems.length === 0
        ? "Add experience or education entries with dates."
        : hasConsistentDates
          ? "Dates follow a consistent format across experience and education."
          : missingDates > 0
            ? `${missingDates} entry/entries are missing start or end dates.`
            : "Multiple date formats detected (e.g., mixing '2022-01' and 'Jan 2022').",
    suggestion:
      datePoints < 9 ? "Use one consistent date format everywhere (such as 'Mar 2022 – Present')." : undefined,
    points: datePoints,
    maxPoints: 10,
  });

  // 6. Summary & Skills structure (15 pts)
  const summaryWords = visible.has("summary") ? wordCount(data.basics.summary) : 0;
  const totalSkills = visible.has("skills")
    ? data.skillGroups.reduce((sum, g) => sum + g.items.filter((i) => i.trim()).length, 0)
    : 0;
  const summaryOk = !visible.has("summary") || (summaryWords >= 18 && summaryWords <= 85);
  const skillsOk = visible.has("skills") && totalSkills >= 6;
  const structurePoints =
    (summaryOk && summaryWords > 0 ? 7 : summaryWords > 0 ? 4 : 2) + (skillsOk ? 8 : totalSkills > 0 ? 4 : 0);
  checks.push({
    id: "summary-skills",
    label: "Summary & Structured Skills",
    status: structurePoints >= 13 ? "pass" : structurePoints >= 7 ? "warning" : "fail",
    detail: `Summary: ${summaryWords} words. Skills: ${totalSkills} indexed items across ${data.skillGroups.length} group(s).`,
    suggestion:
      structurePoints < 13
        ? !skillsOk
          ? "List at least 6 concrete technical or domain skills grouped by category for keyword parsing."
          : "Keep your professional summary focused to 25–75 words highlighting years, domain, and measurable impact."
        : undefined,
    points: structurePoints,
    maxPoints: 15,
  });

  // 7. Page fit & ATS readability (10 pts)
  const pagePoints = pageFit.status === "fits-one-page" ? 10 : pageFit.status === "multi-page" ? 8 : 5;
  checks.push({
    id: "page-fit",
    label: "Single-Column Layout & Page Fit",
    status: pageFit.status === "near-overflow" ? "warning" : "pass",
    detail: pageFit.summary,
    suggestion:
      pageFit.status === "near-overflow"
        ? "Reduce margins slightly, lower font size by 0.5pt, or trim 2–3 lines to avoid a sparse trailing page 2."
        : undefined,
    points: pagePoints,
    maxPoints: 10,
  });

  const score = Math.min(
    100,
    checks.reduce((sum, check) => sum + check.points, 0),
  );
  const grade: ResumeAtsAudit["grade"] = score >= 80 ? "Strong" : score >= 55 ? "Good" : "Needs work";
  const failedOrWarn = checks.filter((c) => c.status !== "pass").length;
  const summary =
    failedOrWarn === 0
      ? "Your resume passes every structural ATS check and exports with selectable single-column vector text."
      : `Score ${score}/100 (${grade}). Addressing ${failedOrWarn} highlighted check${failedOrWarn === 1 ? "" : "s"} below will improve recruiter and ATS screening.`;

  return { score, grade, summary, checks, pageFit };
}

const JD_STOPWORDS = new Set([
  "a",
  "about",
  "above",
  "across",
  "after",
  "all",
  "also",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "being",
  "best",
  "between",
  "both",
  "build",
  "building",
  "business",
  "but",
  "by",
  "can",
  "candidate",
  "candidates",
  "collaborate",
  "collaboration",
  "company",
  "competitive",
  "complex",
  "create",
  "culture",
  "day",
  "deep",
  "deliver",
  "demonstrated",
  "description",
  "detail",
  "develop",
  "developing",
  "diverse",
  "do",
  "drive",
  "each",
  "ability",
  "able",
  "environment",
  "equal",
  "etc",
  "every",
  "excellent",
  "exciting",
  "experience",
  "experienced",
  "fast",
  "for",
  "from",
  "full",
  "future",
  "get",
  "good",
  "great",
  "grow",
  "growth",
  "have",
  "having",
  "help",
  "high",
  "highly",
  "hire",
  "hiring",
  "how",
  "ideal",
  "impact",
  "in",
  "include",
  "including",
  "individual",
  "industry",
  "innovative",
  "into",
  "is",
  "it",
  "its",
  "job",
  "join",
  "just",
  "key",
  "knowledge",
  "large",
  "lead",
  "leading",
  "learn",
  "learning",
  "level",
  "like",
  "looking",
  "love",
  "make",
  "making",
  "manage",
  "may",
  "mission",
  "more",
  "most",
  "must",
  "need",
  "needed",
  "new",
  "next",
  "nice",
  "not",
  "now",
  "of",
  "offer",
  "office",
  "on",
  "one",
  "only",
  "open",
  "opportunity",
  "or",
  "organization",
  "other",
  "our",
  "out",
  "over",
  "own",
  "ownership",
  "paced",
  "part",
  "passionate",
  "people",
  "per",
  "plus",
  "position",
  "preferred",
  "problem",
  "problems",
  "product",
  "products",
  "proven",
  "provide",
  "qualifications",
  "quality",
  "quick",
  "related",
  "remote",
  "required",
  "requirements",
  "responsibilities",
  "responsible",
  "results",
  "right",
  "role",
  "roles",
  "same",
  "scale",
  "seek",
  "seeking",
  "self",
  "senior",
  "service",
  "services",
  "several",
  "should",
  "similar",
  "skill",
  "skills",
  "solutions",
  "solving",
  "some",
  "strong",
  "success",
  "successful",
  "such",
  "support",
  "system",
  "systems",
  "take",
  "team",
  "teams",
  "technical",
  "technology",
  "technologies",
  "than",
  "that",
  "the",
  "their",
  "them",
  "they",
  "this",
  "through",
  "time",
  "to",
  "together",
  "tools",
  "top",
  "track",
  "understand",
  "understanding",
  "up",
  "us",
  "use",
  "using",
  "user",
  "users",
  "values",
  "various",
  "very",
  "want",
  "we",
  "well",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "will",
  "with",
  "within",
  "without",
  "work",
  "working",
  "world",
  "would",
  "write",
  "written",
  "year",
  "years",
  "you",
  "your",
  "yourself",
]);

const CURATED_MULTIWORD_PHRASES = [
  "system design",
  "distributed systems",
  "machine learning",
  "deep learning",
  "data pipeline",
  "data engineering",
  "data structures",
  "design system",
  "design systems",
  "unit testing",
  "integration testing",
  "end-to-end testing",
  "e2e testing",
  "product management",
  "project management",
  "agile methodology",
  "cloud architecture",
  "rest api",
  "restful apis",
  "ci/cd",
  "full stack",
  "full-stack",
  "front end",
  "front-end",
  "back end",
  "back-end",
  "sql server",
  "google cloud",
  "amazon web services",
  "github actions",
  "tailwind css",
  "react native",
  "node.js",
  "next.js",
  "vue.js",
  "spring boot",
  "ruby on rails",
  "power bi",
  "a/b testing",
  "web accessibility",
  "wcag",
];

const SHORT_TECH_TOKENS = new Set([
  "go",
  "c",
  "r",
  "ui",
  "ux",
  "qa",
  "ai",
  "ml",
  "bi",
  "db",
  "k8s",
  "aws",
  "gcp",
  "sql",
  "css",
  "api",
  "seo",
  "sre",
  "ios",
  "c++",
  "c#",
]);

function tokenizeForMatch(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z][a-z0-9.+#/-]{0,30}/g) ?? [];
  return matches.map((token) => token.replace(/^[./-]+|[.,;:/-]+$/g, "")).filter((token) => token.length > 0);
}

export function analyzeJobMatch(data: ResumeData, jobDescription: string): JobMatchAnalysis {
  const cleanJd = jobDescription.trim();
  if (!cleanJd) {
    return {
      matchPercent: 0,
      totalKeywords: 0,
      matchedKeywords: [],
      missingKeywords: [],
      topSuggestions: [],
    };
  }

  const jdLower = cleanJd.toLowerCase();
  const resumeText = renderResumeAtsText(data).toLowerCase();
  const resumeTokenSet = new Set(tokenizeForMatch(resumeText));

  const keywordCounts = new Map<string, number>();

  // 1. Curated multi-word phrases
  for (const phrase of CURATED_MULTIWORD_PHRASES) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "gi");
    const hits = jdLower.match(regex);
    if (hits && hits.length > 0) {
      keywordCounts.set(phrase, hits.length * 2);
    }
  }

  // 2. Single technical / role tokens
  const jdTokens = tokenizeForMatch(cleanJd);
  for (const token of jdTokens) {
    if (JD_STOPWORDS.has(token)) continue;
    if (/^\d+$/.test(token)) continue;
    if (token.length < 3 && !SHORT_TECH_TOKENS.has(token)) continue;
    keywordCounts.set(token, (keywordCounts.get(token) ?? 0) + 1);
  }

  // Rank keywords by frequency then specificity (tech symbols / multi-word / length)
  const ranked = [...keywordCounts.entries()]
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      const aBoost = /[.#+/ -]/.test(a[0]) ? 1 : 0;
      const bBoost = /[.#+/ -]/.test(b[0]) ? 1 : 0;
      if (bBoost !== aBoost) return bBoost - aBoost;
      return b[0].length - a[0].length;
    })
    .slice(0, 30)
    .map(([keyword]) => keyword);

  const matchedKeywords: string[] = [];
  const missingKeywords: string[] = [];

  for (const keyword of ranked) {
    const isMatched = keyword.includes(" ")
      ? resumeText.includes(keyword)
      : resumeTokenSet.has(keyword) ||
        (keyword.endsWith("s") && keyword.length > 4 && resumeTokenSet.has(keyword.slice(0, -1))) ||
        resumeTokenSet.has(`${keyword}s`);
    if (isMatched) matchedKeywords.push(keyword);
    else missingKeywords.push(keyword);
  }

  const totalKeywords = ranked.length;
  const matchPercent = totalKeywords === 0 ? 0 : Math.round((matchedKeywords.length / totalKeywords) * 100);

  const topSuggestions: string[] = [];
  if (missingKeywords.length > 0) {
    const topMissing = missingKeywords.slice(0, 5);
    topSuggestions.push(
      `If you have hands-on experience with them, weave these high-priority terms into your Skills or Experience bullets: ${topMissing.join(", ")}.`,
    );
  }
  if (matchPercent < 50 && totalKeywords >= 5) {
    topSuggestions.push(
      "Mirror the exact tool names and role terminology used in the posting (for example, 'PostgreSQL' vs 'Postgres' or 'CI/CD') where accurate.",
    );
  } else if (matchPercent >= 75 && totalKeywords >= 5) {
    topSuggestions.push(
      "Strong keyword alignment — focus your final pass on quantifying impact in the bullets that reference your top matched skills.",
    );
  }

  return {
    matchPercent,
    totalKeywords,
    matchedKeywords,
    missingKeywords,
    topSuggestions,
  };
}

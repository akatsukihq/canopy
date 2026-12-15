/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DEFAULT_RESUME_DATA,
  DEFAULT_RESUME_STYLE,
  normalizeResumeData,
  type ResumeCertification,
  type ResumeData,
  type ResumeEducation,
  type ResumeExperience,
  type ResumeProject,
  type ResumeSectionKey,
  type ResumeSkillGroup,
} from "./resumeRules";

export interface ResumePdfImportResult {
  data: ResumeData;
  importedSections: string[];
  lineCount: number;
  pageCount: number;
}

const MAX_PDF_BYTES = 15 * 1024 * 1024;
const MAX_PDF_PAGES = 10;

const SECTION_HEADING_PATTERNS: readonly { section: ResumeSectionKey; regex: RegExp }[] = [
  {
    section: "summary",
    regex: /^(?:professional\s+)?(?:summary|profile|objective|about(?:\s+me)?|executive\s+summary)$/i,
  },
  {
    section: "experience",
    regex: /^(?:work\s+|professional\s+|relevant\s+)?(?:experience|employment(?:\s+history)?|career\s+history)$/i,
  },
  { section: "projects", regex: /^(?:selected\s+|key\s+|personal\s+|technical\s+)?projects$/i },
  { section: "education", regex: /^education(?:\s+&\s+training)?$/i },
  {
    section: "skills",
    regex:
      /^(?:technical\s+|core\s+|key\s+)?(?:skills|competencies|technologies|tech\s+stack|skills\s+&\s+technologies)$/i,
  },
  {
    section: "certifications",
    regex: /^(?:certifications?|licenses?(?:\s+&\s+certifications?)?|credentials|awards?\s+&\s+certifications?)$/i,
  },
];

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const PHONE_REGEX = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}/;
const LINKEDIN_REGEX = /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9._-]+/i;
const GITHUB_REGEX = /(?:https?:\/\/)?(?:www\.)?github\.com\/[a-zA-Z0-9._-]+/i;
const URL_REGEX = /(?:https?:\/\/)?(?:www\.)?[a-zA-Z0-9-]+\.(?:dev|io|com|org|net|me|app|co|ai)(?:\/[^\s|,]*)?/i;
const DATE_RANGE_REGEX =
  /((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}|\d{4}-\d{2}|\d{1,2}\/\d{4}|\b(?:19|20)\d{2})\s*(?:[-–—]|to)\s*(Present|Current|Now|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}|\d{4}-\d{2}|\d{1,2}\/\d{4}|\b(?:19|20)\d{2})/i;
const BULLET_PREFIX_REGEX = /^[•●▪▸◦·*-]\s+/;

function detectSectionHeading(line: string): ResumeSectionKey | null {
  const cleaned = line
    .trim()
    .replace(/[:|—–-]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length > 48) return null;
  for (const { section, regex } of SECTION_HEADING_PATTERNS) {
    if (regex.test(cleaned)) return section;
  }
  return null;
}

function stripUrlProtocol(value: string): string {
  return value.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "");
}

function parseExperienceLines(lines: readonly string[]): ResumeExperience[] {
  const entries: ResumeExperience[] = [];
  let current: ResumeExperience | null = null;

  const pushCurrent = () => {
    if (current && (current.company || current.role || current.bullets.length > 0)) {
      entries.push({
        ...current,
        bullets: current.bullets.length > 0 ? current.bullets : [""],
      });
    }
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (BULLET_PREFIX_REGEX.test(line)) {
      const bulletText = line.replace(BULLET_PREFIX_REGEX, "").trim();
      if (!current) {
        current = {
          id: `exp-import-${entries.length + 1}`,
          company: "",
          role: "",
          location: "",
          startDate: "",
          endDate: "",
          current: false,
          bullets: [],
        };
      }
      if (bulletText) current.bullets.push(bulletText);
      continue;
    }

    const dateMatch = line.match(DATE_RANGE_REGEX);
    if (dateMatch) {
      // Could be a new role header with dates, or a date line right after role/company header
      const beforeDate = line
        .slice(0, dateMatch.index)
        .replace(/[|—–,-]+\s*$/, "")
        .trim();
      const startDate = dateMatch[1]?.trim() ?? "";
      const rawEnd = dateMatch[2]?.trim() ?? "";
      const isCurrent = /^(present|current|now)$/i.test(rawEnd);

      if (current && !current.startDate && current.bullets.length === 0 && !beforeDate) {
        current.startDate = startDate;
        current.endDate = isCurrent ? "Present" : rawEnd;
        current.current = isCurrent;
        continue;
      }

      pushCurrent();
      let role = beforeDate;
      let company = "";
      let location = "";
      const parts = beforeDate
        .split(/\s*(?:\||—|–|@|\s+-\s+)\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length >= 2) {
        role = parts[0];
        company = parts[1];
        if (parts.length >= 3) location = parts.slice(2).join(", ");
      }
      current = {
        id: `exp-import-${entries.length + 1}`,
        company,
        role,
        location,
        startDate,
        endDate: isCurrent ? "Present" : rawEnd,
        current: isCurrent,
        bullets: [],
      };
      continue;
    }

    if (!current) {
      const parts = line
        .split(/\s*(?:\||—|–|@|\s+-\s+)\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      current = {
        id: `exp-import-${entries.length + 1}`,
        role: parts[0] ?? line,
        company: parts[1] ?? "",
        location: parts[2] ?? "",
        startDate: "",
        endDate: "",
        current: false,
        bullets: [],
      };
    } else if (!current.company && current.bullets.length === 0 && line.length < 80) {
      const parts = line
        .split(/\s*(?:\||—|–)\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      current.company = parts[0] ?? line;
      if (parts[1] && !current.location) current.location = parts[1];
    } else if (current.bullets.length > 0 && line.length > 20) {
      // Continuation of previous wrapped bullet or unprefixed bullet
      if (/^[a-z]/.test(line)) {
        current.bullets[current.bullets.length - 1] = `${current.bullets[current.bullets.length - 1]} ${line}`;
      } else {
        current.bullets.push(line);
      }
    } else {
      current.bullets.push(line);
    }
  }

  pushCurrent();
  return entries;
}

function parseProjectLines(lines: readonly string[]): ResumeProject[] {
  const entries: ResumeProject[] = [];
  let current: ResumeProject | null = null;

  const pushCurrent = () => {
    if (current && (current.name || current.bullets.length > 0)) {
      entries.push({ ...current, bullets: current.bullets.length > 0 ? current.bullets : [""] });
    }
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (BULLET_PREFIX_REGEX.test(line)) {
      if (!current) {
        current = { id: `proj-import-${entries.length + 1}`, name: "", role: "", link: "", dates: "", bullets: [] };
      }
      current.bullets.push(line.replace(BULLET_PREFIX_REGEX, "").trim());
      continue;
    }

    const urlMatch = line.match(URL_REGEX);
    const dateMatch = line.match(DATE_RANGE_REGEX);
    if (!current || current.bullets.length > 0) {
      pushCurrent();
      const parts = line
        .replace(DATE_RANGE_REGEX, "")
        .split(/\s*(?:\||—|–)\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      current = {
        id: `proj-import-${entries.length + 1}`,
        name: parts[0] ?? line,
        role: parts[1] && !URL_REGEX.test(parts[1]) ? parts[1] : "",
        link: urlMatch ? stripUrlProtocol(urlMatch[0]) : "",
        dates: dateMatch ? dateMatch[0].trim() : "",
        bullets: [],
      };
    } else {
      current.bullets.push(line);
    }
  }

  pushCurrent();
  return entries;
}

function parseEducationLines(lines: readonly string[]): ResumeEducation[] {
  const entries: ResumeEducation[] = [];
  let current: ResumeEducation | null = null;

  const pushCurrent = () => {
    if (current && (current.school || current.degree || current.field)) {
      entries.push(current);
    }
    current = null;
  };

  const degreeHint =
    /\b(B\.?S\.?|B\.?A\.?|M\.?S\.?|M\.?A\.?|M\.?B\.?A\.?|Ph\.?D\.?|Bachelor|Master|Associate|Diploma)\b/i;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const dateMatch = line.match(DATE_RANGE_REGEX);
    const gpaMatch = line.match(/GPA[:\s]*(\d\.\d{1,2}(?:\s*\/\s*\d(?:\.\d)?)?)/i);

    if (!current || (current.school && current.degree && (dateMatch || degreeHint.test(line)))) {
      if (current && !current.gpa && gpaMatch && line.length < 24) {
        current.gpa = gpaMatch[1];
        continue;
      }
      pushCurrent();
      const cleaned = line
        .replace(DATE_RANGE_REGEX, "")
        .replace(/GPA[:\s]*\d\.\d{1,2}(?:\s*\/\s*\d(?:\.\d)?)?/i, "")
        .replace(/[|—–,-]+\s*$/, "")
        .trim();
      const parts = cleaned
        .split(/\s*(?:\||—|–)\s*/)
        .map((p) => p.trim())
        .filter(Boolean);

      let school = parts[0] ?? cleaned;
      let degree = "";
      let field = "";
      if (parts.length >= 2) {
        if (degreeHint.test(parts[0]) && !degreeHint.test(parts[1])) {
          degree = parts[0];
          school = parts[1];
        } else {
          school = parts[0];
          degree = parts[1];
        }
      }
      const inMatch = degree.match(/^(.+?)\s+in\s+(.+)$/i);
      if (inMatch) {
        degree = inMatch[1].trim();
        field = inMatch[2].trim();
      }

      current = {
        id: `edu-import-${entries.length + 1}`,
        school,
        degree,
        field,
        location: parts[2] ?? "",
        startDate: dateMatch?.[1]?.trim() ?? "",
        endDate: dateMatch?.[2]?.trim() ?? "",
        gpa: gpaMatch?.[1]?.trim() ?? "",
      };
    } else {
      if (gpaMatch && !current.gpa) current.gpa = gpaMatch[1].trim();
      if (dateMatch && !current.startDate) {
        current.startDate = dateMatch[1].trim();
        current.endDate = dateMatch[2].trim();
      }
      if (!current.degree && degreeHint.test(line)) {
        const cleaned = line
          .replace(DATE_RANGE_REGEX, "")
          .replace(/GPA[:\s]*\d\.\d{1,2}(?:\s*\/\s*\d(?:\.\d)?)?/i, "")
          .trim();
        const inMatch = cleaned.match(/^(.+?)\s+in\s+(.+)$/i);
        if (inMatch) {
          current.degree = inMatch[1].trim();
          current.field = inMatch[2].trim();
        } else {
          current.degree = cleaned;
        }
      }
    }
  }

  pushCurrent();
  return entries;
}

function parseSkillLines(lines: readonly string[]): ResumeSkillGroup[] {
  const groups: ResumeSkillGroup[] = [];
  const ungrouped: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(BULLET_PREFIX_REGEX, "").trim();
    if (!line) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx > 1 && colonIdx < 34) {
      const label = line.slice(0, colonIdx).trim();
      const rest = line.slice(colonIdx + 1).trim();
      const items = rest
        .split(/[,|•·]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length > 0) {
        groups.push({ id: `skill-import-${groups.length + 1}`, label, items });
        continue;
      }
    }
    const parts = line
      .split(/[,|•·]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    ungrouped.push(...parts);
  }

  if (ungrouped.length > 0) {
    groups.push({
      id: `skill-import-${groups.length + 1}`,
      label: groups.length === 0 ? "Skills" : "Additional Skills",
      items: [...new Set(ungrouped)],
    });
  }
  return groups;
}

function parseCertificationLines(lines: readonly string[]): ResumeCertification[] {
  const certs: ResumeCertification[] = [];
  for (const rawLine of lines) {
    const line = rawLine.replace(BULLET_PREFIX_REGEX, "").trim();
    if (!line) continue;
    const yearMatch = line.match(/\b((?:19|20)\d{2})\b/);
    const parts = line
      .replace(/\b(?:19|20)\d{2}\b/, "")
      .split(/\s*(?:\||—|–|-)\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    certs.push({
      id: `cert-import-${certs.length + 1}`,
      name: parts[0] ?? line,
      issuer: parts[1] ?? "",
      date: yearMatch?.[1] ?? "",
    });
  }
  return certs;
}

/**
 * Pure heuristic parser that maps extracted PDF text lines into a structured ResumeData draft.
 */
export function parseResumeTextLines(lines: readonly string[], pageCount = 1): ResumePdfImportResult {
  const cleanedLines = lines.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const headerLines: string[] = [];
  const sectionBuckets: Record<ResumeSectionKey, string[]> = {
    summary: [],
    experience: [],
    projects: [],
    education: [],
    skills: [],
    certifications: [],
  };

  let activeSection: ResumeSectionKey | null = null;
  for (const line of cleanedLines) {
    const heading = detectSectionHeading(line);
    if (heading) {
      activeSection = heading;
      continue;
    }
    if (activeSection) {
      sectionBuckets[activeSection].push(line);
    } else {
      headerLines.push(line);
    }
  }

  const headerText = headerLines.join(" | ");
  const email = headerText.match(EMAIL_REGEX)?.[0] ?? cleanedLines.join(" ").match(EMAIL_REGEX)?.[0] ?? "";
  const phone = headerText.match(PHONE_REGEX)?.[0] ?? "";
  const linkedinRaw = headerText.match(LINKEDIN_REGEX)?.[0] ?? cleanedLines.join(" ").match(LINKEDIN_REGEX)?.[0] ?? "";
  const githubRaw = headerText.match(GITHUB_REGEX)?.[0] ?? cleanedLines.join(" ").match(GITHUB_REGEX)?.[0] ?? "";
  const linkedin = linkedinRaw ? stripUrlProtocol(linkedinRaw) : "";
  const github = githubRaw ? stripUrlProtocol(githubRaw) : "";

  let website = "";
  const allUrls = headerText.match(new RegExp(URL_REGEX.source, "gi")) ?? [];
  for (const candidate of allUrls) {
    if (candidate.includes("@") || /linkedin\.com|github\.com/i.test(candidate)) continue;
    website = stripUrlProtocol(candidate);
    break;
  }

  // Extract location (e.g., "San Francisco, CA" or "Remote")
  let location = "";
  for (const part of headerText.split(/[|•·]/)) {
    const trimmed = part.trim();
    if (!trimmed || EMAIL_REGEX.test(trimmed) || PHONE_REGEX.test(trimmed) || URL_REGEX.test(trimmed)) continue;
    if (/^[A-Z][a-zA-Z .'-]+,\s*[A-Z]{2}(?:\s+\d{5})?$/.test(trimmed) || /^Remote$/i.test(trimmed)) {
      location = trimmed;
      break;
    }
  }

  // First non-contact line is fullName; second short non-contact line is headline
  const identityLines = headerLines.filter(
    (line) =>
      !EMAIL_REGEX.test(line) &&
      !PHONE_REGEX.test(line) &&
      !LINKEDIN_REGEX.test(line) &&
      !GITHUB_REGEX.test(line) &&
      line !== location,
  );
  const fullName = identityLines[0] && identityLines[0].length <= 60 ? identityLines[0] : "";
  const headline = identityLines[1] && identityLines[1].length <= 90 ? identityLines[1] : "";

  const summary = sectionBuckets.summary.join(" ").trim();
  const experience = parseExperienceLines(sectionBuckets.experience);
  const projects = parseProjectLines(sectionBuckets.projects);
  const education = parseEducationLines(sectionBuckets.education);
  const skillGroups = parseSkillLines(sectionBuckets.skills);
  const certifications = parseCertificationLines(sectionBuckets.certifications);

  const importedSections: string[] = [];
  if (fullName || email || phone) importedSections.push("Contact");
  if (summary) importedSections.push("Summary");
  if (experience.length > 0) importedSections.push(`Experience (${experience.length})`);
  if (projects.length > 0) importedSections.push(`Projects (${projects.length})`);
  if (education.length > 0) importedSections.push(`Education (${education.length})`);
  if (skillGroups.length > 0) importedSections.push(`Skills (${skillGroups.length})`);
  if (certifications.length > 0) importedSections.push(`Certifications (${certifications.length})`);

  const data = normalizeResumeData({
    basics: {
      fullName,
      headline,
      email,
      phone,
      location,
      website,
      linkedin,
      github,
      summary,
    },
    experience: experience.length > 0 ? experience : structuredClone(DEFAULT_RESUME_DATA.experience),
    projects,
    education: education.length > 0 ? education : structuredClone(DEFAULT_RESUME_DATA.education),
    skillGroups: skillGroups.length > 0 ? skillGroups : structuredClone(DEFAULT_RESUME_DATA.skillGroups),
    certifications,
    sectionOrder: [...DEFAULT_RESUME_DATA.sectionOrder],
    hiddenSections: [],
    style: { ...DEFAULT_RESUME_STYLE },
  });

  return {
    data,
    importedSections,
    lineCount: cleanedLines.length,
    pageCount,
  };
}

/**
 * Extracts text locally from an uploaded PDF resume using pdfjs-dist and
 * heuristically populates a ResumeData draft. Never leaves the browser.
 */
export async function importResumeFromPdf(file: File): Promise<ResumePdfImportResult> {
  if (file.size === 0) {
    throw new Error("The selected PDF file is empty.");
  }
  if (file.size > MAX_PDF_BYTES) {
    throw new Error("PDF exceeds the 15 MB local import limit.");
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const header = String.fromCharCode(...bytes.slice(0, 5));
  if (header !== "%PDF-") {
    throw new Error("This file does not appear to be a valid PDF document.");
  }

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    import.meta.url,
  ).toString();

  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useWorkerFetch: false,
  });

  try {
    const doc = await loadingTask.promise;
    const totalPages = Math.min(doc.numPages, MAX_PDF_PAGES);
    const allLines: string[] = [];

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      try {
        const textContent = await page.getTextContent();
        type PositionedItem = { str: string; x: number; y: number; height: number };
        const items: PositionedItem[] = [];

        for (const raw of textContent.items) {
          if (!("str" in raw) || typeof raw.str !== "string" || !raw.str.trim()) continue;
          const transform = raw.transform as readonly number[];
          const x = Number(transform[4] ?? 0);
          const y = Number(transform[5] ?? 0);
          const height = Math.max(6, Math.hypot(Number(transform[2] ?? 0), Number(transform[3] ?? 10)));
          items.push({ str: raw.str, x, y, height });
        }

        // Sort top-to-bottom (higher PDF y first), then left-to-right
        items.sort((a, b) => b.y - a.y || a.x - b.x);

        const rows: { y: number; height: number; items: PositionedItem[] }[] = [];
        for (const item of items) {
          const match = rows.find((row) => Math.abs(row.y - item.y) <= Math.max(3, row.height * 0.45));
          if (match) {
            match.items.push(item);
          } else {
            rows.push({ y: item.y, height: item.height, items: [item] });
          }
        }

        for (const row of rows) {
          row.items.sort((a, b) => a.x - b.x);
          const line = row.items
            .map((entry) => entry.str.trim())
            .filter(Boolean)
            .join(" ");
          if (line) allLines.push(line);
        }
      } finally {
        page.cleanup();
      }
    }

    if (allLines.length === 0) {
      throw new Error(
        "No selectable text was found in this PDF. Scanned image-only resumes cannot be parsed into editable fields.",
      );
    }

    return parseResumeTextLines(allLines, totalPages);
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

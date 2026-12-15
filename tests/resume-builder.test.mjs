import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import {
  ALL_RESUME_SECTIONS,
  DEFAULT_RESUME_DATA,
  RESUME_STORAGE_KEY,
  SAMPLE_RESUME_DATA,
  analyzeJobMatch,
  auditResumeAts,
  estimateResumePageFit,
  moveSectionById,
  normalizeResumeData,
  normalizeSectionOrder,
  renderResumeAtsText,
  reorderResumeSections,
} from "../lib/paperwork/resumeRules.ts";
import { parseResumeTextLines } from "../lib/paperwork/resumePdfImport.ts";
import { validatePaperworkStorageValue } from "../lib/paperwork/storageValidation.ts";
import { getPaperworkToolMessages } from "../lib/paperwork/toolMessages.ts";
import { parseToolJsonMigration } from "../lib/tool-migrations/schema.ts";

describe("ATS Resume & CV Builder — auditResumeAts", () => {
  test("scores the realistic sample resume strongly with passing structural checks", () => {
    const audit = auditResumeAts(SAMPLE_RESUME_DATA);
    expect(audit.score).toBeGreaterThanOrEqual(85);
    expect(audit.score).toBeLessThanOrEqual(100);
    expect(audit.grade).toBe("Strong");
    expect(audit.checks.find((c) => c.id === "contact-info")?.status).toBe("pass");
    expect(audit.checks.find((c) => c.id === "impact-metrics")?.status).toBe("pass");
    expect(audit.checks.find((c) => c.id === "action-verbs")?.status).toBe("pass");
    expect(audit.checks.find((c) => c.id === "date-consistency")?.status).toBe("pass");
  });

  test("flags missing contact info, weak verbs, missing metrics, and inconsistent dates", () => {
    const weakDraft = normalizeResumeData({
      basics: {
        fullName: "Alex",
        email: "not-an-email",
        phone: "",
        location: "",
        summary: "Short",
      },
      experience: [
        {
          id: "e1",
          company: "Beta Co",
          role: "Developer",
          location: "",
          startDate: "2022-01",
          endDate: "Mar 2023",
          current: false,
          bullets: ["Responsible for fixing bugs.", "Worked on various features for the team."],
        },
      ],
      education: [
        {
          id: "ed1",
          school: "State U",
          degree: "B.S.",
          field: "CS",
          location: "",
          startDate: "2018",
          endDate: "2022",
          gpa: "",
        },
      ],
      skillGroups: [{ id: "s1", label: "Skills", items: ["HTML"] }],
    });

    const audit = auditResumeAts(weakDraft);
    expect(audit.score).toBeLessThan(55);
    expect(audit.grade).toBe("Needs work");
    expect(audit.checks.find((c) => c.id === "contact-info")?.status).toBe("fail");
    expect(audit.checks.find((c) => c.id === "impact-metrics")?.status).toBe("fail");
    expect(audit.checks.find((c) => c.id === "action-verbs")?.status).not.toBe("pass");
    expect(audit.checks.find((c) => c.id === "date-consistency")?.status).not.toBe("pass");
  });

  test("warns when resume content slightly overflows page 1", () => {
    const overflowDraft = structuredClone(SAMPLE_RESUME_DATA);
    overflowDraft.style.fontSize = 11.5;
    overflowDraft.style.lineHeight = 1.5;
    overflowDraft.style.margin = 48;
    const fit = estimateResumePageFit(overflowDraft);
    expect(fit.fillPercent).toBeGreaterThan(100);
    expect(["near-overflow", "multi-page"]).toContain(fit.status);
  });
});

describe("ATS Resume & CV Builder — analyzeJobMatch", () => {
  test("extracts technical keywords, filters stopwords, and separates matched vs missing terms", () => {
    const jd = `
      We are looking for a strong Senior Full-Stack Engineer to join our team.
      Required experience: TypeScript, React, Next.js, PostgreSQL, Redis, AWS, Docker,
      Kubernetes, Terraform, Rust, Kafka, and distributed systems design.
    `;
    const match = analyzeJobMatch(SAMPLE_RESUME_DATA, jd);
    expect(match.totalKeywords).toBeGreaterThanOrEqual(8);
    expect(match.matchPercent).toBeGreaterThan(50);
    expect(match.matchPercent).toBeLessThan(100);
    expect(match.matchedKeywords).toContain("typescript");
    expect(match.matchedKeywords).toContain("postgresql");
    expect(match.missingKeywords).toContain("rust");
    expect(match.missingKeywords).toContain("kafka");
    // Common stopwords must be filtered out
    expect(match.matchedKeywords).not.toContain("looking");
    expect(match.missingKeywords).not.toContain("team");
    expect(match.topSuggestions.length).toBeGreaterThan(0);
  });

  test("returns zeroed metrics for an empty job description", () => {
    expect(analyzeJobMatch(SAMPLE_RESUME_DATA, "   ")).toEqual({
      matchPercent: 0,
      totalKeywords: 0,
      matchedKeywords: [],
      missingKeywords: [],
      topSuggestions: [],
    });
  });
});

describe("ATS Resume & CV Builder — renderResumeAtsText & section reordering", () => {
  test("renders sections in exact sectionOrder and omits hiddenSections", () => {
    const reordered = structuredClone(SAMPLE_RESUME_DATA);
    reordered.sectionOrder = moveSectionById(reordered.sectionOrder, "skills", "summary");
    reordered.hiddenSections = ["certifications", "projects"];

    const text = renderResumeAtsText(reordered);
    expect(text).toContain("Maya Chen");
    expect(text).toContain("SKILLS");
    expect(text).toContain("PROFESSIONAL SUMMARY");
    expect(text.indexOf("SKILLS")).toBeLessThan(text.indexOf("PROFESSIONAL SUMMARY"));
    expect(text).not.toContain("CERTIFICATIONS");
    expect(text).not.toContain("PROJECTS");
  });

  test("section reordering invariants always preserve all 6 unique sections", () => {
    const normalized = normalizeSectionOrder(["skills", "skills", "bogus", "experience"]);
    expect(normalized).toHaveLength(ALL_RESUME_SECTIONS.length);
    expect(new Set(normalized)).toEqual(new Set(ALL_RESUME_SECTIONS));
    expect(normalized[0]).toBe("skills");
    expect(normalized[1]).toBe("experience");

    const moved = reorderResumeSections(ALL_RESUME_SECTIONS, 0, 3);
    expect(moved).toHaveLength(ALL_RESUME_SECTIONS.length);
    expect(new Set(moved)).toEqual(new Set(ALL_RESUME_SECTIONS));
    expect(moved[3]).toBe("summary");

    // Out-of-bounds indices return a valid permutation without throwing
    expect(reorderResumeSections(ALL_RESUME_SECTIONS, -1, 99)).toEqual([...ALL_RESUME_SECTIONS]);
  });
});

describe("ATS Resume & CV Builder — PDF text heuristic import", () => {
  test("parses realistic extracted PDF resume lines into structured sections", () => {
    const lines = [
      "Jordan Rivera",
      "Staff Platform Engineer",
      "jordan@rivera.dev | (206) 555-0142 | Seattle, WA | github.com/jrivera | linkedin.com/in/jrivera",
      "PROFESSIONAL SUMMARY",
      "Platform engineer focused on Kubernetes reliability and developer tooling.",
      "WORK EXPERIENCE",
      "Staff Engineer — CloudScale Inc | Jan 2021 – Present",
      "• Reduced cluster provisioning latency by 55% across 12 AWS regions.",
      "• Led migration of 40 Go microservices to OpenTelemetry tracing.",
      "EDUCATION",
      "B.S. in Computer Science — Oregon State University | 2013 – 2017 | GPA: 3.9",
      "SKILLS",
      "Languages: Go, TypeScript, Python",
      "Infrastructure: AWS, Kubernetes, Terraform",
    ];
    const result = parseResumeTextLines(lines, 1);
    expect(result.data.basics.fullName).toBe("Jordan Rivera");
    expect(result.data.basics.email).toBe("jordan@rivera.dev");
    expect(result.data.basics.github).toBe("github.com/jrivera");
    expect(result.data.basics.linkedin).toBe("linkedin.com/in/jrivera");
    expect(result.data.basics.location).toBe("Seattle, WA");
    expect(result.data.basics.summary).toContain("Kubernetes reliability");
    expect(result.data.experience).toHaveLength(1);
    expect(result.data.experience[0].current).toBe(true);
    expect(result.data.experience[0].bullets).toHaveLength(2);
    expect(result.data.education[0].gpa).toBe("3.9");
    expect(result.data.skillGroups).toHaveLength(2);
    expect(result.importedSections.length).toBeGreaterThanOrEqual(4);
  });
});

describe("ATS Resume & CV Builder — storage validation & migration registration", () => {
  test("validates default, sample, and partial resume drafts while rejecting malformed shapes", () => {
    expect(() => validatePaperworkStorageValue(RESUME_STORAGE_KEY, DEFAULT_RESUME_DATA)).not.toThrow();
    expect(() => validatePaperworkStorageValue(RESUME_STORAGE_KEY, SAMPLE_RESUME_DATA)).not.toThrow();
    expect(() =>
      validatePaperworkStorageValue(RESUME_STORAGE_KEY, {
        basics: { fullName: "Ada Lovelace", email: "" },
        experience: [
          {
            id: "e1",
            company: "Analytical Engine",
            startDate: "Jan 2022",
            endDate: "",
            current: true,
            bullets: ["Wrote algorithms"],
          },
        ],
        sectionOrder: ["summary", "experience"],
        hiddenSections: [],
        style: {
          template: "modern",
          pageSize: "A4",
          fontFamily: "Helvetica",
          fontSize: 10,
          lineHeight: 1.35,
          margin: 36,
        },
      }),
    ).not.toThrow();

    for (const invalidDraft of [
      [],
      { experience: "not-an-array" },
      { experience: [{ id: "e1", bullets: [123] }] },
      { style: { template: "two-column-fancy" } },
      { style: { pageSize: "TABLOID" } },
      { style: { fontFamily: "Comic-Sans" } },
      { style: { fontSize: -4 } },
      { sectionOrder: [42] },
    ]) {
      expect(() => validatePaperworkStorageValue(RESUME_STORAGE_KEY, invalidDraft)).toThrow(/invalid/i);
    }
  });

  test("registers Paperwork messages and valid tool data migration JSON", async () => {
    const messages = getPaperworkToolMessages("resume-builder");
    expect(messages["runtime.shared.storage.saved"]).toBeTruthy();
    expect(messages["runtime.resume.faq.freeQ"]).toBeTruthy();

    const rawMigration = JSON.parse(
      await readFile("app/paperwork/migrations/20261214_01_create_resume_builder.json", "utf8"),
    );
    const parsed = parseToolJsonMigration(rawMigration);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.migration.tool_id).toBe("paperwork.resume-builder");
      expect(parsed.migration.operations[0].op).toBe("create");
    }
  });
});

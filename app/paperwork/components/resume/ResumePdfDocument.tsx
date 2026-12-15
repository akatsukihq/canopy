/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import {
  formatDateRange,
  getContactParts,
  getVisibleSections,
  RESUME_SECTION_LABELS,
  type ResumeData,
  type ResumeFontFamily,
  type ResumeSectionKey,
} from "@/lib/paperwork/resumeRules";

export interface ResumePdfDocumentProps {
  data: ResumeData;
}

function resolvePdfFonts(fontFamily: ResumeFontFamily): { regular: string; bold: string; italic: string } {
  switch (fontFamily) {
    case "Times-Roman":
      return { regular: "Times-Roman", bold: "Times-Bold", italic: "Times-Italic" };
    case "Courier":
      return { regular: "Courier", bold: "Courier-Bold", italic: "Courier-Oblique" };
    case "Helvetica":
    default:
      return { regular: "Helvetica", bold: "Helvetica-Bold", italic: "Helvetica-Oblique" };
  }
}

export default function ResumePdfDocument({ data }: ResumePdfDocumentProps) {
  const { basics, style } = data;
  const fonts = resolvePdfFonts(style.fontFamily);
  const template = style.template;
  const accent = style.accentColor || "#1d4ed8";
  const baseSize = style.fontSize;
  const isCompact = template === "compact";
  const isClassic = template === "classic";
  const isModern = template === "modern";
  const isExecutive = template === "executive";

  const styles = StyleSheet.create({
    page: {
      fontFamily: fonts.regular,
      fontSize: baseSize,
      lineHeight: style.lineHeight,
      color: "#111827",
      paddingTop: style.margin,
      paddingBottom: style.margin,
      paddingLeft: style.margin,
      paddingRight: style.margin,
      backgroundColor: "#ffffff",
    },
    executiveTopRule: {
      height: 3,
      backgroundColor: accent,
      marginBottom: 12,
    },
    header: {
      marginBottom: isCompact ? 8 : 12,
      paddingBottom: isCompact ? 6 : 10,
      borderBottomWidth: isClassic || isExecutive ? 1 : 0,
      borderBottomColor: isExecutive ? "#d1d5db" : accent,
      textAlign: isClassic ? "center" : "left",
      paddingLeft: isModern ? 10 : 0,
      borderLeftWidth: isModern ? 3 : 0,
      borderLeftColor: isModern ? accent : "transparent",
    },
    name: {
      fontFamily: fonts.bold,
      fontSize: isCompact ? baseSize * 1.85 : isExecutive ? baseSize * 2.2 : baseSize * 2.05,
      color: isModern || isExecutive ? "#0f172a" : "#111827",
      letterSpacing: isExecutive ? 1.2 : 0.2,
      textTransform: isExecutive ? "uppercase" : "none",
      marginBottom: 3,
      lineHeight: 1.15,
    },
    headline: {
      fontFamily: isClassic ? fonts.italic : fonts.regular,
      fontSize: baseSize * 1.08,
      color: isModern ? accent : "#374151",
      marginBottom: 4,
    },
    contactLine: {
      fontSize: Math.max(8, baseSize - 0.8),
      color: "#4b5563",
      lineHeight: 1.35,
    },
    section: {
      marginTop: isCompact ? 7 : isExecutive ? 12 : 10,
    },
    sectionHeadingWrap: {
      marginBottom: isCompact ? 4 : 6,
      paddingBottom: 2,
      borderBottomWidth: isModern ? 1.2 : 0.75,
      borderBottomColor: isModern ? accent : "#cbd5e1",
    },
    sectionHeading: {
      fontFamily: fonts.bold,
      fontSize: isCompact ? baseSize * 0.96 : baseSize * 1.05,
      color: isClassic ? "#111827" : accent,
      textTransform: "uppercase",
      letterSpacing: isExecutive ? 1.1 : 0.7,
    },
    summaryText: {
      color: "#1f2937",
      textAlign: "left",
    },
    entry: {
      marginBottom: isCompact ? 5 : 8,
    },
    rowBetween: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "baseline",
      gap: 8,
    },
    entryTitle: {
      fontFamily: fonts.bold,
      fontSize: baseSize * 1.02,
      color: "#111827",
      flexShrink: 1,
    },
    entrySubtitle: {
      fontFamily: fonts.italic,
      fontSize: baseSize * 0.96,
      color: "#374151",
      flexShrink: 1,
    },
    entryMeta: {
      fontSize: Math.max(8, baseSize - 0.6),
      color: "#4b5563",
      textAlign: "right",
      flexShrink: 0,
    },
    bulletList: {
      marginTop: isCompact ? 2 : 3,
    },
    bulletRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      marginBottom: isCompact ? 1.5 : 2.5,
      paddingLeft: 4,
    },
    bulletMarker: {
      width: 10,
      fontSize: baseSize,
      color: isModern ? accent : "#374151",
    },
    bulletText: {
      flex: 1,
      color: "#1f2937",
    },
    skillRow: {
      marginBottom: isCompact ? 2 : 3,
    },
    skillLabel: {
      fontFamily: fonts.bold,
      color: "#111827",
    },
    certRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "baseline",
      marginBottom: isCompact ? 2 : 3,
      gap: 8,
    },
  });

  const contacts = getContactParts(basics);
  const visibleSections = getVisibleSections(data);

  function renderSection(section: ResumeSectionKey) {
    if (section === "summary") {
      const text = basics.summary.trim();
      if (!text) return null;
      return (
        <View key="summary" style={styles.section}>
          <View style={styles.sectionHeadingWrap}>
            <Text style={styles.sectionHeading}>{RESUME_SECTION_LABELS.summary}</Text>
          </View>
          <Text style={styles.summaryText}>{text}</Text>
        </View>
      );
    }

    if (section === "experience") {
      const entries = data.experience.filter(
        (exp) => exp.company.trim() || exp.role.trim() || exp.bullets.some((b) => b.trim()),
      );
      if (entries.length === 0) return null;
      return (
        <View key="experience" style={styles.section}>
          <View style={styles.sectionHeadingWrap}>
            <Text style={styles.sectionHeading}>{RESUME_SECTION_LABELS.experience}</Text>
          </View>
          {entries.map((exp) => {
            const dates = formatDateRange(exp.startDate, exp.endDate, exp.current);
            const activeBullets = exp.bullets.map((b) => b.trim()).filter(Boolean);
            return (
              <View key={exp.id} style={styles.entry} wrap={false}>
                <View style={styles.rowBetween}>
                  <Text style={styles.entryTitle}>{exp.role.trim() || exp.company.trim()}</Text>
                  {dates ? <Text style={styles.entryMeta}>{dates}</Text> : null}
                </View>
                {exp.role.trim() && (exp.company.trim() || exp.location.trim()) ? (
                  <View style={styles.rowBetween}>
                    <Text style={styles.entrySubtitle}>{exp.company.trim()}</Text>
                    {exp.location.trim() ? <Text style={styles.entryMeta}>{exp.location.trim()}</Text> : null}
                  </View>
                ) : null}
                {activeBullets.length > 0 ? (
                  <View style={styles.bulletList}>
                    {activeBullets.map((bullet, idx) => (
                      <View key={`${exp.id}-b-${idx}`} style={styles.bulletRow}>
                        <Text style={styles.bulletMarker}>•</Text>
                        <Text style={styles.bulletText}>{bullet}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      );
    }

    if (section === "projects") {
      const entries = data.projects.filter(
        (proj) => proj.name.trim() || proj.role.trim() || proj.bullets.some((b) => b.trim()),
      );
      if (entries.length === 0) return null;
      return (
        <View key="projects" style={styles.section}>
          <View style={styles.sectionHeadingWrap}>
            <Text style={styles.sectionHeading}>{RESUME_SECTION_LABELS.projects}</Text>
          </View>
          {entries.map((proj) => {
            const activeBullets = proj.bullets.map((b) => b.trim()).filter(Boolean);
            const titleLine = [proj.name.trim(), proj.role.trim()].filter(Boolean).join(" — ");
            return (
              <View key={proj.id} style={styles.entry} wrap={false}>
                <View style={styles.rowBetween}>
                  <Text style={styles.entryTitle}>{titleLine}</Text>
                  {proj.dates.trim() ? <Text style={styles.entryMeta}>{proj.dates.trim()}</Text> : null}
                </View>
                {proj.link.trim() ? <Text style={styles.entrySubtitle}>{proj.link.trim()}</Text> : null}
                {activeBullets.length > 0 ? (
                  <View style={styles.bulletList}>
                    {activeBullets.map((bullet, idx) => (
                      <View key={`${proj.id}-b-${idx}`} style={styles.bulletRow}>
                        <Text style={styles.bulletMarker}>•</Text>
                        <Text style={styles.bulletText}>{bullet}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      );
    }

    if (section === "education") {
      const entries = data.education.filter((edu) => edu.school.trim() || edu.degree.trim() || edu.field.trim());
      if (entries.length === 0) return null;
      return (
        <View key="education" style={styles.section}>
          <View style={styles.sectionHeadingWrap}>
            <Text style={styles.sectionHeading}>{RESUME_SECTION_LABELS.education}</Text>
          </View>
          {entries.map((edu) => {
            const degreeText = [edu.degree.trim(), edu.field.trim()].filter(Boolean).join(" in ");
            const dates = formatDateRange(edu.startDate, edu.endDate);
            return (
              <View key={edu.id} style={styles.entry} wrap={false}>
                <View style={styles.rowBetween}>
                  <Text style={styles.entryTitle}>{edu.school.trim() || degreeText}</Text>
                  {dates ? <Text style={styles.entryMeta}>{dates}</Text> : null}
                </View>
                <View style={styles.rowBetween}>
                  <Text style={styles.entrySubtitle}>
                    {[edu.school.trim() ? degreeText : "", edu.gpa.trim() ? `GPA: ${edu.gpa.trim()}` : ""]
                      .filter(Boolean)
                      .join(" • ")}
                  </Text>
                  {edu.location.trim() ? <Text style={styles.entryMeta}>{edu.location.trim()}</Text> : null}
                </View>
              </View>
            );
          })}
        </View>
      );
    }

    if (section === "skills") {
      const groups = data.skillGroups
        .map((group) => ({
          id: group.id,
          label: group.label.trim(),
          items: group.items.map((item) => item.trim()).filter(Boolean),
        }))
        .filter((group) => group.items.length > 0);
      if (groups.length === 0) return null;
      return (
        <View key="skills" style={styles.section}>
          <View style={styles.sectionHeadingWrap}>
            <Text style={styles.sectionHeading}>{RESUME_SECTION_LABELS.skills}</Text>
          </View>
          {groups.map((group) => (
            <Text key={group.id} style={styles.skillRow}>
              {group.label ? <Text style={styles.skillLabel}>{group.label}: </Text> : null}
              {group.items.join(", ")}
            </Text>
          ))}
        </View>
      );
    }

    if (section === "certifications") {
      const entries = data.certifications.filter((cert) => cert.name.trim() || cert.issuer.trim());
      if (entries.length === 0) return null;
      return (
        <View key="certifications" style={styles.section}>
          <View style={styles.sectionHeadingWrap}>
            <Text style={styles.sectionHeading}>{RESUME_SECTION_LABELS.certifications}</Text>
          </View>
          {entries.map((cert) => (
            <View key={cert.id} style={styles.certRow}>
              <Text style={styles.bulletText}>
                <Text style={styles.skillLabel}>{cert.name.trim()}</Text>
                {cert.issuer.trim() ? ` — ${cert.issuer.trim()}` : ""}
              </Text>
              {cert.date.trim() ? <Text style={styles.entryMeta}>{cert.date.trim()}</Text> : null}
            </View>
          ))}
        </View>
      );
    }

    return null;
  }

  return (
    <Document
      author={basics.fullName.trim() || undefined}
      title={basics.fullName.trim() ? `${basics.fullName.trim()} — Resume` : "ATS Resume"}
    >
      <Page size={style.pageSize} style={styles.page}>
        {isExecutive ? <View style={styles.executiveTopRule} /> : null}
        <View style={styles.header}>
          <Text style={styles.name}>{basics.fullName.trim() || "Your Name"}</Text>
          {basics.headline.trim() ? <Text style={styles.headline}>{basics.headline.trim()}</Text> : null}
          {contacts.length > 0 ? <Text style={styles.contactLine}>{contacts.join("  |  ")}</Text> : null}
        </View>
        {visibleSections.map((section) => renderSection(section))}
      </Page>
    </Document>
  );
}
